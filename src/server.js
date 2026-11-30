import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startAnnouncer } from "./discover.js";
import { clearTransferMarker, parkDatabaseFile, readTransferMarker } from "./aktarim.js";
import { hashPassword, newToken, verifyPassword } from "./auth.js";
import { assertRestoreSource, backupCategoryOf, copyDatabaseFile, ensureBackupFolders, ensureBackupKeep, listBackupCatalog, manualBackupName, mirrorBackupFile, readBackupKeep, recoverInterruptedRestore, restoreFromClosedFile, rotateManual, rotateScheduled, scheduledBackupPlan, yedekKlasorundeTcGuncelle, yedekKopyaYolu } from "./backup.js";
import * as dbx from "./db.js";
import { acquireServerLock } from "./instance.js";
import { shutdownDatabase } from "./lifecycle.js";
import {
  createMailCode,
  createMailer,
  hashMailCode,
  isValidEmail,
  mailCodeExpiry,
  mailCodeMatches,
  normalizeEmail,
  resolveSmtpTarget,
} from "./mail.js";
import { anaMakineyiKontrolEt, guncellemeAcik, guncellemeGunlugu, kilitSil, kilitVar, sonucOku, yayinManifesti, yayinPaketi, yerelAgIstegi } from "./guncelleme.js";
import { appendLog, programDataRoot, removeDatabaseSidecars, resolveLocations } from "./paths.js";
import { aktivasyonGetir, basvuruGonder, bekleyenBasvuruyuGonder, bekleyenKaldirmayiGonder, bulutIstegiHazirla, buBilgisayarParmakIzi, girisSifirlamasiniBirak, girisSifirlamasiniGetir, lisansBelgesiYenile, lisansDosyalariniTemizle, lisansKlasoru, lisansOzeti, LisansBaskaBilgisayar, LisansKaldirildi } from "./lisans.js";
import { provaAktiveEt } from "./lisans-prova.js";
import { analizOzeti, geriOdemeOlcusu, grupCubuklari, onlukPuan, yildizKademeleri } from "./analiz.js";
import { APP_VERSION, SCHEMA_VERSION } from "./version.js";
import { tcGecerli, tcListesi, tcYazi } from "./tc.js";
import { terminalHakkiOku, yeniAktivasyonDene, yeniGirisBirak, yeniGirisGetir, yeniIletisimGonder, yeniKayitOku, yeniKayitYaz, yeniLisansGetir, yeniNumaraMi, yeniTcDurumu, yeniTerminalBagla, YENI_TERMINAL_BASKA } from "./lisans-yeni.js";
import {
  REASONS,
  addDaysYmd,
  dayBounds,
  daysBetween,
  formatMoney,
  formatPhone,
  istanbulParts,
  istanbulToday,
  isBackupTime,
  patientNote,
  personName,
  relationText,
  veresiyeTitle,
  fold,
  monthStart,
  parseMoney,
  phoneDigits,
  reasonLabel,
  validPhone,
  within24Hours,
} from "../public/format.js";

const PORT = Number(process.env.VERESIYE_PORT || 8733);
const DISCOVER_PORT = Number(process.env.VERESIYE_DISCOVER_PORT || 8734);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const startedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const locations = resolveLocations({ root: ROOT });
const DATA = locations.dataFile;
const BACKUP_DIR = locations.backupDir;
const BACKUP_MIRROR = locations.backupMirrorDir;
const LOG_DIR = locations.logDir;
const PUBLIC = path.join(ROOT, "public");
const SESSION_MS = 16 * 60 * 60 * 1000;
const CHECKPOINT_MS = Number(process.env.VERESIYE_CHECKPOINT_MS || 5 * 60 * 1000);
const mailer = createMailer();

function logLine(message) {
  console.log(message);
  if (LOG_DIR) appendLog(LOG_DIR, message);
}

let releaseInstanceLock = () => {};
if (startedDirectly) {
  try {
    const lock = acquireServerLock(DATA, { port: PORT });
    releaseInstanceLock = () => lock.release();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

let db;
try {
  const recoveryLog = path.join(path.dirname(DATA), "kurtarma.log");
  const recovered = recoverInterruptedRestore(DATA, {
    backupDir: BACKUP_DIR,
    log(entry) {
      logLine(entry.line);
      try { fs.appendFileSync(recoveryLog, `${entry.line}\n`, "utf8"); } catch (error) {
        logLine(`Kurtarma kaydı yazılamadı: ${error.message}`);
      }
    },
  });
  if (recovered.recovered) logLine("Yarım kalan geri yükleme eski veritabanını geri aldı.");
  db = dbx.openDatabase(DATA, { backupDir: BACKUP_DIR });
  logLine(`Veri dosyası: ${DATA}`);
  logLine(`Yedek klasörü: ${BACKUP_DIR}`);
  if (BACKUP_MIRROR) logLine(`İkinci yedek kopyası: ${BACKUP_MIRROR}`);
  logLine("Açılış bütünlük kontrolü: ok");
} catch (error) {
  releaseInstanceLock();
  if (startedDirectly) {
    console.error(error.message);
    if (error?.code === "DB_INTEGRITY") {
      console.error("Veritabanı bozulmuş olabilir. Ayarlar > Yedekler bölümünden son sağlam yedeği geri yükleyin.");
    }
    process.exit(1);
  }
  throw error;
}
const clients = new Set();
let backupBusy = false;
let announcer = null;
let shuttingDown = false;
let maintenance = false;
let activeApi = 0;
let backupTask = Promise.resolve();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function assertLisansYazma() {
  const ozet = lisansOzeti({ kaydet: true });
  if (!ozet.yazilabilir) throw new HttpError(403, ozet.uyari || "Lisans yeni kayda izin vermiyor.");
}

const CONFLICT_MESSAGE = "Bu kayıt başka bir kullanıcı tarafından değiştirildi. Lütfen yeniden görüntüleyin.";

function settings() {
  return {
    get: (key) => dbx.getSetting(db, key),
    set: (key, value) => dbx.setSetting(db, key, value),
  };
}

function serverIdentity() {
  let id = settings().get("server_id");
  if (!/^[a-f0-9]{32}$/.test(id || "")) {
    id = crypto.randomBytes(16).toString("hex");
    settings().set("server_id", id);
  }
  return id;
}

function mirrorBackup(file) {
  if (!BACKUP_MIRROR || !file) return;
  try {
    const mirrored = mirrorBackupFile(file, BACKUP_MIRROR, backupCategoryOf(file, BACKUP_DIR));
    if (mirrored) logLine(`İkinci yedek kopyası yazıldı: ${mirrored}`);
  } catch (error) {
    console.error("İkinci yedek kopyası alınamadı:", error.message);
    if (LOG_DIR) appendLog(LOG_DIR, `İkinci yedek kopyası alınamadı: ${error.message}`);
  }
}

function runBackup() {
  if (shuttingDown || backupBusy || maintenance) return;
  const plan = scheduledBackupPlan(BACKUP_DIR, settings());
  if (!plan.run) return;
  backupBusy = true;
  backupTask = copyDatabaseFile(DATA, plan.file).then(() => {
    rotateScheduled(BACKUP_DIR, ensureBackupKeep(settings()));
    settings().set("last_backup_slot", plan.slot);
    logLine(`Yedek yazıldı: ${plan.file}`);
    mirrorBackup(plan.file);
  }).catch((error) => {
    console.error("Yedek alınamadı:", error.message);
    if (LOG_DIR) appendLog(LOG_DIR, `Yedek alınamadı: ${error.message}`);
  }).finally(() => {
    backupBusy = false;
  });
}

function runPeriodicCheckpoint() {
  if (shuttingDown || maintenance || backupBusy || !db) return;
  try {
    const row = dbx.checkpointDatabase(db);
    logLine(`Periyodik kontrol noktası: ${JSON.stringify(row)}`);
  } catch (error) {
    console.error("Kontrol noktası alınamadı:", error.message);
    if (LOG_DIR) appendLog(LOG_DIR, `Kontrol noktası alınamadı: ${error.message}`);
  }
}

function nowIso() {
  return new Date().toISOString();
}

function publicUser(session) {
  return {
    id: session.id,
    username: session.username,
    displayName: session.display_name,
    role: session.role,
    machine: session.machine,
    ownerDesk: session.machine === ownerDeskName(),
  };
}

function actor(session) {
  return {
    userId: session.id,
    userName: session.display_name,
    machine: session.machine,
    role: session.role,
  };
}

function audit(session, entry) {
  dbx.insertAudit(db, {
    at: nowIso(),
    userId: session.id,
    userName: session.display_name,
    machine: session.machine,
    reasonNote: "",
    ...entry,
  });
}

function movementSnapshot(row) {
  return {
    id: row.id,
    type: row.type,
    content: row.content,
    memberName: row.member_name,
    amountKurus: row.amount_kurus,
    roundedKurus: row.rounded_kurus,
    roundingKurus: row.rounding_kurus,
    remindOn: row.remind_on,
  };
}

function describeMovement(row) {
  const money = row.type === "veresiye" ? formatMoney(row.rounded_kurus) : formatMoney(row.amount_kurus);
  return `${row.customer_name} · ${row.member_name} · ${row.content || typeLabel(row.type)} · ${money} TL`;
}

function typeLabel(type) {
  return { veresiye: "Veresiye", tahsilat: "Tahsilat", yuvarlama: "Yuvarlama", iskonto: "İskonto", iade: "İade" }[type] || type;
}

function requireFields(body, fields) {
  for (const field of fields) {
    if (body[field] == null || String(body[field]).trim() === "") {
      throw new HttpError(400, "Eksik bilgi var.");
    }
  }
}

function cleanName(value) {
  const name = String(value || "").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 80) throw new HttpError(400, "Ad en az 2 karakter olmalı.");
  return name;
}

function cleanPersonName(value) {
  const name = personName(value);
  if (name.length < 2 || name.length > 80) throw new HttpError(400, "Ad en az 2 karakter olmalı.");
  return name;
}

function cleanNamePart(value, label) {
  const name = personName(value);
  if (name.length < 2 || name.length > 40) throw new HttpError(400, `${label} en az 2 karakter olmalı.`);
  return name;
}

function customerIdentity(body) {
  const hasParts = body.givenName != null || body.surname != null;
  if (!hasParts) return { name: cleanPersonName(body.name), givenName: "", surname: "" };
  const givenName = cleanNamePart(body.givenName, "İsim");
  const surname = cleanNamePart(body.surname, "Soyisim");
  const name = cleanPersonName(`${givenName} ${surname}`);
  if (name.length > 80) throw new HttpError(400, "Ad en fazla 80 karakter olmalı.");
  return { name, givenName, surname };
}

function cleanTc(value) {
  const tc = tcYazi(value);
  if (!tc) return "";
  if (!tcGecerli(tc)) throw new HttpError(400, "TC numarası geçersiz.");
  return tc;
}

function cleanAddress(value) {
  const address = String(value || "").replace(/\s+/g, " ").trim();
  if (address.length > 300) throw new HttpError(400, "Adres en fazla 300 karakter olmalı.");
  return address;
}

function cleanPhone(value) {
  const phone = phoneDigits(value);
  if (!validPhone(phone)) throw new HttpError(400, "Telefon (5xx)xxx xx xx biçiminde, 10 hane olmalı.");
  return phone;
}

const STARTER_MACHINES = [
  { name: "Ana makina", active: true, ownerDesk: true },
  { name: "PC2", active: true, ownerDesk: false },
  { name: "PC3", active: true, ownerDesk: false },
  { name: "PC4", active: true, ownerDesk: false },
];

function machineList() {
  let raw = null;
  try {
    raw = JSON.parse(dbx.getSetting(db, "machines") || "");
  } catch {
    raw = null;
  }
  const yeniKurulum = Boolean(yeniKayitOku(lisansKlasoru()));
  const source = Array.isArray(raw) && raw.length ? raw : (yeniKurulum ? [{ name: "Ana makina", active: true, ownerDesk: true }] : STARTER_MACHINES);
  return source
    .map((item) => ({
      name: String(item.name || "").replace(/\s+/g, " ").trim(),
      active: item.active !== false,
      ownerDesk: Boolean(item.ownerDesk),
      parmak: /^[a-f0-9]{64}$/.test(String(item.parmak || "")) ? String(item.parmak) : "",
    }))
    .filter((item) => item.name);
}

function saveMachineList(list) {
  dbx.setSetting(db, "machines", JSON.stringify(list.map((item) => ({
    name: item.name,
    active: Boolean(item.active),
    ownerDesk: Boolean(item.ownerDesk),
    parmak: /^[a-f0-9]{64}$/.test(String(item.parmak || "")) ? String(item.parmak) : "",
  }))));
}

function terminalKotasiKontrol(sonrakiAdet) {
  const kayit = yeniKayitOku(lisansKlasoru());
  if (!kayit) return;
  const hak = terminalHakkiOku(kayit);
  if (hak.sinirsiz) return;
  if (sonrakiAdet > hak.adet) {
    throw new HttpError(400, hak.adet > 0 ? "Terminal hakkı kadar bilgisayar tanımlanabilir." : "Bu lisansta terminal hakkı yok.");
  }
}

function terminalParmaklariniTemizle() {
  const list = machineList();
  let degisti = false;
  for (const item of list) {
    if (item.ownerDesk || !item.parmak) continue;
    item.parmak = "";
    degisti = true;
  }
  if (degisti) saveMachineList(list);
}

async function terminalParmaginiBagla(desk, gelen) {
  const kayit = yeniKayitOku(lisansKlasoru());
  if (!kayit) return;
  const iz = String(gelen || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(iz)) {
    throw new HttpError(403, "Bu bilgisayarın kimliği okunamadı. Veresiye Terminal programı ile açın.");
  }
  const list = machineList();
  let yerelDegisti = false;
  for (const item of list) {
    if (item.parmak !== iz) continue;
    if (item.name === desk.name) {
      if (desk.parmak === iz) return;
      continue;
    }
    // Yanlışlıkla başka terminale bağlanan donanımı doğru ada taşı.
    item.parmak = "";
    yerelDegisti = true;
  }
  if (yerelDegisti) saveMachineList(list);
  const guncel = machineList();
  const hedef = guncel.find((item) => item.name === desk.name);
  if (!hedef) return;
  if (hedef.parmak === iz) return;
  const sonuc = await yeniTerminalBagla(kayit.numara, kayit.parmak || buBilgisayarParmakIzi() || "", iz, desk.name);
  if (!sonuc.tamam) throw new HttpError(403, sonuc.hata || YENI_TERMINAL_BASKA);
  const son = machineList();
  const kayitli = son.find((item) => item.name === desk.name);
  if (!kayitli) return;
  for (const item of son) {
    if (item.parmak === iz && item.name !== desk.name) item.parmak = "";
  }
  kayitli.parmak = iz;
  saveMachineList(son);
}

function ownerDeskName() {
  const list = machineList();
  return (list.find((item) => item.ownerDesk) || list[0] || { name: "Ana makina" }).name;
}

function assignmentMap() {
  try {
    return JSON.parse(dbx.getSetting(db, "machine_users") || "{}");
  } catch {
    return {};
  }
}

function machineUsers() {
  const raw = assignmentMap();
  const out = {};
  for (const machine of machineList().filter((item) => !item.ownerDesk)) {
    const id = Number(raw[machine.name]);
    out[machine.name] = Number.isInteger(id) && id > 0 ? id : null;
  }
  return out;
}

function cleanMachineName(value) {
  const name = String(value || "").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 40) throw new HttpError(400, "Bilgisayar adı 2 ile 40 karakter olmalı.");
  return name;
}

function sameMachineName(left, right) {
  return left.localeCompare(right, "tr", { sensitivity: "accent" }) === 0;
}

function assertMachineAccess(user, machine) {
  const desk = machineList().find((item) => item.name === machine);
  if (!desk || !desk.active) throw new HttpError(403, "Bu bilgisayar kullanıma kapalı.");
  if (user.role === "owner") return;
  const allowed = machineUsers()[machine];
  if (allowed !== user.id) throw new HttpError(403, "Bu bilgisayarı kullanma yetkiniz yok.");
}

function checkActionPassword(password) {
  const hash = dbx.getSetting(db, "action_hash");
  const salt = dbx.getSetting(db, "action_salt");
  if (!hash || !verifyPassword(password, salt, hash)) {
    throw new HttpError(403, "Yetkili şifresi hatalı.");
  }
}

function ownerEmail() {
  return normalizeEmail(dbx.getSetting(db, "owner_email") || "");
}

function requireOwnerEmail() {
  const email = ownerEmail();
  if (!isValidEmail(email)) throw new HttpError(400, "Yetkili e-posta adresi kayıtlı değil.");
  return email;
}

function smtpPass() {
  return String(dbx.getSetting(db, "smtp_pass") || "");
}

function clearActionResetChallenge() {
  dbx.setSetting(db, "action_reset_hash", "");
  dbx.setSetting(db, "action_reset_salt", "");
  dbx.setSetting(db, "action_reset_expires", "");
}

function actionResetPending() {
  const expires = dbx.getSetting(db, "action_reset_expires");
  if (!expires) return false;
  return Date.parse(expires) > Date.now();
}

function istanbulMinuteStamp(date = new Date()) {
  const part = istanbulParts(date);
  const pad = (value) => String(value).padStart(2, "0");
  return `${part.year}-${part.month}-${part.day}T${pad(part.hour)}:${pad(part.minute)}`;
}

function taskNote(value) {
  const note = String(value || "").replace(/\s+/g, " ").trim();
  if (note.length < 2 || note.length > 240) throw new HttpError(400, "Hatırlatma notunu yazın.");
  return note;
}

function taskStamp(body) {
  const year = Number(body.year);
  const month = Number(body.month);
  const day = Number(body.day);
  const hour = Number(body.hour);
  const minute = body.minute == null || body.minute === "" ? 0 : Number(body.minute);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new HttpError(400, "Yıl seçin.");
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new HttpError(400, "Ay seçin.");
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw new HttpError(400, "Saat seçin.");
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw new HttpError(400, "Dakika seçin.");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (!Number.isInteger(day) || day < 1 || day > lastDay) throw new HttpError(400, "Bu ayda böyle bir gün yok.");
  const pad = (value) => String(value).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
}

function publicTask(row, makineler = []) {
  return {
    id: row.id,
    note: row.note,
    remindAt: row.remind_at,
    alarm: Boolean(row.alarm),
    silenced: Boolean(row.silenced_at),
    makineler,
  };
}

function olayTarihiFrom(body) {
  const yazi = String(body.olayTarihi || "").trim();
  if (!yazi) return istanbulToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yazi)) throw new HttpError(400, "Tarih seçin.");
  if (yazi > istanbulToday()) throw new HttpError(400, "İleri tarih yazılamaz.");
  return yazi;
}

function icerikNotuFrom(body) {
  return String(body.icerikNotu || "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function firmaYazimi(deger) {
  return String(deger || "").replace(/\s+/g, " ").trim();
}

function firmaAyariniDoldur() {
  if (dbx.getSetting(db, "firma_adi")) return;
  try {
    const dosya = path.join(lisansKlasoru(), "basvuru.json");
    if (!fs.existsSync(dosya)) return;
    const govde = JSON.parse(fs.readFileSync(dosya, "utf8"));
    const firma = firmaYazimi(govde.firma);
    if (firma) dbx.setSetting(db, "firma_adi", firma);
  } catch { /* başvuru yok */ }
}

function anaMakina(session) {
  return session.role === "owner" && session.machine === ownerDeskName();
}

function uyariSayilari() {
  return {
    ok: true,
    geriyeSayisi: dbx.countGeriye(db),
    pasifSayisi: dbx.countPasifGorulmemis(db),
    aktarimSayisi: dbx.countAktarimUyari(db),
    aktifSayisi: dbx.countAktifUyari(db),
  };
}

function makineleriSec(body, alarm, session) {
  if (!alarm) return [];
  const bilinen = new Set(machineList().map((item) => item.name));
  if (!Object.hasOwn(body, "makineler")) return bilinen.has(session.machine) ? [session.machine] : ["Ana makina"];
  const liste = Array.isArray(body.makineler) ? body.makineler.map((ad) => String(ad || "").trim()).filter(Boolean) : [];
  const secilen = [...new Set(liste.filter((ad) => bilinen.has(ad)))];
  if (secilen.length < 1) throw new HttpError(400, "Alarm için en az bir bilgisayar seçin.");
  return secilen;
}

function hatirlatmaKartlari(rows) {
  const kullanicilar = dbx.listUsers(db);
  const atama = machineUsers();
  const ad = (id) => kullanicilar.find((user) => Number(user.id) === Number(id))?.display_name || "";
  return rows.map((row) => ({
    id: row.id,
    note: row.note || "",
    remindAt: row.remind_at || "",
    createdAt: row.created_at || "",
    author: row.author || "",
    hedefler: (() => {
      const liste = dbx.taskHedefleri(db, row.id);
      if (!liste.length) return [{ machine: "Yazan", kisi: row.author || "" }];
      return liste.map((machine) => {
        const kisi = machine === ownerDeskName() ? "Ana makina kullanıcısı" : (ad(atama[machine]) || "Atanmamış");
        return { machine, kisi };
      });
    })(),
    olaylar: dbx.listTaskOlayFor(db, row.id).map((olay) => ({
      machine: olay.machine,
      userName: olay.user_name,
      action: olay.action,
      at: olay.at,
    })),
  }));
}

function hatirlatmaOlayi(session, rows, action, detail = "") {
  const at = nowIso();
  for (const row of rows) {
    dbx.logTaskOlay(db, {
      reminderId: row.id,
      machine: session.machine,
      userName: session.display_name || session.username || "",
      action,
      at,
      detail,
    });
  }
}

function reasonFrom(body) {
  const reason = REASONS.find((item) => item.code === body.reasonCode);
  if (!reason) throw new HttpError(400, "Bir gerekçe seçin.");
  const note = String(body.reasonNote || "").trim();
  if (reason.code === "diger" && note.length < 3) {
    throw new HttpError(400, "Diğer gerekçe için kısa bir açıklama yazın.");
  }
  return { code: reason.code, note };
}

function memberOf(customerId, memberId) {
  if (!memberId) return { id: null, name: null };
  const member = dbx.findMember(db, Number(memberId));
  if (!member || member.customer_id !== customerId) throw new HttpError(400, "Yakın bu karta kayıtlı değil.");
  return member;
}

function veresiyeNumbers(body) {
  const amount = parseMoney(body.amount);
  const rounded = body.rounded == null || body.rounded === "" ? amount : parseMoney(body.rounded);
  if (amount == null || amount <= 0) throw new HttpError(400, "Tutar yazın.");
  if (rounded == null) throw new HttpError(400, "Yuvarlanmış tutar geçersiz.");
  if (rounded > amount) throw new HttpError(400, "Yuvarlanmış tutar, tutardan büyük olamaz.");
  return { amount, rounded, rounding: amount - rounded };
}

function remindOnFrom(body) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(body.remindOn || ""))) return body.remindOn;
  const days = Number(body.remindDays);
  if (!Number.isInteger(days) || days < 0 || days > 3650) {
    throw new HttpError(400, "Hatırlatma günü 0 ile 3650 arasında olmalı.");
  }
  return addDaysYmd(istanbulToday(), days);
}

function requestKey(value) {
  const key = String(value || "").trim();
  if (!key) return "";
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) throw new HttpError(400, "İstek kimliği geçersiz.");
  return key;
}

function expectedVersion(body) {
  const version = Number(body.version);
  if (!Number.isInteger(version) || version < 1) throw new HttpError(400, "Kayıt sürümü gerekli.");
  return version;
}

function contentFrom(body, previous = "") {
  const raw = String(body.content || "").replace(/\s+/g, " ").trim();
  const kept = String(previous || "").replace(/\s+/g, " ").trim();
  if (kept && raw === kept) return previous;
  const content = veresiyeTitle(raw);
  if (!content || content === "Diğer" || content.length < 2 || content.length > 120) {
    throw new HttpError(400, "Veresiye içeriğini seçin veya yazın.");
  }
  return content;
}

function effectOf(type, amount, rounded) {
  if (type === "veresiye") return Number(rounded || 0);
  if (type === "iade") return Number(amount || 0);
  return -Number(amount || 0);
}

function balanceIfApplied(customerId, movement, next) {
  let balance = dbx.customerBalance(db, customerId);
  if (!movement || movement.deleted_at) return balance;
  balance -= effectOf(movement.type, movement.amount_kurus, movement.rounded_kurus);
  if (next?.remove) return balance;
  const type = next?.type || movement.type;
  balance += effectOf(type, next?.amount, next?.rounded);
  return balance;
}

function assertBalance(balance) {
  if (balance < 0) {
    throw new HttpError(400, "Bu işlem bakiyeyi eksiye düşürür. Önce tahsilatı düzeltin.");
  }
}

function applyEdit(session, movement, payload, reason) {
  const customerId = movement.customer_id;
  if (movement.type === "veresiye") {
    if (payload.memberId) memberOf(customerId, payload.memberId);
    const next = {
      type: "veresiye",
      rounded: payload.rounded,
    };
    assertBalance(balanceIfApplied(customerId, movement, next));
    const fields = {
      content: payload.content,
      amountKurus: payload.amount,
      roundedKurus: payload.rounded,
      roundingKurus: payload.rounding,
      remindOn: payload.remindOn,
    };
    if (payload.olayTarihi) fields.olayTarihi = payload.olayTarihi;
    if (payload.memberId !== undefined) {
      fields.memberId = payload.memberId;
      fields.memberName = payload.memberName;
    }
    if (!dbx.updateMovement(db, movement.id, fields, movement.version)) throw new HttpError(409, CONFLICT_MESSAGE);
  } else {
    assertBalance(balanceIfApplied(customerId, movement, { type: movement.type, amount: payload.amount }));
    const tahsilatAlan = { amountKurus: payload.amount };
    if (payload.olayTarihi) tahsilatAlan.olayTarihi = payload.olayTarihi;
    if (!dbx.updateMovement(db, movement.id, tahsilatAlan, movement.version)) {
      throw new HttpError(409, CONFLICT_MESSAGE);
    }
  }
  audit(session, {
    action: "duzelt",
    entity: "movement",
    entityId: movement.id,
    reasonCode: reason?.code || "yetkili",
    reasonNote: reason?.note || "",
    summary: `${describeMovement(movement)} düzeltildi.${payload.olayTarihi && payload.olayTarihi !== (movement.olay_tarihi || "") ? ` Tarih ${movement.olay_tarihi || "—"} → ${payload.olayTarihi}.` : ""}`,
    beforeJson: JSON.stringify(movementSnapshot(movement)),
    afterJson: JSON.stringify(payload),
  });
}

function applyDelete(session, movement, reason) {
  assertBalance(balanceIfApplied(movement.customer_id, movement, { remove: true }));
  if (!dbx.markDeleted(db, movement.id, nowIso(), session.display_name, movement.version)) {
    throw new HttpError(409, CONFLICT_MESSAGE);
  }
  audit(session, {
    action: "sil",
    entity: "movement",
    entityId: movement.id,
    reasonCode: reason?.code || "yetkili",
    reasonNote: reason?.note || "",
    summary: `${describeMovement(movement)} silindi.`,
    beforeJson: JSON.stringify(movementSnapshot(movement)),
  });
}

function editPayload(movement, body) {
  if (movement.type === "veresiye") {
    const numbers = veresiyeNumbers(body);
    const content = contentFrom(body, movement.content);
    const remindOn = remindOnFrom(body);
    const payload = {
      content,
      amount: numbers.amount,
      rounded: numbers.rounded,
      rounding: numbers.rounding,
      remindOn,
    };
    const tarih = duzeltmeTarihi(body);
    if (tarih) payload.olayTarihi = tarih;
    if (body.memberId) {
      const member = memberOf(movement.customer_id, body.memberId);
      payload.memberId = member.id;
      payload.memberName = member.name;
    }
    return payload;
  }
  const amount = parseMoney(body.amount);
  if (amount == null || amount <= 0) throw new HttpError(400, "Tutar yazın.");
  const payload = { amount };
  if (movement.type === "tahsilat") {
    const tarih = duzeltmeTarihi(body);
    if (tarih) payload.olayTarihi = tarih;
  }
  return payload;
}

function duzeltmeTarihi(body) {
  if (body.olayTarihi == null || String(body.olayTarihi).trim() === "") return "";
  return olayTarihiFrom(body);
}

function mutateMovement(session, movement, action, body) {
  const version = expectedVersion(body);
  const payload = action === "edit" ? editPayload(movement, body) : null;
  let reason = null;
  if (session.role === "owner") checkActionPassword(body.actionPassword);
  else reason = reasonFrom(body);
  const fresh = dbx.getMovement(db, movement.id);
  if (!fresh) throw new HttpError(404, "Kayıt bulunamadı.");
  if (fresh.deleted_at) throw new HttpError(400, "Kayıt zaten silinmiş.");
  if (Number(fresh.version) !== version) throw new HttpError(409, CONFLICT_MESSAGE);
  movement = fresh;
  if (action === "delete") applyDelete(session, movement, reason);
  else applyEdit(session, movement, payload, reason);
  return { status: "done" };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new HttpError(413, "İstek çok büyük."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "İstek okunamadı."));
      }
    });
    req.on("error", reject);
  });
}

function cookieToken(req) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === "veresiye") return decodeURIComponent(rest.join("="));
  }
  return "";
}

function sessionOf(req) {
  const token = cookieToken(req);
  if (!token) return null;
  const session = dbx.getSession(db, token);
  if (!session) return null;
  return session;
}

function requireUser(req) {
  const session = sessionOf(req);
  if (!session) throw new HttpError(401, "Giriş yapın.");
  const desk = machineList().find((item) => item.name === session.machine);
  if (!desk || !desk.active) throw new HttpError(401, "Bu bilgisayar kullanıma kapalı.");
  if (session.role !== "owner" && machineUsers()[session.machine] !== session.id) {
    throw new HttpError(401, "Bu bilgisayarı kullanma yetkiniz yok.");
  }
  return session;
}

function requireOwner(req) {
  const session = requireUser(req);
  if (session.role !== "owner") throw new HttpError(403, "Bu ekran yalnız yetkili kullanıcıda açılır.");
  return session;
}

function send(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

function broadcast() {
  for (const client of clients) client.write("data: changed\n\n");
}

function lanUrls() {
  const urls = [];
  for (const nets of Object.values(os.networkInterfaces())) {
    for (const net of nets || []) {
      if (net.family === "IPv4" && !net.internal) urls.push(`http://${net.address}:${PORT}`);
    }
  }
  return urls;
}

function takvimGunu(deger) {
  const yazi = String(deger || "");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(yazi)) return yazi.slice(0, 10);
  const an = Date.parse(yazi);
  if (Number.isNaN(an)) return /^\d{4}-\d{2}-\d{2}/.test(yazi) ? yazi.slice(0, 10) : "";
  return istanbulToday(new Date(an));
}

function aralikta(gun, from, to) {
  if (!from && !to) return true;
  if (!gun) return false;
  if (from && gun < from) return false;
  if (to && gun > to) return false;
  return true;
}

function hatirlatmaRaporu(from, to) {
  const canli = hatirlatmaKartlari(dbx.listHatirlatmaYazismalari(db)).filter((row) => {
    const eylem = (row.olaylar || []).some((olay) => aralikta(takvimGunu(olay.at), from, to));
    return aralikta(String(row.remindAt || "").slice(0, 10), from, to)
      || aralikta(takvimGunu(row.createdAt), from, to)
      || eylem;
  });
  const silinen = dbx.listSilinenHatirlatmalar(db)
    .filter((row) => aralikta(takvimGunu(row.at), from, to))
    .map((row) => ({
      id: `sil-${row.id}`,
      note: row.detail || "",
      remindAt: "",
      silinme: row.at,
      silindi: true,
      createdAt: row.at,
      author: row.user_name || "",
      hedefler: [{ machine: row.machine || "", kisi: "" }],
      olaylar: [{ machine: row.machine, userName: row.user_name, action: "sil", at: row.at }],
    }));
  return [...silinen, ...canli];
}

function rangeFrom(url) {
  const scope = url.searchParams.get("scope") || "today";
  const today = istanbulToday();
  if (scope === "all") return [null, null, scope];
  if (scope === "month") return [...dayBounds(monthStart(today), today), scope];
  if (scope === "custom") {
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || "")) {
      throw new HttpError(400, "Tarih aralığı seçin.");
    }
    if (from > to) throw new HttpError(400, "Başlangıç tarihi bitişten sonra olamaz.");
    return [...dayBounds(from, to), scope];
  }
  return [...dayBounds(today, today), "today"];
}

function statementView(req) {
  requireUser(req);
  const id = Number(req.params.id);
  const detail = dbx.customerDetail(db, id);
  if (!detail) throw new HttpError(404, "Hasta bulunamadı.");
  const url = new URL(req.url, "http://local");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || "")) {
    throw new HttpError(400, "Tarih aralığı seçin.");
  }
  if (from > to) throw new HttpError(400, "Başlangıç tarihi bitişten sonra olamaz.");
  const report = dbx.statementRange(db, id, from, to);
  return {
    pharmacy: String(dbx.getSetting(db, "eczane_adi") || "").trim(),
    customer: { name: detail.name, phoneDisplay: formatPhone(detail.phone) },
    from: report.from,
    to: report.to,
    opening: report.opening,
    closing: report.closing,
    totals: report.totals,
    movements: report.movements.map((row) => ({
      id: row.id,
      type: row.type,
      typeLabel: typeLabel(row.type),
      content: row.content,
      memberName: row.member_name,
      amountKurus: row.type === "veresiye" ? Number(row.rounded_kurus || 0) : Number(row.amount_kurus || 0),
      createdAt: row.created_at,
      olayTarihi: row.olay_tarihi || "",
      icerikNotu: row.icerik_notu || "",
    })),
  };
}

function customerOut(row) {
  return { ...row, phoneDisplay: formatPhone(row.phone) };
}

function analizSatiri(row) {
  return {
    customerId: row.customer_id,
    type: row.type,
    olayTarihi: row.olay_tarihi || "",
    amountKurus: Number(row.amount_kurus || 0),
    roundedKurus: Number(row.rounded_kurus || 0),
  };
}

function puanAraligi(url) {
  const from = url.searchParams.get("from") || "2000-01-01";
  const to = url.searchParams.get("to") || istanbulToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    throw new HttpError(400, "Tarih aralığı seçin.");
  }
  return [from, to];
}

function puanHaritalari(from, to) {
  const gruplar = new Map();
  for (const row of dbx.listAnalizHareketleri(db, from, to).map(analizSatiri)) {
    if (!gruplar.has(row.customerId)) gruplar.set(row.customerId, []);
    gruplar.get(row.customerId).push(row);
  }
  const kartlar = [];
  const onluk = new Map();
  for (const [id, hareketler] of gruplar) {
    kartlar.push({ id, ...geriOdemeOlcusu(hareketler, to) });
    const puan = onlukPuan(hareketler, to);
    if (puan != null) onluk.set(id, puan);
  }
  return { yildiz: yildizKademeleri(kartlar), onluk };
}

function analizView(req) {
  requireUser(req);
  const id = Number(req.params.id);
  if (!dbx.getCustomerRow(db, id)) throw new HttpError(404, "Hasta bulunamadı.");
  const url = new URL(req.url, "http://local");
  const from = url.searchParams.get("from") || "2000-01-01";
  const to = url.searchParams.get("to") || istanbulToday();
  const grup = url.searchParams.get("grup") || "ay";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new HttpError(400, "Tarih aralığı seçin.");
  }
  if (from > to) throw new HttpError(400, "Başlangıç tarihi bitişten sonra olamaz.");
  if (!["gun", "hafta", "ay", "yil"].includes(grup)) throw new HttpError(400, "Görünüm seçin.");
  const hareketler = dbx.listAnalizHareketleri(db, from, to).map(analizSatiri).filter((row) => row.customerId === id);
  const grafik = grupCubuklari(hareketler, grup, from, to);
  const ozet = analizOzeti(hareketler, from, to);
  const harita = puanHaritalari(from, to);
  return {
    from,
    to,
    grup,
    cubuklar: grafik.cubuklar,
    kisit: grafik.kisit,
    cizimBaslangic: grafik.cizimBaslangic,
    ozet: {
      ...ozet,
      kademe: harita.yildiz.has(id) ? harita.yildiz.get(id) : null,
      onluk: harita.onluk.has(id) ? harita.onluk.get(id) : null,
    },
  };
}

function isLocalRequest(req) {
  const address = String(req.socket?.remoteAddress || "");
  return address === "127.0.0.1" || address === "::1" || address.endsWith(":127.0.0.1");
}

function transferPending() {
  return Boolean(db && readTransferMarker(DATA) && dbx.countUsers(db) > 0);
}

let bulutYenileme = 0;
let girisYenilendi = "";

async function bulutuYokla() {
  if (shuttingDown) return;
  const simdi = Date.now();
  if (simdi - bulutYenileme < 30 * 1000) return;
  bulutYenileme = simdi;
  await Promise.all([
    lisansBelgesiYenile().catch(() => {}),
    bekleyenBasvuruyuGonder().catch(() => {}),
    yeniLisansiYenile().catch(() => {}),
  ]);
}

async function yeniLisansiYenile() {
  const klasor = lisansKlasoru();
  const yerel = yeniKayitOku(klasor);
  if (!yerel?.numara) return;
  const iz = buBilgisayarParmakIzi() || "";
  const gelen = await yeniLisansGetir(yerel.numara, { parmakIzi: iz });
  if (gelen.baska) {
    yeniKayitYaz(klasor, { ...yerel, v: 1, baska: true, cevrimdisi: false });
    return;
  }
  if (gelen.yok) {
    yeniKayitYaz(klasor, { ...yerel, v: 1, yok: true, cevrimdisi: false });
    return;
  }
  if (gelen.ulasilamadi || gelen.hata || !gelen.kayit) {
    yeniKayitYaz(klasor, { ...yerel, v: 1, cevrimdisi: true });
    return;
  }
  const uzak = gelen.kayit;
  yeniKayitYaz(klasor, {
    v: 1,
    numara: uzak.numara,
    firma: uzak.firma,
    tur: uzak.tur,
    baslangic: uzak.baslangic,
    bitis: uzak.bitis || "",
    durum: uzak.durum,
    dogrulama: new Date().toISOString(),
    parmak: iz || yerel.parmak || "",
    ozellikler: Array.isArray(uzak.ozellikler) ? uzak.ozellikler : [],
    cevrimdisi: false,
    yok: false,
  });
  await tcBaginiGuncelle(uzak.numara);
}

async function tcBaginiGuncelle(numara) {
  const yerel = tcYazi(dbx.getSetting(db, "sahip_tc"));
  if (!tcGecerli(yerel)) return;
  const gelen = await yeniTcDurumu(numara, yerel);
  if (!gelen || !tcGecerli(gelen.tc)) return;
  const onceki = new Set(tcListesi(dbx.getSetting(db, "sahip_tc_onceki")));
  for (const eski of tcListesi(gelen.oncekiTc)) onceki.add(eski);
  if (gelen.tc !== yerel) {
    onceki.add(yerel);
    yedekKlasorundeTcGuncelle(BACKUP_DIR, yerel, gelen.tc);
    dbx.setSetting(db, "sahip_tc", gelen.tc);
  }
  dbx.setSetting(db, "sahip_tc_onceki", [...onceki].join(","));
}

let girisYoklandi = 0;

async function girisKapisiniYokla() {
  const simdi = Date.now();
  if (simdi - girisYoklandi < 60 * 1000) return;
  girisYoklandi = simdi;
  const ozet = lisansOzeti();
  if (!ozet.kullanilabilir || !ozet.lisansNo) return;
  if (ozet.sistem === "yeni") {
    const gelen = await yeniGirisGetir(ozet.lisansNo);
    if (!gelen) return;
    const kullanici = String(gelen.kullanici || "").trim();
    const tuz = String(gelen.tuz || "");
    const ozetHash = String(gelen.ozet || "");
    if (kullanici.length < 3 || kullanici.length > 40) return;
    if (!/^[a-f0-9]{32}$/.test(tuz) || !/^[a-f0-9]{64}$/.test(ozetHash)) return;
    const sonuc = dbx.ownerGirisiniYenile(db, { username: kullanici, passwordHash: ozetHash, passwordSalt: tuz });
    if (!sonuc.tamam) return;
    await yeniGirisBirak(ozet.lisansNo);
    girisYenilendi = kullanici;
    return;
  }
  const gelen = await girisSifirlamasiniGetir(ozet.lisansNo);
  if (!gelen) return;
  const kullanici = String(gelen.kullanici || "").trim();
  const tuz = String(gelen.tuz || "");
  const ozetHash = String(gelen.ozet || "");
  if (kullanici.length < 3 || kullanici.length > 40) return;
  if (!/^[a-f0-9]{32}$/.test(tuz) || !/^[a-f0-9]{64}$/.test(ozetHash)) return;
  const sonuc = dbx.ownerGirisiniYenile(db, { username: kullanici, passwordHash: ozetHash, passwordSalt: tuz });
  if (!sonuc.tamam) return;
  await girisSifirlamasiniBirak(ozet.lisansNo);
  girisYenilendi = kullanici;
}

function kurulumYedekDosyasi() {
  return path.join(path.dirname(DATA), "kurulum-yedek.secildi");
}

function bosKurulumdaLisansTemizle() {
  if (dbx.countUsers(db) > 0) return;
  if (fs.existsSync(kurulumYedekDosyasi())) return;
  lisansDosyalariniTemizle(lisansKlasoru());
}

function bosKurulumDosyasi() {
  return path.join(path.dirname(DATA), "kurulum-bos.secildi");
}

function kurulumSecimAcikDosyasi() {
  return path.join(path.dirname(DATA), "kurulum-secim.acik");
}

function kurulumSecimKapisiKapat() {
  try { fs.rmSync(kurulumSecimAcikDosyasi(), { force: true }); } catch { /* kapı kapalıydı */ }
}

function kurulumDefteriBos() {
  const musteri = db.prepare("SELECT COUNT(*) AS n FROM customers").get();
  const hareket = db.prepare("SELECT COUNT(*) AS n FROM movements").get();
  return Number(musteri?.n || 0) === 0 && Number(hareket?.n || 0) === 0;
}

function kurulumYedekKayitlari() {
  const katalog = listBackupCatalog(BACKUP_DIR);
  const turler = {
    uninstall: "Kaldırma yedeği",
    update: "Kurulum yedeği",
    daily: "Günlük yedek",
    manual: "Elle alınan yedek",
    legacy: "Eski yedek",
    restore: "Geri yükleme kopyası",
  };
  return ["uninstall", "update", "daily", "manual", "legacy", "restore"].flatMap((category) =>
    (katalog[category] || []).map((dosya) => ({
      category,
      name: dosya.name,
      tur: turler[category] || category,
      tarih: String(dosya.date || "").split("-").reverse().join("."),
      saat: dosya.time || "",
    }))
  );
}

async function statusBody(req) {
  if (!shuttingDown) void bulutuYokla().catch(() => {});
  await girisKapisiniYokla().catch(() => {});
  const yenilenenGiris = girisYenilendi;
  girisYenilendi = "";
  let offer = readTransferMarker(DATA);
  if (offer && dbx.countUsers(db) === 0) {
    clearTransferMarker(DATA);
    offer = null;
  }
  const pending = Boolean(offer) && dbx.countUsers(db) > 0;
  const yerel = isLocalRequest(req);
  bosKurulumdaLisansTemizle();
  const lisans = lisansOzeti();
  const taze = dbx.countUsers(db) === 0 && !fs.existsSync(bosKurulumDosyasi());
  const yedekler = yerel && (pending || taze) ? kurulumYedekKayitlari() : [];
  const kurulumGeri = yerel
    && fs.existsSync(kurulumSecimAcikDosyasi())
    && !lisans.kullanilabilir
    && kurulumDefteriBos()
    && kurulumYedekKayitlari().length > 0;
  return {
    needsSetup: dbx.countUsers(db) === 0,
    transferChoice: pending,
    transferLocal: pending && yerel,
    kurulumSecimi: yerel && taze && yedekler.length > 0,
    kurulumYedekleri: yedekler,
    kurulumYedekten: yerel && fs.existsSync(kurulumYedekDosyasi()) && !lisans.kullanilabilir,
    kurulumGeri,
    machines: machineList().filter((item) => item.active).map((item) => item.name),
    terminalHak: yeniKayitOku(lisansKlasoru()) ? terminalHakkiOku(yeniKayitOku(lisansKlasoru())) : null,
    appVersion: APP_VERSION,
    schemaVersion: dbx.schemaVersion(db),
    lisans,
    girisYenilendi: yenilenenGiris,
  };
}

const routes = [
  ["GET", "/api/status", (req) => statusBody(req)],
  ["POST", "/api/lisans/bulut-hazirla", async (req) => {
    if (!isLocalRequest(req)) throw new HttpError(403, "Aktivasyon yalnız bu bilgisayardan yapılır.");
    const body = await readBody(req);
    firmaAyariniDoldur();
    const hazir = bulutIstegiHazirla(body.kod || body.numara || "", { firma: dbx.getSetting(db, "firma_adi") || "" });
    if (hazir.hata) throw new HttpError(400, hazir.hata);
    return { adres: hazir.adres, govde: hazir.govde };
  }],
  ["POST", "/api/lisans/prova-aktive", async (req) => {
    if (!isLocalRequest(req)) throw new HttpError(403, "Aktivasyon yalnız bu bilgisayardan yapılır.");
    const body = await readBody(req);
    const sonuc = await provaAktiveEt(body.kod || body.numara || "");
    if (!sonuc.tamam) throw new HttpError(400, sonuc.hata);
    try { fs.rmSync(kurulumYedekDosyasi(), { force: true }); } catch { /* yedek işareti yoktu */ }
    kurulumSecimKapisiKapat();
    return { ok: true, lisans: sonuc.ozet };
  }],
  ["POST", "/api/lisans/aktive", async (req) => {
    if (!isLocalRequest(req)) throw new HttpError(403, "Aktivasyon yalnız bu bilgisayardan yapılır.");
    const body = await readBody(req);
    const numara = body.kod || body.numara || "";
    const yazi = String(numara || "").trim().toUpperCase();
    if (yeniNumaraMi(yazi)) {
      firmaAyariniDoldur();
      const karar = await yeniAktivasyonDene(yazi, {
        firma: dbx.getSetting(db, "firma_adi") || "",
        tc: dbx.getSetting(db, "sahip_tc") || "",
        klasor: lisansKlasoru(),
        parmakIzi: buBilgisayarParmakIzi() || "",
      });
      if (karar.durum === "ret") throw new HttpError(400, karar.hata);
      if (karar.durum === "tamam") {
        await yeniIletisimGonder(yazi, dbx.getSetting(db, "sahip_tc") || "", {
          eposta: dbx.getSetting(db, "owner_email") || "",
          telefon: dbx.getSetting(db, "firma_telefon") || "",
          adres: dbx.getSetting(db, "firma_adres") || "",
        }).catch(() => false);
        try { fs.rmSync(kurulumYedekDosyasi(), { force: true }); } catch { /* yedek işareti yoktu */ }
        kurulumSecimKapisiKapat();
        return { ok: true, lisans: lisansOzeti() };
      }
    }
    if (body.yeniOnce) return { ok: false, eski: true };
    let sonuc;
    try {
      firmaAyariniDoldur();
      const pencere = body.bulutHata || body.bulutDurum != null;
      sonuc = await aktivasyonGetir(numara, {
        firma: dbx.getSetting(db, "firma_adi") || "",
        ...(pencere ? {
          bulutYanit: {
            durum: body.bulutDurum,
            metin: body.bulutMetin,
            hata: body.bulutHata,
            kod: body.bulutKod,
          },
        } : {}),
      });
    } catch (error) {
      if (error instanceof LisansKaldirildi || error instanceof LisansBaskaBilgisayar) {
        lisansDosyalariniTemizle(lisansKlasoru());
        throw new HttpError(400, error.message);
      }
      throw error;
    }
    if (!sonuc.tamam) throw new HttpError(400, sonuc.hata);
    try { fs.rmSync(kurulumYedekDosyasi(), { force: true }); } catch { /* yedek işareti yoktu */ }
    kurulumSecimKapisiKapat();
    return { ok: true, lisans: sonuc.ozet };
  }],
  ["POST", "/api/transfer-choice", async (req) => chooseTransfer(req)],
  ["POST", "/api/kurulum-veri", async (req) => chooseKurulumVeri(req)],
  ["GET", "/api/guncelleme", () => {
    const manifest = yayinManifesti(ROOT);
    if (!manifest) return { hazir: false, surum: APP_VERSION, sha256: "" };
    return { hazir: true, surum: manifest.surum, sha256: manifest.sha256, paket: "/api/guncelleme/paket" };
  }],
  ["GET", "/api/discover", (req) => {
    const nonce = new URL(req.url, "http://127.0.0.1").searchParams.get("n") || "";
    if (!/^[A-Za-z0-9]{8,40}$/.test(nonce)) throw new HttpError(400, "Keşif isteği geçersiz.");
    return {
      name: "Veresiye",
      id: serverIdentity(),
      port: PORT,
      version: APP_VERSION,
      host: os.hostname(),
      nonce,
    };
  }],
  ["POST", "/api/setup", async (req) => {
    if (dbx.countUsers(db) > 0) throw new HttpError(409, "Kurulum zaten yapılmış.");
    const body = await readBody(req);
    const displayName = cleanName(body.displayName);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    const actionPassword = String(body.actionPassword || "");
    const email = normalizeEmail(body.email);
    const mailPassword = String(body.mailPassword || body.smtpPass || "");
    if (username.length < 3) throw new HttpError(400, "Kullanıcı adı en az 3 karakter olmalı.");
    if (password.length < 4 || actionPassword.length < 4) throw new HttpError(400, "Şifreler en az 4 karakter olmalı.");
    if (password === actionPassword) throw new HttpError(400, "Giriş şifresi ile yetkili şifresi farklı olmalı.");
    // E-posta bilgileri isteğe bağlı; Ayarlar'dan sonra da girilebilir.
    if (email) {
      if (!isValidEmail(email)) throw new HttpError(400, "Geçerli bir yetkili e-posta adresi yazın.");
      if (!resolveSmtpTarget(email).host && mailer.mode !== "memory") {
        throw new HttpError(400, "Bu e-posta için posta sunucusu desteklenmiyor. Gmail, Outlook veya Yandex kullanın.");
      }
    } else if (mailPassword) {
      throw new HttpError(400, "E-posta gönderim şifresi için önce yetkili e-posta yazın.");
    }
    if (mailPassword && mailPassword.length < 4) {
      throw new HttpError(400, "E-posta gönderim şifresi en az 4 karakter olmalı.");
    }
    const tc = tcYazi(body.tc);
    if (Object.hasOwn(body, "tc") && !tcGecerli(tc)) throw new HttpError(400, "TC kimlik numarası geçersiz.");
    const firmaAdi = String(body.firmaAdi || "").replace(/\s+/g, " ").trim();
    const telefon = String(body.telefon || "").trim();
    const basvuruIstendi = Boolean(firmaAdi || telefon);
    if (basvuruIstendi) {
      if (firmaAdi.length < 2 || firmaAdi.length > 160) throw new HttpError(400, "Firma adı en az 2 karakter olmalı.");
      const rakam = telefon.replace(/\D/g, "");
      if (rakam.length < 10 || rakam.length > 15) throw new HttpError(400, "Geçerli bir cep telefonu yazın.");
      if (!email) throw new HttpError(400, "E-posta gerekli.");
    }
    const login = hashPassword(password);
    const action = hashPassword(actionPassword);
    const createdAt = nowIso();
    const userId = dbx.createUser(db, {
      username,
      displayName,
      passwordHash: login.hash,
      passwordSalt: login.salt,
      role: "owner",
      createdAt,
    });
    dbx.setSetting(db, "action_hash", action.hash);
    dbx.setSetting(db, "action_salt", action.salt);
    if (email) dbx.setSetting(db, "owner_email", email);
    if (mailPassword) dbx.setSetting(db, "smtp_pass", mailPassword);
    clearActionResetChallenge();
    const token = newToken();
    dbx.createSession(db, {
      token,
      userId,
      machine: "Ana makina",
      createdAt,
      expiresAt: new Date(Date.now() + SESSION_MS).toISOString(),
    });
    let basvuru = { gonderildi: false, bekliyor: false };
    if (firmaAdi) dbx.setSetting(db, "firma_adi", firmaAdi);
    const telefonKaydi = String(body.telefon || "").trim();
    const adresKaydi = String(body.adres || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (telefonKaydi) dbx.setSetting(db, "firma_telefon", telefonKaydi);
    if (adresKaydi) dbx.setSetting(db, "firma_adres", adresKaydi);
    if (tcGecerli(tc)) dbx.setSetting(db, "sahip_tc", tc);
    if (basvuruIstendi && !fs.existsSync(kurulumYedekDosyasi())) {
      basvuru = await basvuruGonder({ firma: firmaAdi, yetkili: displayName, eposta: email, telefon });
    }
    return {
      status: 200,
      headers: { "Set-Cookie": cookie(token) },
      body: { ok: true, basvuru },
    };
  }],
  ["POST", "/api/login", async (req) => {
    const body = await readBody(req);
    const machine = String(body.machine || "");
    const desk = machineList().find((item) => item.name === machine);
    if (!desk) throw new HttpError(400, "Bilgisayar seçin.");
    const user = dbx.findUserByUsername(db, String(body.username || "").trim());
    if (!user || !user.active || !verifyPassword(body.password, user.password_salt, user.password_hash)) {
      throw new HttpError(401, "Kullanıcı adı veya şifre hatalı.");
    }
    assertMachineAccess(user, machine);
    // Yetkili her bilgisayardan girebilir; terminal donanım bağı yalnız personel girişinde yazılır.
    if (!desk.ownerDesk && user.role !== "owner") await terminalParmaginiBagla(desk, body.terminalParmak);
    const token = newToken();
    dbx.createSession(db, {
      token,
      userId: user.id,
      machine,
      createdAt: nowIso(),
      expiresAt: new Date(Date.now() + SESSION_MS).toISOString(),
    });
    return { status: 200, headers: { "Set-Cookie": cookie(token) }, body: { ok: true } };
  }],
  ["POST", "/api/logout", (req, res) => {
    const token = cookieToken(req);
    if (token) dbx.deleteSession(db, token);
    return { status: 200, headers: { "Set-Cookie": clearCookie() }, body: { ok: true } };
  }],
  ["GET", "/api/me", (req) => {
    const session = sessionOf(req);
    if (!session) return { user: null };
    const desk = machineList().find((item) => item.name === session.machine);
    if (!desk || !desk.active) return { user: null };
    if (session.role !== "owner" && machineUsers()[session.machine] !== session.id) return { user: null };
    return {
      user: publicUser(session),
      tcGerekli: anaMakina(session) && !tcGecerli(dbx.getSetting(db, "sahip_tc")),
    };
  }],
  ["GET", "/api/home", (req) => {
    const session = requireUser(req);
    const [from, to] = dayBounds(istanbulToday(), istanbulToday());
    const due = dbx.dueReminders(db, istanbulToday());
    const catalog = listBackupCatalog(BACKUP_DIR);
    return {
      totals: dbx.totals(db, from, to),
      dueCount: due.length,
      pendingCount: session.role === "owner" ? dbx.countPending(db) : 0,
      geriyeSayisi: anaMakina(session) ? dbx.countGeriye(db) : 0,
      pasifSayisi: anaMakina(session) ? dbx.countPasifGorulmemis(db) : 0,
      aktarimSayisi: anaMakina(session) ? dbx.countAktarimUyari(db) : 0,
      aktifSayisi: anaMakina(session) ? dbx.countAktifUyari(db) : 0,
      reminderHidden: dbx.reminderHidden(db, session.id, istanbulToday()),
      backup: {
        lastSlot: dbx.getSetting(db, "last_backup_slot"),
        count: catalog.daily.length + catalog.legacy.filter((file) => file.kind === "legacy-daily").length,
        dir: BACKUP_DIR,
      },
      urls: lanUrls(),
    };
  }],
  ["GET", "/api/customers", (req) => {
    requireUser(req);
    const url = new URL(req.url, "http://local");
    const rows = dbx.searchCustomers(db, url.searchParams.get("q") || "");
    const [from, to] = puanAraligi(url);
    const harita = puanHaritalari(from, to);
    return {
      customers: rows.map((row) => ({
        ...customerOut(row),
        yildizKademe: harita.yildiz.has(row.id) ? harita.yildiz.get(row.id) : null,
        onlukPuan: harita.onluk.has(row.id) ? harita.onluk.get(row.id) : null,
      })),
      truncated: rows.length >= 200,
    };
  }],
  ["POST", "/api/customers", async (req) => {
    const session = requireUser(req);
    assertLisansYazma();
    const holdMs = Number(process.env.VERESIYE_WRITE_HOLD_MS || 0);
    if (holdMs > 0) await new Promise((resolve) => setTimeout(resolve, holdMs));
    const body = await readBody(req);
    const identity = customerIdentity(body);
    const name = identity.name;
    const phone = cleanPhone(body.phone);
    const note = patientNote(body.note).slice(0, 500);
    const address = cleanAddress(body.address);
    const tc = cleanTc(body.tc);
    const createdAt = nowIso();
    const id = dbx.withTransaction(db, () => {
      const customerId = dbx.insertCustomer(db, {
        name,
        givenName: identity.givenName,
        surname: identity.surname,
        phone,
        note,
        address,
        tc,
        createdAt,
        ...actor(session),
      });
      audit(session, {
        action: "hasta",
        entity: "customer",
        entityId: customerId,
        summary: `${name} kartı açıldı. Telefon ${formatPhone(phone)}.`,
      });
      return customerId;
    });
    broadcast();
    return customerOut(dbx.customerDetail(db, id));
  }],
  ["GET", "/api/customers/", (req) => {
    requireUser(req);
    const id = Number(req.params.id);
    const detail = dbx.customerDetail(db, id);
    if (!detail) throw new HttpError(404, "Hasta bulunamadı.");
    const url = new URL(req.url, "http://local");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const bounds = from || to ? dayBounds(from || "2000-01-01", to || istanbulToday()) : [null, null];
    const pendingIds = new Set(
      dbx.listRequests(db).filter((item) => item.customer_name).map((item) => item.movement_id)
    );
    const harita = puanHaritalari("2000-01-01", istanbulToday());
    return {
      customer: {
        ...customerOut(detail),
        yildizKademe: harita.yildiz.has(id) ? harita.yildiz.get(id) : null,
        onlukPuan: harita.onluk.has(id) ? harita.onluk.get(id) : null,
      },
      movements: dbx.listMovements(db, id, bounds[0], bounds[1]).map((row) => ({
        ...publicMovement(row),
        pending: pendingIds.has(row.id),
        fresh: within24Hours(row.created_at),
      })),
    };
  }],
  ["PATCH", "/api/customers/", async (req) => {
    const session = requireUser(req);
    const id = Number(req.params.id);
    const current = dbx.getCustomerRow(db, id);
    if (!current) throw new HttpError(404, "Hasta bulunamadı.");
    const body = await readBody(req);
    const fields = {};
    if (body.note != null) fields.note = patientNote(body.note).slice(0, 500);
    if (body.address != null) fields.address = cleanAddress(body.address);
    if (body.phone != null) fields.phone = cleanPhone(body.phone);
    if (body.tc != null) fields.tc = cleanTc(body.tc);
    if (body.name != null) {
      const name = cleanPersonName(body.name);
      if (name !== current.name) {
        if (session.role === "owner") checkActionPassword(body.actionPassword);
        else {
          reasonFrom(body);
          if (!within24Hours(current.created_at)) {
            throw new HttpError(400, "Bu kartın üzerinden 24 saat geçti. Ad düzeltmesi yetkili şifre ile yapılır.");
          }
        }
        fields.name = name;
      }
    }
    dbx.updateCustomer(db, id, fields);
    if (fields.name && fields.name !== current.name) {
      audit(session, {
        action: "duzelt",
        entity: "customer",
        entityId: id,
        reasonCode: session.role === "owner" ? "yetkili" : body.reasonCode,
        reasonNote: body.reasonNote || "",
        summary: `Hasta adı ${current.name} → ${fields.name}`,
      });
    }
    if (fields.phone && fields.phone !== current.phone) {
      audit(session, {
        action: "duzelt",
        entity: "customer",
        entityId: id,
        summary: `${current.name} telefonu ${formatPhone(current.phone)} → ${formatPhone(fields.phone)}`,
      });
    }
    if (fields.note != null && fields.note !== current.note) {
      audit(session, {
        action: "not",
        entity: "customer",
        entityId: id,
        summary: `${current.name} notu güncellendi: ${fields.note || "boş"}`,
      });
    }
    if (fields.address != null && fields.address !== (current.address || "")) {
      audit(session, {
        action: "duzelt",
        entity: "customer",
        entityId: id,
        summary: `${current.name} adresi güncellendi: ${fields.address || "boş"}`,
      });
    }
    broadcast();
    return customerOut(dbx.customerDetail(db, id));
  }],
  ["POST", "/api/customers/members", async (req) => {
    const session = requireUser(req);
    const customerId = Number(req.params.id);
    const customer = dbx.getCustomerRow(db, customerId);
    if (!customer) throw new HttpError(404, "Hasta bulunamadı.");
    const body = await readBody(req);
    const name = cleanPersonName(body.name);
    const relation = relationText(body.relation, body.relationNote);
    if (!relation || relation.length > 80) throw new HttpError(400, "Yakınlık seçin.");
    const exists = (dbx.customerDetail(db, customerId).family || []).some(
      (member) => fold(member.name) === fold(name)
    );
    if (exists) throw new HttpError(400, "Bu yakın kartta zaten var.");
    const id = dbx.addMember(db, { customerId, name, relation, tc: cleanTc(body.tc), createdAt: nowIso() });
    audit(session, {
      action: "yakin",
      entity: "customer",
      entityId: customerId,
      summary: `${customer.name} kartına ${relation}: ${name} eklendi.`,
    });
    broadcast();
    return { id, name, relation };
  }],
  ["GET", "/api/templates", (req) => {
    requireUser(req);
    return { templates: dbx.listTemplates(db) };
  }],
  ["POST", "/api/templates", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const label = String(body.label || "").replace(/\s+/g, " ").trim();
    if (label.length < 2 || label.length > 80) throw new HttpError(400, "Kalıp en az 2 karakter olmalı.");
    try {
      const id = dbx.addTemplate(db, label, nowIso());
      audit(session, {
        action: "kalip",
        entity: "template",
        entityId: id,
        summary: `Yeni veresiye kalıbı: ${label}`,
      });
      broadcast();
      return { id, label };
    } catch {
      throw new HttpError(400, "Bu kalıp zaten var.");
    }
  }],
  ["DELETE", "/api/templates/", (req) => {
    const session = requireUser(req);
    const id = Number(req.params.id);
    const template = dbx.listTemplates(db).find((item) => item.id === id);
    if (!template) throw new HttpError(404, "İçerik bulunamadı.");
    dbx.hideTemplate(db, id);
    audit(session, {
      action: "kalip",
      entity: "template",
      entityId: id,
      summary: `Veresiye içeriği listeden silindi: ${template.label}`,
    });
    broadcast();
    return { ok: true };
  }],
  ["POST", "/api/veresiye", async (req) => {
    const session = requireUser(req);
    assertLisansYazma();
    const body = await readBody(req);
    const customer = dbx.getCustomerRow(db, Number(body.customerId));
    if (!customer) throw new HttpError(404, "Hasta seçin.");
    // Telefon yeni kartlarda zorunlu; eski/aktarılan kayıtlarda veresiye engeli yok.
    const numbers = veresiyeNumbers(body);
    const content = contentFrom(body);
    const remindOn = remindOnFrom(body);
    const member = body.memberId ? memberOf(customer.id, body.memberId) : null;
    const key = requestKey(body.requestId);
    const createdAt = nowIso();
    const result = dbx.withTransaction(db, () => {
      if (key) {
        const prior = dbx.findRequestKey(db, key);
        if (prior) {
          if (Number(prior.user_id) !== Number(session.id)) throw new HttpError(409, "Bu istek kullanılamaz.");
          return { id: prior.movement_id, balance: dbx.customerBalance(db, prior.customer_id), replayed: true };
        }
      }
      const id = dbx.insertMovement(db, {
        customerId: customer.id,
        memberId: member ? member.id : null,
        memberName: member ? member.name : customer.name,
        type: "veresiye",
        content,
        icerikNotu: icerikNotuFrom(body),
        olayTarihi: olayTarihiFrom(body),
        amountKurus: numbers.amount,
        roundedKurus: numbers.rounded,
        roundingKurus: numbers.rounding,
        remindOn,
        createdAt,
        ...actor(session),
      });
      audit(session, {
        action: "veresiye",
        entity: "movement",
        entityId: id,
        summary: `${customer.name} · ${member ? member.name : customer.name} · ${content} · ${formatMoney(numbers.rounded)} TL`,
      });
      if (key) {
        dbx.saveRequestKey(db, {
          key,
          userId: session.id,
          customerId: customer.id,
          movementId: id,
          createdAt,
        });
      }
      return { id, balance: dbx.customerBalance(db, customer.id), replayed: false };
    });
    if (!result.replayed) broadcast();
    return { id: result.id, balance: result.balance };
  }],
  ["POST", "/api/tahsilat", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const customer = dbx.getCustomerRow(db, Number(body.customerId));
    if (!customer) throw new HttpError(404, "Hasta seçin.");
    const tahsilat = parseMoney(body.amount) || 0;
    const writeoff = parseMoney(body.writeoff) || 0;
    const writeoffType = body.writeoffType || "";
    const channel = ["nakit", "kredi", "eft", "iade"].includes(body.channel) ? body.channel : "nakit";
    const channelLabel = { nakit: "Nakit", kredi: "Kredi", eft: "EFT / Havale", iade: "İade" }[channel];
    if (tahsilat === 0 && writeoff === 0) throw new HttpError(400, "Tahsilat tutarını yazın.");
    if (writeoff > 0 && !["yuvarlama", "iskonto"].includes(writeoffType)) {
      throw new HttpError(400, "Yuvarlama veya iskonto seçin.");
    }
    if (writeoff === 0 && writeoffType) throw new HttpError(400, "Yuvarlama veya iskonto tutarını yazın.");
    const key = requestKey(body.requestId);
    const createdAt = nowIso();
    const tahsilatGunu = channel === "iade" ? istanbulToday() : olayTarihiFrom(body);
    const result = dbx.withTransaction(db, () => {
      if (key) {
        const prior = dbx.findRequestKey(db, key);
        if (prior) {
          if (Number(prior.user_id) !== Number(session.id)) throw new HttpError(409, "Bu istek kullanılamaz.");
          return { ids: [prior.movement_id], balance: dbx.customerBalance(db, prior.customer_id), replayed: true };
        }
      }
      const balance = dbx.customerBalance(db, customer.id);
      if (channel !== "iade" && tahsilat + writeoff > balance) throw new HttpError(400, "Tutar kalan borçtan büyük.");
      const ids = [];
      const remember = () => {
        if (key) {
          dbx.saveRequestKey(db, {
            key,
            userId: session.id,
            customerId: customer.id,
            movementId: ids[0],
            createdAt,
          });
        }
        if (tahsilat > 0) {
          audit(session, {
            action: channel === "iade" ? "iade" : "tahsilat",
            entity: "movement",
            entityId: ids[0],
            summary: `${customer.name} ${channel === "iade" ? "iade" : "tahsilat"} ${channelLabel} ${formatMoney(tahsilat)} TL`,
          });
        }
        if (writeoff > 0 && channel !== "iade") {
          audit(session, {
            action: writeoffType,
            entity: "movement",
            entityId: ids[ids.length - 1],
            summary: `${customer.name} ${writeoffType} ${formatMoney(writeoff)} TL`,
          });
        }
        return { ids, balance: dbx.customerBalance(db, customer.id), replayed: false };
      };
      if (channel === "iade") {
        if (tahsilat <= 0) throw new HttpError(400, "İade tutarını yazın.");
        ids.push(dbx.insertMovement(db, {
          customerId: customer.id,
          memberId: null,
          memberName: customer.name,
          type: "iade",
          content: "İade",
          amountKurus: tahsilat,
          roundedKurus: null,
          roundingKurus: null,
          remindOn: null,
          createdAt,
          ...actor(session),
        }));
        return remember();
      }
      if (tahsilat > 0) {
        ids.push(dbx.insertMovement(db, {
          customerId: customer.id,
          memberId: null,
          memberName: customer.name,
          type: "tahsilat",
          content: channelLabel,
          olayTarihi: tahsilatGunu,
          amountKurus: tahsilat,
          roundedKurus: null,
          roundingKurus: null,
          remindOn: null,
          createdAt,
          ...actor(session),
        }));
      }
      if (writeoff > 0) {
        ids.push(dbx.insertMovement(db, {
          customerId: customer.id,
          memberId: null,
          memberName: customer.name,
          type: writeoffType,
          content: writeoffType === "yuvarlama" ? "Yuvarlama" : "İskonto",
          amountKurus: writeoff,
          roundedKurus: null,
          roundingKurus: null,
          remindOn: null,
          createdAt,
          ...actor(session),
        }));
      }
      return remember();
    });
    if (!result.replayed) broadcast();
    return { ids: result.ids, balance: result.balance };
  }],
  ["POST", "/api/movements/change", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const movement = dbx.getMovement(db, Number(body.id));
    if (!movement) throw new HttpError(404, "Kayıt bulunamadı.");
    const action = body.action === "delete" ? "delete" : "edit";
    const result = dbx.withTransaction(db, () => mutateMovement(session, movement, action, body));
    broadcast();
    return result;
  }],
  ["GET", "/api/requests", (req) => {
    requireOwner(req);
    return {
      requests: dbx.listRequests(db).map((row) => ({
        id: row.id,
        movementId: row.movement_id,
        action: row.action,
        reasonCode: row.reason_code,
        reasonLabel: reasonLabel(row.reason_code),
        reasonNote: row.reason_note,
        requestedBy: row.requested_by_name,
        machine: row.machine,
        requestedAt: row.requested_at,
        customerName: row.customer_name,
        memberName: row.member_name,
        content: row.content,
        type: row.type,
        amountKurus: row.amount_kurus,
        roundedKurus: row.rounded_kurus,
        payload: row.payload ? JSON.parse(row.payload) : null,
      })),
    };
  }],
  ["POST", "/api/requests/resolve", async (req) => {
    const session = requireOwner(req);
    const body = await readBody(req);
    checkActionPassword(body.actionPassword);
    const approve = body.decision === "approve";
    const outcome = dbx.withTransaction(db, () => {
      const request = dbx.getRequest(db, Number(body.id));
      if (!request || request.status !== "pending") throw new HttpError(404, "Onay isteği bulunamadı.");
      const movement = dbx.getMovement(db, request.movement_id);
      if (!movement || movement.deleted_at) throw new HttpError(400, "Kayıt artık yok.");
      const stale = request.movement_version != null && Number(movement.version) !== Number(request.movement_version);
      if (stale && approve) {
        dbx.resolveRequest(db, request.id, "rejected", session.display_name, nowIso());
        audit(session, {
          action: "ret",
          entity: "request",
          entityId: request.id,
          reasonCode: request.reason_code,
          reasonNote: request.reason_note,
          summary: `${request.requested_by_name} · ${request.machine} · onay uygulanmadı · ${CONFLICT_MESSAGE}`,
        });
        return { conflict: true };
      }
      if (approve) {
        const reason = { code: request.reason_code, note: request.reason_note };
        const payload = request.payload ? JSON.parse(request.payload) : null;
        if (request.action === "delete") applyDelete(session, movement, reason);
        else applyEdit(session, movement, payload, reason);
      }
      dbx.resolveRequest(db, request.id, approve ? "approved" : "rejected", session.display_name, nowIso());
      audit(session, {
        action: approve ? "onay" : "ret",
        entity: "request",
        entityId: request.id,
        reasonCode: request.reason_code,
        reasonNote: request.reason_note,
        summary: `${request.requested_by_name} · ${request.machine} · ${request.action === "delete" ? "silme" : "düzeltme"} ${approve ? "onaylandı" : "reddedildi"} · ${describeMovement(movement)}`,
      });
      return { conflict: false };
    });
    broadcast();
    if (outcome.conflict) throw new HttpError(409, CONFLICT_MESSAGE);
    return { ok: true };
  }],
  ["GET", "/api/report", (req) => {
    const session = requireUser(req);
    const url = new URL(req.url, "http://local");
    const [from, to] = rangeFrom(url);
    const report = {
      totals: dbx.totals(db, from, to),
      customers: dbx.customersInRange(db, from, to).map((row) => ({
        ...row,
        phoneDisplay: formatPhone(row.phone),
      })),
      movements: dbx.listRangeMovements(db, from, to).map((row) => ({
        ...row,
        typeLabel: typeLabel(row.type),
      })),
    };
    if (session.role === "owner") {
      report.deleted = dbx.listAudit(db, from, to, ["sil"]).map(publicAudit);
      report.edited = dbx.listAudit(db, from, to, ["duzelt"]).map(publicAudit);
    }
    report.pasifler = dbx.listPasifOzet(db).map((row) => ({
      id: row.id,
      name: row.name,
      phoneDisplay: formatPhone(row.phone),
      sebep: row.pasif_sebep,
      not: row.pasif_not,
      at: row.pasif_at,
      byName: row.pasif_by_name,
      balance: row.balance,
    })).filter((row) => aralikta(takvimGunu(row.at), from, to));
    return report;
  }],
  ["GET", "/api/ledger", (req) => {
    const session = requireOwner(req);
    const url = new URL(req.url, "http://local");
    const [from, to] = rangeFrom(url);
    return {
      movements: dbx.listLedgerMovements(db, from, to).map((row) => ({
        ...row,
        typeLabel: typeLabel(row.type),
      })),
      geriye: anaMakina(session) ? dbx.listGeriye(db).map((row) => ({
        id: row.id,
        type: row.type,
        typeLabel: typeLabel(row.type),
        content: row.content,
        customerName: row.customer_name,
        olayTarihi: row.olay_tarihi,
        createdAt: row.created_at,
        createdBy: row.created_by_name,
        machine: row.machine,
        memberName: row.member_name || "",
        icerikNotu: row.icerik_notu || "",
        amountKurus: row.type === "veresiye" ? Number(row.rounded_kurus || 0) : Number(row.amount_kurus || 0),
      })) : [],
      pasifler: anaMakina(session) ? dbx.listPasifGorulmemis(db).map((row) => ({
        id: row.id,
        name: row.name,
        sebep: row.pasif_sebep,
        not: row.pasif_not,
        at: row.pasif_at,
        byName: row.pasif_by_name,
      })) : [],
      aktarimlar: anaMakina(session) ? dbx.listAktarimUyari(db).map((row) => ({
        id: row.id,
        at: row.at,
        userName: row.user_name,
        machine: row.machine,
        kaynakAd: row.kaynak_ad,
        hedefAd: row.hedef_ad,
        adet: row.adet,
        ozet: row.ozet,
      })) : [],
      aktifler: anaMakina(session) ? dbx.listAktifUyari(db).map((row) => ({
        id: row.id,
        at: row.at,
        userName: row.user_name,
        machine: row.machine,
        customerName: row.customer_name,
        ozet: row.ozet,
      })) : [],
      hatirlatmalar: anaMakina(session) ? hatirlatmaRaporu(from, to) : [],
    };
  }],
  ["GET", "/api/audit", (req) => {
    requireOwner(req);
    const url = new URL(req.url, "http://local");
    const [from, to] = rangeFrom(url);
    return { rows: dbx.listAudit(db, from, to).map(publicAudit) };
  }],
  ["GET", "/api/reminders", (req) => {
    const session = requireUser(req);
    const today = istanbulToday();
    return {
      hidden: dbx.reminderHidden(db, session.id, today),
      today,
      rows: dbx.dueReminders(db, today).map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        name: row.customer_name,
        phoneDisplay: formatPhone(row.phone),
        memberName: row.member_name,
        content: row.content,
        amountKurus: row.rounded_kurus,
        remindOn: row.remind_on,
        lateDays: daysBetween(row.remind_on, today),
      })),
    };
  }],
  ["POST", "/api/reminders/hide", (req) => {
    const session = requireUser(req);
    dbx.hideReminder(db, session.id, istanbulToday());
    return { ok: true };
  }],
  ["GET", "/api/task-reminders", (req) => {
    const session = requireUser(req);
    return {
      rows: dbx.listTaskReminders(db, session.id).map((row) => publicTask(row, dbx.taskHedefleri(db, row.id))),
    };
  }],
  ["GET", "/api/task-reminders/pending", (req) => {
    const session = requireUser(req);
    const now = istanbulMinuteStamp();
    const today = istanbulToday();
    const rows = dbx.listTaskReminders(db, session.id).map((row) => publicTask(row, dbx.taskHedefleri(db, row.id)));
    const ringing = dbx.dueTasksForMachine(db, session.machine, session.id, now).map((row) => publicTask(row, dbx.taskHedefleri(db, row.id)));
    return {
      today: rows.filter((row) => row.remindAt.startsWith(today)),
      ringing,
    };
  }],
  ["POST", "/api/task-reminders", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const note = taskNote(body.note);
    const remindAt = taskStamp(body);
    if (remindAt <= istanbulMinuteStamp()) throw new HttpError(400, "Hatırlatma ileri bir zaman olmalı.");
    const alarm = Boolean(body.alarm);
    const makineler = makineleriSec(body, alarm, session);
    const id = dbx.withTransaction(db, () => {
      const reminderId = dbx.insertTaskReminder(db, {
        userId: session.id,
        note,
        remindAt,
        alarm,
        now: nowIso(),
      });
      dbx.replaceTaskHedef(db, reminderId, makineler);
      return reminderId;
    });
    return { id };
  }],
  ["POST", "/api/task-reminders/update", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const current = dbx.getTaskReminder(db, Number(body.id), session.id);
    if (!current) throw new HttpError(404, "Hatırlatma bulunamadı.");
    const note = taskNote(body.note);
    const remindAt = taskStamp(body);
    const alarm = Boolean(body.alarm);
    const changed = remindAt !== current.remind_at || alarm !== Boolean(current.alarm);
    const makineler = makineleriSec(body, alarm, session);
    dbx.withTransaction(db, () => {
      dbx.updateTaskReminder(db, current.id, session.id, {
        note,
        remindAt,
        alarm,
        silencedAt: alarm && changed ? null : current.silenced_at,
        now: nowIso(),
      });
      dbx.replaceTaskHedef(db, current.id, makineler);
    });
    return { ok: true };
  }],
  ["POST", "/api/task-reminders/delete", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const current = dbx.getTaskReminder(db, Number(body.id), session.id);
    if (!current) throw new HttpError(404, "Hatırlatma bulunamadı.");
    dbx.logTaskOlay(db, {
      reminderId: current.id,
      machine: session.machine,
      userName: session.display_name || session.username || "",
      action: "sil",
      at: nowIso(),
      detail: current.note || "",
    });
    dbx.deleteTaskReminder(db, current.id, session.id);
    return { ok: true };
  }],
  ["POST", "/api/task-reminders/sessiz", (req) => {
    const session = requireUser(req);
    const rows = dbx.dueTasksForMachine(db, session.machine, session.id, istanbulMinuteStamp());
    hatirlatmaOlayi(session, rows, "sessiz");
    return { ok: true };
  }],
  ["POST", "/api/task-reminders/silence", (req) => {
    const session = requireUser(req);
    const rows = dbx.dueTasksForMachine(db, session.machine, session.id, istanbulMinuteStamp());
    dbx.touchDueOnMachine(db, rows.map((row) => row.id), { action: "sessiz", when: nowIso() });
    hatirlatmaOlayi(session, rows, "sessiz");
    return { ok: true };
  }],
  ["POST", "/api/task-reminders/snooze", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const dakika = Number(body.dakika);
    if (![5, 15, 30, 45].includes(dakika)) throw new HttpError(400, "Erteleme 5, 15, 30 veya 45 dakika olmalı.");
    const next = istanbulMinuteStamp(new Date(Date.now() + dakika * 60 * 1000));
    const rows = dbx.dueTasksForMachine(db, session.machine, session.id, istanbulMinuteStamp());
    dbx.touchDueOnMachine(db, rows.map((row) => row.id), { action: "ertele", when: nowIso(), next });
    hatirlatmaOlayi(session, rows, "ertele", next);
    return { ok: true, remindAt: next };
  }],
  ["POST", "/api/task-reminders/kapat", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const user = dbx.findUser(db, session.id);
    if (!user || !verifyPassword(String(body.password || ""), user.password_salt, user.password_hash)) {
      throw new HttpError(403, "Giriş şifresi hatalı.");
    }
    const rows = dbx.dueTasksForMachine(db, session.machine, session.id, istanbulMinuteStamp());
    dbx.touchDueOnMachine(db, rows.map((row) => row.id), { action: "kapat", when: nowIso() });
    hatirlatmaOlayi(session, rows, "kapat");
    return { ok: true };
  }],
  ["POST", "/api/customers/pasif", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const customer = dbx.getCustomerRow(db, Number(body.id));
    if (!customer) throw new HttpError(404, "Hasta bulunamadı.");
    const sebep = ["Vefat", "Adres değişikliği", "Diğer"].includes(body.sebep) ? body.sebep : "";
    if (!sebep) throw new HttpError(400, "Pasif gerekçesini seçin.");
    const not = String(body.not || "").replace(/\s+/g, " ").trim();
    if (sebep === "Diğer" && not.length < 2) throw new HttpError(400, "Diğer için kısa bir not yazın.");
    dbx.setPasif(db, customer.id, { sebep, not, at: nowIso(), byName: session.display_name || session.username || "" });
    audit(session, {
      action: "pasif",
      entity: "customer",
      entityId: customer.id,
      summary: `${customer.name} pasife alındı. ${sebep}${not ? ` · ${not}` : ""}`,
    });
    return { ok: true };
  }],
  ["POST", "/api/customers/aktif", async (req) => {
    const session = requireUser(req);
    if (!anaMakina(session)) throw new HttpError(403, "Kartı yalnız ana makina açar.");
    const body = await readBody(req);
    const customer = dbx.getCustomerRow(db, Number(body.id));
    if (!customer) throw new HttpError(404, "Hasta bulunamadı.");
    if (Number(customer.pasif) === 1) {
      const ozet = `${customer.name} kartı yeniden açıldı.`;
      dbx.setAktif(db, customer.id);
      dbx.addAktifUyari(db, {
        at: nowIso(),
        userName: session.display_name || "",
        machine: session.machine || "",
        customerId: customer.id,
        customerName: customer.name,
        ozet,
      });
      audit(session, { action: "aktif", entity: "customer", entityId: customer.id, summary: ozet });
    }
    return uyariSayilari();
  }],
  ["POST", "/api/pasif/goruldu", async (req) => {
    const session = requireUser(req);
    if (!anaMakina(session)) throw new HttpError(403, "Bu işaret yalnız ana makinada.");
    const body = await readBody(req);
    const ids = Array.isArray(body.ids) ? body.ids : [body.id];
    for (const id of ids) dbx.markPasifGoruldu(db, Number(id));
    return uyariSayilari();
  }],
  ["POST", "/api/customers/sil", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const customer = dbx.getCustomerRow(db, Number(body.id));
    if (!customer) throw new HttpError(404, "Hasta bulunamadı.");
    const adet = dbx.movementCount(db, customer.id);
    if (adet > 0 && !anaMakina(session)) {
      throw new HttpError(403, "Ekstresinde hareket olan kart terminalden silinemez.");
    }
    dbx.withTransaction(db, () => dbx.deleteCustomer(db, customer.id));
    audit(session, {
      action: "sil",
      entity: "customer",
      entityId: customer.id,
      summary: `${customer.name} kartı silindi.`,
    });
    broadcast();
    return { ok: true };
  }],
  ["POST", "/api/backups/sil", async (req) => {
    const session = requireUser(req);
    if (!anaMakina(session)) throw new HttpError(403, "Yedek silmek yalnız ana makinada.");
    const body = await readBody(req);
    const liste = Array.isArray(body.dosyalar) ? body.dosyalar : [];
    if (!liste.length) throw new HttpError(400, "Silinecek yedek seçin.");
    const silinen = [];
    for (const kayit of liste) {
      let file = "";
      try {
        file = assertRestoreSource(BACKUP_DIR, kayit.category, kayit.name);
      } catch (error) {
        throw new HttpError(400, error.message || "Yedek silinemedi.");
      }
      removeDatabaseSidecars(file);
      fs.rmSync(file, { force: true });
      silinen.push(path.basename(file));
    }
    logLine(`Yedek silindi: ${silinen.join(", ")}`);
    return { ok: true, silinen };
  }],
  ["POST", "/api/geriye/goruldu", async (req) => {
    const session = requireUser(req);
    if (!anaMakina(session)) throw new HttpError(403, "Bu işaret yalnız ana makinada.");
    const body = await readBody(req);
    const ids = Array.isArray(body.ids) ? body.ids : [body.id];
    for (const id of ids) dbx.markGeriye(db, Number(id));
    return uyariSayilari();
  }],
  ["GET", "/api/aktarim/", (req) => {
    const session = requireUser(req);
    if (!anaMakina(session)) throw new HttpError(403, "Bu liste yalnız ana makinada.");
    const detay = dbx.aktarimDetay(db, Number(req.params.id));
    if (!detay) throw new HttpError(404, "Aktarım bulunamadı.");
    return {
      id: detay.id,
      ozet: detay.ozet,
      kaynakAd: detay.kaynak_ad,
      hedefAd: detay.hedef_ad,
      adet: detay.adet,
      satirlar: detay.satirlar.map((row) => {
        if (row.yok) return { id: row.id, yok: true };
        const veresiye = row.type === "veresiye";
        return {
          id: row.id,
          type: row.type,
          typeLabel: typeLabel(row.type),
          content: row.content || "",
          icerikNotu: row.icerik_notu || "",
          memberName: row.member_name || "",
          olayTarihi: row.olay_tarihi || "",
          createdAt: row.created_at,
          amountKurus: veresiye ? Number(row.rounded_kurus || 0) : Number(row.amount_kurus || 0),
          customerName: row.customer_name || "",
          silindi: Boolean(row.deleted_at),
        };
      }),
    };
  }],
  ["POST", "/api/aktarim/goruldu", async (req) => {
    const session = requireUser(req);
    if (!anaMakina(session)) throw new HttpError(403, "Bu işaret yalnız ana makinada.");
    const body = await readBody(req);
    const ids = Array.isArray(body.ids) ? body.ids : [body.id];
    for (const id of ids) dbx.markAktarimGoruldu(db, Number(id));
    return uyariSayilari();
  }],
  ["POST", "/api/aktif/goruldu", async (req) => {
    const session = requireUser(req);
    if (!anaMakina(session)) throw new HttpError(403, "Bu işaret yalnız ana makinada.");
    const body = await readBody(req);
    const ids = Array.isArray(body.ids) ? body.ids : [body.id];
    for (const id of ids) dbx.markAktifGoruldu(db, Number(id));
    return uyariSayilari();
  }],
  ["POST", "/api/customers/member-sil", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const member = dbx.findMember(db, Number(body.id));
    if (!member) throw new HttpError(404, "Yakın bulunamadı.");
    dbx.deleteMember(db, member.id);
    audit(session, {
      action: "sil",
      entity: "family",
      entityId: member.id,
      summary: `${member.name} yakın listesinden silindi. Eski satırlardaki ad duruyor.`,
    });
    return { ok: true };
  }],
  ["POST", "/api/customers/member-tc", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const member = dbx.findMember(db, Number(body.id));
    if (!member) throw new HttpError(404, "Yakın bulunamadı.");
    const tc = cleanTc(body.tc);
    dbx.setMemberTc(db, member.id, tc);
    audit(session, {
      action: "duzelt",
      entity: "family",
      entityId: member.id,
      summary: `${member.name} yakınının TC bilgisi güncellendi.`,
    });
    return { ok: true, tc };
  }],
  ["POST", "/api/customers/aktar", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const kaynakId = Number(body.kaynakId);
    const hedefId = Number(body.hedefId);
    if (!kaynakId || !hedefId || kaynakId === hedefId) throw new HttpError(400, "Kaynak ve hedef kart farklı olmalı.");
    const kaynak = dbx.getCustomerRow(db, kaynakId);
    const hedef = dbx.getCustomerRow(db, hedefId);
    if (!kaynak || !hedef) throw new HttpError(404, "Hasta bulunamadı.");
    const ids = Array.isArray(body.ids) ? body.ids : [];
    const sonuc = dbx.withTransaction(db, () => dbx.aktarHareketler(db, kaynakId, hedefId, ids));
    if (!sonuc.adet) throw new HttpError(400, "Aktarılacak kayıt yok.");
    const ozet = `${sonuc.adet} kayıt ${kaynak.name} kartından ${hedef.name} kartına aktarıldı.`;
    audit(session, { action: "aktar", entity: "customer", entityId: hedef.id, summary: ozet });
    dbx.addAktarimUyari(db, {
      at: nowIso(),
      userName: session.display_name || "",
      machine: session.machine || "",
      kaynakId,
      kaynakAd: kaynak.name,
      hedefId,
      hedefAd: hedef.name,
      adet: sonuc.adet,
      ozet,
      hareketIds: sonuc.ids.join(","),
    });
    broadcast();
    return { ok: true, adet: sonuc.adet, ozet };
  }],
  ["POST", "/api/password", async (req) => {
    const session = requireUser(req);
    const body = await readBody(req);
    const user = dbx.findUser(db, session.id);
    const current = String(body.currentPassword || "");
    const next = String(body.newPassword || "");
    if (!user || !verifyPassword(current, user.password_salt, user.password_hash)) {
      throw new HttpError(403, "Mevcut şifre hatalı.");
    }
    if (next.length < 4) throw new HttpError(400, "Yeni şifre en az 4 karakter olmalı.");
    if (verifyPassword(next, user.password_salt, user.password_hash)) {
      throw new HttpError(400, "Yeni şifre eskisiyle aynı olamaz.");
    }
    if (session.role === "owner") {
      const hash = dbx.getSetting(db, "action_hash");
      const salt = dbx.getSetting(db, "action_salt");
      if (hash && verifyPassword(next, salt, hash)) {
        throw new HttpError(400, "Giriş şifresi ile yetkili şifresi farklı olmalı.");
      }
    }
    const login = hashPassword(next);
    dbx.setUserPassword(db, user.id, login.hash, login.salt);
    audit(session, {
      action: "kullanici",
      entity: "user",
      entityId: user.id,
      summary: `${user.display_name} giriş şifresini değiştirdi.`,
    });
    return { ok: true };
  }],
  ["POST", "/api/giris-kalici", async (req) => {
    const session = requireOwner(req);
    if (!anaMakina(session)) throw new HttpError(403, "Kalıcı giriş yalnız ana makinada belirlenir.");
    const body = await readBody(req);
    const user = dbx.findUser(db, session.id);
    if (!user || !verifyPassword(body.currentPassword, user.password_salt, user.password_hash)) {
      throw new HttpError(403, "Mevcut şifre hatalı.");
    }
    const next = String(body.newPassword || "");
    if (next.length < 4) throw new HttpError(400, "Yeni şifre en az 4 karakter olmalı.");
    const login = hashPassword(next);
    const sonuc = dbx.ownerKaliciGiris(db, user.id, {
      username: body.username,
      passwordHash: login.hash,
      passwordSalt: login.salt,
    });
    if (!sonuc.tamam) throw new HttpError(400, sonuc.neden);
    return { ok: true, username: String(body.username || "").trim() };
  }],
  ["POST", "/api/owner-email", async (req) => {
    const session = requireOwner(req);
    if (session.machine !== ownerDeskName()) throw new HttpError(403, "Bu işlem ana makinadan yapılır.");
    const body = await readBody(req);
    checkActionPassword(body.actionPassword);
    const email = normalizeEmail(body.email);
    if (!isValidEmail(email)) throw new HttpError(400, "Geçerli bir yetkili e-posta adresi yazın.");
    if (!resolveSmtpTarget(email).host && mailer.mode !== "memory") {
      throw new HttpError(400, "Bu e-posta için posta sunucusu desteklenmiyor. Gmail, Outlook veya Yandex kullanın.");
    }
    dbx.setSetting(db, "owner_email", email);
    clearActionResetChallenge();
    audit(session, {
      action: "kullanici",
      entity: "settings",
      entityId: 0,
      summary: `Yetkili e-posta güncellendi: ${email}`,
    });
    return { ok: true, email };
  }],
  ["POST", "/api/mail-password", async (req) => {
    const session = requireOwner(req);
    if (session.machine !== ownerDeskName()) throw new HttpError(403, "Bu işlem ana makinadan yapılır.");
    const body = await readBody(req);
    checkActionPassword(body.actionPassword);
    const mailPassword = String(body.mailPassword || body.smtpPass || "");
    if (mailPassword.length < 4) throw new HttpError(400, "E-posta gönderim şifresi en az 4 karakter olmalı.");
    requireOwnerEmail();
    dbx.setSetting(db, "smtp_pass", mailPassword);
    audit(session, {
      action: "kullanici",
      entity: "settings",
      entityId: 0,
      summary: "E-posta gönderim şifresi güncellendi.",
    });
    return { ok: true };
  }],
  ["POST", "/api/action-password/request", async (req) => {
    const session = requireOwner(req);
    if (session.machine !== ownerDeskName()) throw new HttpError(403, "Bu işlem ana makinadan yapılır.");
    const email = requireOwnerEmail();
    const pass = smtpPass();
    if (pass.length < 4) throw new HttpError(400, "Önce e-posta gönderim şifresini kaydedin.");
    const code = createMailCode();
    const salt = newToken().slice(0, 32);
    dbx.setSetting(db, "action_reset_salt", salt);
    dbx.setSetting(db, "action_reset_hash", hashMailCode(code, salt));
    dbx.setSetting(db, "action_reset_expires", mailCodeExpiry());
    try {
      await mailer.send({
        to: email,
        from: email,
        user: email,
        pass,
        subject: "Veresiye yetkili şifre kodu",
        text: [
          "Veresiye yetkili şifre değişikliği için doğrulama kodunuz:",
          "",
          code,
          "",
          "Kod 10 dakika geçerlidir. Bu isteği siz yapmadıysanız bu iletiyi yok sayın.",
        ].join("\n"),
      });
    } catch (error) {
      clearActionResetChallenge();
      throw new HttpError(502, `Doğrulama kodu gönderilemedi: ${error.message || error}`);
    }
    audit(session, {
      action: "kullanici",
      entity: "settings",
      entityId: 0,
      summary: `Yetkili şifre doğrulama kodu gönderildi: ${email}`,
    });
    return { ok: true, email, expiresInSec: 600 };
  }],
  ["POST", "/api/action-password/confirm", async (req) => {
    const session = requireOwner(req);
    if (session.machine !== ownerDeskName()) throw new HttpError(403, "Bu işlem ana makinadan yapılır.");
    const body = await readBody(req);
    const code = String(body.code || "").trim();
    const next = String(body.newActionPassword || body.actionPassword || "");
    if (!/^\d{6}$/.test(code)) throw new HttpError(400, "E-postadaki 6 haneli kodu yazın.");
    if (next.length < 4) throw new HttpError(400, "Yeni yetkili şifre en az 4 karakter olmalı.");
    const expires = dbx.getSetting(db, "action_reset_expires");
    const salt = dbx.getSetting(db, "action_reset_salt");
    const hash = dbx.getSetting(db, "action_reset_hash");
    if (!expires || !salt || !hash) throw new HttpError(400, "Önce e-posta ile doğrulama kodu isteyin.");
    if (Date.parse(expires) <= Date.now()) {
      clearActionResetChallenge();
      throw new HttpError(400, "Doğrulama kodunun süresi doldu. Yeni kod isteyin.");
    }
    if (!mailCodeMatches(code, salt, hash)) throw new HttpError(403, "Doğrulama kodu hatalı.");
    const owner = dbx.findUser(db, session.id);
    if (owner && verifyPassword(next, owner.password_salt, owner.password_hash)) {
      throw new HttpError(400, "Giriş şifresi ile yetkili şifresi farklı olmalı.");
    }
    const currentHash = dbx.getSetting(db, "action_hash");
    const currentSalt = dbx.getSetting(db, "action_salt");
    if (currentHash && verifyPassword(next, currentSalt, currentHash)) {
      throw new HttpError(400, "Yeni yetkili şifre eskisiyle aynı olamaz.");
    }
    const action = hashPassword(next);
    dbx.setSetting(db, "action_hash", action.hash);
    dbx.setSetting(db, "action_salt", action.salt);
    clearActionResetChallenge();
    audit(session, {
      action: "kullanici",
      entity: "settings",
      entityId: 0,
      summary: "Yetkili şifre e-posta doğrulaması ile değiştirildi.",
    });
    return { ok: true };
  }],
  ["GET", "/api/settings", (req) => {
    const session = requireUser(req);
    const hatirlatmalar = hatirlatmaKartlari(dbx.listHatirlatmaYazismalari(db).filter((row) => {
      if (Number(row.user_id) === Number(session.id)) return true;
      return dbx.taskHedefleri(db, row.id).includes(session.machine);
    }));
    if (!anaMakina(session)) return { hatirlatmalar };
    const catalog = listBackupCatalog(BACKUP_DIR);
    const keep = readBackupKeep({ get: (key) => dbx.getSetting(db, key) });
    const email = ownerEmail();
    return {
      urls: lanUrls(),
      dataFile: DATA,
      backupDir: BACKUP_DIR,
      backupMirrorDir: BACKUP_MIRROR,
      lastSlot: dbx.getSetting(db, "last_backup_slot"),
      backupKeep: keep,
      restoreReady: true,
      durableWrites: true,
      ownerEmail: session.role === "owner" ? email : "",
      mailConfigured: session.role === "owner" ? smtpPass().length >= 4 : false,
      actionResetPending: session.role === "owner" ? actionResetPending() : false,
      backupCatalog: session.role === "owner" ? catalog : { daily: [], manual: [], update: [], restore: [], safety: [], legacy: [] },
      users: session.role === "owner" ? dbx.listUsers(db) : [],
      machines: session.role === "owner" ? machineUsers() : {},
      desks: machineList().map(({ name, active, ownerDesk }) => ({ name, active, ownerDesk })),
      terminalHak: yeniKayitOku(lisansKlasoru()) ? terminalHakkiOku(yeniKayitOku(lisansKlasoru())) : null,
      hatirlatmalar,
      sahipTc: tcGecerli(dbx.getSetting(db, "sahip_tc")) ? dbx.getSetting(db, "sahip_tc") : "",
      lisans: lisansOzeti(),
    };
  }],
  ["POST", "/api/sahip-tc", async (req) => {
    const session = requireOwner(req);
    if (!anaMakina(session)) throw new HttpError(403, "TC yalnız ana makinada kaydedilir.");
    const body = await readBody(req);
    const tc = tcYazi(body.tc);
    if (!tcGecerli(tc)) throw new HttpError(400, "TC kimlik numarası geçersiz.");
    const eski = tcYazi(dbx.getSetting(db, "sahip_tc"));
    if (eski && eski !== tc) {
      const onceki = new Set(tcListesi(dbx.getSetting(db, "sahip_tc_onceki")));
      onceki.add(eski);
      dbx.setSetting(db, "sahip_tc_onceki", [...onceki].join(","));
      yedekKlasorundeTcGuncelle(BACKUP_DIR, eski, tc);
    }
    dbx.setSetting(db, "sahip_tc", tc);
    return { ok: true };
  }],
  ["POST", "/api/lisans-yeni", async (req) => {
    const session = requireOwner(req);
    if (!anaMakina(session)) throw new HttpError(403, "Lisans numarası yalnız ana makinada kaydedilir.");
    const body = await readBody(req);
    const numara = String(body.numara || "").trim().toUpperCase();
    firmaAyariniDoldur();
    const karar = await yeniAktivasyonDene(numara, {
      firma: dbx.getSetting(db, "firma_adi") || "",
      tc: dbx.getSetting(db, "sahip_tc") || "",
      klasor: lisansKlasoru(),
      parmakIzi: buBilgisayarParmakIzi() || "",
    });
    if (karar.durum !== "tamam") throw new HttpError(400, karar.hata || "Bu lisans numarası bulunamadı.");
    terminalParmaklariniTemizle();
    await yeniIletisimGonder(numara, dbx.getSetting(db, "sahip_tc") || "", {
      eposta: dbx.getSetting(db, "owner_email") || "",
      telefon: dbx.getSetting(db, "firma_telefon") || "",
      adres: dbx.getSetting(db, "firma_adres") || "",
    }).catch(() => false);
    return { ok: true, lisans: lisansOzeti() };
  }],
  ["POST", "/api/machines", async (req) => {
    const session = requireOwner(req);
    if (session.machine !== ownerDeskName()) throw new HttpError(403, "Bu işlem ana makinadan yapılır.");
    const body = await readBody(req);
    checkActionPassword(body.actionPassword);
    if (body.op === "add") {
      const name = cleanMachineName(body.name);
      const list = machineList();
      if (list.some((item) => sameMachineName(item.name, name))) throw new HttpError(400, "Bu bilgisayar adı var.");
      terminalKotasiKontrol(list.filter((item) => !item.ownerDesk).length + 1);
      list.push({ name, active: true, ownerDesk: false, parmak: "" });
      saveMachineList(list);
      audit(session, {
        action: "kullanici",
        entity: "settings",
        entityId: 0,
        summary: `Bilgisayar eklendi: ${name}`,
      });
      return { ok: true };
    }
    if (body.op === "active") {
      const list = machineList();
      const item = list.find((desk) => desk.name === String(body.name || ""));
      if (!item) throw new HttpError(404, "Bilgisayar bulunamadı.");
      const active = Boolean(body.active);
      if (item.ownerDesk && !active) throw new HttpError(400, "Ana makina kapatılamaz.");
      item.active = active;
      if (!active && !item.ownerDesk) item.parmak = "";
      saveMachineList(list);
      audit(session, {
        action: "kullanici",
        entity: "settings",
        entityId: 0,
        summary: `${item.name} ${active ? "açıldı" : "kapatıldı"}.`,
      });
      return { ok: true };
    }
    const staff = new Set(dbx.listUsers(db).filter((user) => user.role === "staff" && user.active).map((user) => user.id));
    const desks = machineList().filter((item) => !item.ownerDesk);
    const next = {};
    const seen = new Set();
    for (const machine of desks) {
      const id = Number(body.machines?.[machine.name] || 0);
      if (!id) {
        next[machine.name] = null;
        continue;
      }
      if (!staff.has(id)) throw new HttpError(400, "Açık bir personel seçin.");
      if (seen.has(id)) throw new HttpError(400, "Bir kullanıcı yalnız bir bilgisayara yazılır.");
      seen.add(id);
      next[machine.name] = id;
    }
    dbx.setSetting(db, "machine_users", JSON.stringify(next));
    for (const rename of Array.isArray(body.renames) ? body.renames : []) {
      const from = String(rename.from || "");
      const to = cleanMachineName(rename.to);
      if (!from || from === to) continue;
      const list = machineList();
      const item = list.find((desk) => desk.name === from);
      if (!item) throw new HttpError(404, "Bilgisayar bulunamadı.");
      if (list.some((desk) => sameMachineName(desk.name, to))) throw new HttpError(400, "Bu bilgisayar adı var.");
      item.name = to;
      saveMachineList(list);
      if (Object.prototype.hasOwnProperty.call(next, from)) {
        next[to] = next[from];
        delete next[from];
        dbx.setSetting(db, "machine_users", JSON.stringify(next));
      }
      dbx.renameMachineUsage(db, from, to);
    }
    for (const ham of Array.isArray(body.ekler) ? body.ekler : []) {
      const ad = cleanMachineName(ham);
      const list = machineList();
      if (list.some((item) => sameMachineName(item.name, ad))) throw new HttpError(400, "Bu bilgisayar adı var.");
      terminalKotasiKontrol(list.filter((item) => !item.ownerDesk).length + 1);
      list.push({ name: ad, active: true, ownerDesk: false, parmak: "" });
      saveMachineList(list);
    }
    const names = Object.entries(next).map(([machine, id]) => {
      const user = id ? dbx.findUser(db, id) : null;
      return `${machine}: ${user ? user.display_name : "tanımsız"}`;
    }).join(", ");
    audit(session, {
      action: "kullanici",
      entity: "settings",
      entityId: 0,
      summary: `Bilgisayar kullanıcıları güncellendi. ${names}.`,
    });
    return { ok: true };
  }],
  ["POST", "/api/staff", async (req) => {
    const session = requireOwner(req);
    const body = await readBody(req);
    checkActionPassword(body.actionPassword);
    const displayName = cleanName(body.displayName);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    if (username.length < 3) throw new HttpError(400, "Kullanıcı adı en az 3 karakter olmalı.");
    if (password.length < 4) throw new HttpError(400, "Personel şifresi en az 4 karakter olmalı.");
    if (dbx.findUserByUsername(db, username)) throw new HttpError(400, "Bu kullanıcı adı kullanılıyor.");
    const login = hashPassword(password);
    const id = dbx.createUser(db, {
      username,
      displayName,
      passwordHash: login.hash,
      passwordSalt: login.salt,
      role: "staff",
      createdAt: nowIso(),
    });
    audit(session, {
      action: "kullanici",
      entity: "user",
      entityId: id,
      summary: `Personel eklendi: ${displayName}`,
    });
    return { id };
  }],
  ["POST", "/api/staff/password", async (req) => {
    const session = requireOwner(req);
    if (session.machine !== ownerDeskName()) throw new HttpError(403, "Şifre sıfırlama ana makinadan yapılır.");
    const body = await readBody(req);
    checkActionPassword(body.actionPassword);
    const user = dbx.findUser(db, Number(body.id));
    if (!user || user.role !== "staff") throw new HttpError(400, "Personel seçin.");
    const password = String(body.password || "");
    if (password.length < 4) throw new HttpError(400, "Yeni şifre en az 4 karakter olmalı.");
    const login = hashPassword(password);
    dbx.setUserPassword(db, user.id, login.hash, login.salt);
    audit(session, {
      action: "kullanici",
      entity: "user",
      entityId: user.id,
      summary: `${user.display_name} şifresi sıfırlandı.`,
    });
    return { ok: true };
  }],
  ["POST", "/api/staff/active", async (req) => {
    const session = requireOwner(req);
    const body = await readBody(req);
    checkActionPassword(body.actionPassword);
    const user = dbx.findUser(db, Number(body.id));
    if (!user || user.role === "owner") throw new HttpError(400, "Bu kullanıcı kapatılamaz.");
    dbx.setUserActive(db, user.id, body.active !== false && body.active !== 0);
    audit(session, {
      action: "kullanici",
      entity: "user",
      entityId: user.id,
      summary: `${user.display_name} ${body.active === false ? "pasif yapıldı" : "yeniden açıldı"}.`,
    });
    return { ok: true };
  }],
  ["POST", "/api/staff/delete", async (req) => {
    const session = requireOwner(req);
    if (session.machine !== ownerDeskName()) throw new HttpError(403, "Personel silme ana makinadan yapılır.");
    const body = await readBody(req);
    checkActionPassword(body.actionPassword);
    const id = Number(body.id);
    const sonuc = dbx.deleteStaffUser(db, id);
    if (!sonuc.tamam) throw new HttpError(400, sonuc.neden || "Personel silinemedi.");
    const map = assignmentMap();
    let degisti = false;
    for (const [ad, deger] of Object.entries(map)) {
      if (Number(deger) === id) {
        map[ad] = null;
        degisti = true;
      }
    }
    if (degisti) dbx.setSetting(db, "machine_users", JSON.stringify(map));
    audit(session, {
      action: "kullanici",
      entity: "user",
      entityId: id,
      summary: `Personel silindi: ${sonuc.ad}`,
    });
    return { ok: true };
  }],
  ["POST", "/api/backup", async (req) => {
    const session = requireOwner(req);
    if (shuttingDown) throw new HttpError(503, "Sunucu kapanıyor.");
    if (maintenance) throw new HttpError(503, "Geri yükleme sürüyor. Yeni kayıt alınmıyor.");
    if (backupBusy) throw new HttpError(409, "Yedek şu an alınıyor.");
    backupBusy = true;
    let name;
    backupTask = (async () => {
      try {
        ensureBackupFolders(BACKUP_DIR);
        const target = manualBackupName(BACKUP_DIR, new Date(), dbx.getSetting(db, "firma_adi") || "");
        name = target.name;
        await copyDatabaseFile(DATA, target.file);
        rotateManual(BACKUP_DIR, ensureBackupKeep(settings()).manualCount);
        mirrorBackup(target.file);
        audit(session, {
          action: "yedek",
          entity: "backup",
          entityId: 0,
          summary: `Elle yedek alındı: ${name}`,
        });
        return name;
      } finally {
        backupBusy = false;
      }
    })();
    try {
      await backupTask;
    } catch (error) {
      console.error("Yedek alınamadı:", error.message);
      if (LOG_DIR) appendLog(LOG_DIR, `Yedek alınamadı: ${error.message}`);
      throw new HttpError(503, "Yedek alınamadı.");
    }
    return { name };
  }],
  ["POST", "/api/restore", async (req) => runRestore(req)],
  ["POST", "/api/yedek-kopyala", async (req) => yedekKopyala(req)],
];

function restoreWaitMs() {
  const value = Number(process.env.VERESIYE_RESTORE_WAIT_MS || 15000);
  return Number.isFinite(value) && value > 0 ? value : 15000;
}

async function waitForWrites() {
  const deadline = Date.now() + restoreWaitMs();
  while (activeApi > 1) {
    if (Date.now() > deadline) {
      throw new HttpError(503, "Devam eden işlem bitmedi. Geri yükleme iptal edildi. Mevcut veriler duruyor.");
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function waitForBackupIdle() {
  if (!backupBusy) return;
  const deadline = Date.now() + restoreWaitMs();
  await Promise.race([
    backupTask.catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now()))),
  ]);
  if (backupBusy) throw new HttpError(503, "Yedek bitmedi. Geri yükleme iptal edildi. Mevcut veriler duruyor.");
}

function reopenLive() {
  db = dbx.openDatabase(DATA, { backupDir: BACKUP_DIR });
  const check = db.prepare("PRAGMA integrity_check").get();
  if (check.integrity_check !== "ok") throw new Error("Veritabanı bütünlük kontrolünden geçmedi.");
}

function restoreFailureText(error) {
  if (error?.code === "SCHEMA_TOO_NEW") return `${error.message} Mevcut veriler duruyor.`;
  if (error?.code === "BACKUP_INVALID") return "Seçilen yedek bütünlük kontrolünden geçmedi. Mevcut veriler duruyor.";
  if (error?.usedSafety) return "Geri yükleme tamamlanamadı. Güvenlik kopyası yeniden açıldı.";
  if (error?.recovered) return "Geri yükleme tamamlanamadı. Eski veritabanı yeniden açıldı.";
  return "Geri yükleme yapılmadı. Mevcut veriler duruyor.";
}

async function kurulumBosVeriyeDon() {
  if (maintenance || shuttingDown) throw new HttpError(503, "İşlem sürüyor. Kayıtlar yerinde duruyor.");
  maintenance = true;
  let parked = "";
  let closed = false;
  try {
    await waitForWrites();
    await waitForBackupIdle();
    const point = dbx.checkpointDatabase(db);
    if (Number(point?.busy ?? 0) > 0) throw new HttpError(503, "Veritabanı meşgul. Kayıtlar yerinde duruyor.");
    const closing = db;
    db = null;
    closed = true;
    closing.close();
    removeDatabaseSidecars(DATA);
    parked = parkDatabaseFile(DATA);
    reopenLive();
    closed = false;
    logLine(`Kurulum boş veriye döndü. Açılan yedek duruyor: ${parked}`);
  } catch (error) {
    if (closed || !db) {
      if (!fs.existsSync(DATA) && parked && fs.existsSync(parked)) {
        try { fs.renameSync(parked, DATA); } catch { /* önceki dosya duruyor */ }
      }
      try {
        reopenLive();
        closed = false;
      } catch (reopenError) {
        logLine(`Veritabanı açılamadı: ${reopenError.message}`);
        throw new HttpError(503, "Veritabanı kullanıma açılmadı. Seçilen yedek dosyası duruyor.");
      }
    }
    if (error?.status) throw error;
    logLine(error.message);
    throw new HttpError(503, "Boş veri açılmadı. Seçilen yedek dosyası duruyor.");
  } finally {
    if (db) maintenance = false;
  }
}

async function kurulumSecimineDon() {
  if (!fs.existsSync(kurulumSecimAcikDosyasi())) throw new HttpError(409, "Seçim ekranına dönüş kapalı.");
  if (lisansOzeti().kullanilabilir) throw new HttpError(409, "Lisans açılmış. Seçim ekranına dönülmez.");
  if (!kurulumDefteriBos()) throw new HttpError(409, "Kayıtlar duruyor. Seçim ekranına dönülmez.");
  if (dbx.countUsers(db) > 0) await kurulumBosVeriyeDon();
  try { fs.rmSync(bosKurulumDosyasi(), { force: true }); } catch { /* boş işareti yoktu */ }
  try { fs.rmSync(kurulumYedekDosyasi(), { force: true }); } catch { /* yedek işareti yoktu */ }
  kurulumSecimKapisiKapat();
  logLine("Kurulum ilk seçim ekranına döndü.");
  return { ok: true };
}

async function chooseKurulumVeri(req) {
  if (!isLocalRequest(req)) throw new HttpError(403, "Bu seçim yalnız ana makinadan yapılır.");
  const body = await readBody(req);
  if (body.secim === "geri") return kurulumSecimineDon();
  if (body.secim === "bos") {
    if (dbx.countUsers(db) > 0) {
      if (!fs.existsSync(kurulumYedekDosyasi())) throw new HttpError(409, "Kayıtlar duruyor. Boş açılış yalnız yeni kurulumda yapılır.");
      if (lisansOzeti().kullanilabilir) throw new HttpError(409, "Lisans açılmış. Boş veri bu ekrandan seçilmez.");
      await kurulumBosVeriyeDon();
    }
    fs.mkdirSync(path.dirname(bosKurulumDosyasi()), { recursive: true });
    fs.writeFileSync(bosKurulumDosyasi(), "bos\n", "utf8");
    fs.writeFileSync(kurulumSecimAcikDosyasi(), "acik\n", "utf8");
    try { fs.rmSync(kurulumYedekDosyasi(), { force: true }); } catch { /* yedek işareti yoktu */ }
    lisansDosyalariniTemizle(lisansKlasoru());
    logLine("Kurulum boş veriyle açılacak.");
    return { ok: true, needsSetup: true };
  }
  if (body.secim !== "yedek") throw new HttpError(400, "Kurulum seçimi gerekli.");
  let sourceFile = "";
  try {
    sourceFile = assertRestoreSource(BACKUP_DIR, body.category, body.name);
  } catch (error) {
    throw new HttpError(400, error.message || "Yedek dosyası seçilemedi.");
  }
  if (maintenance || shuttingDown) throw new HttpError(503, "İşlem sürüyor. Kayıtlar yerinde duruyor.");
  maintenance = true;
  let closed = false;
  try {
    await waitForWrites();
    await waitForBackupIdle();
    const point = dbx.checkpointDatabase(db);
    if (Number(point?.busy ?? 0) > 0) throw new HttpError(503, "Veritabanı meşgul. Kayıtlar yerinde duruyor.");
    const closing = db;
    db = null;
    closed = true;
    closing.close();
    removeDatabaseSidecars(DATA);
    const result = restoreFromClosedFile({
      dataFile: DATA,
      backupDir: BACKUP_DIR,
      sourceFile,
      openDatabase: dbx.openDatabase,
      schemaVersion: SCHEMA_VERSION,
    });
    db = result.db;
    closed = false;
    clearTransferMarker(DATA);
    fs.mkdirSync(path.dirname(kurulumYedekDosyasi()), { recursive: true });
    fs.writeFileSync(kurulumYedekDosyasi(), "yedek\n", "utf8");
    kurulumSecimKapisiKapat();
    logLine(`Kurulum yedeği açıldı: ${body.name}`);
    return { ok: true, needsSetup: dbx.countUsers(db) === 0 };
  } catch (error) {
    if (closed || !db) {
      try {
        reopenLive();
        closed = false;
      } catch (reopenError) {
        logLine(`Veritabanı açılamadı: ${reopenError.message}`);
        throw new HttpError(503, "Veritabanı kullanıma açılmadı. Yedek dosyası duruyor.");
      }
    }
    if (error?.status) throw error;
    logLine(error.message);
    throw new HttpError(400, error.message || "Yedek açılamadı. Mevcut kayıtlar duruyor.");
  } finally {
    if (db) maintenance = false;
  }
}

async function chooseTransfer(req) {
  if (!isLocalRequest(req)) throw new HttpError(403, "Bu seçim yalnız ana makinadan yapılır.");
  const marker = readTransferMarker(DATA);
  if (!marker || !db || dbx.countUsers(db) === 0) throw new HttpError(409, "Aktarım sorusu beklenmiyor.");
  const body = await readBody(req);
  if (body.accept === true) {
    clearTransferMarker(DATA);
    logLine("Önceki veresiye kayıtları bu sürüme aktarıldı.");
    return { ok: true, needsSetup: false };
  }
  if (body.accept !== false) throw new HttpError(400, "Aktarım seçimi gerekli.");
  if (maintenance || shuttingDown) throw new HttpError(503, "İşlem sürüyor. Kayıtlar yerinde duruyor.");
  maintenance = true;
  let parked = "";
  let closed = false;
  try {
    await waitForWrites();
    await waitForBackupIdle();
    const point = dbx.checkpointDatabase(db);
    if (Number(point?.busy ?? 0) > 0) throw new HttpError(503, "Veritabanı meşgul. Kayıtlar yerinde duruyor.");
    const closing = db;
    db = null;
    closed = true;
    closing.close();
    removeDatabaseSidecars(DATA);
    parked = parkDatabaseFile(DATA);
    reopenLive();
    closed = false;
    clearTransferMarker(DATA);
    logLine(`Program boş açıldı. Önceki veritabanı duruyor: ${parked}`);
    return { ok: true, needsSetup: true };
  } catch (error) {
    if (closed || !db) {
      if (!fs.existsSync(DATA) && parked && fs.existsSync(parked)) {
        try { fs.renameSync(parked, DATA); } catch { /* önceki dosya duruyor */ }
      }
      try {
        reopenLive();
        closed = false;
      } catch (reopenError) {
        logLine(`Veritabanı açılamadı: ${reopenError.message}`);
        throw new HttpError(503, "Veritabanı kullanıma açılmadı. Önceki kayıtlar yedekte duruyor.");
      }
    }
    if (error?.status) throw error;
    logLine(error.message);
    throw new HttpError(503, "Boş kurulum yapılmadı. Önceki kayıtlar duruyor.");
  } finally {
    if (db) maintenance = false;
  }
}

function snapshotOwnerAuth(session) {
  const user = dbx.findUser(db, session.id);
  if (!user || user.role !== "owner" || !user.active) return null;
  return {
    username: user.username,
    passwordHash: user.password_hash,
    passwordSalt: user.password_salt,
    actionHash: dbx.getSetting(db, "action_hash") || "",
    actionSalt: dbx.getSetting(db, "action_salt") || "",
    ownerEmail: dbx.getSetting(db, "owner_email") || "",
    smtpPass: dbx.getSetting(db, "smtp_pass") || "",
    machine: session.machine || ownerDeskName(),
  };
}

function applyOwnerAuth(snapshot) {
  if (!snapshot) return null;
  let user = dbx.findUserByUsername(db, snapshot.username);
  if (!user || user.role !== "owner" || !user.active) {
    const owners = dbx.listUsers(db).filter((row) => row.role === "owner" && row.active);
    user = owners.length === 1 ? dbx.findUser(db, owners[0].id) : null;
  }
  if (!user || user.role !== "owner" || !user.active) return null;
  dbx.setUserPassword(db, user.id, snapshot.passwordHash, snapshot.passwordSalt);
  if (snapshot.actionHash && snapshot.actionSalt) {
    dbx.setSetting(db, "action_hash", snapshot.actionHash);
    dbx.setSetting(db, "action_salt", snapshot.actionSalt);
  }
  if (snapshot.ownerEmail) dbx.setSetting(db, "owner_email", snapshot.ownerEmail);
  if (snapshot.smtpPass) dbx.setSetting(db, "smtp_pass", snapshot.smtpPass);
  return user;
}

function continueOwnerSession(user, machine) {
  if (!user) return "";
  const token = newToken();
  dbx.createSession(db, {
    token,
    userId: user.id,
    machine: machine || ownerDeskName(),
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + SESSION_MS).toISOString(),
  });
  return token;
}

async function runRestore(req) {
  const session = requireOwner(req);
  const body = await readBody(req);
  checkActionPassword(body.actionPassword);
  let sourceFile = "";
  try {
    sourceFile = assertRestoreSource(BACKUP_DIR, body.category, body.name);
  } catch (error) {
    throw new HttpError(400, error.message || "Yedek dosyası seçilemedi.");
  }
  return geriYukleKaynaktan(session, sourceFile, String(body.name || ""));
}

async function yedekKopyala(req) {
  const session = requireOwner(req);
  if (!anaMakina(session)) throw new HttpError(403, "Yedek kopyası yalnız ana makinada alınır.");
  const body = await readBody(req);
  let sourceFile = "";
  let hedef = "";
  try {
    sourceFile = assertRestoreSource(BACKUP_DIR, body.category, body.name);
    hedef = yedekKopyaYolu(sourceFile, body.klasor);
  } catch (error) {
    throw new HttpError(400, error.message || "Yedek kopyalanamadı.");
  }
  if (path.resolve(hedef).toLowerCase() === path.resolve(DATA).toLowerCase()) {
    throw new HttpError(400, "Canlı defterin üzerine kopyalanmaz.");
  }
  fs.copyFileSync(sourceFile, hedef);
  return { ok: true, file: hedef, message: `Yedek kopyalandı: ${hedef}` };
}

async function geriYukleKaynaktan(session, sourceFile, gorunenAd) {
  if (maintenance) throw new HttpError(503, "Geri yükleme sürüyor. Yeni kayıt alınmıyor.");
  maintenance = true;
  let closed = false;
  let usable = false;
  const authSnapshot = snapshotOwnerAuth(session);
  try {
    await waitForWrites();
    await waitForBackupIdle();
    const point = dbx.checkpointDatabase(db);
    if (Number(point?.busy ?? 0) > 0) {
      throw new HttpError(503, "Veritabanı meşgul. Geri yükleme iptal edildi. Mevcut veriler duruyor.");
    }
    const closing = db;
    db = null;
    closed = true;
    closing.close();
    removeDatabaseSidecars(DATA);
    const result = restoreFromClosedFile({
      dataFile: DATA,
      backupDir: BACKUP_DIR,
      sourceFile,
      openDatabase: dbx.openDatabase,
      schemaVersion: SCHEMA_VERSION,
      failAfterSwap: process.env.VERESIYE_RESTORE_FAIL === "swap",
    });
    db = result.db;
    closed = false;
    usable = true;
    const owner = applyOwnerAuth(authSnapshot);
    const token = continueOwnerSession(owner, authSnapshot?.machine || session.machine);
    const picked = listBackupCatalog(BACKUP_DIR);
    const ad = String(gorunenAd || path.basename(sourceFile));
    const chosen = [...picked.daily, ...picked.manual, ...picked.update, ...picked.legacy, ...picked.restore, ...picked.uninstall]
      .find((file) => file.name === ad);
    try {
      audit(owner ? { ...session, id: owner.id, username: owner.username, display_name: owner.display_name } : session, {
        action: "yedek",
        entity: "backup",
        entityId: 0,
        summary: `Yedek geri yüklendi: ${ad}`,
      });
    } catch { /* geri yüklenen kayıt denetimi yazılamadı */ }
    broadcast();
    const when = chosen ? `${chosen.date} ${chosen.time}` : ad;
    logLine(`Geri yükleme tamamlandı: ${ad}`);
    const message = `Geri yükleme tamamlandı. ${when} yedeği açıldı. Giriş ve yetkili şifreleriniz aynı kaldı.`;
    if (token) {
      return {
        status: 200,
        headers: { "Set-Cookie": cookie(token) },
        body: { ok: true, name: ad, date: chosen?.date || "", time: chosen?.time || "", message },
      };
    }
    return { ok: true, name: ad, date: chosen?.date || "", time: chosen?.time || "", message };
  } catch (error) {
    if (error?.maintenance) {
      usable = false;
      logLine(error.message);
      throw new HttpError(503, "Geri yükleme tamamlanamadı. Veritabanı kullanıma açılmadı.");
    }
    if (error?.db) {
      db = error.db;
      closed = false;
      usable = true;
    } else if (closed || !db) {
      try {
        reopenLive();
        closed = false;
        usable = true;
      } catch (reopenError) {
        usable = false;
        logLine(`Geri yükleme veritabanını açamadı: ${reopenError.message}`);
        throw new HttpError(503, "Geri yükleme tamamlanamadı. Veritabanı kullanıma açılmadı.");
      }
    } else {
      usable = true;
    }
    const message = error?.status ? error.message : restoreFailureText(error);
    logLine(message);
    throw new HttpError(error?.status || 503, message);
  } finally {
    if (usable) maintenance = false;
  }
}

function cookie(token) {
  return `veresiye=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}`;
}

function clearCookie() {
  return "veresiye=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0";
}

function publicMovement(row) {
  return {
    id: row.id,
    type: row.type,
    typeLabel: typeLabel(row.type),
    content: row.content,
    memberName: row.member_name,
    amountKurus: row.amount_kurus,
    roundedKurus: row.rounded_kurus,
    roundingKurus: row.rounding_kurus,
    remindOn: row.remind_on,
    createdAt: row.created_at,
    olayTarihi: row.olay_tarihi || "",
    icerikNotu: row.icerik_notu || "",
    createdBy: row.created_by_name,
    machine: row.machine,
    version: Number(row.version || 1),
  };
}

function publicAudit(row) {
  return {
    id: row.id,
    at: row.at,
    userName: row.user_name,
    machine: row.machine,
    action: row.action,
    reasonLabel: row.reason_code === "yetkili" ? "Yetkili şifre" : reasonLabel(row.reason_code),
    reasonNote: row.reason_note,
    summary: row.summary,
    geriye: Number(row.geriye) === 1,
  };
}

function matchRoute(method, url) {
  const pathOnly = url.pathname;
  for (const [routeMethod, routePath, handler] of routes) {
    if (routeMethod !== method) continue;
    if (routePath === pathOnly) return { handler, params: {} };
    if (routePath.endsWith("/") && pathOnly.startsWith(routePath)) {
      const rest = pathOnly.slice(routePath.length);
      if (/^\d+$/.test(rest)) return { handler, params: { id: rest } };
    }
  }
  const member = pathOnly.match(/^\/api\/customers\/(\d+)\/members$/);
  if (method === "POST" && member) {
    const found = routes.find((route) => route[1] === "/api/customers/members");
    return { handler: found[2], params: { id: member[1] } };
  }
  const analiz = pathOnly.match(/^\/api\/customers\/(\d+)\/analiz$/);
  if (method === "GET" && analiz) return { handler: analizView, params: { id: analiz[1] } };
  const statement = pathOnly.match(/^\/api\/customers\/(\d+)\/statement$/);
  if (method === "GET" && statement) return { handler: statementView, params: { id: statement[1] } };
  const customer = pathOnly.match(/^\/api\/customers\/(\d+)$/);
  if (customer && (method === "GET" || method === "PATCH")) {
    const found = routes.find((route) => route[0] === method && route[1] === "/api/customers/");
    return { handler: found[2], params: { id: customer[1] } };
  }
  const template = pathOnly.match(/^\/api\/templates\/(\d+)$/);
  if (method === "DELETE" && template) {
    const found = routes.find((route) => route[1] === "/api/templates/");
    return { handler: found[2], params: { id: template[1] } };
  }
  return null;
}

function yedekDosyasiniYaz(req, res, url) {
  const session = requireOwner(req);
  if (!anaMakina(session)) throw new HttpError(403, "Yedek dosyası yalnız ana makinadan alınır.");
  let file = "";
  try {
    file = assertRestoreSource(BACKUP_DIR, url.searchParams.get("category"), url.searchParams.get("name"));
  } catch (error) {
    throw new HttpError(400, error.message || "Yedek dosyası seçilemedi.");
  }
  const ad = path.basename(file).replace(/["\r\n]/g, "");
  res.writeHead(200, {
    "content-type": "application/octet-stream",
    "content-length": fs.statSync(file).size,
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(ad)}`,
    "cache-control": "no-store",
  });
  fs.createReadStream(file).pipe(res);
}

async function restoreDosyasiniAl(req, res) {
  const session = requireOwner(req);
  if (!anaMakina(session)) throw new HttpError(403, "Yedek yalnız ana makinada açılır.");
  let sifre = "";
  try { sifre = decodeURIComponent(String(req.headers["x-veresiye-yetkili"] || "")); } catch { sifre = ""; }
  checkActionPassword(sifre);
  const limit = 250 * 1024 * 1024;
  const govde = await new Promise((resolve, reject) => {
    const parcalar = [];
    let boyut = 0;
    req.on("data", (chunk) => {
      boyut += chunk.length;
      if (boyut > limit) {
        reject(new HttpError(413, "Yedek dosyası çok büyük."));
        req.destroy();
        return;
      }
      parcalar.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(parcalar)));
    req.on("error", reject);
  });
  if (!govde.length) throw new HttpError(400, "Yedek dosyası seçilmedi.");
  const gecici = path.join(os.tmpdir(), `veresiye-secilen-${crypto.randomBytes(8).toString("hex")}.db`);
  fs.writeFileSync(gecici, govde);
  try {
    const sonuc = await geriYukleKaynaktan(session, gecici, "seçilen dosya");
    if (sonuc && sonuc.headers && sonuc.body) send(res, sonuc.status || 200, sonuc.body, sonuc.headers);
    else send(res, 200, sonuc);
  } finally {
    fs.rmSync(gecici, { force: true });
  }
}

function guncellemePaketiniYaz(req, res) {
  if (!yerelAgIstegi(req.socket?.remoteAddress)) {
    send(res, 403, { error: "Güncelleme paketi yalnız yerel ağdan alınır." });
    return;
  }
  const manifest = yayinManifesti(ROOT);
  const file = yayinPaketi(ROOT, manifest);
  if (!manifest || !file) {
    send(res, 404, { error: "Güncelleme paketi hazır değil." });
    return;
  }
  res.writeHead(200, {
    "content-type": "application/zip",
    "content-length": fs.statSync(file).size,
    "cache-control": "no-store",
  });
  fs.createReadStream(file).pipe(res);
}

async function handleApi(req, res) {
  if (maintenance) {
    send(res, 503, { error: "Geri yükleme sürüyor. Yeni kayıt alınmıyor." });
    return;
  }
  const url = new URL(req.url, "http://local");
  if (req.method === "GET" && url.pathname === "/api/guncelleme/paket") {
    guncellemePaketiniYaz(req, res);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/yedek-dosya") {
    yedekDosyasiniYaz(req, res, url);
    return;
  }
  if (kilitVar() && req.method !== "GET" && req.method !== "HEAD") {
    send(res, 503, { error: "Güncelleme sürüyor. Yeni kayıt alınmıyor." });
    return;
  }
  activeApi += 1;
  try {
    if (transferPending()) {
      const allowed = (req.method === "GET" && (url.pathname === "/api/status" || url.pathname === "/api/guncelleme"))
        || (req.method === "POST" && (url.pathname === "/api/transfer-choice" || url.pathname === "/api/kurulum-veri" || url.pathname === "/api/logout"));
      if (!allowed) {
        send(res, 409, { error: "Önce kayıt aktarımı seçilmeli." });
        return;
      }
    }
    if (req.method === "POST" && url.pathname === "/api/restore-dosya") {
      await restoreDosyasiniAl(req, res);
      return;
    }
    const match = matchRoute(req.method, url);
    if (!match) {
      send(res, 404, { error: "Bulunamadı." });
      return;
    }
    req.params = match.params;
    const result = await match.handler(req, res);
    if (result && result.headers && result.body) send(res, result.status || 200, result.body, result.headers);
    else if (result !== undefined) send(res, 200, result);
  } finally {
    activeApi -= 1;
  }
}

function serveStatic(req, res) {
  const url = new URL(req.url, "http://local");
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const file = path.normalize(path.join(PUBLIC, requested));
  if (!file.startsWith(PUBLIC)) {
    res.writeHead(403);
    res.end();
    return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end("Bulunamadı");
    return;
  }
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".wav": "audio/wav",
  };
  res.writeHead(200, {
    "Content-Type": types[path.extname(file)] || "application/octet-stream",
    "Cache-Control": "no-cache",
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.url.startsWith("/api/events") && req.method === "GET") {
      const session = sessionOf(req);
      if (!session) {
        res.writeHead(401);
        res.end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write("data: hello\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (req.url.startsWith("/api/")) {
      await handleApi(req, res);
      return;
    }
    serveStatic(req, res);
  } catch (error) {
    const status = error.status || 500;
    if (status === 500) {
      console.error(error);
      if (LOG_DIR) appendLog(LOG_DIR, error.stack || error.message);
    }
    if (!res.headersSent) send(res, status, { error: status === 500 ? "Beklenmeyen bir hata oldu." : error.message });
  }
});

let pingTimer;
let backupTimer;
let checkpointTimer;

function noteMissedBackup() {
  try {
    if (isBackupTime()) return;
    const day = istanbulToday();
    if (settings().get("last_backup_slot") === day) return;
    settings().set("backup_missed_day", day);
  } catch (error) {
    logLine(`Eksik yedek notu yazılamadı: ${error.message}`);
  }
}

async function shutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  noteMissedBackup();
  try {
    try { announcer?.close(); } catch { /* keşif kapandı */ }
    announcer = null;
    logLine(`Kapanıyor: ${reason}`);
    clearInterval(pingTimer);
    clearInterval(backupTimer);
    clearInterval(checkpointTimer);
    await Promise.race([
      new Promise((resolve) => server.close(resolve)),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    await shutdownDatabase({
      isBackupRunning: () => backupBusy,
      backupDone: backupTask,
      timeoutMs: 20000,
      log: logLine,
      checkpoint() {
        const row = dbx.checkpointDatabase(db);
        logLine(`Kontrol noktası: ${JSON.stringify(row)}`);
      },
      closeDb() {
        db.close();
      },
      releaseLock() {
        releaseInstanceLock();
      },
    });
    logLine("Veritabanı kapatıldı.");
    process.exit(0);
  } catch (error) {
    console.error(error);
    if (LOG_DIR) appendLog(LOG_DIR, error.stack || error.message);
    try { releaseInstanceLock(); } catch { /* kilit zaten kapandı */ }
    process.exit(1);
  }
}

pingTimer = setInterval(() => {
  for (const client of clients) client.write(": ping\n\n");
}, 25000);
backupTimer = setInterval(runBackup, 20000);
checkpointTimer = setInterval(runPeriodicCheckpoint, CHECKPOINT_MS);
runBackup();

if (startedDirectly) {
  let pending = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("error", () => {});
  process.stdin.on("data", (chunk) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() || "";
    if (lines.some((line) => line.trim() === "kapat")) shutdown("kapat");
  });
  process.on("SIGINT", () => shutdown("sinyal"));
  process.on("SIGTERM", () => shutdown("sinyal"));
  process.on("SIGBREAK", () => shutdown("sinyal"));
  server.on("error", (error) => {
    console.error(error.message);
    process.exit(1);
  });
  server.listen(PORT, "0.0.0.0", () => {
    bekleyenKaldirmayiGonder().catch(() => {});
    logLine("Veresiye hazır.");
    logLine(`Sürüm: ${APP_VERSION}`);
    const guncellemeSonucu = sonucOku();
    if (guncellemeSonucu) logLine(`Güncelleme sonucu: ${guncellemeSonucu.durum || ""} ${guncellemeSonucu.surum || ""}`.trim());
    kilitSil();
    if (guncellemeAcik({ kok: ROOT })) {
      const gunluk = LOG_DIR || path.join(programDataRoot(), "Loglar");
      const gecikmeler = [400, 8000, 20000, 45000, 90000];
      const guncellemeyiDene = (deneme) => {
        setTimeout(() => {
          anaMakineyiKontrolEt({
            mevcut: APP_VERSION,
            kok: ROOT,
            veriDosyasi: DATA,
            yedekKlasoru: BACKUP_DIR,
            gunluk,
            port: PORT,
            hizmet: true,
            aktifIslem: () => activeApi,
            log: (message) => {
              logLine(`Güncelleme: ${message}`);
              guncellemeGunlugu(gunluk, message);
            },
          }).then((sonuc) => {
            const tekrar = ["zaman-asimi", "cevrimdisi", "erisim-hatasi", "bekle"].includes(sonuc?.durum);
            if (tekrar && deneme + 1 < gecikmeler.length) guncellemeyiDene(deneme + 1);
          }).catch((error) => {
            logLine(`Güncelleme: ${error.message}`);
            if (deneme + 1 < gecikmeler.length) guncellemeyiDene(deneme + 1);
          });
        }, gecikmeler[deneme]);
      };
      guncellemeyiDene(0);
    }
    try {
      const ozet = lisansOzeti();
      logLine(`Lisans klasörü: ${ozet.klasor}`);
      logLine(ozet.uyari ? `Lisans: ${ozet.uyari}` : "Lisans zorunlu değil.");
    } catch (error) {
      logLine(`Lisans okunamadı: ${error.message}`);
    }
    announcer = startAnnouncer({
      httpPort: PORT,
      discoverPort: DISCOVER_PORT,
      identity: serverIdentity,
      version: APP_VERSION,
      host: os.hostname(),
    });
    announcer.ready
      .then(() => logLine(`Keşif: UDP ${DISCOVER_PORT}`))
      .catch((error) => logLine(`Keşif açılamadı: ${error.message}`));
    logLine(`Veritabanı: ${DATA}`);
    logLine(`Yedek klasörü: ${BACKUP_DIR}`);
    if (LOG_DIR) logLine(`Günlük klasörü: ${LOG_DIR}`);
    logLine(`Bu bilgisayar: http://127.0.0.1:${PORT}`);
    for (const url of lanUrls()) logLine(`Diğer bilgisayarlar: ${url}`);
    logLine("Program açıkken yedek her akşam 18.15, son 30 kopya saklanır.");
  });
}

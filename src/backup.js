import fs from "node:fs";
import { tcGecerli, tcListesi, tcYazi } from "./tc.js";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { backupSlotDay, daysBetween, isBackupTime, istanbulParts, istanbulToday } from "../public/format.js";
import { removeDatabaseSidecars, uninstallBackupDir } from "./paths.js";
import { SCHEMA_VERSION } from "./version.js";

const DAILY_NAME = /^veresiye-gunluk-(\d{4}-\d{2}-\d{2})-(\d{6})(?:-(\d{2}))?(?:--(.+))?\.db$/;
const MANUAL_NAME = /^veresiye-elle-(\d{4}-\d{2}-\d{2})-(\d{6})(?:-(\d{2}))?(?:--(.+))?\.db$/;
const LEGACY_DAILY = /^veresiye-(\d{4}-\d{2}-\d{2})\.db$/;
const LEGACY_MANUAL = /^veresiye-(\d{4}-\d{2}-\d{2})-(\d{4})-elle\.db$/;
const UPDATE_NAME = /^veresiye-(?:guncelleme|sema)-.+\.db$/;
const RESTORE_NAME = /^veresiye-geri-yukleme-.+\.db$/;
const UNINSTALL_NAME = /^veresiye-kaldirma-(\d{4}-\d{2}-\d{2})-(\d{6})(?:-(\d{2}))?(?:--(.+))?\.db$/;
const ESKI_ZAMAN = /^(?:veresiye-gunluk|veresiye-elle|veresiye-kaldirma)-(\d{4}-\d{2}-\d{2})-(\d{6})(?:-(\d{2}))?(?:--(.+))?\.db$/;
const RESTORE_CATEGORIES = new Set(["daily", "manual", "update", "legacy", "restore", "uninstall"]);

function okunurAd(yol) {
  const guvenli = yol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^.+_\\d{2}\\.\\d{2}\\.\\d{4}_\\d{2}\\.\\d{2}_veresiye yedek_${guvenli}(?:_\\d{2})?\\.db$`);
}

function ikiAd(eski, yol) {
  return new RegExp(`${eski.source}|${okunurAd(yol).source}`);
}

const GUNLUK_AD = ikiAd(DAILY_NAME, "günlük");
const ELLE_AD = ikiAd(MANUAL_NAME, "elle");
const KALDIRMA_AD = ikiAd(UNINSTALL_NAME, "kaldırma");
const GUNCELLEME_AD = ikiAd(UPDATE_NAME, "güncelleme");
const GERI_AD = ikiAd(RESTORE_NAME, "geri yükleme");
const OKUNUR_ZAMAN = /^(.+)_(\d{2})\.(\d{2})\.(\d{4})_(\d{2})\.(\d{2})_veresiye yedek_(elle|günlük|kaldırma|güncelleme|geri yükleme)(?:_(\d{2}))?\.db$/;

export function backupFolders(dir) {
  return {
    daily: path.join(dir, "Gunluk"),
    manual: path.join(dir, "Elle"),
    safety: path.join(dir, "Guncelleme"),
    restore: path.join(dir, "GeriYukleme"),
  };
}

export function ensureBackupFolders(dir) {
  for (const folder of Object.values(backupFolders(dir))) fs.mkdirSync(folder, { recursive: true });
}

export function readBackupKeep(settings) {
  const number = (key, fallback) => {
    const value = Number(settings.get(key));
    return Number.isInteger(value) && value > 0 ? value : fallback;
  };
  return {
    days: number("backup_keep_days", 30),
    dailyCount: number("backup_keep_count", 30),
    manualCount: number("manual_keep_count", 10),
  };
}

export function ensureBackupKeep(settings) {
  const keep = readBackupKeep(settings);
  if (settings.get("backup_keep_days") == null) settings.set("backup_keep_days", keep.days);
  if (settings.get("backup_keep_count") == null) settings.set("backup_keep_count", keep.dailyCount);
  if (settings.get("manual_keep_count") == null) settings.set("manual_keep_count", keep.manualCount);
  return keep;
}

function clock(date = new Date()) {
  const part = istanbulParts(date);
  const second = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Istanbul",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date).find((item) => item.type === "second")?.value || "00";
  return {
    date: `${part.year}-${part.month}-${part.day}`,
    hour: String(part.hour).padStart(2, "0"),
    minute: String(part.minute).padStart(2, "0"),
    second: String(second).padStart(2, "0"),
  };
}

function clockText(value) {
  return `${value.hour}:${value.minute}:${value.second}`;
}

export function firmaDosyaParcasi(firma) {
  return String(firma || "").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
}

function zamanOku(name) {
  const eski = ESKI_ZAMAN.exec(name);
  if (eski) {
    const saat = eski[2];
    return {
      date: eski[1],
      time: `${saat.slice(0, 2)}:${saat.slice(2, 4)}:${saat.slice(4, 6)}`,
      stamp: `${eski[1]}-${eski[2]}${eski[3] || ""}`,
    };
  }
  const yeni = OKUNUR_ZAMAN.exec(name);
  if (yeni) {
    const gun = yeni[2];
    const ay = yeni[3];
    const yil = yeni[4];
    const saat = yeni[5];
    const dakika = yeni[6];
    const sira = yeni[8] || "";
    return {
      date: `${yil}-${ay}-${gun}`,
      time: `${saat}:${dakika}`,
      stamp: `${yil}-${ay}-${gun}-${saat}${dakika}${sira}`,
    };
  }
  const legacyDaily = LEGACY_DAILY.exec(name);
  if (legacyDaily) return { date: legacyDaily[1], time: "", stamp: legacyDaily[1] };
  const legacyManual = LEGACY_MANUAL.exec(name);
  if (legacyManual) {
    const saat = legacyManual[2];
    return {
      date: legacyManual[1],
      time: `${saat.slice(0, 2)}:${saat.slice(2, 4)}`,
      stamp: `${legacyManual[1]}-${saat}`,
    };
  }
  return null;
}

export function yedekIcindekiAyar(file, anahtar) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(anahtar);
    return row ? String(row.value || "") : "";
  } catch {
    return "";
  } finally {
    try { db?.close(); } catch { /* kapalı */ }
  }
}

export function yedekIcindekiTc(file) {
  return yedekIcindekiAyar(file, "sahip_tc");
}

export function yedekteTcYaz(file, eskiTc, yeniTc) {
  const eski = tcYazi(eskiTc);
  const yeni = tcYazi(yeniTc);
  if (!tcGecerli(eski) || !tcGecerli(yeni) || eski === yeni) return false;
  let db;
  try {
    db = new DatabaseSync(file);
    const row = db.prepare("SELECT value FROM settings WHERE key = 'sahip_tc'").get();
    if (!row || tcYazi(row.value) !== eski) return false;
    const onceki = db.prepare("SELECT value FROM settings WHERE key = 'sahip_tc_onceki'").get();
    const liste = new Set(tcListesi(onceki?.value || ""));
    liste.add(eski);
    db.prepare("INSERT INTO settings (key, value) VALUES ('sahip_tc', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(yeni);
    db.prepare("INSERT INTO settings (key, value) VALUES ('sahip_tc_onceki', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run([...liste].join(","));
    return true;
  } catch {
    return false;
  } finally {
    try { db?.close(); } catch { /* kapalı */ }
  }
}

export function yedekKlasorundeTcGuncelle(dir, eskiTc, yeniTc) {
  const catalog = listBackupCatalog(dir);
  const dosyalar = ["daily", "manual", "update", "restore", "legacy", "uninstall"].flatMap((ad) => catalog[ad] || []);
  let adet = 0;
  for (const dosya of dosyalar) {
    if (dosya.file && yedekteTcYaz(dosya.file, eskiTc, yeniTc)) adet += 1;
  }
  return adet;
}

export function yedekIcindekiFirma(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const row = db.prepare("SELECT value FROM settings WHERE key = 'firma_adi'").get();
    return row ? String(row.value || "") : "";
  } catch {
    return "";
  } finally {
    try { db?.close(); } catch { /* kapalı */ }
  }
}

function firmaAyar(db) {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'firma_adi'").get();
    return row ? String(row.value || "") : "";
  } catch {
    return "";
  }
}

export function uniqueBackupFile(folder, yol, date = new Date(), firma = "") {
  fs.mkdirSync(folder, { recursive: true });
  const time = clock(date);
  const [yil, ay, gun] = time.date.split("-");
  const parca = firmaDosyaParcasi(firma) || "Veresiye";
  const govde = `${parca}_${gun}.${ay}.${yil}_${time.hour}.${time.minute}_veresiye yedek_${yol}`;
  let extra = 0;
  while (extra < 100) {
    const suffix = extra === 0 ? "" : `_${String(extra + 1).padStart(2, "0")}`;
    const name = `${govde}${suffix}.db`;
    const file = path.join(folder, name);
    if (!fs.existsSync(file) && !fs.existsSync(`${file}.yaziliyor`)) {
      return { name, file, date: time.date, time: clockText(time) };
    }
    extra += 1;
  }
  throw new Error("Yedek adı çakıştı.");
}

export function vacuumInto(db, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) throw new Error("Yedek dosyası zaten var.");
  const dest = file.replaceAll("\\", "/").replaceAll("'", "''");
  db.exec(`VACUUM INTO '${dest}'`);
  inspectDatabaseFile(file);
}

export function mirrorBackupFile(sourceFile, mirrorRoot, categoryFolder) {
  if (!mirrorRoot || !sourceFile || !fs.existsSync(sourceFile)) return "";
  inspectDatabaseFile(sourceFile);
  const folder = path.join(mirrorRoot, categoryFolder || "");
  fs.mkdirSync(folder, { recursive: true });
  const dest = path.join(folder, path.basename(sourceFile));
  if (fs.existsSync(dest)) return dest;
  const partial = `${dest}.yaziliyor`;
  if (fs.existsSync(partial)) fs.rmSync(partial);
  fs.copyFileSync(sourceFile, partial);
  inspectDatabaseFile(partial);
  fs.renameSync(partial, dest);
  return dest;
}

export function backupCategoryOf(file, backupDir) {
  const folders = backupFolders(backupDir);
  const resolved = path.resolve(file);
  for (const [name, folder] of Object.entries(folders)) {
    if (resolved.toLowerCase().startsWith(path.resolve(folder).toLowerCase() + path.sep)) return path.basename(folder);
  }
  return "Gunluk";
}

export function rotateFiles(dir, pattern, keep) {
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((name) => pattern.test(name))
    .map((name) => ({
      name,
      mtime: fs.statSync(path.join(dir, name)).mtimeMs,
    }))
    .sort((a, b) => a.mtime - b.mtime || a.name.localeCompare(b.name));
  while (files.length > keep) {
    const oldest = files.shift();
    fs.rmSync(path.join(dir, oldest.name));
  }
  return files.map((file) => file.name);
}

function namedFiles(folder, pattern) {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

export function rotateDaily(dir, keep, now = new Date()) {
  const folder = backupFolders(dir).daily;
  const today = istanbulToday(now);
  const files = namedFiles(folder, GUNLUK_AD).map((name) => {
    const zaman = zamanOku(name);
    return { name, date: zaman?.date || "", stamp: zaman?.stamp || name };
  }).filter((file) => file.date).sort((a, b) => a.stamp.localeCompare(b.stamp) || a.name.localeCompare(b.name));
  const fresh = [];
  for (const file of files) {
    if (daysBetween(file.date, today) > keep.days) fs.rmSync(path.join(folder, file.name));
    else fresh.push(file);
  }
  while (fresh.length > keep.dailyCount) {
    const oldest = fresh.shift();
    fs.rmSync(path.join(folder, oldest.name));
  }
  return fresh.map((file) => file.name);
}

export function rotateScheduled(dir, keep = { days: 30, dailyCount: 30 }, now = new Date()) {
  return rotateDaily(dir, keep, now);
}

export function rotateManual(dir, keep = 10) {
  const folder = backupFolders(dir).manual;
  const files = namedFiles(folder, ELLE_AD).map((name) => {
    const zaman = zamanOku(name);
    return { name, stamp: zaman?.stamp || name };
  }).sort((a, b) => a.stamp.localeCompare(b.stamp) || a.name.localeCompare(b.name));
  while (files.length > keep) {
    const oldest = files.shift();
    fs.rmSync(path.join(folder, oldest.name));
  }
  return files.map((file) => file.name);
}

export function scheduledBackupPlan(dir, settings, now = new Date()) {
  const slot = backupSlotDay(now);
  const last = settings.get("last_backup_slot");
  const missed = settings.get("backup_missed_day");
  const missedDue = missed && missed !== last && (isBackupTime(now) || missed !== istanbulToday(now));
  if (!missedDue && !last && !isBackupTime(now)) return { run: false, slot, file: "", waiting: true };
  const due = missedDue ? missed : slot;
  if (!missedDue && last === slot) return { run: false, slot, file: "", waiting: false };
  const target = uniqueBackupFile(backupFolders(dir).daily, "günlük", now, settings.get("firma_adi") || "");
  return { run: true, slot: due, file: target.file, name: target.name, waiting: false };
}

export function ensureScheduledBackup(db, dir, settings, now = new Date()) {
  const plan = scheduledBackupPlan(dir, settings, now);
  if (!plan.run) return { ran: false, slot: plan.slot, waiting: plan.waiting };
  ensureBackupFolders(dir);
  vacuumInto(db, plan.file);
  const keep = ensureBackupKeep(settings);
  rotateDaily(dir, keep, now);
  settings.set("last_backup_slot", plan.slot);
  if (settings.get("backup_missed_day") === plan.slot) settings.set("backup_missed_day", "");
  return { ran: true, slot: plan.slot, file: plan.file, waiting: false };
}

export function copyDatabaseFile(source, dest) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./backup-worker.js", import.meta.url), {
      workerData: { source, dest },
    });
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
    worker.once("message", (message) => {
      if (message?.ok) finish();
      else finish(new Error(message?.error || "Yedek alınamadı."));
    });
    worker.once("error", finish);
    worker.once("exit", (code) => {
      if (!settled && code !== 0) finish(new Error("Yedek koptu."));
    });
  });
}

export function manualBackupName(dir, now = new Date(), firma = "") {
  return uniqueBackupFile(backupFolders(dir).manual, "elle", now, firma);
}

export function writeManualBackup(db, dir, now = new Date()) {
  ensureBackupFolders(dir);
  const target = uniqueBackupFile(backupFolders(dir).manual, "elle", now, firmaAyar(db));
  vacuumInto(db, target.file);
  rotateManual(dir);
  return target.name;
}

export function restoreDatabaseFile(sourceFile, targetFile) {
  if (!fs.existsSync(sourceFile)) throw new Error("Yedek dosyası bulunamadı.");
  const header = Buffer.alloc(16);
  const handle = fs.openSync(sourceFile, "r");
  try {
    fs.readSync(handle, header, 0, 16, 0);
  } finally {
    fs.closeSync(handle);
  }
  if (header.toString("utf8", 0, 15) !== "SQLite format 3") throw new Error("Yedek dosyası veritabanı değil.");
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  const stage = `${targetFile}.yeni`;
  fs.copyFileSync(sourceFile, stage);
  removeDatabaseSidecars(targetFile);
  fs.copyFileSync(stage, targetFile);
  fs.rmSync(stage);
}

function sqliteHeaderOk(file) {
  if (!fs.existsSync(file)) return false;
  const header = Buffer.alloc(16);
  const handle = fs.openSync(file, "r");
  try {
    if (fs.readSync(handle, header, 0, 16, 0) < 16) return false;
  } finally {
    fs.closeSync(handle);
  }
  return header.toString("utf8", 0, 15) === "SQLite format 3";
}

export function inspectDatabaseFile(file) {
  if (!sqliteHeaderOk(file)) {
    const error = new Error("Yedek dosyası veritabanı değil.");
    error.code = "BACKUP_INVALID";
    throw error;
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const checks = db.prepare("PRAGMA integrity_check").all().map((row) => row.integrity_check);
    const version = Number(db.prepare("PRAGMA user_version").get().user_version ?? 0);
    if (checks.length !== 1 || checks[0] !== "ok") {
      const error = new Error("Yedek bütünlük kontrolünden geçmedi.");
      error.code = "BACKUP_INVALID";
      throw error;
    }
    return { version, check: "ok" };
  } finally {
    db.close();
  }
}

function safeInspect(file) {
  try {
    return inspectDatabaseFile(file);
  } catch {
    return null;
  }
}

export function copyVerifiedDatabase(source, dest) {
  const checked = inspectDatabaseFile(source);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest)) throw new Error("Hedef dosya zaten var.");
  const partial = `${dest}.yaziliyor`;
  if (fs.existsSync(partial)) throw new Error("Yarım kopya duruyor. Üzerine yazılmadı.");
  fs.copyFileSync(source, partial);
  try {
    inspectDatabaseFile(partial);
  } catch (error) {
    try { fs.rmSync(partial); } catch { /* yarım kopya duruyor */ }
    throw error;
  }
  fs.renameSync(partial, dest);
  return checked;
}

function previousPath(file) {
  return `${file}.onceki`;
}

export function archiveExistingPrevious(target, date = new Date()) {
  const previous = previousPath(target);
  if (!fs.existsSync(previous)) return "";
  const time = clock(date);
  const stamp = `${time.date}-${time.hour}${time.minute}${time.second}`;
  const dir = path.dirname(target);
  let dest = "";
  for (let extra = 0; extra < 100; extra += 1) {
    const suffix = extra === 0 ? "" : `-${String(extra).padStart(2, "0")}`;
    const candidate = path.join(dir, `${path.basename(previous)}-arsiv-${stamp}${suffix}`);
    if (!fs.existsSync(candidate)) {
      dest = candidate;
      break;
    }
  }
  if (!dest) throw new Error("Önceki veritabanı arşivlenemedi.");
  fs.renameSync(previous, dest);
  if (fs.existsSync(previous) || !fs.existsSync(dest)) throw new Error("Önceki veritabanı arşivlenemedi.");
  return dest;
}

export function activateStagedDatabase(target, staged) {
  const previous = previousPath(target);
  if (fs.existsSync(previous)) throw new Error("Önceki geri yükleme tamamlanmamış.");
  if (!fs.existsSync(staged)) throw new Error("Geçici kopya bulunamadı.");
  fs.renameSync(target, previous);
  try {
    fs.renameSync(staged, target);
  } catch (error) {
    try {
      if (!fs.existsSync(target) && fs.existsSync(previous)) fs.renameSync(previous, target);
    } catch { /* eski dosya duruyor */ }
    throw error;
  }
}

function moveCanonicalAside(target) {
  if (!fs.existsSync(target)) return "";
  const aside = `${target}.bozuk-${Date.now()}`;
  fs.renameSync(target, aside);
  return aside;
}

export function reinstatePreviousDatabase(target) {
  const previous = previousPath(target);
  if (!fs.existsSync(previous)) throw new Error("Önceki veritabanı bulunamadı.");
  moveCanonicalAside(target);
  removeDatabaseSidecars(target);
  fs.renameSync(previous, target);
  const checked = inspectDatabaseFile(target);
  if (checked.check !== "ok") throw new Error("Eski veritabanı bütünlük kontrolünden geçmedi.");
  return checked;
}

function installSafetyCopy(target, safetyFile) {
  const staged = `${target}.guvenlik-yeni`;
  if (fs.existsSync(staged) || fs.existsSync(`${staged}.yaziliyor`)) {
    throw new Error("Güvenlik kopyası için geçici dosya duruyor.");
  }
  copyVerifiedDatabase(safetyFile, staged);
  moveCanonicalAside(target);
  removeDatabaseSidecars(target);
  fs.renameSync(staged, target);
  const checked = inspectDatabaseFile(target);
  if (checked.check !== "ok") throw new Error("Güvenlik kopyası bütünlük kontrolünden geçmedi.");
  return checked;
}

function usableDatabase(file) {
  if (!fs.existsSync(file)) return null;
  const info = safeInspect(file);
  if (!info || info.version > SCHEMA_VERSION) return null;
  return info;
}

function recoveryLine(entry) {
  const time = clock();
  return `${time.date} ${clockText(time)} neden=${entry.reason} dosya=${entry.file || "-"} sonuc=${entry.ok ? "basarili" : "basarisiz"}`;
}

function quarantineRestoreTemps(target) {
  const stamp = Date.now();
  const moved = [];
  const dir = path.dirname(target);
  const base = path.basename(target);
  const files = [
    `${target}.yeni`,
    `${target}.yeni.yaziliyor`,
    `${target}.guvenlik-yeni`,
    `${target}.guvenlik-yeni.yaziliyor`,
  ];
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(`${base}.kurtarma`)) files.push(path.join(dir, name));
    }
  }
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const dest = `${file}.bekletilen-${stamp}`;
    fs.renameSync(file, dest);
    moved.push(dest);
  }
  return moved;
}

function recoveryArtifacts(target, backupDir) {
  const dir = path.dirname(target);
  const base = path.basename(target);
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (name === base) continue;
      if (name.startsWith(`${base}.onceki`) || name.startsWith(`${base}.yeni`) || name.startsWith(`${base}.guvenlik-yeni`) || name.startsWith(`${base}.kurtarma`) || name.startsWith(`${base}.bozuk-`)) {
        return true;
      }
    }
  }
  return newestSafetyCopies(backupDir).length > 0;
}

function newestSafetyCopies(backupDir) {
  if (!backupDir) return [];
  const folder = backupFolders(backupDir).restore;
  return namedFiles(folder, GERI_AD)
    .map((name) => ({ name, file: path.join(folder, name), mtime: fs.statSync(path.join(folder, name)).mtimeMs }))
    .sort((left, right) => right.name.localeCompare(left.name) || right.mtime - left.mtime);
}

function installRecoveredCopy(target, source) {
  const stage = `${target}.kurtarma-${Date.now()}`;
  copyVerifiedDatabase(source, stage);
  let aside = "";
  try {
    if (fs.existsSync(target)) aside = moveCanonicalAside(target);
    removeDatabaseSidecars(target);
    fs.renameSync(stage, target);
    if (!usableDatabase(target)) throw new Error("Kurtarılan veritabanı bütünlük kontrolünden geçmedi.");
    return aside;
  } catch (error) {
    if (!fs.existsSync(target) && aside && fs.existsSync(aside)) {
      try { fs.renameSync(aside, target); } catch { /* kenara alınan dosya duruyor */ }
    }
    throw error;
  }
}

export function recoverInterruptedRestore(target, options = {}) {
  const events = [];
  const record = (entry) => {
    const line = recoveryLine(entry);
    events.push({ ...entry, line });
    try { options.log?.({ ...entry, line }); } catch { /* kayıt kurtarmayı durdurmaz */ }
  };
  const mainOk = usableDatabase(target);
  if (mainOk) {
    const moved = quarantineRestoreTemps(target);
    record({ reason: "ana dosya sağlam", file: target, ok: true, moved });
    return { recovered: false, pendingPrevious: fs.existsSync(previousPath(target)), cleaned: moved, events };
  }
  if (!fs.existsSync(target) && !recoveryArtifacts(target, options.backupDir)) {
    record({ reason: "ilk kurulum", file: "", ok: true });
    return { recovered: false, fresh: true, events };
  }
  const reason = fs.existsSync(target) ? "ana dosya bozuk" : "ana dosya yok";
  const previous = previousPath(target);
  if (usableDatabase(previous)) {
    try {
      installRecoveredCopy(target, previous);
      const kept = `${previous}-kullanildi-${Date.now()}`;
      if (fs.existsSync(previous)) fs.renameSync(previous, kept);
      quarantineRestoreTemps(target);
      record({ reason, file: previous, ok: true });
      return { recovered: true, source: previous, events };
    } catch (error) {
      record({ reason: `${reason}; onceki yerine konamadı`, file: previous, ok: false });
      if (usableDatabase(target)) {
        error.code = error.code || "RESTORE_RECOVERY";
        throw error;
      }
    }
  }
  const skippedOnceki = fs.existsSync(previous) ? "onceki bütünlükten geçmedi" : "onceki yok";
  for (const copy of newestSafetyCopies(options.backupDir)) {
    if (!usableDatabase(copy.file)) continue;
    try {
      installRecoveredCopy(target, copy.file);
      quarantineRestoreTemps(target);
      record({ reason: `${reason}; ${skippedOnceki}`, file: copy.file, ok: true });
      return { recovered: true, source: copy.file, events };
    } catch (error) {
      record({ reason: `${reason}; güvenlik kopyası yerine konamadı`, file: copy.file, ok: false });
      error.code = error.code || "RESTORE_RECOVERY";
      throw error;
    }
  }
  record({ reason: `${reason}; ${skippedOnceki}; geçerli güvenlik kopyası yok`, file: "", ok: false });
  const error = new Error("Geçerli veritabanı bulunamadı. Boş veritabanı açılmadı.");
  error.code = "RESTORE_RECOVERY";
  throw error;
}

export function assertRestoreSource(dir, category, name) {
  const label = String(category || "");
  const fileName = String(name || "");
  if (!RESTORE_CATEGORIES.has(label)) throw new Error("Yedek kategorisi geçersiz.");
  if (!fileName || fileName !== path.basename(fileName) || fileName.includes("..")) {
    throw new Error("Yedek dosyası seçilemedi.");
  }
  const folders = backupFolders(dir);
  const uninstallDir = uninstallBackupDir();
  const rules = {
    daily: { folder: folders.daily, pattern: GUNLUK_AD },
    manual: { folder: folders.manual, pattern: ELLE_AD },
    update: { folder: folders.safety, pattern: GUNCELLEME_AD },
    restore: { folder: folders.restore, pattern: GERI_AD },
    uninstall: { folder: uninstallDir, pattern: KALDIRMA_AD },
    legacy: { folder: dir, pattern: null },
  };
  const rule = rules[label];
  if (!rule || (label === "uninstall" && !uninstallDir)) throw new Error("Yedek kategorisi geçersiz.");
  const allowed = label === "legacy"
    ? (LEGACY_DAILY.test(fileName) || LEGACY_MANUAL.test(fileName))
    : rule.pattern.test(fileName);
  if (!allowed) throw new Error("Yedek dosyası seçilemedi.");
  const folder = path.resolve(rule.folder);
  const file = path.resolve(folder, fileName);
  if (path.dirname(file).toLowerCase() !== folder.toLowerCase()) throw new Error("Yedek dosyası seçilemedi.");
  if (file.toLowerCase().includes(`${path.sep}gelistirme${path.sep}`)) throw new Error("Yedek dosyası seçilemedi.");
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("Yedek dosyası bulunamadı.");
  return file;
}

function openRestored(file, backupDir, openDatabase) {
  const db = openDatabase(file, { backupDir });
  try {
    const check = db.prepare("PRAGMA integrity_check").get();
    if (check.integrity_check !== "ok") throw new Error("Açılan veritabanı bütünlük kontrolünden geçmedi.");
    return db;
  } catch (error) {
    try { db.close(); } catch { /* kapalı */ }
    throw error;
  }
}

export function restoreFromClosedFile({
  dataFile,
  backupDir,
  sourceFile,
  openDatabase,
  schemaVersion = SCHEMA_VERSION,
  failAfterSwap = false,
  damagePrevious = false,
  failArchive = false,
}) {
  const current = inspectDatabaseFile(dataFile);
  if (current.check !== "ok") throw new Error("Ana veritabanı bütünlük kontrolünden geçmedi.");
  if (failArchive) {
    const error = new Error("Önceki veritabanı arşivlenemedi.");
    error.code = "RESTORE_ARCHIVE";
    throw error;
  }
  const archivedPrevious = archiveExistingPrevious(dataFile);
  const safety = uniqueBackupFile(backupFolders(backupDir).restore, "geri yükleme", new Date(), yedekIcindekiFirma(dataFile));
  copyVerifiedDatabase(dataFile, safety.file);
  quarantineRestoreTemps(dataFile);
  let selected;
  try {
    selected = inspectDatabaseFile(sourceFile);
  } catch (error) {
    error.safetyFile = safety.file;
    throw error;
  }
  if (selected.version > schemaVersion) {
    const error = new Error(`Bu yedek daha yeni bir programla yazılmış. Yedek sürümü ${selected.version}, bu program ${schemaVersion}.`);
    error.code = "SCHEMA_TOO_NEW";
    error.safetyFile = safety.file;
    throw error;
  }
  const staged = `${dataFile}.yeni`;
  if (fs.existsSync(staged) || fs.existsSync(`${staged}.yaziliyor`)) {
    const error = new Error("Yarım kalmış geri yükleme dosyası duruyor.");
    error.safetyFile = safety.file;
    throw error;
  }
  copyVerifiedDatabase(sourceFile, staged);
  let swapped = false;
  try {
    activateStagedDatabase(dataFile, staged);
    swapped = true;
    if (damagePrevious && fs.existsSync(previousPath(dataFile))) fs.writeFileSync(previousPath(dataFile), "bozuk");
    if (failAfterSwap) throw new Error("Geri yükleme yarıda kaldı.");
    const db = openRestored(dataFile, backupDir, openDatabase);
    return { db, safetyFile: safety.file, version: selected.version, archivedPrevious };
  } catch (error) {
    error.safetyFile = safety.file;
    if (!swapped) throw error;
    let usedSafety = false;
    try {
      reinstatePreviousDatabase(dataFile);
    } catch {
      installSafetyCopy(dataFile, safety.file);
      usedSafety = true;
    }
    try {
      error.db = openRestored(dataFile, backupDir, openDatabase);
      error.recovered = true;
      error.usedSafety = usedSafety;
    } catch (reopenError) {
      reopenError.maintenance = true;
      reopenError.safetyFile = safety.file;
      throw reopenError;
    }
    throw error;
  }
}

function fileRows(folder, pattern, kind) {
  return namedFiles(folder, pattern).map((name) => describeBackup(path.join(folder, name), name, kind));
}

function describeBackup(file, name, kind) {
  const stat = fs.statSync(file);
  const zaman = zamanOku(name);
  let date = zaman?.date || "";
  let time = zaman?.time || "";
  if (!time) {
    const part = istanbulParts(stat.mtime);
    time = `${String(part.hour).padStart(2, "0")}:${String(part.minute).padStart(2, "0")}`;
  }
  return {
    name,
    file,
    kind,
    bytes: stat.size,
    mtime: stat.mtime.toISOString(),
    date,
    time,
    manual: kind === "manual" || kind === "legacy-manual",
    category: kind === "legacy-daily" || kind === "legacy-manual" ? "legacy" : kind,
  };
}

export function listBackupCatalog(dir) {
  const folders = backupFolders(dir);
  const rootFiles = fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
    : [];
  const legacy = rootFiles.flatMap((name) => {
    if (LEGACY_DAILY.test(name)) return [describeBackup(path.join(dir, name), name, "legacy-daily")];
    if (LEGACY_MANUAL.test(name)) return [describeBackup(path.join(dir, name), name, "legacy-manual")];
    return [];
  });
  const update = [
    ...fileRows(folders.safety, GUNCELLEME_AD, "update"),
    ...rootFiles.filter((name) => UPDATE_NAME.test(name) || okunurAd("güncelleme").test(name)).map((name) => describeBackup(path.join(dir, name), name, "update")),
  ];
  const restore = fileRows(folders.restore, GERI_AD, "restore");
  const uninstallDir = uninstallBackupDir();
  const uninstall = uninstallDir ? fileRows(uninstallDir, KALDIRMA_AD, "uninstall") : [];
  const byNewest = (left, right) => `${right.date} ${right.time}`.localeCompare(`${left.date} ${left.time}`) || right.mtime.localeCompare(left.mtime);
  const safety = [...update, ...restore];
  return {
    daily: fileRows(folders.daily, GUNLUK_AD, "daily").sort(byNewest),
    manual: fileRows(folders.manual, ELLE_AD, "manual").sort(byNewest),
    update: update.sort(byNewest),
    restore: restore.sort(byNewest),
    safety: safety.sort(byNewest),
    legacy: legacy.sort(byNewest),
    uninstall: uninstall.sort(byNewest),
  };
}

export function listBackups(dir) {
  const catalog = listBackupCatalog(dir);
  return [...catalog.daily, ...catalog.manual, ...catalog.legacy, ...catalog.safety];
}

export function yedekKopyaYolu(kaynakDosya, hedefKlasor) {
  const kaynak = path.resolve(String(kaynakDosya || ""));
  if (!kaynak || !fs.existsSync(kaynak) || !fs.statSync(kaynak).isFile()) {
    throw new Error("Yedek dosyası bulunamadı.");
  }
  const klasor = path.resolve(String(hedefKlasor || ""));
  if (!klasor || !fs.existsSync(klasor) || !fs.statSync(klasor).isDirectory()) {
    throw new Error("Kopyalanacak klasör bulunamadı.");
  }
  const ad = path.basename(kaynak);
  if (!ad || ad !== path.basename(ad) || ad.includes("..")) throw new Error("Yedek dosyası seçilemedi.");
  const ayniKlasor = (dosya) => path.dirname(dosya).toLowerCase() === klasor.toLowerCase();
  let hedef = path.resolve(klasor, ad);
  if (!ayniKlasor(hedef)) throw new Error("Kopyalanacak klasör geçersiz.");
  let sira = 1;
  while (fs.existsSync(hedef) && sira < 100) {
    const govde = ad.replace(/\.db$/i, "");
    hedef = path.resolve(klasor, `${govde}_${String(sira).padStart(2, "0")}.db`);
    sira += 1;
  }
  if (!ayniKlasor(hedef) || fs.existsSync(hedef)) throw new Error("Kopya adı çakıştı.");
  return hedef;
}

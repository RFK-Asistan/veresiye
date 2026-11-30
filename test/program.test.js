import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { performance } from "node:perf_hooks";
import { spawn } from "node:child_process";
import net from "node:net";
import { DatabaseSync } from "node:sqlite";
import { copyDatabaseFile, ensureScheduledBackup, restoreDatabaseFile, rotateFiles } from "../src/backup.js";
import { resolveLocations } from "../src/paths.js";
import { checkpointDatabase, createSession, createUser, customerBalance, customerDetail, deleteSession, deleteStaffUser, getSession, insertAudit, addMember, hideTemplate, insertCustomer, insertMovement, listLedgerMovements, listRangeMovements, listTemplates, markDeleted, openDatabase, searchCustomers, statementRange, totals, withTransaction, updateMovement, getMovement, countGeriye } from "../src/db.js";
import { hashPassword } from "../src/auth.js";
import { acquireServerLock, lockPathFor } from "../src/instance.js";
import { shutdownDatabase } from "../src/lifecycle.js";
import { compileHost, configText, frameworkCompiler, installCommands, planProgramUpdate, planServiceRegistration, portIsBusy, productionDefinition, readServiceQueryState, serviceOwnedByInstall, startAllowed } from "../src/service-control.js";
import {
  backupSlotDay,
  backTarget,
  connectionPlan,
  MAIN_OFFLINE_BODY,
  MAIN_OFFLINE_TITLE,
  enterAction,
  formHasDraft,
  relativeLabel,
  relationText,
  searchResultLines,
  VERESIYE_TITLES,
  veresiyeTitle,
  fold,
  formatPhone,
  paraMaske,
  parseMoney,
  patientNote,
  personName,
  dayBounds,
  freshLaunch,
  statementPreset,
  validPhone,
} from "../public/format.js";

test("bağlantı gelince form açıksa yazılanlar korunur", () => {
  assert.equal(connectionPlan({ sheet: "veresiye", modal: null }), "keep-form");
  assert.equal(connectionPlan({ sheet: "", modal: "patient" }), "keep-form");
  assert.equal(connectionPlan({ sheet: "", modal: null }), "reload");
  assert.equal(MAIN_OFFLINE_TITLE, "ANA MAKİNEYE BAĞLANTI YOK");
  assert.equal(MAIN_OFFLINE_BODY, "Veresiye işlemleri şu anda yapılamıyor. Ana makinenin açılmasını bekleyin.");
  const page = fs.readFileSync(path.resolve("public", "app.js"), "utf8");
  assert.equal(page.includes("yeniden denenecek"), false);
  assert.equal(page.includes("İşlem kaydedilmedi"), true);
  assert.match(page, /OFFLINE_GECIKME_MS = 4000/);
  assert.match(page, /async function terminalParmakAl/);
  assert.match(page, /parmak-iste/);
  assert.match(page, /data-act="delete-staff"/);
  assert.match(page, /\/api\/staff\/delete/);
  const sunucu = fs.readFileSync(path.resolve("src", "server.js"), "utf8");
  assert.match(sunucu, /user\.role !== "owner"/);
  assert.match(sunucu, /Yanlışlıkla başka terminale bağlanan donanımı doğru ada taşı/);
});

test("geri, kapatma ve enter güvenli yolu seçer", () => {
  assert.equal(backTarget("ekstre"), "liste");
  assert.equal(backTarget("liste"), "");
  assert.equal(backTarget("gunsonu"), "");
  assert.equal(formHasDraft([{ value: "", defaultValue: "" }]), false);
  assert.equal(formHasDraft([{ value: "Ayşe", defaultValue: "" }]), true);
  assert.equal(formHasDraft([{ draft: "ignore", value: "ara", defaultValue: "" }]), false);
  assert.equal(formHasDraft([{ kind: "check", checked: true, defaultChecked: false }]), true);
  assert.equal(enterAction({ tag: "TEXTAREA", modal: "reason" }), "newline");
  assert.equal(enterAction({ modal: "patient" }), "save-patient");
  assert.equal(enterAction({ modal: "edit-patient" }), "save-edit-patient");
  assert.equal(enterAction({ searchId: "ledger-search" }), "search");
  assert.equal(enterAction({ searchId: "home-search" }), "search");
  assert.equal(enterAction({ view: "ekstre", sheet: "veresiye", enter: "save" }), "save-veresiye");
  assert.equal(enterAction({ view: "ekstre", sheet: "tahsilat", enter: "pay" }), "save-tahsilat");
  assert.equal(enterAction({ view: "liste", enter: "save" }), "none");
  const screen = fs.readFileSync(path.join("public", "app.js"), "utf8");
  assert.match(screen, /data-act="back"/);
  assert.match(screen, /requestClose\(\)/);
  assert.match(screen, /Kaydedilmemiş bilgiler var/);
  assert.match(screen, /holdSubmit\("\[data-act='save-veresiye'\]"\)/);
  assert.match(screen, /holdSubmit\("\[data-act='save-tahsilat'\]"\)/);
  assert.match(screen, /Kaydediliyor…/);
  assert.match(screen, /modal-x/);
  assert.equal(screen.includes("else openNewPatient()"), false);
});

test("telefon kalıbı 10 haneyi (xxx)xxx xx xx biçimine sokar", () => {
  assert.equal(formatPhone("05321112233"), "(532)111 22 33");
  assert.equal(formatPhone("5321112233"), "(532)111 22 33");
  assert.equal(validPhone("(532)111 22 33"), true);
  assert.equal(validPhone("532"), false);
});

test("yakın araması aile reisini ve dereceyi yazar", () => {
  assert.equal(relativeLabel("Suna Can", "Cemal Can", "Eşi"), "Suna Can (Cemal Can – Eşi)");
  assert.equal(relativeLabel("Suna Can", "Cemal Can", ""), "Suna Can (Cemal Can)");
  assert.equal(relativeLabel("Suna Can", "Cemal Can", "   "), "Suna Can (Cemal Can)");
  const holder = {
    id: 1, name: "Cemal Can", phone: "5321112233", note: "",
    family: [{ id: 9, name: "Suna Can", relation: "Eşi" }],
  };
  assert.deepEqual(searchResultLines(holder, "Cemal").map((line) => line.label), ["Cemal Can"]);
  assert.deepEqual(searchResultLines(holder, "Suna"), [{ id: 1, memberId: 9, label: "Suna Can (Cemal Can – Eşi)" }]);
  assert.deepEqual(searchResultLines({ id: 2, name: "Ali Bal", phone: "", note: "", family: [] }, "Ali").map((line) => line.label), ["Ali Bal"]);
  assert.equal(searchResultLines({ id: 3, name: "Cemal Can", family: [{ id: 4, name: "Suna Can", relation: "" }] }, "Suna")[0].label, "Suna Can (Cemal Can)");
  assert.equal(searchResultLines({ id: 5, name: "Ayşe Can", family: [{ id: 6, name: "Suna Can", relation: "Çocuk" }] }, "Suna")[0].label, "Suna Can (Ayşe Can – Çocuk)");
  assert.equal(searchResultLines({ id: 7, name: "Çağla Öğüt", family: [{ id: 8, name: "Işık Öğüt", relation: "Eşi" }] }, "ışık")[0].label, "Işık Öğüt (Çağla Öğüt – Eşi)");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "yakin-")), "v.db");
  const db = openDatabase(file);
  const cemal = insertCustomer(db, {
    name: "Cemal Can", phone: "5321112240", note: "", createdAt: "2026-11-14T12:00:00.000Z",
    userId: null, userName: "Test", machine: "Ana makina",
  });
  const ayse = insertCustomer(db, {
    name: "Ayşe Can", phone: "5321112241", note: "", createdAt: "2026-11-14T12:00:00.000Z",
    userId: null, userName: "Test", machine: "Ana makina",
  });
  addMember(db, { customerId: cemal, name: "Suna Can", relation: "Eşi", createdAt: "2026-11-14T12:00:00.000Z" });
  addMember(db, { customerId: ayse, name: "Suna Can", relation: "Çocuk", createdAt: "2026-11-14T12:00:00.000Z" });
  const found = searchCustomers(db, "Suna");
  assert.deepEqual(found.map((row) => [row.id, row.name, row.family[0].relation]), [
    [ayse, "Ayşe Can", "Çocuk"],
    [cemal, "Cemal Can", "Eşi"],
  ]);
  assert.equal(searchCustomers(db, "Cemal")[0].name, "Cemal Can");
  assert.equal(searchCustomers(db, "Cemal")[0].family[0].name, "Suna Can");
  db.close();
});

test("düzeltmede veresiye tarihi kaydolur ve geçmiş gün geriye düşer", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "olay-")), "v.db");
  const db = openDatabase(file);
  const customerId = insertCustomer(db, {
    name: "Murat Boz", phone: "5124569899", note: "", createdAt: "2026-11-29T20:03:00.000Z",
    userId: null, userName: "Ayhan", machine: "Ana makina",
  });
  const id = insertMovement(db, {
    customerId, memberId: null, memberName: "Murat Boz", type: "veresiye", content: "İtriyat",
    olayTarihi: "2026-11-29",
    amountKurus: 10000, roundedKurus: 10000, roundingKurus: 0, remindOn: null,
    createdAt: "2026-11-29T20:03:00.000Z", userId: null, userName: "Ayhan", machine: "Ana makina",
  });
  assert.equal(countGeriye(db), 0);
  assert.equal(updateMovement(db, id, { olayTarihi: "2026-08-01" }, 1), true);
  assert.equal(getMovement(db, id).olay_tarihi, "2026-08-01");
  assert.equal(countGeriye(db), 1);
  assert.equal(updateMovement(db, id, { olayTarihi: "2026-11-29" }, 2), true);
  assert.equal(countGeriye(db), 0);
  db.close();
});

test("yakınlık ve veresiye başlığı yazım kuralına uyar", () => {
  assert.equal(relationText("Eş"), "Eş");
  assert.equal(relationText("anne"), "Anne");
  assert.equal(relationText("Baba"), "Baba");
  assert.equal(relationText("çocuk"), "Çocuk");
  assert.equal(relationText("Diğer", "  komşunun oğlu "), "Komşunun oğlu");
  assert.equal(relationText("Diğer", "KOMŞUNUN OĞLU"), "Komşunun oğlu");
  assert.equal(relationText("Diğer", "   "), "");
  assert.deepEqual(VERESIYE_TITLES, [
    "Reçete katılımı", "Muayene ücreti", "İtriyat", "Gıda takviyesi", "OTC", "Dermokozmetik", "Diğer",
  ]);
  assert.equal(veresiyeTitle("otc"), "OTC");
  assert.equal(veresiyeTitle("vitamin ve mineral desteği"), "Vitamin ve mineral desteği");
  assert.equal(veresiyeTitle("  VİTAMİN VE MİNERAL DESTEĞİ  "), "Vitamin ve mineral desteği");
  assert.equal(veresiyeTitle(""), "");
  assert.equal(searchResultLines({
    id: 1, name: "Cemal Can", family: [{ id: 2, name: "Suna Can", relation: "Komşunun oğlu" }],
  }, "Suna")[0].label, "Suna Can (Cemal Can – Komşunun oğlu)");
  const screen = fs.readFileSync(path.join("public", "app.js"), "utf8");
  assert.equal(screen.includes('data-act="sil-icerik"'), true);
  assert.equal(screen.includes("hide-template"), false);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "baslik-")), "v.db");
  const db = openDatabase(file);
  const customerId = insertCustomer(db, {
    name: "Cemal Can", phone: "5321112255", note: "", createdAt: "2026-11-14T12:00:00.000Z",
    userId: null, userName: "Test", machine: "Ana makina",
  });
  insertMovement(db, {
    customerId, memberId: null, memberName: "Cemal Can", type: "veresiye", content: "ELDEN",
    amountKurus: 10000, roundedKurus: 10000, roundingKurus: 0, remindOn: null,
    createdAt: "2026-11-14T12:00:00.000Z", userId: null, userName: "Eczacı", machine: "Ana makina",
  });
  assert.equal(listLedgerMovements(db, null, null)[0].content, "ELDEN");
  assert.equal(customerBalance(db, customerId), 10000);
  const recete = listTemplates(db).find((item) => item.label === "Reçete katılımı");
  insertMovement(db, {
    customerId, memberId: null, memberName: "Cemal Can", type: "veresiye", content: "Reçete katılımı",
    icerikNotu: "sabah", amountKurus: 500, roundedKurus: 500, roundingKurus: 0, remindOn: null,
    createdAt: "2026-11-14T12:05:00.000Z", userId: null, userName: "Eczacı", machine: "Ana makina",
  });
  hideTemplate(db, recete.id);
  db.close();
  const yeniden = openDatabase(file);
  assert.equal(listTemplates(yeniden).some((item) => item.label === "Reçete katılımı"), false);
  const kalan = yeniden.prepare("SELECT content, icerik_notu FROM movements WHERE content = ?").get("Reçete katılımı");
  assert.equal(kalan.content, "Reçete katılımı");
  assert.equal(kalan.icerik_notu, "sabah");
  yeniden.close();
});

test("serbest yakınlık ve veresiye açıklaması kayıtta aynı yazılır", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-baslik-"));
  const port = 8808;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DATA: path.join(root, "v.db"),
      VERESIYE_BACKUP: path.join(root, "yedek"),
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
      child.stdout.on("data", () => {
        if (log.includes("Veresiye hazır")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const base = `http://127.0.0.1:${port}`;
    const call = async (path, options = {}) => {
      const response = await fetch(base + path, {
        method: options.method || "GET",
        headers: { "Content-Type": "application/json", ...(options.cookie ? { Cookie: options.cookie } : {}) },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      const setCookie = response.headers.getSetCookie?.() || [];
      return { status: response.status, data: await response.json(), cookie: setCookie[0]?.split(";")[0] || options.cookie };
    };
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    const cookie = setup.cookie;
    const patient = await call("/api/customers", {
      method: "POST", cookie, body: { name: "Cemal Can", phone: "5321112256", note: "" },
    });
    const empty = await call(`/api/customers/${patient.data.id}/members`, {
      method: "POST", cookie, body: { name: "Boş Yakın", relation: "Diğer", relationNote: "  " },
    });
    assert.equal(empty.status, 400);
    for (const relation of ["Eş", "Anne", "Baba", "Çocuk"]) {
      const saved = await call(`/api/customers/${patient.data.id}/members`, {
        method: "POST", cookie, body: { name: `${relation} Kişi`, relation },
      });
      assert.equal(saved.status, 200);
      assert.equal(saved.data.relation, relation);
    }
    const custom = await call(`/api/customers/${patient.data.id}/members`, {
      method: "POST", cookie, body: { name: "Suna Can", relation: "Diğer", relationNote: "komşunun oğlu" },
    });
    assert.equal(custom.data.relation, "Komşunun oğlu");
    const tekrar = await call(`/api/customers/${patient.data.id}/members`, {
      method: "POST", cookie, body: { name: "suna can", relation: "Eş" },
    });
    assert.equal(tekrar.status, 400);
    const debt = await call("/api/veresiye", {
      method: "POST",
      cookie,
      body: { customerId: patient.data.id, content: "vitamin ve mineral desteği", amount: "40", rounded: "40", remindDays: 0, requestId: "baslik-1" },
    });
    assert.equal(debt.status, 200);
    assert.equal(debt.data.balance, 4000);
    const card = await call(`/api/customers/${patient.data.id}`, { cookie });
    assert.equal(card.data.movements[0].content, "Vitamin ve mineral desteği");
    assert.equal(card.data.customer.family.find((item) => item.name === "Suna Can").relation, "Komşunun oğlu");
    const ledger = await call("/api/ledger?scope=all", { cookie });
    assert.equal(ledger.data.movements[0].content, "Vitamin ve mineral desteği");
    const statement = await call(`/api/customers/${patient.data.id}/statement?from=2000-01-01&to=2099-12-31`, { cookie });
    assert.equal(statement.data.movements[0].content, "Vitamin ve mineral desteği");
    assert.equal(statement.data.closing, 4000);
    const kaliplar = await call("/api/templates", { cookie });
    const recete = kaliplar.data.templates.find((item) => item.label === "Reçete katılımı");
    const notlu = await call("/api/veresiye", {
      method: "POST",
      cookie,
      body: {
        customerId: patient.data.id,
        content: "Reçete katılımı",
        icerikNotu: "sabah",
        amount: "5",
        rounded: "5",
        remindDays: 0,
        requestId: "icerik-not-1",
      },
    });
    assert.equal(notlu.status, 200);
    const silinen = await call(`/api/templates/${recete.id}`, { method: "DELETE", cookie });
    assert.equal(silinen.status, 200);
    const sonra = await call(`/api/customers/${patient.data.id}`, { cookie });
    const hareket = sonra.data.movements.find((row) => row.content === "Reçete katılımı");
    assert.equal(hareket.icerikNotu, "sabah");
    const liste = await call("/api/templates", { cookie });
    assert.equal(liste.data.templates.some((item) => item.label === "Reçete katılımı"), false);
    const yeni = await call("/api/templates", { method: "POST", cookie, body: { label: "Serum" } });
    assert.equal(yeni.status, 200);
    const tekrarListe = await call("/api/templates", { cookie });
    assert.equal(tekrarListe.data.templates.some((item) => item.label === "Serum"), true);
  } finally {
    child.kill();
  }
});

test("hasta adı baş harfleri büyük kaydolur", () => {
  assert.equal(personName("aLi BAL"), "Ali Bal");
  assert.equal(personName("IŞIK yılmaz"), "Işık Yılmaz");
  assert.equal(personName("İSMAİL"), "İsmail");
});

test("masaüstü açılışı yenilemeden ayrılır", () => {
  assert.equal(freshLaunch("?acilis=1"), true);
  assert.equal(freshLaunch("acilis=1"), true);
  assert.equal(freshLaunch(""), false);
  assert.equal(freshLaunch("?from=2026-11-01"), false);
  const screen = fs.readFileSync(path.join("public", "app.js"), "utf8");
  assert.match(screen, /freshLaunch\(location\.search\)/);
  assert.match(screen, /\/api\/logout/);
  assert.equal(screen.includes("localStorage.setItem(\"password\""), false);
  assert.equal(screen.includes("sessionStorage.setItem(\"password\""), false);
  assert.match(fs.readFileSync(path.join("kurulum", "Veresiye.url"), "utf8"), /acilis=1/);
  assert.match(fs.readFileSync(path.join("terminal", "VeresiyeTerminal.cs"), "utf8"), /\/\?acilis=1/);
});

test("oturum sunucu yeniden açılınca durur ve çıkışta silinir", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "oturum-")), "v.db");
  const db = openDatabase(file);
  const now = Date.now();
  const createdAt = new Date(now - 60_000).toISOString();
  const expiresAt = new Date(now + 16 * 60 * 60 * 1000).toISOString();
  const login = hashPassword("giris1");
  const userId = createUser(db, {
    username: "eczaci", displayName: "Eczacı", passwordHash: login.hash, passwordSalt: login.salt,
    role: "owner", createdAt,
  });
  createSession(db, {
    token: "ana-oturum", userId, machine: "Ana makina", createdAt, expiresAt,
  });
  createSession(db, {
    token: "terminal-oturum", userId, machine: "PC2", createdAt, expiresAt,
  });
  createSession(db, {
    token: "eski-oturum", userId, machine: "PC3",
    createdAt, expiresAt: new Date(now - 1000).toISOString(),
  });
  db.close();
  const again = openDatabase(file);
  assert.equal(getSession(again, "ana-oturum").machine, "Ana makina");
  assert.equal(getSession(again, "terminal-oturum").machine, "PC2");
  assert.equal(getSession(again, "eski-oturum"), null);
  assert.equal(Number(again.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token = ?").get("eski-oturum").n), 0);
  deleteSession(again, "ana-oturum");
  assert.equal(getSession(again, "ana-oturum"), null);
  assert.equal(getSession(again, "terminal-oturum").machine, "PC2");
  again.close();
});

test("personel silinince oturum ve hatırlatma kayıtları kalkar", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "personel-sil-")), "v.db");
  const db = openDatabase(file);
  const login = hashPassword("giris1");
  createUser(db, {
    username: "eczaci", displayName: "Eczacı", passwordHash: login.hash, passwordSalt: login.salt,
    role: "owner", createdAt: "2026-11-10T12:00:00.000Z",
  });
  const personel = hashPassword("personel");
  const staffId = createUser(db, {
    username: "ayse", displayName: "Ayşe", passwordHash: personel.hash, passwordSalt: personel.salt,
    role: "staff", createdAt: "2026-11-10T12:00:00.000Z",
  });
  createSession(db, {
    token: "staff-oturum",
    userId: staffId,
    machine: "PC2",
    createdAt: "2026-11-10T12:00:00.000Z",
    expiresAt: "2099-01-01T00:00:00.000Z",
  });
  const sahipRet = deleteStaffUser(db, 1);
  assert.equal(sahipRet.tamam, false);
  const sonuc = deleteStaffUser(db, staffId);
  assert.equal(sonuc.tamam, true);
  assert.equal(sonuc.ad, "Ayşe");
  assert.equal(db.prepare("SELECT id FROM users WHERE id = ?").get(staffId), undefined);
  assert.equal(db.prepare("SELECT token FROM sessions WHERE user_id = ?").get(staffId), undefined);
  db.close();
});

test("gün sonu hareketleri tür tür ayrılır", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gunsonu-")), "v.db");
  const db = openDatabase(file);
  const customerId = insertCustomer(db, {
    name: "Aralik Deneme", phone: "5321112200", note: "", createdAt: "2026-11-10T12:00:00.000Z",
    userId: null, userName: "Test", machine: "Ana makina",
  });
  const stamp = "2026-11-10T18:00:00.000Z";
  const add = (type, amount, rounded, content, at) => insertMovement(db, {
    customerId, memberId: null, memberName: "Aralik Deneme", type, content,
    amountKurus: amount, roundedKurus: rounded, roundingKurus: rounded == null ? null : amount - rounded,
    remindOn: null, createdAt: at, userId: null, userName: "Test", machine: "Ana makina",
  });
  add("veresiye", 40500, 40000, "İlaç", stamp);
  add("tahsilat", 2000, null, "Nakit", stamp);
  add("iade", 3000, null, "İade", stamp);
  add("yuvarlama", 1500, null, "Yuvarlama", stamp);
  const removed = add("tahsilat", 99900, null, "Silinen", stamp);
  markDeleted(db, removed, stamp, "Test", 1);
  add("tahsilat", 100, null, "Önceki gün", "2026-11-09T20:59:59.000Z");
  add("tahsilat", 700, null, "Sonraki gün", "2026-11-10T21:00:00.000Z");
  const [from, to] = dayBounds("2026-11-10", "2026-11-10");
  const rows = listRangeMovements(db, from, to);
  assert.deepEqual(rows.map((row) => row.type), ["veresiye", "tahsilat", "iade", "yuvarlama"]);
  assert.equal(rows.every((row) => row.customerName === "Aralik Deneme"), true);
  assert.equal(rows[0].id < rows[1].id, true);
  assert.equal(rows[0].enteredKurus, 40500);
  assert.equal(rows[0].entryRoundingKurus, 500);
  assert.equal(rows[0].amountKurus, 40000);
  const sum = (type) => rows.filter((row) => row.type === type).reduce((total, row) => total + row.amountKurus, 0);
  assert.equal(sum("veresiye"), 40000);
  assert.equal(sum("tahsilat"), 2000);
  assert.equal(sum("iade"), 3000);
  assert.equal(sum("iskonto"), 0);
  assert.equal(sum("yuvarlama"), 1500);
  assert.equal(sum("veresiye") + sum("iade") - sum("tahsilat") - sum("iskonto") - sum("yuvarlama"), 39500);
  const old = totals(db, from, to);
  assert.equal(old.veresiye, 40000);
  assert.equal(old.tahsilat, 2000);
  assert.equal(old.yuvarlama, 2000);
  const next = listRangeMovements(db, ...dayBounds("2026-11-11", "2026-11-11"));
  assert.deepEqual(next.map((row) => row.amountKurus), [700]);
  const empty = listRangeMovements(db, ...dayBounds("2026-11-01", "2026-11-01"));
  assert.equal(empty.length, 0);
  db.close();
  const screen = fs.readFileSync(path.join("public", "app.js"), "utf8");
  const css = fs.readFileSync(path.join("public", "app.css"), "utf8");
  assert.match(screen, /row\.type === kind/);
  assert.match(screen, /Dönem Bakiye Etkisi/);
  assert.match(screen, /Bu aralıkta kayıt yok\./);
  assert.match(screen, /save-day-pdf/);
  assert.match(screen, /print-day-page/);
  assert.match(screen, /data-act="gunsonu-pad"/);
  assert.match(screen, /GUNSONU_PAD_ANA/);
  assert.match(screen, /function gunsonuPadListesi/);
  assert.match(screen, /class="statement-sheet day-sheet"/);
  assert.equal(screen.includes("Kasa toplamı"), false);
  assert.match(css, /#print-host \{ display: block; \}/);
  assert.match(css, /A4 portrait/);
  assert.match(css, /table-header-group/);
});

test("işlem defteri hareketi denetim kaydından ayrı tutar", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "defter-")), "v.db");
  const db = openDatabase(file);
  const customerId = insertCustomer(db, {
    name: "Aralik Deneme", phone: "5321112201", note: "", createdAt: "2026-11-10T12:00:00.000Z",
    userId: null, userName: "Test", machine: "Ana makina",
  });
  const stamp = "2026-11-10T18:00:00.000Z";
  const add = (type, amount, rounded, content, at, userName) => insertMovement(db, {
    customerId, memberId: null, memberName: "Aralik Deneme", type, content,
    amountKurus: amount, roundedKurus: rounded, roundingKurus: rounded == null ? null : amount - rounded,
    remindOn: null, createdAt: at, userId: null, userName, machine: "Ana makina",
  });
  add("veresiye", 40500, 40000, "İlaç", stamp, "Eczacı");
  add("tahsilat", 2000, null, "Nakit", stamp, "Ayşe");
  add("iade", 3000, null, "İade", stamp, "Ayşe");
  add("iskonto", 0, null, "İskonto", stamp, "Ayşe");
  add("yuvarlama", 1500, null, "Yuvarlama", stamp, "Ayşe");
  const removed = add("tahsilat", 99900, null, "Silinen", stamp, "Ayşe");
  markDeleted(db, removed, stamp, "Eczacı", 1);
  add("tahsilat", 100, null, "Önceki gün", "2026-11-09T20:59:59.000Z", "Ayşe");
  add("tahsilat", 700, null, "Sonraki gün", "2026-11-10T21:00:00.000Z", "Ayşe");
  insertAudit(db, {
    at: stamp, userId: null, userName: "Eczacı", machine: "Ana makina",
    action: "veresiye", entity: "movement", entityId: 1, summary: "Aralik Deneme veresiye 400,00 TL",
  });
  const [from, to] = dayBounds("2026-11-10", "2026-11-10");
  const rows = listLedgerMovements(db, from, to);
  assert.deepEqual(rows.map((row) => [row.type, row.userName]), [
    ["veresiye", "Eczacı"],
    ["tahsilat", "Ayşe"],
    ["iade", "Ayşe"],
    ["iskonto", "Ayşe"],
    ["yuvarlama", "Ayşe"],
  ]);
  assert.equal(rows[0].id < rows[1].id, true);
  assert.equal(rows[0].enteredKurus, 40500);
  assert.equal(rows[0].entryRoundingKurus, 500);
  assert.equal(rows[0].amountKurus, 40000);
  const sum = (type) => rows.filter((row) => row.type === type).reduce((total, row) => total + row.amountKurus, 0);
  assert.equal(sum("veresiye"), 40000);
  assert.equal(sum("tahsilat"), 2000);
  assert.equal(sum("iade"), 3000);
  assert.equal(sum("iskonto"), 0);
  assert.equal(sum("yuvarlama"), 1500);
  assert.equal(rows.filter((row) => row.content === "Silinen").length, 0);
  assert.equal(rows.length, 5);
  const dayReport = listRangeMovements(db, from, to);
  assert.equal(Object.hasOwn(dayReport[0], "userName"), false);
  const old = totals(db, from, to);
  assert.equal(old.veresiye, 40000);
  assert.equal(old.yuvarlama, 2000);
  assert.equal(customerBalance(db, customerId), 38700);
  assert.deepEqual(listLedgerMovements(db, ...dayBounds("2026-11-11", "2026-11-11")).map((row) => row.content), ["Sonraki gün"]);
  assert.equal(listLedgerMovements(db, ...dayBounds("2026-11-01", "2026-11-01")).length, 0);
  db.close();
  const screen = fs.readFileSync(path.join("public", "app.js"), "utf8");
  assert.match(screen, /\/api\/ledger/);
  assert.match(screen, /state\.ledgerKind = target\.dataset\.kind/);
  assert.match(screen, /class="statement-sheet ledger-sheet"/);
  assert.match(screen, /save-ledger-pdf/);
  assert.equal(screen.includes("state.reportKind = state.ledgerKind"), false);
  assert.equal(screen.includes("state.ledgerKind = state.reportKind"), false);
});

test("eft havale tahsilatı bakiyeyi nakit ve kredi gibi düşürür", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "eft-")), "v.db");
  const db = openDatabase(file);
  const customerId = insertCustomer(db, {
    name: "Aralik Deneme", phone: "5321112202", note: "", createdAt: "2026-11-14T12:00:00.000Z",
    userId: null, userName: "Test", machine: "Ana makina",
  });
  const stamp = "2026-11-14T12:00:00.000Z";
  const add = (type, amount, content) => insertMovement(db, {
    customerId, memberId: null, memberName: "Aralik Deneme", type, content,
    amountKurus: amount, roundedKurus: type === "veresiye" ? amount : null, roundingKurus: type === "veresiye" ? 0 : null,
    remindOn: null, createdAt: stamp, userId: null, userName: "Eczacı", machine: "Ana makina",
  });
  add("veresiye", 10000, "İlaç");
  add("tahsilat", 1000, "Nakit");
  add("tahsilat", 2000, "Kredi");
  add("tahsilat", 3000, "EFT / Havale");
  add("tahsilat", 500, "");
  const rows = listLedgerMovements(db, null, null);
  assert.deepEqual(rows.filter((row) => row.type === "tahsilat").map((row) => row.content), ["Nakit", "Kredi", "EFT / Havale", ""]);
  assert.equal(customerBalance(db, customerId), 3500);
  assert.equal(totals(db, null, null).tahsilat, 6500);
  const range = statementRange(db, customerId, "2026-11-14", "2026-11-14");
  assert.equal(range.totals.tahsilat, 6500);
  assert.equal(range.closing, 3500);
  db.close();
  const screen = fs.readFileSync(path.join("public", "app.js"), "utf8");
  const server = fs.readFileSync(path.join("src", "server.js"), "utf8");
  assert.match(screen, /channelChoice\("eft", "EFT \/ Havale"\)/);
  assert.match(server, /eft: "EFT \/ Havale"/);
});

test("nakit kredi ve eft tahsilatı aynı bakiyeyi kullanır", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-eft-"));
  const port = 8806;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DATA: path.join(root, "v.db"),
      VERESIYE_BACKUP: path.join(root, "yedek"),
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
      child.stdout.on("data", () => {
        if (log.includes("Veresiye hazır")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const base = `http://127.0.0.1:${port}`;
    const call = async (path, options = {}) => {
      const response = await fetch(base + path, {
        method: options.method || "GET",
        headers: {
          "Content-Type": "application/json",
          ...(options.cookie ? { Cookie: options.cookie } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      const setCookie = response.headers.getSetCookie?.() || [];
      const data = await response.json();
      return { status: response.status, data, cookie: setCookie[0]?.split(";")[0] || options.cookie };
    };
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    const cookie = setup.cookie;
    const staff = await call("/api/staff", {
      method: "POST",
      cookie,
      body: { displayName: "Ayşe", username: "ayse", password: "personel", actionPassword: "yetkili" },
    });
    assert.equal(staff.status, 200);
    const desks = await call("/api/machines", {
      method: "POST",
      cookie,
      body: { actionPassword: "yetkili", machines: { PC2: staff.data.id, PC3: "", PC4: "" } },
    });
    assert.equal(desks.status, 200);
    const patient = await call("/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Aralik Deneme", phone: "5321112203", note: "" },
    });
    const debt = await call("/api/veresiye", {
      method: "POST",
      cookie,
      body: { customerId: patient.data.id, content: "İlaç", amount: "100", rounded: "100", remindDays: 0, requestId: "eft-veresiye-1" },
    });
    assert.equal(debt.data.balance, 10000);
    const pay = async (channel, amount, requestId, jar = cookie) => call("/api/tahsilat", {
      method: "POST",
      cookie: jar,
      body: { customerId: patient.data.id, amount, writeoff: "0", channel, requestId },
    });
    const nakit = await pay("nakit", "10", "eft-nakit-1");
    assert.equal(nakit.status, 200);
    assert.equal(nakit.data.balance, 9000);
    const kredi = await pay("kredi", "20", "eft-kredi-1");
    assert.equal(kredi.data.balance, 7000);
    const eft = await pay("eft", "30", "eft-eft-1");
    assert.equal(eft.data.balance, 4000);
    const replay = await pay("eft", "30", "eft-eft-1");
    assert.equal(replay.data.balance, 4000);
    const staffLogin = await call("/api/login", {
      method: "POST",
      body: { username: "ayse", password: "personel", machine: "PC2" },
    });
    const staffPay = await pay("eft", "10", "eft-personel-1", staffLogin.cookie);
    assert.equal(staffPay.status, 200);
    assert.equal(staffPay.data.balance, 3000);
    const ledger = await call("/api/ledger?scope=all", { cookie });
    assert.deepEqual(
      ledger.data.movements.filter((row) => row.type === "tahsilat").map((row) => row.content),
      ["Nakit", "Kredi", "EFT / Havale", "EFT / Havale"],
    );
    const staffLedger = await call("/api/ledger?scope=all", { cookie: staffLogin.cookie });
    assert.equal(staffLedger.status, 403);
    const report = await call("/api/report?scope=all", { cookie: staffLogin.cookie });
    assert.equal(report.status, 200);
    assert.equal(report.data.totals.tahsilat, 7000);
    assert.equal(report.data.deleted, undefined);
    const statement = await call(`/api/customers/${patient.data.id}/statement?from=2000-01-01&to=2099-12-31`, { cookie });
    assert.equal(statement.data.closing, 3000);
    assert.equal(statement.data.totals.tahsilat, 7000);
  } finally {
    child.kill();
  }
});

test("ekstre yazdır bu ayın başından bugüne açılır", () => {
  assert.deepEqual(statementPreset("2026-11-14"), { from: "2026-11-01", to: "2026-11-14" });
  const screen = fs.readFileSync(path.join("public", "app.js"), "utf8");
  const tahsil = screen.indexOf(">Tahsilat yap</button>");
  const yazdir = screen.indexOf('data-act="print-statement">Ekstre Yazdır</button>');
  assert.ok(tahsil > 0 && yazdir > tahsil);
  assert.match(screen, /act === "print-statement"/);
  assert.match(screen, /statement\?from=/);
  assert.match(screen, /Açılış bakiyesi/);
  assert.match(screen, /Kapanış bakiyesi/);
  assert.match(screen, /İskonto/);
  assert.match(screen, /data-act="save-statement-pdf">PDF Kaydet/);
  assert.match(screen, /data-act="print-statement-page">Yazdır/);
  assert.match(screen, /window\.print\(\)/);
  assert.match(screen, /esc\(row\.content \|\| ""\)/);
  const css = fs.readFileSync(path.join("public", "app.css"), "utf8");
  const printAt = css.indexOf("@media print");
  assert.ok(printAt > css.indexOf(".btn.sheet"));
  const printCss = css.slice(printAt);
  assert.match(printCss, /size:\s*A4 portrait/);
  assert.match(printCss, /table-header-group/);
  assert.match(printCss, /break-inside:\s*avoid/);
  assert.match(printCss, /counter\(page\) " \/ " counter\(pages\)/);
  assert.match(printCss, /\.shell/);
  assert.equal(printCss.includes(".name-line {"), false);
});

test("hasta notu yalnızca ilk harfi büyütür", () => {
  assert.equal(patientNote("DÜZENLİ KONTROL EDİLECEK"), "Düzenli kontrol edilecek");
  assert.equal(patientNote("düzenli kontrol edilecek"), "Düzenli kontrol edilecek");
  assert.equal(patientNote("ÖZEL NOT: SABAH ARANACAK"), "Özel not: sabah aranacak");
  assert.equal(patientNote("AİLE İLE GÖRÜŞÜLDÜ"), "Aile ile görüşüldü");
  assert.equal(patientNote("ilaçlarını HER GÜN kullanıyor"), "İlaçlarını her gün kullanıyor");
  assert.equal(patientNote("ÇOCUKLARINA TESLİM EDİLECEK"), "Çocuklarına teslim edilecek");
  assert.equal(patientNote("  IŞIK yanıyor  "), "Işık yanıyor");
  assert.equal(patientNote("   "), "");
  assert.equal(patientNote(""), "");
  assert.equal(personName("aLi BAL"), "Ali Bal");
});

test("para yazısı kuruşa döner", () => {
  assert.equal(parseMoney("405"), 40500);
  assert.equal(parseMoney("1.234,50"), 123450);
  assert.equal(parseMoney("405,5"), 40550);
  assert.equal(parseMoney("100.000.000,00"), 10000000000);
  assert.equal(parseMoney("-1"), null);
});

test("tutar yazılırken binlik nokta ve kuruş ayrılır", () => {
  const yaz = (alan, tus) => {
    const raw = alan.text.slice(0, alan.caret) + tus + alan.text.slice(alan.caret);
    return paraMaske(raw, alan.caret + tus.length);
  };
  const sil = (alan) => paraMaske(alan.text.slice(0, alan.caret - 1) + alan.text.slice(alan.caret), alan.caret - 1);
  let alan = { text: "", caret: 0 };
  for (const tus of "500000") alan = yaz(alan, tus);
  assert.equal(alan.text, "500.000,00");
  assert.equal(alan.caret, alan.text.indexOf(","));
  alan = yaz(alan, "0");
  assert.equal(alan.text, "5.000.000,00");
  assert.equal(alan.caret, alan.text.indexOf(","));
  alan = sil(alan);
  assert.equal(alan.text, "500.000,00");
  alan = paraMaske("500,50", "500,50".length);
  assert.equal(alan.text, "500,50");
  alan = yaz({ text: "500,00", caret: 4 }, "5");
  assert.equal(alan.text, "500,50");
});

test("not araması Türkçe karakteri katlar", () => {
  assert.equal(fold("Mahalle Bakkalı").includes(fold("bakkal")), true);
});

test("18.15 öncesi yedek dilimi bir önceki gündür", () => {
  assert.equal(backupSlotDay(new Date("2026-11-13T15:14:00Z")), "2026-11-12");
  assert.equal(backupSlotDay(new Date("2026-11-13T15:15:00Z")), "2026-11-13");
});

test("31. yedek en eski dosyayı siler", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yedek-"));
  for (let index = 0; index < 31; index += 1) {
    const file = path.join(dir, index < 30 ? `veresiye-2026-01-${String(index + 1).padStart(2, "0")}.db` : "veresiye-2026-02-01.db");
    fs.writeFileSync(file, String(index));
    const time = new Date(2026, 0, index + 1);
    fs.utimesSync(file, time, time);
  }
  rotateFiles(dir, /^veresiye-\d{4}-\d{2}-\d{2}\.db$/, 30);
  const left = fs.readdirSync(dir).sort();
  assert.equal(left.length, 30);
  assert.equal(left.includes("veresiye-2026-01-01.db"), false);
  assert.equal(left.includes("veresiye-2026-02-01.db"), true);
});

test("bakiye yuvarlanmış tutardan yürür", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "db-")), "v.db");
  const db = openDatabase(file);
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO customers (name, name_fold, phone, note, note_fold, created_at) VALUES ('Ali Bal', 'ali bal', '5321112233', 'mahalle bakkalı', 'mahalle bakkali', ?)`).run(now);
  insertMovement(db, {
    customerId: 1, memberId: null, memberName: "Ali Bal", type: "veresiye", content: "ELDEN",
    amountKurus: 40500, roundedKurus: 40000, roundingKurus: 500, remindOn: "2026-12-13",
    createdAt: now, userId: 1, userName: "Eczacı", machine: "Ana makina",
  });
  assert.equal(customerBalance(db, 1), 40000);
  insertMovement(db, {
    customerId: 1, memberId: null, memberName: "Ali Bal", type: "tahsilat", content: "Tahsilat",
    amountKurus: 40000, roundedKurus: null, roundingKurus: null, remindOn: null,
    createdAt: now, userId: 1, userName: "Eczacı", machine: "PC2",
  });
  assert.equal(customerBalance(db, 1), 0);
  db.close();
});

test("tarih aralığı açılış ve kapanış bakiyesini aynı formülle kurar", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ekstre-")), "v.db");
  const db = openDatabase(file);
  const stamp = "2026-11-14T09:00:00.000Z";
  insertCustomer(db, {
    name: "Aralik Deneme", phone: "5321112277", note: "", createdAt: stamp,
    userId: 1, userName: "Eczacı", machine: "Ana makina",
  });
  const add = (type, amount, rounded, at) => insertMovement(db, {
    customerId: 1, memberId: null, memberName: "Aralik Deneme", type, content: type,
    amountKurus: amount, roundedKurus: rounded, roundingKurus: rounded == null ? null : amount - rounded,
    remindOn: null, createdAt: at, userId: 1, userName: "Eczacı", machine: "Ana makina",
  });
  add("veresiye", 10000, 10000, "2026-11-10T20:00:00.000Z");
  add("tahsilat", 100, null, "2026-11-10T21:00:00.000Z");
  add("veresiye", 40500, 40000, "2026-11-11T12:00:00.000Z");
  add("tahsilat", 10000, null, "2026-11-11T12:01:00.000Z");
  add("iade", 2000, null, "2026-11-11T12:02:00.000Z");
  add("iskonto", 3000, null, "2026-11-11T12:03:00.000Z");
  const deleted = add("tahsilat", 99900, null, "2026-11-11T12:04:00.000Z");
  db.prepare("UPDATE movements SET deleted_at = ? WHERE id = ?").run(stamp, deleted);
  add("yuvarlama", 4000, null, "2026-11-11T12:05:00.000Z");
  add("tahsilat", 500, null, "2026-11-12T20:30:00.000Z");
  add("veresiye", 7000, 7000, "2026-11-12T21:00:00.000Z");

  const range = statementRange(db, 1, "2026-11-11", "2026-11-12");
  assert.equal(range.opening, 10000);
  assert.deepEqual(range.movements.map((row) => row.type), ["tahsilat", "veresiye", "tahsilat", "iade", "iskonto", "yuvarlama", "tahsilat"]);
  assert.equal(range.movements.some((row) => row.deleted_at), false);
  assert.equal(range.totals.veresiye, 40000);
  assert.equal(range.totals.tahsilat, 10600);
  assert.equal(range.totals.iade, 2000);
  assert.equal(range.totals.iskonto, 3000);
  assert.equal(range.totals.yuvarlama, 4000);
  assert.equal(range.movements.filter((row) => row.type === "iskonto").length, 1);
  assert.equal(range.closing, 10000 + 40000 + 2000 - 10600 - 3000 - 4000);

  const empty = statementRange(db, 1, "2026-11-20", "2026-11-20");
  assert.equal(empty.movements.length, 0);
  assert.equal(empty.opening, customerBalance(db, 1));
  assert.equal(empty.closing, empty.opening);

  const whole = statementRange(db, 1, "2026-11-10", "2026-11-13");
  assert.equal(whole.opening, 0);
  assert.equal(whole.closing, customerBalance(db, 1));
  db.close();
});

test("ilk kurulumda 18.15 öncesi yedek bekler", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bekleyen-"));
  const db = openDatabase(path.join(root, "v.db"));
  const result = ensureScheduledBackup(db, path.join(root, "yedek"), {
    get: () => null,
    set: () => {},
  }, new Date("2026-11-13T08:00:00Z"));
  assert.equal(result.waiting, true);
  assert.equal(fs.existsSync(path.join(root, "yedek")), false);
  db.close();
});

test("geliştirme klasörü kendi verisini kullanır ve mevcut veritabanı açılır", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-gelistirme-"));
  const locations = resolveLocations({
    root,
    env: { ProgramFiles: "C:\\Program Files", ProgramData: "C:\\ProgramData" },
  });
  assert.equal(locations.installed, false);
  assert.equal(locations.dataFile, path.join(root, "data", "veresiye.db"));
  assert.equal(locations.backupDir, path.join(root, "yedekler"));
  assert.equal(locations.backupMirrorDir, null);
  assert.equal(locations.logDir, null);
  const created = openDatabase(locations.dataFile);
  checkpointDatabase(created);
  created.close();
  const db = new DatabaseSync(locations.dataFile, { readOnly: true });
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  db.close();
});

test("kurulum yolu ProgramData kullanır, ortam değişkeni onu değiştirir", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kurulum-"));
  const programFiles = path.join(base, "Program Files");
  const programData = path.join(base, "ProgramData");
  const root = path.join(programFiles, "Veresiye");
  const home = path.join(base, "Users", "eczane");
  const installed = resolveLocations({
    root,
    env: { ProgramFiles: programFiles, ProgramData: programData, USERPROFILE: home },
  });
  assert.equal(installed.installed, true);
  assert.equal(installed.dataFile, path.join(programData, "Veresiye", "veresiye.db"));
  assert.equal(installed.backupDir, path.join(programData, "Veresiye", "Yedekler"));
  assert.equal(installed.logDir, path.join(programData, "Veresiye", "Loglar"));
  assert.equal(installed.backupMirrorDir, path.join(home, "Documents", "Veresiye-Yedekler"));
  assert.equal(fs.existsSync(programData), false);
  const customData = path.join(os.tmpdir(), "veresiye-ozel", "v.db");
  const customBackup = path.join(os.tmpdir(), "veresiye-ozel-yedek");
  const customLog = path.join(os.tmpdir(), "veresiye-ozel-log");
  const overridden = resolveLocations({
    root,
    env: {
      ProgramFiles: programFiles,
      ProgramData: programData,
      VERESIYE_DATA: customData,
      VERESIYE_BACKUP: customBackup,
      VERESIYE_LOG: customLog,
    },
  });
  assert.equal(overridden.dataFile, path.resolve(customData));
  assert.equal(overridden.backupDir, path.resolve(customBackup));
  assert.equal(overridden.logDir, path.resolve(customLog));
});

test("geçici veritabanı saklanır, yedek kendi klasörüne yazılır", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-yol-"));
  const file = path.join(root, "veresiye.db");
  assert.equal(fs.existsSync(file), false);
  const now = new Date().toISOString();
  const db = openDatabase(file);
  insertCustomer(db, {
    name: "Deneme Kart",
    phone: "5550001122",
    note: "",
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  db.close();
  const again = openDatabase(file);
  assert.equal(Number(again.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
  const backupDir = path.join(root, "Yedekler");
  const settings = {
    slot: null,
    get() { return this.slot; },
    set(_key, value) { this.slot = value; },
  };
  const result = ensureScheduledBackup(again, backupDir, settings, new Date("2026-11-13T15:15:00Z"));
  assert.equal(result.ran, true);
  assert.equal(result.file, path.join(backupDir, "Gunluk", "Veresiye_13.11.2026_18.15_veresiye yedek_günlük.db"));
  assert.equal(fs.existsSync(result.file), true);
  insertCustomer(again, {
    name: "Deneme Ikinci",
    phone: "5550001133",
    note: "",
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  again.close();
  fs.writeFileSync(`${file}-wal`, "eski");
  fs.writeFileSync(`${file}-shm`, "eski");
  restoreDatabaseFile(result.file, file);
  assert.equal(fs.existsSync(`${file}-wal`), false);
  assert.equal(fs.existsSync(`${file}-shm`), false);
  const restored = openDatabase(file);
  assert.equal(Number(restored.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
  restored.close();
});

test("yarım kalan müşteri ve veresiye yazımı geri alınır", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-tx-"));
  const db = openDatabase(path.join(root, "v.db"));
  const now = new Date().toISOString();
  const kept = insertCustomer(db, {
    name: "Test Hasta",
    phone: "5551112233",
    note: "",
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  assert.throws(() => withTransaction(db, () => {
    insertMovement(db, {
      customerId: kept,
      memberId: null,
      memberName: "Test Hasta",
      type: "veresiye",
      content: "ELDEN",
      amountKurus: 10000,
      roundedKurus: 10000,
      roundingKurus: 0,
      remindOn: null,
      createdAt: now,
      userId: null,
      userName: "Test",
      machine: "Ana makina",
    });
    insertAudit(db, {
      at: now,
      userId: null,
      userName: "Test",
      machine: "Ana makina",
      action: "veresiye",
      entity: "movement",
      entityId: 1,
      summary: "yarım veresiye",
    });
    throw new Error("yarım veresiye");
  }), /yarım veresiye/);
  assert.equal(customerBalance(db, kept), 0);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM movements").get().n), 0);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM audit_log").get().n), 0);
  assert.throws(() => withTransaction(db, () => {
    insertCustomer(db, {
      name: "Yarım Kart",
      phone: "5551112244",
      note: "",
      createdAt: now,
      userId: null,
      userName: "Test",
      machine: "Ana makina",
    });
    insertAudit(db, {
      at: now,
      userId: null,
      userName: "Test",
      machine: "Ana makina",
      action: "hasta",
      entity: "customer",
      entityId: 2,
      summary: "yarım kart",
    });
    throw new Error("yarım kart");
  }), /yarım kart/);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM audit_log").get().n), 0);
  db.close();
});

test("program telefon, veresiye, tahsilat ve 24 saat kuralını uygular", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-http-"));
  const port = 8741;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DATA: path.join(root, "v.db"),
      VERESIYE_BACKUP: path.join(root, "yedek"),
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
    child.stdout.on("data", () => {
      if (log.includes("Veresiye hazır")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  assert.equal(ready, undefined);
  const base = `http://127.0.0.1:${port}`;
  const call = async (path, options = {}) => {
    const response = await fetch(base + path, {
      method: options.method || "GET",
      headers: {
        "Content-Type": "application/json",
        ...(options.cookie ? { Cookie: options.cookie } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    const data = await response.json();
    return { status: response.status, data, cookie: setCookie[0]?.split(";")[0] || options.cookie };
  };

  const setup = await call("/api/setup", {
    method: "POST",
    body: { displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
  });
  assert.equal(setup.status, 200);
  const cookie = setup.cookie;

  const missingPhone = await call("/api/customers", {
    method: "POST",
    cookie,
    body: { name: "Ali Bal", phone: "532", note: "" },
  });
  assert.equal(missingPhone.status, 400);

  const patient = await call("/api/customers", {
    method: "POST",
    cookie,
    body: { name: "aLi BAL", phone: "5321112233", note: "mahalle bakkalı" },
  });
  assert.equal(patient.status, 200);
  assert.equal(patient.data.name, "Ali Bal");
  assert.equal(patient.data.phoneDisplay, "(532)111 22 33");
  assert.equal(patient.data.note, "Mahalle bakkalı");

  const found = await call("/api/customers?q=bakkal", { cookie });
  assert.equal(found.data.customers.length, 1);

  await call(`/api/customers/${patient.data.id}/members`, {
    method: "POST",
    cookie,
    body: { name: "Ayşe Bal", relation: "Eş" },
  });

  const entry = await call("/api/veresiye", {
    method: "POST",
    cookie,
    body: {
      customerId: patient.data.id,
      memberId: 1,
      content: "REÇETE KATILIM PAYI",
      amount: "405",
      rounded: "400",
      remindDays: 0,
      requestId: "istek-test-0001",
    },
  });
  assert.equal(entry.status, 200);
  assert.equal(entry.data.balance, 40000);
  const replay = await call("/api/veresiye", {
    method: "POST",
    cookie,
    body: {
      customerId: patient.data.id,
      memberId: 1,
      content: "REÇETE KATILIM PAYI",
      amount: "405",
      rounded: "400",
      remindDays: 0,
      requestId: "istek-test-0001",
    },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.id, entry.data.id);
  assert.equal(replay.data.balance, 40000);
  const once = await call(`/api/customers/${patient.data.id}`, { cookie });
  assert.equal(once.data.movements.length, 1);
  assert.equal(once.data.customer.note, "Mahalle bakkalı");
  const patched = await call(`/api/customers/${patient.data.id}`, {
    method: "PATCH",
    cookie,
    body: { note: "  AİLE İLE GÖRÜŞÜLDÜ  " },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.note, "Aile ile görüşüldü");
  assert.equal(patched.data.name, "Ali Bal");
  const cleared = await call(`/api/customers/${patient.data.id}`, {
    method: "PATCH",
    cookie,
    body: { note: "   " },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.note, "");

  const reminders = await call("/api/reminders", { cookie });
  assert.equal(reminders.data.rows.length, 1);
  assert.equal(reminders.data.rows[0].phoneDisplay, "(532)111 22 33");

  const pay = await call("/api/tahsilat", {
    method: "POST",
    cookie,
    body: { customerId: patient.data.id, amount: "0", writeoff: "400", writeoffType: "iskonto" },
  });
  assert.equal(pay.data.balance, 0);

  const again = await call("/api/veresiye", {
    method: "POST",
    cookie,
    body: { customerId: patient.data.id, content: "ELDEN", amount: "100", rounded: "100", remindDays: 30 },
  });
  assert.equal(again.status, 200);
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  const db = openDatabase(path.join(root, "v.db"));
  db.prepare("UPDATE movements SET created_at = ? WHERE id = ?").run(old, again.data.id);
  db.close();

  const blocked = await call("/api/staff", {
    method: "POST",
    cookie,
    body: { displayName: "Ayşe", username: "ayse", password: "personel", actionPassword: "yetkili" },
  });
  assert.equal(blocked.status, 200);
  const desks = await call("/api/machines", {
    method: "POST",
    cookie,
    body: { actionPassword: "yetkili", machines: { PC2: blocked.data.id, PC3: "", PC4: "" } },
  });
  assert.equal(desks.status, 200);
  const reset = await call("/api/staff/password", {
    method: "POST",
    cookie,
    body: { id: blocked.data.id, password: "yeni1", actionPassword: "yetkili" },
  });
  assert.equal(reset.status, 200);
  const oldPass = await call("/api/login", {
    method: "POST",
    body: { username: "ayse", password: "personel", machine: "PC2" },
  });
  assert.equal(oldPass.status, 401);
  const restore = await call("/api/staff/password", {
    method: "POST",
    cookie,
    body: { id: blocked.data.id, password: "personel", actionPassword: "yetkili" },
  });
  assert.equal(restore.status, 200);
  const task = await call("/api/task-reminders", {
    method: "POST",
    cookie,
    body: { note: "Sipariş ver", year: 2027, month: 1, day: 2, hour: 1, minute: 32, alarm: true },
  });
  assert.equal(task.status, 200);
  const tasks = await call("/api/task-reminders", { cookie });
  assert.equal(tasks.data.rows.find((row) => row.note === "Sipariş ver").remindAt, "2027-01-02T01:32");
  const pending = await call("/api/task-reminders/pending", { cookie });
  assert.equal(pending.data.today.length, 0);
  assert.equal(pending.data.ringing.length, 0);
  const wrongDesk = await call("/api/login", {
    method: "POST",
    body: { username: "ayse", password: "personel", machine: "PC3" },
  });
  assert.equal(wrongDesk.status, 403);
  const staffLogin = await call("/api/login", {
    method: "POST",
    body: { username: "ayse", password: "personel", machine: "PC2" },
  });
  const staffCookie = staffLogin.cookie;
  const stolen = await call("/api/veresiye", {
    method: "POST",
    cookie: staffCookie,
    body: {
      customerId: patient.data.id,
      content: "ELDEN",
      amount: "100",
      rounded: "100",
      remindDays: 30,
      requestId: "istek-test-0001",
    },
  });
  assert.equal(stolen.status, 409);
  const missingReason = await call("/api/movements/change", {
    method: "POST",
    cookie: staffCookie,
    body: { id: again.data.id, action: "edit", version: 1, content: "ELDEN", amount: "80", rounded: "80", remindDays: 30 },
  });
  assert.equal(missingReason.status, 400);
  const edited = await call("/api/movements/change", {
    method: "POST",
    cookie: staffCookie,
    body: { id: again.data.id, action: "edit", version: 1, content: "ELDEN", amount: "80", rounded: "80", remindDays: 30, reasonCode: "tutar_hatasi", reasonNote: "" },
  });
  assert.equal(edited.data.status, "done");
  const request = await call("/api/movements/change", {
    method: "POST",
    cookie: staffCookie,
    body: { id: again.data.id, action: "delete", version: 2, reasonCode: "yanlis_hasta", reasonNote: "" },
  });
  assert.equal(request.data.status, "done");
  const still = await call(`/api/customers/${patient.data.id}`, { cookie });
  assert.equal(still.data.customer.balance, 0);
  const audit = await call("/api/audit?scope=all", { cookie });
  const editedRow = audit.data.rows.find((row) => row.action === "duzelt");
  const deletedRow = audit.data.rows.find((row) => row.action === "sil");
  assert.equal(editedRow.reasonLabel, "Tutar hatası");
  assert.equal(deletedRow.reasonLabel, "Yanlış hasta seçimi");
  assert.equal(editedRow.machine, "PC2");
  assert.equal(deletedRow.machine, "PC2");

  const after = await call(`/api/customers/${patient.data.id}`, { cookie });
  assert.equal(after.data.customer.balance, 0);

  const report = await call("/api/report?scope=all", { cookie });
  assert.ok(report.data.deleted.length >= 1);
  assert.equal(report.data.totals.veresiye, 40000);
  assert.ok(Array.isArray(report.data.movements));
  const kept = report.data.movements.find((row) => row.content === "Reçete katılım payı");
  assert.equal(kept.amountKurus, 40000);
  assert.equal(kept.enteredKurus, 40500);
  assert.equal(kept.entryRoundingKurus, 500);
  assert.equal(Object.hasOwn(kept, "userName"), false);
  assert.equal(report.data.movements.some((row) => row.content === "ELDEN"), false);
  assert.equal(report.data.totals.yuvarlama, 500);
  assert.equal(report.data.movements.filter((row) => row.type === "yuvarlama").reduce((sum, row) => sum + row.amountKurus, 0), 0);
  const staffReport = await call("/api/report?scope=all", { cookie: staffCookie });
  assert.equal(staffReport.status, 200);
  assert.equal(staffReport.data.deleted, undefined);
  assert.equal(staffReport.data.totals.veresiye, 40000);
  assert.ok(Array.isArray(staffReport.data.movements));
  const staffAudit = await call("/api/audit?scope=all", { cookie: staffCookie });
  assert.equal(staffAudit.status, 403);
  const ledger = await call("/api/ledger?scope=all", { cookie });
  assert.equal(ledger.status, 200);
  const ledgerKept = ledger.data.movements.find((row) => row.content === "Reçete katılım payı");
  assert.equal(ledgerKept.userName, "Eczacı");
  assert.equal(ledgerKept.amountKurus, 40000);
  assert.equal(ledgerKept.enteredKurus, 40500);
  assert.equal(ledger.data.movements.filter((row) => row.content === "Reçete katılım payı").length, 1);
  assert.equal(ledger.data.movements.some((row) => row.content === "ELDEN"), false);
  assert.equal(ledger.data.movements.filter((row) => row.type === "yuvarlama").reduce((sum, row) => sum + row.amountKurus, 0), 0);
  const staffLedger = await call("/api/ledger?scope=all", { cookie: staffCookie });
  assert.equal(staffLedger.status, 403);
  const backwards = await call("/api/report?scope=custom&from=2026-11-12&to=2026-11-10", { cookie });
  assert.equal(backwards.status, 400);

  const sheetPatient = await call("/api/customers", {
    method: "POST",
    cookie,
    body: { name: "Ekstre Deneme", phone: "5321112299", note: "" },
  });
  assert.equal(sheetPatient.status, 200);
  const sheetId = sheetPatient.data.id;
  const debt = await call("/api/veresiye", {
    method: "POST",
    cookie,
    body: { customerId: sheetId, content: "Ekstre", amount: "405", rounded: "400", remindDays: 0 },
  });
  assert.equal(debt.status, 200);
  assert.equal(debt.data.balance, 40000);
  const preview = await call(`/api/customers/${sheetId}/statement?from=2000-01-01&to=2099-12-31`, { cookie });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.pharmacy, "");
  assert.equal(preview.data.customer.name, "Ekstre Deneme");
  assert.equal(preview.data.customer.phoneDisplay, "(532)111 22 99");
  assert.equal(preview.data.opening, 0);
  assert.equal(preview.data.closing, 40000);
  assert.equal(preview.data.movements.length, 1);
  assert.equal(preview.data.movements[0].type, "veresiye");
  assert.equal(preview.data.movements[0].amountKurus, 40000);
  const quiet = await call(`/api/customers/${sheetId}/statement?from=2099-01-01&to=2099-01-02`, { cookie });
  assert.equal(quiet.data.movements.length, 0);
  assert.equal(quiet.data.opening, 40000);
  assert.equal(quiet.data.closing, quiet.data.opening);
  const card = await call(`/api/customers/${sheetId}`, { cookie });
  assert.equal(card.data.customer.balance, 40000);
  assert.equal(card.data.movements.length, 1);
  const paid = await call("/api/tahsilat", {
    method: "POST",
    cookie,
    body: { customerId: sheetId, amount: "10", writeoff: "0" },
  });
  assert.equal(paid.status, 200);
  assert.equal(paid.data.balance, 39000);
  const ownerStill = await call("/api/me", { cookie });
  assert.equal(ownerStill.data.user.role, "owner");
  const staffStill = await call("/api/me", { cookie: staffCookie });
  assert.equal(staffStill.data.user.role, "staff");
  const ownerOut = await call("/api/logout", { method: "POST", cookie });
  assert.equal(ownerOut.status, 200);
  const ownerGone = await call("/api/me", { cookie });
  assert.equal(ownerGone.data.user, null);
  const ownerHome = await call("/api/home", { cookie });
  assert.equal(ownerHome.status, 401);
  const staffAfter = await call("/api/me", { cookie: staffCookie });
  assert.equal(staffAfter.data.user.username, "ayse");
  const wrong = await call("/api/login", {
    method: "POST",
    body: { username: "eczaci", password: "yanlis", machine: "Ana makina" },
  });
  assert.equal(wrong.status, 401);

  const ownerBack = await call("/api/login", {
    method: "POST",
    body: { username: "eczaci", password: "giris", machine: "Ana makina" },
  });
  assert.equal(ownerBack.status, 200);
  const sil = await call("/api/staff/delete", {
    method: "POST",
    cookie: ownerBack.cookie,
    body: { id: blocked.data.id, actionPassword: "yetkili" },
  });
  assert.equal(sil.status, 200);
  const silindiLogin = await call("/api/login", {
    method: "POST",
    body: { username: "ayse", password: "personel", machine: "PC2" },
  });
  assert.equal(silindiLogin.status, 401);
  const ayarlar = await call("/api/settings", { cookie: ownerBack.cookie });
  assert.equal(ayarlar.status, 200);
  assert.equal(ayarlar.data.users.some((user) => user.username === "ayse"), false);
  assert.equal(ayarlar.data.machines?.PC2 ?? null, null);
  const staffGone = await call("/api/me", { cookie: staffCookie });
  assert.equal(staffGone.data.user, null);

  await new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill();
  });
});

test("eşzamanlı düzenleme ve tahsilat bakiyeyi bozmaz", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-es-"));
  const port = 8755;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DATA: path.join(root, "v.db"),
      VERESIYE_BACKUP: path.join(root, "yedek"),
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
    child.stdout.on("data", () => {
      if (log.includes("Veresiye hazır")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  const call = async (urlPath, options = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method: options.method || "GET",
      headers: {
        "Content-Type": "application/json",
        ...(options.cookie ? { Cookie: options.cookie } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    const data = await response.json();
    return { status: response.status, data, cookie: setCookie[0]?.split(";")[0] || options.cookie };
  };
  try {
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Test Eczacı", username: "testeci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    assert.equal(setup.status, 200);
    const cookie = setup.cookie;
    const patient = await call("/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Deneme Kart", phone: "5550001144", note: "" },
    });
    const opened = await call("/api/veresiye", {
      method: "POST",
      cookie,
      body: {
        customerId: patient.data.id,
        content: "ELDEN",
        amount: "100",
        rounded: "100",
        remindDays: 30,
        requestId: "veresiye-es-0001",
      },
    });
    assert.equal(opened.data.balance, 10000);
    const sheet = await call(`/api/customers/${patient.data.id}`, { cookie });
    const movement = sheet.data.movements[0];
    assert.equal(movement.version, 1);
    const edit = (rounded, version) => call("/api/movements/change", {
      method: "POST",
      cookie,
      body: {
        id: movement.id,
        action: "edit",
        version,
        content: "ELDEN",
        amount: "100",
        rounded,
        remindDays: 30,
        actionPassword: "yetkili",
      },
    });
    const [first, second] = await Promise.all([edit("80", 1), edit("60", 1)]);
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const conflict = first.status === 409 ? first : second;
    assert.equal(conflict.data.error, "Bu kayıt başka bir kullanıcı tarafından değiştirildi. Lütfen yeniden görüntüleyin.");
    const afterEdit = await call(`/api/customers/${patient.data.id}`, { cookie });
    assert.equal(afterEdit.data.movements.length, 1);
    assert.equal(afterEdit.data.movements[0].version, 2);
    assert.ok([8000, 6000].includes(afterEdit.data.customer.balance));
    const stale = await edit("50", 1);
    assert.equal(stale.status, 409);
    const still = await call(`/api/customers/${patient.data.id}`, { cookie });
    assert.equal(still.data.customer.balance, afterEdit.data.customer.balance);
    const removed = await call("/api/movements/change", {
      method: "POST",
      cookie,
      body: { id: movement.id, action: "delete", version: 2, actionPassword: "yetkili" },
    });
    assert.equal(removed.status, 200);
    const again = await call("/api/movements/change", {
      method: "POST",
      cookie,
      body: { id: movement.id, action: "delete", version: 2, actionPassword: "yetkili" },
    });
    assert.equal(again.status, 400);

    const payPatient = await call("/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Deneme Tahsilat", phone: "5550001155", note: "" },
    });
    await call("/api/veresiye", {
      method: "POST",
      cookie,
      body: {
        customerId: payPatient.data.id,
        content: "ELDEN",
        amount: "100",
        rounded: "100",
        remindDays: 0,
        requestId: "veresiye-es-0002",
      },
    });
    const pay = (amount, requestId) => call("/api/tahsilat", {
      method: "POST",
      cookie,
      body: { customerId: payPatient.data.id, amount, writeoff: "0", channel: "nakit", requestId },
    });
    const payments = await Promise.all([pay("80", "tahsilat-es-0001"), pay("80", "tahsilat-es-0002")]);
    assert.deepEqual(payments.map((item) => item.status).sort(), [200, 400]);
    const paid = await call(`/api/customers/${payPatient.data.id}`, { cookie });
    assert.equal(paid.data.customer.balance, 2000);
    const entries = await Promise.all([
      call("/api/veresiye", {
        method: "POST",
        cookie,
        body: { customerId: payPatient.data.id, content: "DENEME BIR", amount: "30", rounded: "30", remindDays: 0, requestId: "veresiye-es-0003" },
      }),
      call("/api/veresiye", {
        method: "POST",
        cookie,
        body: { customerId: payPatient.data.id, content: "DENEME IKI", amount: "20", rounded: "20", remindDays: 0, requestId: "veresiye-es-0004" },
      }),
    ]);
    assert.deepEqual(entries.map((item) => item.status), [200, 200]);
    const doubled = await Promise.all([
      call("/api/veresiye", {
        method: "POST",
        cookie,
        body: { customerId: payPatient.data.id, content: "DENEME UC", amount: "10", rounded: "10", remindDays: 0, requestId: "veresiye-es-0005" },
      }),
      call("/api/veresiye", {
        method: "POST",
        cookie,
        body: { customerId: payPatient.data.id, content: "DENEME UC", amount: "10", rounded: "10", remindDays: 0, requestId: "veresiye-es-0005" },
      }),
    ]);
    assert.deepEqual(doubled.map((item) => item.status), [200, 200]);
    const finalSheet = await call(`/api/customers/${payPatient.data.id}`, { cookie });
    assert.equal(finalSheet.data.movements.filter((row) => row.content === "Deneme uc").length, 1);
    assert.equal(finalSheet.data.customer.balance, 8000);
    const db = new DatabaseSync(path.join(root, "v.db"), { readOnly: true });
    const edits = Number(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'duzelt'").get().n);
    const stored = Number(db.prepare("SELECT rounded_kurus FROM movements WHERE id = ?").get(movement.id).rounded_kurus);
    db.close();
    assert.equal(edits, 1);
    assert.equal(stored, afterEdit.data.customer.balance);
  } finally {
    await new Promise((resolve) => {
      child.once("exit", resolve);
      child.kill();
    });
  }
});

test("beşinci bilgisayar eklenir, kapanınca işlem yapamaz", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-pc-"));
  const port = 8756;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DATA: path.join(root, "v.db"),
      VERESIYE_BACKUP: path.join(root, "yedek"),
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
    child.stdout.on("data", () => {
      if (log.includes("Veresiye hazır")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  const call = async (urlPath, options = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method: options.method || "GET",
      headers: {
        "Content-Type": "application/json",
        ...(options.cookie ? { Cookie: options.cookie } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    const data = await response.json();
    return { status: response.status, data, cookie: setCookie[0]?.split(";")[0] || options.cookie };
  };
  try {
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Test Eczacı", username: "testeci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    const cookie = setup.cookie;
    const status = await call("/api/status");
    assert.equal(status.data.machines.includes("PC5"), false);
    const added = await call("/api/machines", {
      method: "POST",
      cookie,
      body: { op: "add", name: "PC5", actionPassword: "yetkili" },
    });
    assert.equal(added.status, 200);
    const afterAdd = await call("/api/status");
    assert.equal(afterAdd.data.machines.includes("PC5"), true);
    const staff = await call("/api/staff", {
      method: "POST",
      cookie,
      body: { displayName: "Deneme Personel", username: "deneme", password: "personel", actionPassword: "yetkili" },
    });
    const assigned = await call("/api/machines", {
      method: "POST",
      cookie,
      body: { actionPassword: "yetkili", machines: { PC2: "", PC3: "", PC4: "", PC5: staff.data.id } },
    });
    assert.equal(assigned.status, 200);
    const onFifth = await call("/api/login", {
      method: "POST",
      body: { username: "deneme", password: "personel", machine: "PC5" },
    });
    assert.equal(onFifth.status, 200);
    const other = await call("/api/login", {
      method: "POST",
      body: { username: "deneme", password: "personel", machine: "PC2" },
    });
    assert.equal(other.status, 403);
    const closed = await call("/api/machines", {
      method: "POST",
      cookie,
      body: { op: "active", name: "PC5", active: false, actionPassword: "yetkili" },
    });
    assert.equal(closed.status, 200);
    const blocked = await call("/api/login", {
      method: "POST",
      body: { username: "deneme", password: "personel", machine: "PC5" },
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.error, "Bu bilgisayar kullanıma kapalı.");
    const stale = await call("/api/home", { cookie: onFifth.cookie });
    assert.equal(stale.status, 401);
    const ownerClosed = await call("/api/login", {
      method: "POST",
      body: { username: "testeci", password: "giris", machine: "PC5" },
    });
    assert.equal(ownerClosed.status, 403);
    const patient = await call("/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Deneme Kart", phone: "5550001166", note: "" },
    });
    const body = {
      customerId: patient.data.id,
      content: "ELDEN",
      amount: "15",
      rounded: "15",
      remindDays: 0,
      requestId: "veresiye-kopuk-0001",
    };
    const first = await call("/api/veresiye", { method: "POST", cookie, body });
    const retry = await call("/api/veresiye", { method: "POST", cookie, body });
    assert.equal(first.status, 200);
    assert.equal(retry.status, 200);
    assert.equal(retry.data.id, first.data.id);
    const sheet = await call(`/api/customers/${patient.data.id}`, { cookie });
    assert.equal(sheet.data.movements.length, 1);
    assert.equal(sheet.data.customer.balance, 1500);
  } finally {
    await new Promise((resolve) => {
      child.once("exit", resolve);
      child.kill();
    });
  }
});

test("on bin kayıtta arama, bakiye ve on eşzamanlı işlem tutarlı kalır", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-olcek-"));
  const file = path.join(root, "v.db");
  const db = openDatabase(file);
  const now = "2026-11-14T00:00:00.000Z";
  const expectedOf = (index) => 10000 + (index % 3 === 0 ? 4000 : 0) - (index % 5 === 0 ? 2500 : 0);
  db.exec("BEGIN");
  const customer = db.prepare("INSERT INTO customers (name, name_fold, phone, note, note_fold, created_at) VALUES (?, ?, ?, '', '', ?)");
  const movement = db.prepare(`INSERT INTO movements (customer_id, member_id, member_name, type, content, amount_kurus, rounded_kurus, rounding_kurus, remind_on, created_at, created_by, created_by_name, machine)
    VALUES (?, NULL, ?, 'veresiye', 'ELDEN', 10000, ?, 0, NULL, ?, NULL, 'Test', 'Ana makina')`);
  const pay = db.prepare(`INSERT INTO movements (customer_id, member_id, member_name, type, content, amount_kurus, rounded_kurus, rounding_kurus, remind_on, created_at, created_by, created_by_name, machine)
    VALUES (?, NULL, ?, 'tahsilat', 'Nakit', 2500, NULL, NULL, NULL, ?, NULL, 'Test', 'Ana makina')`);
  for (let index = 1; index <= 10000; index += 1) {
    const name = `Hasta ${String(index).padStart(5, "0")}`;
    const id = Number(customer.run(name, name.toLocaleLowerCase("tr-TR"), String(5300000000 + index), now).lastInsertRowid);
    movement.run(id, name, 10000, now);
    if (index % 3 === 0) movement.run(id, name, 4000, now);
    if (index % 5 === 0) pay.run(id, name, now);
  }
  db.exec("COMMIT");
  const sample = db.prepare("SELECT id FROM customers WHERE name = ?").get("Hasta 05000").id;
  const expected = expectedOf(5000);
  const manual = Number(db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN type = 'veresiye' AND deleted_at IS NULL THEN rounded_kurus ELSE 0 END), 0)
      + COALESCE(SUM(CASE WHEN type = 'iade' AND deleted_at IS NULL THEN amount_kurus ELSE 0 END), 0)
      - COALESCE(SUM(CASE WHEN type IN ('tahsilat','yuvarlama','iskonto') AND deleted_at IS NULL THEN amount_kurus ELSE 0 END), 0) AS balance
    FROM movements WHERE customer_id = ?
  `).get(sample).balance);
  const listStart = performance.now();
  const list = searchCustomers(db, "");
  const listMs = Math.round(performance.now() - listStart);
  const searchStart = performance.now();
  const found = searchCustomers(db, "Hasta 05000");
  const searchMs = Math.round(performance.now() - searchStart);
  const detailStart = performance.now();
  const detail = customerDetail(db, sample);
  const detailMs = Math.round(performance.now() - detailStart);
  const balanceStart = performance.now();
  const balance = customerBalance(db, sample);
  const balanceMs = Math.round(performance.now() - balanceStart);
  assert.equal(list.length, 200);
  assert.equal(found.length, 1);
  assert.equal(found[0].balance, expected);
  assert.equal(balance, manual);
  assert.equal(detail.balance, manual);
  assert.equal(balance, expected);
  assert.ok(listMs < 80, `liste ${listMs} ms`);
  assert.ok(searchMs < 80, `arama ${searchMs} ms`);
  assert.ok(detailMs < 40, `ekstre ${detailMs} ms`);
  assert.ok(balanceMs < 20, `bakiye ${balanceMs} ms`);
  const backup = path.join(root, "Yedekler", "olcek.db");
  const copying = copyDatabaseFile(file, backup);
  const during = customerBalance(db, sample);
  const backupStart = performance.now();
  await copying;
  const backupMs = Math.round(performance.now() - backupStart);
  assert.equal(during, expected);
  const copy = new DatabaseSync(backup, { readOnly: true });
  assert.equal(copy.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(Number(copy.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 10000);
  assert.equal(Number(copy.prepare("SELECT COUNT(*) AS n FROM movements").get().n), Number(db.prepare("SELECT COUNT(*) AS n FROM movements").get().n));
  copy.close();
  db.close();
  console.log(JSON.stringify({ listMs, searchMs, detailMs, balanceMs, backupMs }));

  const port = 8757;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: { ...process.env, VERESIYE_PORT: String(port), VERESIYE_DATA: file, VERESIYE_BACKUP: path.join(root, "yedek") },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
      child.stdout.on("data", () => {
        if (log.includes("Veresiye hazır")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const call = async (urlPath, options = {}) => {
      const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
        method: options.method || "GET",
        headers: { "Content-Type": "application/json", ...(options.cookie ? { Cookie: options.cookie } : {}) },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      const data = await response.json();
      const setCookie = response.headers.getSetCookie?.() || [];
      return { status: response.status, data, cookie: setCookie[0]?.split(";")[0] || options.cookie };
    };
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Test Eczacı", username: "testeci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    const cookie = setup.cookie;
    const writes = await Promise.all(Array.from({ length: 10 }, (_, index) => call("/api/veresiye", {
      method: "POST",
      cookie,
      body: {
        customerId: index + 1,
        content: "ELDEN",
        amount: "10",
        rounded: "10",
        remindDays: 0,
        requestId: `olcek-yaz-${String(index + 1).padStart(4, "0")}`,
      },
    })));
    assert.deepEqual(writes.map((item) => item.status), Array(10).fill(200));
    const reads = await Promise.all(Array.from({ length: 10 }, (_, index) => call(`/api/customers?q=${encodeURIComponent(`Hasta ${String(index + 1).padStart(5, "0")}`)}`, { cookie })));
    assert.deepEqual(reads.map((item) => item.status), Array(10).fill(200));
    assert.ok(reads.every((item, index) => item.data.customers.some((row) => row.name === `Hasta ${String(index + 1).padStart(5, "0")}`)));
    const pair = await Promise.all([0, 1].map((index) => call("/api/veresiye", {
      method: "POST",
      cookie,
      body: {
        customerId: 2,
        content: "ELDEN",
        amount: "10",
        rounded: "10",
        remindDays: 0,
        requestId: `olcek-cift-${index}-0001`,
      },
    })));
    assert.deepEqual(pair.map((item) => item.status), [200, 200]);
    const first = await call("/api/customers/1", { cookie });
    const second = await call("/api/customers/2", { cookie });
    assert.equal(first.data.customer.balance, expectedOf(1) + 1000);
    assert.equal(second.data.customer.balance, expectedOf(2) + 3000);
  } finally {
    await new Promise((resolve) => {
      child.once("exit", resolve);
      child.kill();
    });
  }
});

test("aynı veritabanını ikinci sunucu açamaz", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kilit-"));
  const file = path.join(root, "v.db");
  const held = acquireServerLock(file, { port: 1 });
  assert.throws(() => acquireServerLock(file, { port: 2 }), /başka bir sunucuda açık/);
  held.release();
  const ended = spawn(process.execPath, ["-e", "process.exit(0)"]);
  await new Promise((resolve) => ended.once("exit", resolve));
  fs.writeFileSync(lockPathFor(file), JSON.stringify({ pid: ended.pid, port: 9 }));
  const recovered = acquireServerLock(file, { port: 3 });
  recovered.release();

  const first = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: { ...process.env, VERESIYE_PORT: "8762", VERESIYE_DATA: file, VERESIYE_BACKUP: path.join(root, "yedek") },
  });
  let firstLog = "";
  first.stdout.on("data", (chunk) => { firstLog += chunk; });
  first.stderr.on("data", (chunk) => { firstLog += chunk; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(firstLog || "ilk sunucu açılmadı")), 8000);
      first.stdout.on("data", () => {
        if (firstLog.includes("Veresiye hazır")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const second = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
      cwd: path.resolve("."),
      env: { ...process.env, VERESIYE_PORT: "8763", VERESIYE_DATA: file, VERESIYE_BACKUP: path.join(root, "yedek") },
    });
    let secondLog = "";
    second.stdout.on("data", (chunk) => { secondLog += chunk; });
    second.stderr.on("data", (chunk) => { secondLog += chunk; });
    const code = await new Promise((resolve) => second.once("exit", resolve));
    assert.equal(code, 1);
    assert.match(secondLog, /başka bir sunucuda açık/);
    const status = await fetch("http://127.0.0.1:8762/api/status");
    assert.equal(status.status, 200);
  } finally {
    await new Promise((resolve) => {
      first.once("exit", resolve);
      first.kill();
    });
  }
});

test("kapanış yedeği bekler, kontrol noktası kaydı korur", async () => {
  const order = [];
  let running = true;
  let releaseBackup;
  const backupDone = new Promise((resolve) => { releaseBackup = resolve; });
  const closing = shutdownDatabase({
    isBackupRunning: () => running,
    backupDone,
    timeoutMs: 1000,
    log(message) { order.push(message); },
    checkpoint() { order.push("checkpoint"); },
    closeDb() { order.push("close"); },
    releaseLock() { order.push("lock"); },
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(order.includes("checkpoint"), false);
  running = false;
  releaseBackup();
  await closing;
  assert.deepEqual(order.filter((item) => ["checkpoint", "close", "lock"].includes(item)), ["checkpoint", "close", "lock"]);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kapanis-"));
  const file = path.join(root, "v.db");
  const db = openDatabase(file);
  const now = new Date().toISOString();
  insertCustomer(db, {
    name: "Deneme Kart",
    phone: "5550001122",
    note: "",
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  insertMovement(db, {
    customerId: 1,
    memberId: null,
    memberName: "Deneme Kart",
    type: "veresiye",
    content: "ELDEN",
    amountKurus: 1500,
    roundedKurus: 1500,
    roundingKurus: 0,
    remindOn: null,
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  const mark = checkpointDatabase(db);
  assert.equal(Number(mark.busy), 0);
  db.close();
  const again = openDatabase(file);
  assert.equal(Number(again.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
  assert.equal(Number(again.prepare("SELECT COUNT(*) AS n FROM movements").get().n), 1);
  assert.equal(customerBalance(again, 1), 1500);
  again.close();
});

test("sunucu kapanınca kayıt durur", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kapat-"));
  const file = path.join(root, "v.db");
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: { ...process.env, VERESIYE_PORT: "8764", VERESIYE_DATA: file, VERESIYE_BACKUP: path.join(root, "yedek") },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
      child.stdout.on("data", () => {
        if (log.includes("Veresiye hazır")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const base = "http://127.0.0.1:8764";
    const setup = await fetch(`${base}/api/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" }),
    });
    const cookie = (setup.headers.getSetCookie?.() || [])[0].split(";")[0];
    const created = await fetch(`${base}/api/customers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "Deneme Kart", phone: "5321112233", note: "" }),
    });
    assert.equal(created.status, 200);
    const entry = await fetch(`${base}/api/veresiye`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ customerId: 1, content: "ELDEN", amount: "15", rounded: "15", remindDays: 0, requestId: "kapanis-istek-0001" }),
    });
    assert.equal(entry.status, 200);
    child.stdin.write("kapat\n");
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || "kapanmadı")), 8000);
      child.once("exit", (status) => {
        clearTimeout(timer);
        resolve(status);
      });
    });
    assert.equal(code, 0);
    assert.match(log, /Veritabanı kapatıldı/);
    assert.equal(fs.existsSync(lockPathFor(file)), false);
    const db = openDatabase(file);
    assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
    assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM movements").get().n), 1);
    assert.equal(customerBalance(db, 1), 1500);
    db.close();
  } finally {
    if (child.exitCode === null) child.kill();
  }
});

test("hizmet komutları otomatik başlar ve dolu portu ezmez", async () => {
  const root = path.resolve(".");
  const def = productionDefinition({
    root,
    env: { ProgramFiles: "C:\\Program Files", ProgramData: "C:\\ProgramData" },
  });
  assert.equal(def.port, 8733);
  assert.equal(def.listenHost, "0.0.0.0");
  assert.equal(def.startType, "demand");
  assert.match(def.recovery, /restart/);
  assert.equal(def.dataFile, path.join(root, "data", "veresiye.db"));
  assert.equal(def.logDir, path.join("C:\\ProgramData", "Veresiye", "Loglar"));
  const commands = installCommands({
    serviceName: "Veresiye",
    hostExe: "C:\\Program Files\\Veresiye\\hizmet\\VeresiyeHizmet.exe",
    configFile: "C:\\Program Files\\Veresiye\\hizmet\\veresiye.hizmet",
    recovery: "restart/5000/restart/10000/restart/30000",
  });
  assert.deepEqual(commands.create, [
    "create",
    "Veresiye",
    "binPath=",
    "\"\\\"C:\\Program Files\\Veresiye\\hizmet\\VeresiyeHizmet.exe\\\" \\\"C:\\Program Files\\Veresiye\\hizmet\\veresiye.hizmet\\\"\"",
    "start=",
    "demand",
  ]);
  assert.equal(commands.create.join(" ").includes("cmd"), false);
  assert.match(commands.failure.join(" "), /restart\/5000/);
  assert.equal(commands.create.includes("obj="), false);
  const ownPath = "C:\\Program Files\\Veresiye\\hizmet\\VeresiyeHizmet.exe";
  const foreign = "C:\\Temp\\Veresiye\\hizmet\\VeresiyeHizmet.exe";
  const listed = `BINARY_PATH_NAME   : "${ownPath}" "C:\\Program Files\\Veresiye\\hizmet\\veresiye.hizmet"`;
  assert.equal(serviceOwnedByInstall(listed, ownPath), true);
  assert.equal(serviceOwnedByInstall(listed, foreign), false);
  assert.match(configText(def), /veresiye\.db/);
  const gate = net.createServer();
  await new Promise((resolve) => gate.listen(0, "127.0.0.1", resolve));
  try {
    const port = gate.address().port;
    assert.equal(await portIsBusy(port), true);
    assert.equal(startAllowed({ portBusy: true, serviceState: "yok" }).ok, false);
    assert.equal(startAllowed({ portBusy: true, serviceState: "çalışıyor" }).action, "zaten");
  } finally {
    await new Promise((resolve) => gate.close(resolve));
  }
});

test("kayıtlı hizmet yalnızca kimliği doğrulanırsa korunur", () => {
  const def = {
    serviceName: "Veresiye",
    hostExe: "C:\\Program Files\\Veresiye\\hizmet\\VeresiyeHizmet.exe",
    configFile: "C:\\Program Files\\Veresiye\\hizmet\\veresiye.hizmet",
    recovery: "restart/5000/restart/10000/restart/30000",
  };
  const binary = `"${def.hostExe}" "${def.configFile}"`;
  const qc = (start, pathText = binary, name = "Veresiye") => [
    `SERVICE_NAME: ${name}`,
    `        START_TYPE         : 2   ${start}`,
    `        BINARY_PATH_NAME   : ${pathText}`,
    "        SERVICE_START_NAME : LocalSystem",
  ].join("\n");
  const absent = planServiceRegistration(def, 1060, "[SC] OpenService FAILED 1060");
  assert.equal(absent.action, "create");
  assert.deepEqual(absent.commands, []);
  const kept = planServiceRegistration(def, 0, qc("DEMAND_START"));
  assert.equal(kept.action, "keep");
  assert.deepEqual(kept.commands, []);
  const automatic = planServiceRegistration(def, 0, qc("AUTO_START"));
  assert.equal(automatic.action, "config");
  assert.match(automatic.commands[0].join(" "), /demand/);
  assert.equal(automatic.commands.some((args) => ["create", "delete", "start", "stop"].includes(args[0])), false);
  const otherPath = planServiceRegistration(def, 0, qc("AUTO_START", "\"C:\\Baska\\VeresiyeHizmet.exe\" \"C:\\Baska\\veresiye.hizmet\""));
  assert.equal(otherPath.action, "reject");
  assert.match(otherPath.reason, /başka bir programa ait/);
  assert.deepEqual(otherPath.commands, []);
  const otherProgram = planServiceRegistration(def, 0, qc("AUTO_START", "\"C:\\Program Files\\Baska\\hizmet\\Baska.exe\" \"C:\\Program Files\\Baska\\ayar\""));
  assert.equal(otherProgram.action, "reject");
  assert.deepEqual(otherProgram.commands, []);
  const unknown = planServiceRegistration(def, 0, "SERVICE_NAME: Veresiye\n");
  assert.equal(unknown.action, "reject");
  assert.match(unknown.reason, /doğrulanamadı/);
  assert.deepEqual(unknown.commands, []);
  const denied = planServiceRegistration(def, 5, "Access is denied.");
  assert.equal(denied.action, "reject");
  assert.deepEqual(denied.commands, []);
  assert.equal(readServiceQueryState("STATE              : 4  RUNNING"), "çalışıyor");
  assert.equal(readServiceQueryState("STATE              : 1  STOPPED"), "durdu");
  assert.equal(readServiceQueryState("STATE              : 3  STOP_PENDING"), "bekliyor");
  assert.equal(readServiceQueryState("OpenService FAILED 1060"), "yok");
  const running = planProgramUpdate({ installed: true, owned: true, state: "çalışıyor" });
  assert.equal(running.action, "stop-then-replace");
  assert.equal(running.stop, true);
  assert.equal(running.start, true);
  assert.equal(running.replace, true);
  const stopped = planProgramUpdate({ installed: true, owned: true, state: "durdu" });
  assert.equal(stopped.stop, false);
  assert.equal(stopped.start, true);
  const foreign = planProgramUpdate({ installed: true, owned: false, state: "çalışıyor" });
  assert.equal(foreign.action, "refuse");
  assert.equal(foreign.stop, false);
  assert.equal(foreign.replace, false);
  assert.match(foreign.reason, /Dosyalar değiştirilmedi/);
  const terminal = planProgramUpdate({ terminal: true, installed: true, owned: true, state: "çalışıyor" });
  assert.equal(terminal.action, "skip");
  assert.equal(terminal.stop, false);
  const fresh = planProgramUpdate({ installed: false, state: "yok" });
  assert.equal(fresh.stop, false);
  assert.equal(fresh.start, true);
  const unreadable = planProgramUpdate({ installed: true, owned: true, state: "bilinmiyor" });
  assert.equal(unreadable.action, "refuse");
  assert.equal(unreadable.replace, false);
});

test("hizmet süreci kapanınca yeniden başlar ve kayıt kalır", async () => {
  const csc = frameworkCompiler();
  assert.ok(csc);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-hizmet-"));
  const file = path.join(root, "v.db");
  const logDir = path.join(root, "Loglar");
  const exe = path.join(root, "VeresiyeHizmet.exe");
  compileHost({ csc, source: path.resolve("hizmet", "VeresiyeHizmet.cs"), outFile: exe });
  const config = path.join(root, "veresiye.hizmet");
  fs.writeFileSync(config, configText({
    serviceName: "VeresiyeDeneme",
    nodePath: process.execPath,
    root: path.resolve("."),
    dataFile: file,
    backupDir: path.join(root, "yedek"),
    logDir,
    port: 8771,
    restartMs: 400,
  }), "utf8");
  const child = spawn(exe, ["--konsol", config], { cwd: root });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const up = async () => {
    const response = await fetch("http://127.0.0.1:8771/api/status");
    return response.status === 200;
  };
  try {
    const started = Date.now();
    while (!(await up().catch(() => false))) {
      if (Date.now() - started > 8000) throw new Error(log || "hizmet açılmadı");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const setup = await fetch("http://127.0.0.1:8771/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" }),
    });
    const cookie = (setup.headers.getSetCookie?.() || [])[0].split(";")[0];
    const created = await fetch("http://127.0.0.1:8771/api/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "Deneme Kart", phone: "5321112244", note: "" }),
    });
    assert.equal(created.status, 200);
    const pid = JSON.parse(fs.readFileSync(lockPathFor(file), "utf8")).pid;
    process.kill(pid);
    const again = Date.now();
    let back = false;
    while (Date.now() - again < 12000) {
      const response = await fetch("http://127.0.0.1:8771/api/status").catch(() => null);
      if (response?.status === 200) {
        try {
          const body = JSON.parse(fs.readFileSync(lockPathFor(file), "utf8"));
          if (body.pid !== pid) {
            back = true;
            break;
          }
        } catch { /* kilit yenileniyor */ }
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    assert.equal(back, true);
    const seen = await fetch("http://127.0.0.1:8771/api/customers/1", { headers: { Cookie: cookie } });
    const body = await seen.json();
    assert.equal(body.customer.name, "Deneme Kart");
    child.stdin.write("kapat\n");
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || "hizmet kapanmadı")), 8000);
      child.once("exit", (status) => {
        clearTimeout(timer);
        resolve(status);
      });
    });
    assert.equal(code, 0);
    const hizmetLog = fs.readFileSync(path.join(logDir, "veresiye-hizmet.log"), "utf8");
    assert.match(hizmetLog, /yeniden baslatilacak/);
    const db = openDatabase(file);
    assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    db.close();
  } finally {
    if (child.exitCode === null) {
      try { child.stdin.write("kapat\n"); } catch { /* kapalı */ }
      child.kill();
    }
  }
});

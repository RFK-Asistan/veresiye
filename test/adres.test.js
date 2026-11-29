import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { restoreFromClosedFile } from "../src/backup.js";
import { checkpointDatabase, customerBalance, customerDetail, insertCustomer, openDatabase, schemaVersion, searchCustomers, updateCustomer } from "../src/db.js";
import { patientIdentity } from "../public/format.js";

const HTTP_PORT = 8951;
const DISCOVER_PORT = 18951;

function legacyFile(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE customers (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      name_fold TEXT NOT NULL,
      phone TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      note_fold TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE movements (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      amount_kurus INTEGER NOT NULL,
      rounded_kurus INTEGER,
      rounding_kurus INTEGER,
      deleted_at TEXT
    );
    INSERT INTO customers (name, name_fold, phone, note, note_fold, created_at)
      VALUES ('Ali Can', 'ali can', '5321245697', 'Mahalle bakkalı', 'mahalle bakkali', '2026-11-01T09:00:00.000Z');
    INSERT INTO movements (customer_id, type, content, amount_kurus, rounded_kurus, rounding_kurus)
      VALUES (1, 'veresiye', 'REÇETE', 1500, 1500, 0);
    PRAGMA user_version = 1;
  `);
  db.close();
}

test("eski hasta kaydı, notu ve veresiye hareketi adres sütunu eklenince durur", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-adres-eski-"));
  const file = path.join(root, "veresiye.db");
  const backupDir = path.join(root, "Yedekler");
  legacyFile(file);
  const db = openDatabase(file, { backupDir });
  try {
    assert.equal(schemaVersion(db), 4);
    const row = db.prepare("SELECT name, phone, note, given_name, surname, address FROM customers WHERE id = 1").get();
    assert.equal(row.name, "Ali Can");
    assert.equal(row.phone, "5321245697");
    assert.equal(row.note, "Mahalle bakkalı");
    assert.equal(row.given_name, "");
    assert.equal(row.surname, "");
    assert.equal(row.address, "");
    assert.equal(customerBalance(db, 1), 1500);
    assert.equal(patientIdentity({ name: row.name }).givenName, "Ali");
    assert.equal(patientIdentity({ name: row.name }).surname, "Can");
    assert.equal(db.prepare("SELECT name FROM customers WHERE id = 1").get().name, "Ali Can");
  } finally {
    db.close();
  }
  assert.equal(fs.readdirSync(path.join(backupDir, "Guncelleme")).some((name) => name.includes("_veresiye yedek_güncelleme")), true);
});

test("adres ve not olmadan hasta eklenir, adres değişir ve silinir", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-adres-yeni-"));
  const file = path.join(root, "veresiye.db");
  const db = openDatabase(file);
  const now = "2026-11-18T08:00:00.000Z";
  const plainId = insertCustomer(db, {
    name: "Veli Demir",
    givenName: "Veli",
    surname: "Demir",
    phone: "5320001111",
    note: "",
    address: "",
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  const fullId = insertCustomer(db, {
    name: "Ayşe Yılmaz",
    givenName: "Ayşe",
    surname: "Yılmaz",
    phone: "5320002222",
    note: "Akşam aranacak",
    address: "Çarşı Mahallesi No 5",
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  const plain = customerDetail(db, plainId);
  const full = customerDetail(db, fullId);
  assert.equal(plain.address, "");
  assert.equal(plain.note, "");
  assert.equal(plain.givenName, "Veli");
  assert.equal(plain.surname, "Demir");
  assert.equal(full.address, "Çarşı Mahallesi No 5");
  assert.equal(full.note, "Akşam aranacak");
  assert.deepEqual(patientIdentity(full), { givenName: "Ayşe", surname: "Yılmaz" });

  updateCustomer(db, fullId, { address: "Yeni Sokak No 8" });
  assert.equal(customerDetail(db, fullId).address, "Yeni Sokak No 8");
  assert.equal(customerDetail(db, fullId).note, "Akşam aranacak");
  assert.equal(customerDetail(db, plainId).address, "");

  updateCustomer(db, fullId, { address: "" });
  assert.equal(customerDetail(db, fullId).address, "");
  assert.equal(customerDetail(db, fullId).name, "Ayşe Yılmaz");
  assert.equal(customerDetail(db, fullId).phone, "5320002222");

  updateCustomer(db, fullId, { note: "Yarın gelsin" });
  assert.equal(customerDetail(db, fullId).note, "Yarın gelsin");
  assert.equal(customerDetail(db, plainId).note, "");
  assert.equal(searchCustomers(db, "yeni sokak").length, 0);
  updateCustomer(db, fullId, { address: "Yeni Sokak No 8" });
  assert.equal(searchCustomers(db, "yeni sokak")[0].id, fullId);
  db.close();
});

test("yedeklenen adres geri yüklenince aynı hastada durur", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-adres-yedek-"));
  const backupDir = path.join(root, "Yedekler");
  const current = path.join(root, "veresiye.db");
  const source = path.join(root, "kaynak.db");
  const db = openDatabase(current, { backupDir });
  const id = insertCustomer(db, {
    name: "Ali Can",
    givenName: "Ali",
    surname: "Can",
    phone: "5321245697",
    note: "Mahalle bakkalı",
    address: "Eski Adres 1",
    createdAt: "2026-11-18T08:00:00.000Z",
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  checkpointDatabase(db);
  db.close();
  fs.copyFileSync(current, source);
  const changed = openDatabase(current, { backupDir });
  updateCustomer(changed, id, { address: "Yanlış Adres" });
  checkpointDatabase(changed);
  changed.close();
  const restored = restoreFromClosedFile({
    dataFile: current,
    backupDir,
    sourceFile: source,
    openDatabase,
  });
  try {
    const row = customerDetail(restored.db, id);
    assert.equal(row.address, "Eski Adres 1");
    assert.equal(row.note, "Mahalle bakkalı");
    assert.equal(row.phone, "5321245697");
    assert.equal(row.name, "Ali Can");
  } finally {
    restored.db.close();
  }
});

test("hasta listesi adres sütunu açmaz, kart ve düzeltme adresi gösterir", () => {
  const page = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(page, /<th>Hasta<\/th><th>Telefon<\/th><th>TCNO<\/th><th>Not<\/th><th>Kalan<\/th>/);
  assert.equal(page.includes("<th>Adres</th>"), false);
  assert.match(page, /id="new-address"/);
  assert.match(page, /id="edit-address"/);
  assert.match(page, /Hasta Hatırlama Notu/);
  assert.match(page, /<dt>Adres<\/dt>/);
  assert.match(page, /<dt>İsim<\/dt>/);
  assert.match(page, /<dt>Soyisim<\/dt>/);
});

test("yeni hasta adres ve notu sunucu üzerinden kaydeder", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-adres-http-"));
  const dataFile = path.join(root, "veresiye.db");
  const backupDir = path.join(root, "Yedekler");
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(HTTP_PORT),
      VERESIYE_DISCOVER_PORT: String(DISCOVER_PORT),
      VERESIYE_DATA: dataFile,
      VERESIYE_BACKUP: backupDir,
      VERESIYE_LOG: path.join(root, "Loglar"),
      VERESIYE_BACKUP_MIRROR: "0",
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", () => resolve());
    child.kill();
  });
  try {
    let ready = false;
    const started = Date.now();
    while (Date.now() - started < 8000) {
      if (child.exitCode !== null) throw new Error(log || "sunucu kapandi");
      try {
        const status = await fetch(`http://127.0.0.1:${HTTP_PORT}/api/status`);
        if (status.status === 200) {
          ready = true;
          break;
        }
      } catch { /* aciliyor */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error(log || "sunucu acilmadi");
    const call = async (urlPath, options = {}) => {
      const response = await fetch(`http://127.0.0.1:${HTTP_PORT}${urlPath}`, {
        method: options.method || "GET",
        headers: {
          "Content-Type": "application/json",
          ...(options.cookie ? { Cookie: options.cookie } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      const data = await response.json();
      const cookie = (response.headers.getSetCookie?.() || [])[0]?.split(";")[0] || options.cookie;
      return { status: response.status, data, cookie };
    };
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    assert.equal(setup.status, 200);
    const cookie = setup.cookie;
    const missing = await call("/api/customers", {
      method: "POST",
      cookie,
      body: { givenName: "Ali", surname: "", phone: "5321112233", address: "", note: "" },
    });
    assert.equal(missing.status, 400);
    const bare = await call("/api/customers", {
      method: "POST",
      cookie,
      body: { givenName: "ali", surname: "can", phone: "5321112233", address: "", note: "" },
    });
    assert.equal(bare.status, 200);
    assert.equal(bare.data.name, "Ali Can");
    assert.equal(bare.data.givenName, "Ali");
    assert.equal(bare.data.surname, "Can");
    assert.equal(bare.data.address, "");
    assert.equal(bare.data.note, "");
    const full = await call("/api/customers", {
      method: "POST",
      cookie,
      body: { givenName: "ayşe", surname: "yılmaz", phone: "5321112244", address: "  çarşı mahallesi no 5  ", note: "akşam aranacak" },
    });
    assert.equal(full.status, 200);
    assert.equal(full.data.address, "çarşı mahallesi no 5");
    assert.equal(full.data.note, "Akşam aranacak");
    assert.equal(bare.data.id === full.data.id, false);
    const changed = await call(`/api/customers/${full.data.id}`, {
      method: "PATCH",
      cookie,
      body: { address: "Yeni Sokak No 8", note: "yarın gelsin" },
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.data.address, "Yeni Sokak No 8");
    assert.equal(changed.data.note, "Yarın gelsin");
    assert.equal(changed.data.phone, "5321112244");
    const cleared = await call(`/api/customers/${full.data.id}`, {
      method: "PATCH",
      cookie,
      body: { address: "   " },
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.address, "");
    assert.equal(cleared.data.note, "Yarın gelsin");
    const other = await call(`/api/customers/${bare.data.id}`, { cookie });
    assert.equal(other.data.customer.address, "");
    assert.equal(other.data.customer.note, "");
    assert.equal(other.data.customer.phone, "5321112233");
  } finally {
    await stop();
  }
});

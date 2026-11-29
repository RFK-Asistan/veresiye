import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { applyMigrations, customerBalance, insertCustomer, insertMovement, openDatabase, schemaVersion } from "../src/db.js";
import { compareVersions, readAppVersion, upgradeAllowed, upgradeProgram } from "../src/upgrade.js";

function sampleCustomer(db) {
  const now = new Date().toISOString();
  insertCustomer(db, {
    name: "Guncelleme Deneme",
    phone: "5550001144",
    note: "",
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  insertMovement(db, {
    customerId: 1,
    memberId: null,
    memberName: "Guncelleme Deneme",
    type: "veresiye",
    content: "ELDEN",
    amountKurus: 2500,
    roundedKurus: 2500,
    roundingKurus: 0,
    remindOn: null,
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
}

function programCopy(dir, version, marker) {
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.resolve("src"), path.join(dir, "src"), { recursive: true });
  fs.cpSync(path.resolve("public"), path.join(dir, "public"), { recursive: true });
  fs.writeFileSync(path.join(dir, "surum.txt"), `${version}\n`, "utf8");
  fs.writeFileSync(path.join(dir, "kimlik.txt"), marker, "utf8");
}

function startServer(appDir, dataFile, backupDir, port) {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: appDir,
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DATA: dataFile,
      VERESIYE_BACKUP: backupDir,
      VERESIYE_LOG: path.join(path.dirname(dataFile), "Loglar"),
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  child.log = () => log;
  return child;
}

async function waitReady(child, port) {
  const started = Date.now();
  while (Date.now() - started < 8000) {
    if (child.exitCode !== null) throw new Error(child.log() || "sunucu kapandi");
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/status`);
      if (response.status === 200) return;
    } catch { /* aciliyor */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(child.log() || "sunucu acilmadi");
}

test("eski sürüm yeni sürümün üzerine kurulamaz", () => {
  assert.equal(compareVersions("1.2.0", "1.10.0"), -1);
  assert.equal(compareVersions("2.0", "1.9.0"), 1);
  assert.equal(upgradeAllowed("2.0.0", "1.0.0").ok, false);
  assert.match(upgradeAllowed("2.0.0", "1.0.0").reason, /Eski sürüm kurulamaz/);
  assert.equal(upgradeAllowed("1.0.0", "1.1.0").action, "guncelle");
});

test("eski veritabanı yedeklenir, kayıt ve bakiye kalır", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-sema-"));
  const file = path.join(root, "v.db");
  const backupDir = path.join(root, "Yedekler");
  const db = openDatabase(file);
  sampleCustomer(db);
  db.exec("PRAGMA user_version = 0");
  db.close();
  assert.throws(() => openDatabase(file), /Şema yedeği/);
  const again = openDatabase(file, { backupDir });
  assert.equal(schemaVersion(again), 4);
  assert.equal(Number(again.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
  assert.equal(customerBalance(again, 1), 2500);
  again.close();
  assert.equal(fs.readdirSync(path.join(backupDir, "Guncelleme")).some((name) => name.includes("_veresiye yedek_güncelleme")), true);
  assert.equal(fs.existsSync(file), true);
});

test("yarım kalan şema adımı veriyi silmez", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-yarim-sema-"));
  const file = path.join(root, "v.db");
  const backupDir = path.join(root, "Yedekler");
  const db = openDatabase(file);
  sampleCustomer(db);
  const backup = path.join(backupDir, "elde.db");
  fs.mkdirSync(backupDir, { recursive: true });
  fs.copyFileSync(file, backup);
  assert.throws(() => applyMigrations(db, [{
    version: 5,
    up(database) {
      database.prepare("UPDATE customers SET note = 'yarim' WHERE id = 1").run();
      throw new Error("sema kirildi");
    },
  }], 5), /sema kirildi/);
  assert.equal(schemaVersion(db), 4);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
  assert.equal(db.prepare("SELECT note FROM customers WHERE id = 1").get().note, "");
  assert.equal(customerBalance(db, 1), 2500);
  db.close();
  assert.equal(fs.existsSync(file), true);
  assert.equal(fs.existsSync(backup), true);
});

test("daha yeni veritabanı eski programla açılmaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-yeni-sema-"));
  const file = path.join(root, "v.db");
  const db = openDatabase(file);
  sampleCustomer(db);
  db.exec("PRAGMA user_version = 9");
  db.close();
  assert.throws(() => openDatabase(file, { backupDir: path.join(root, "Yedekler") }), /daha yeni bir programla/);
  const kept = new DatabaseSync(file, { readOnly: true });
  assert.equal(Number(kept.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
  assert.equal(Number(kept.prepare("PRAGMA user_version").get().user_version), 9);
  kept.close();
});

function liveDbStamp() {
  const file = "C:\\ProgramData\\Veresiye\\veresiye.db";
  if (!fs.existsSync(file)) return "yok";
  const stat = fs.statSync(file);
  return `${stat.size}:${stat.mtimeMs}`;
}

test("güncelleme kaydı korur, hata olursa eski programa döner", async () => {
  const service = spawnSync("sc.exe", ["query", "Veresiye"], { encoding: "utf8" });
  const config = spawnSync("sc.exe", ["qc", "Veresiye"], { encoding: "utf8" });
  const serviceText = `${service.stdout}\n${service.stderr}\n${config.stdout}\n${config.stderr}`;
  if (/SERVICE_NAME:\s*Veresiye/.test(serviceText) && !/Program Files\\Veresiye\\hizmet\\VeresiyeHizmet.exe/i.test(serviceText)) {
    throw new Error("Kurulu hizmet bu programa ait değil.");
  }
  const liveDb = liveDbStamp();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-guncelle-"));
  const installedDir = path.join(root, "program");
  const packageDir = path.join(root, "paket");
  const dataFile = path.join(root, "ProgramData", "veresiye.db");
  const backupDir = path.join(root, "ProgramData", "Yedekler");
  programCopy(installedDir, "1.0.0", "eski");
  programCopy(packageDir, "1.1.0", "yeni");
  const child = startServer(installedDir, dataFile, backupDir, 8776);
  const stop = () => new Promise((resolve) => {
    child.once("exit", resolve);
    child.stdin.write("kapat\n");
  });
  try {
    await waitReady(child, 8776);
    const setup = await fetch("http://127.0.0.1:8776/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" }),
    });
    const cookie = (setup.headers.getSetCookie?.() || [])[0].split(";")[0];
    const created = await fetch("http://127.0.0.1:8776/api/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "Guncelleme Deneme", phone: "5321112266", note: "" }),
    });
    assert.equal(created.status, 200);
    const entry = await fetch("http://127.0.0.1:8776/api/veresiye", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ customerId: 1, content: "ELDEN", amount: "25", rounded: "25", remindDays: 0, requestId: "guncelleme-istek-01" }),
    });
    assert.equal(entry.status, 200);
    const updated = await upgradeProgram({ installedDir, packageDir, dataFile, backupDir, stop });
    assert.equal(updated.version, "1.1.0");
    assert.equal(readAppVersion(installedDir), "1.1.0");
    assert.equal(fs.readFileSync(path.join(installedDir, "kimlik.txt"), "utf8"), "yeni");
    assert.equal(fs.existsSync(dataFile), true);
    const kept = openDatabase(dataFile, { backupDir });
    assert.equal(customerBalance(kept, 1), 2500);
    kept.close();
    assert.equal(fs.existsSync(updated.backupFile), true);

    fs.writeFileSync(path.join(packageDir, "surum.txt"), "1.0.0\n", "utf8");
    await assert.rejects(() => upgradeProgram({ installedDir, packageDir, dataFile, backupDir }), /Eski sürüm kurulamaz/);
    assert.equal(readAppVersion(installedDir), "1.1.0");

    fs.writeFileSync(path.join(packageDir, "surum.txt"), "1.2.0\n", "utf8");
    await assert.rejects(() => upgradeProgram({
      installedDir,
      packageDir,
      dataFile,
      backupDir,
      failAt: "kopya",
    }), /yarıda kaldı/);
    assert.equal(readAppVersion(installedDir), "1.1.0");
    assert.equal(fs.readFileSync(path.join(installedDir, "kimlik.txt"), "utf8"), "yeni");
    const after = openDatabase(dataFile, { backupDir });
    assert.equal(Number(after.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
    assert.equal(customerBalance(after, 1), 2500);
    after.close();
    assert.equal(liveDbStamp(), liveDb);
  } finally {
    if (child.exitCode === null) child.kill();
  }
});

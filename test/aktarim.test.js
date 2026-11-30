import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "../src/auth.js";
import {
  clearTransferMarker,
  parkDatabaseFile,
  prepareVersionInstall,
  readTransferMarker,
  shouldOfferTransfer,
  transferMarkerFile,
} from "../src/aktarim.js";
import { assertRestoreSource, listBackupCatalog } from "../src/backup.js";
import { insertCustomer, openDatabase } from "../src/db.js";

function seed(file) {
  const db = openDatabase(file);
  const password = hashPassword("giris");
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO users (username, display_name, password_hash, password_salt, role, active, created_at)
    VALUES ('eczaci', 'Eczacı', ?, ?, 'owner', 1, ?)
  `).run(password.hash, password.salt, now);
  insertCustomer(db, {
    name: "Aktarim Deneme",
    phone: "5321112255",
    note: "",
    createdAt: now,
    userId: 1,
    userName: "Eczacı",
    machine: "Ana makina",
  });
  db.close();
}

function customerCount(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return Number(db.prepare("SELECT COUNT(*) AS n FROM customers").get().n);
  } finally {
    db.close();
  }
}

test("aktarım sorusu yalnız daha yeni sürümde ve kayıt varken çıkar", () => {
  assert.equal(shouldOfferTransfer("1.1.3", "1.1.4", 1), true);
  assert.equal(shouldOfferTransfer("-", "1.1.4", 1), true);
  assert.equal(shouldOfferTransfer("1.1.4", "1.1.4", 1), false);
  assert.equal(shouldOfferTransfer("1.1.4", "1.1.3", 1), false);
  assert.equal(shouldOfferTransfer("1.1.3", "1.1.4", 0), false);
});

test("yeni sürüm kurulmadan önce yedek alınır, aynı sürüm sormaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-aktarim-"));
  const dataFile = path.join(root, "veresiye.db");
  const backupDir = path.join(root, "Yedekler");
  const mirrorDir = path.join(root, "Belgeler");
  seed(dataFile);
  const newer = prepareVersionInstall({
    dataFile,
    backupDir,
    mirrorDir,
    previousVersion: "1.1.3",
    nextVersion: "1.1.4",
  });
  assert.equal(newer.backedUp, true);
  assert.equal(newer.ask, true);
  assert.equal(customerCount(dataFile), 1);
  assert.equal(fs.existsSync(newer.backupFile), true);
  assert.equal(fs.existsSync(newer.mirrorFile), true);
  assert.equal(readTransferMarker(dataFile).to, "1.1.4");
  const backupName = path.basename(newer.backupFile);
  assert.equal(listBackupCatalog(backupDir).update.some((row) => row.name === backupName), true);
  assert.equal(assertRestoreSource(backupDir, "update", backupName), newer.backupFile);

  clearTransferMarker(dataFile);
  const same = prepareVersionInstall({
    dataFile,
    backupDir,
    mirrorDir,
    previousVersion: "1.1.4",
    nextVersion: "1.1.4",
  });
  assert.equal(same.backedUp, true);
  assert.equal(same.ask, false);
  assert.equal(readTransferMarker(dataFile), null);
  assert.equal(customerCount(dataFile), 1);
});

test("kayıt yoksa yedek alınır, soru yazılmaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-aktarim-bos-"));
  const dataFile = path.join(root, "veresiye.db");
  openDatabase(dataFile).close();
  const result = prepareVersionInstall({
    dataFile,
    backupDir: path.join(root, "Yedekler"),
    mirrorDir: "",
    previousVersion: "1.1.3",
    nextVersion: "1.1.4",
  });
  assert.equal(result.backedUp, true);
  assert.equal(result.ask, false);
  assert.equal(fs.existsSync(transferMarkerFile(dataFile)), false);
});

test("kurulu hazırlık geliştirme veritabanına yazmaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-aktarim-kurulu-"));
  const decoy = path.join(root, "decoy.db");
  seed(decoy);
  const result = spawnSync(process.execPath, [
    "--disable-warning=ExperimentalWarning",
    path.resolve("src/kurulum-hazirla.js"),
    "1.0.0",
    "--kurulu",
  ], {
    cwd: root,
    env: {
      ...process.env,
      VERESIYE_DATA: decoy,
      VERESIYE_BACKUP: path.join(root, "Yedekler"),
      VERESIYE_BACKUP_MIRROR: path.join(root, "Ayna"),
    },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Aktarılacak önceki veritabanı yok/);
  assert.equal(fs.existsSync(transferMarkerFile(decoy)), false);
  assert.equal(customerCount(decoy), 1);
});

function startServer(dataFile, backupDir, port) {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DISCOVER_PORT: String(10000 + port),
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
      if (response.status === 200) return response.json();
    } catch { /* aciliyor */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(child.log() || "sunucu acilmadi");
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      resolve(-1);
    }, 8000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
    try { child.stdin.write("kapat\n"); } catch { child.kill(); }
  });
}

test("hayır denirse program boşalır, önceki kayıt ve yedek durur", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-aktarim-hayir-"));
  const dataFile = path.join(root, "veresiye.db");
  const backupDir = path.join(root, "Yedekler");
  seed(dataFile);
  const prepared = prepareVersionInstall({
    dataFile,
    backupDir,
    mirrorDir: "",
    previousVersion: "1.1.3",
    nextVersion: "1.1.4",
  });
  const child = startServer(dataFile, backupDir, 8911);
  try {
    const status = await waitReady(child, 8911);
    assert.equal(status.transferChoice, true);
    assert.equal(status.transferLocal, true);
    assert.equal(status.needsSetup, false);
    const blocked = await fetch("http://127.0.0.1:8911/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "eczaci", password: "giris", machine: "Ana makina" }),
    });
    assert.equal(blocked.status, 409);
    const choice = await fetch("http://127.0.0.1:8911/api/transfer-choice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accept: false }),
    });
    assert.equal(choice.status, 200, child.log());
    const again = await (await fetch("http://127.0.0.1:8911/api/status")).json();
    assert.equal(again.transferChoice, false);
    assert.equal(again.needsSetup, true);
  } finally {
    assert.equal(await stopChild(child), 0);
  }
  assert.equal(customerCount(dataFile), 0);
  assert.equal(fs.existsSync(transferMarkerFile(dataFile)), false);
  assert.equal(fs.existsSync(prepared.backupFile), true);
  const parked = fs.readdirSync(root).find((name) => name.startsWith("veresiye-birakilan-"));
  assert.equal(customerCount(path.join(root, parked)), 1);
});

test("evet denirse önceki kayıtlar açılır", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-aktarim-evet-"));
  const dataFile = path.join(root, "veresiye.db");
  const backupDir = path.join(root, "Yedekler");
  seed(dataFile);
  prepareVersionInstall({
    dataFile,
    backupDir,
    mirrorDir: "",
    previousVersion: "1.1.3",
    nextVersion: "1.1.4",
  });
  const child = startServer(dataFile, backupDir, 8892);
  try {
    await waitReady(child, 8892);
    const choice = await fetch("http://127.0.0.1:8892/api/transfer-choice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accept: true }),
    });
    assert.equal(choice.status, 200, child.log());
    const login = await fetch("http://127.0.0.1:8892/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "eczaci", password: "giris", machine: "Ana makina" }),
    });
    assert.equal(login.status, 200, child.log());
    const cookie = (login.headers.getSetCookie?.() || [])[0].split(";")[0];
    const found = await fetch("http://127.0.0.1:8892/api/customers?q=Aktarim", { headers: { Cookie: cookie } });
    const body = await found.json();
    assert.equal(body.customers.some((row) => row.name === "Aktarim Deneme"), true);
  } finally {
    assert.equal(await stopChild(child), 0);
  }
  assert.equal(fs.existsSync(transferMarkerFile(dataFile)), false);
  assert.equal(customerCount(dataFile), 1);
});

test("bırakılan dosya canlı veritabanının adını almaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-aktarim-park-"));
  const dataFile = path.join(root, "veresiye.db");
  seed(dataFile);
  const parked = parkDatabaseFile(dataFile);
  assert.equal(fs.existsSync(dataFile), false);
  assert.equal(path.basename(parked).startsWith("veresiye-birakilan-"), true);
  assert.equal(customerCount(parked), 1);
});

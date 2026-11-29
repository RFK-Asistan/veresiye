import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  archiveExistingPrevious,
  assertRestoreSource,
  copyVerifiedDatabase,
  inspectDatabaseFile,
  listBackupCatalog,
  recoverInterruptedRestore,
  restoreFromClosedFile,
  rotateDaily,
  rotateManual,
} from "../src/backup.js";
import { checkpointDatabase, openDatabase, schemaVersion } from "../src/db.js";

function names(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("SELECT name FROM customers ORDER BY id").all().map((row) => row.name);
  } finally {
    db.close();
  }
}

function seed(file, backupDir, name) {
  const db = openDatabase(file, { backupDir });
  db.prepare("INSERT INTO customers (name, name_fold, phone, note, created_at) VALUES (?, ?, '5321110091', '', '2026-11-14T09:00:00Z')")
    .run(name, name.toLocaleLowerCase("tr-TR"));
  return db;
}

test("sağlam yedek geri yüklenir, bozuk yedek ve yeni şema reddedilir", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-geri-"));
  const backupDir = path.join(root, "yedek");
  const current = path.join(root, "veresiye.db");
  const older = path.join(root, "eski.db");
  const broken = path.join(root, "bozuk.db");
  const newer = path.join(root, "yeni-sema.db");
  const live = seed(current, backupDir, "Guncel Deneme");
  live.close();
  const past = seed(older, backupDir, "Eski Deneme");
  past.exec("PRAGMA user_version = 0");
  past.close();
  fs.copyFileSync(older, newer);
  const newerDb = new DatabaseSync(newer);
  newerDb.exec("PRAGMA user_version = 99");
  newerDb.close();
  fs.writeFileSync(broken, "bu veritabani degil");

  assert.throws(() => restoreFromClosedFile({
    dataFile: current,
    backupDir,
    sourceFile: broken,
    openDatabase,
  }), (error) => error.code === "BACKUP_INVALID");
  assert.deepEqual(names(current), ["Guncel Deneme"]);
  assert.equal(fs.existsSync(`${current}.onceki`), false);

  assert.throws(() => restoreFromClosedFile({
    dataFile: current,
    backupDir,
    sourceFile: newer,
    openDatabase,
  }), (error) => error.code === "SCHEMA_TOO_NEW");
  assert.deepEqual(names(current), ["Guncel Deneme"]);
  assert.equal(fs.existsSync(`${current}.onceki`), false);

  const restored = restoreFromClosedFile({
    dataFile: current,
    backupDir,
    sourceFile: older,
    openDatabase,
  });
  assert.equal(schemaVersion(restored.db), 4);
  restored.db.close();
  assert.deepEqual(names(current), ["Eski Deneme"]);
  assert.equal(inspectDatabaseFile(current).check, "ok");
  const safetyFiles = fs.readdirSync(path.join(backupDir, "GeriYukleme"));
  assert.equal(safetyFiles.length >= 1, true);
  assert.equal(safetyFiles.some((name) => names(path.join(backupDir, "GeriYukleme", name)).includes("Guncel Deneme")), true);
  assert.equal(fs.readdirSync(path.join(backupDir, "Guncelleme")).some((name) => name.includes("_veresiye yedek_güncelleme")), true);
  assert.deepEqual(names(`${current}.onceki`), ["Guncel Deneme"]);
  assert.equal(inspectDatabaseFile(`${current}.onceki`).check, "ok");
});

test("sağlam ana dosyanın yanındaki onceki yeni geri yüklemeyi durdurmaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-arsiv-"));
  const backupDir = path.join(root, "yedek");
  const current = path.join(root, "veresiye.db");
  const first = path.join(root, "bir.db");
  const second = path.join(root, "iki.db");
  const third = path.join(root, "uc.db");
  const live = seed(current, backupDir, "Ana Deneme");
  live.close();
  for (const [file, name] of [[first, "Bir Deneme"], [second, "Iki Deneme"], [third, "Uc Deneme"]]) {
    const db = seed(file, backupDir, name);
    db.close();
  }
  fs.copyFileSync(first, `${current}.onceki`);
  const oldOnceki = fs.readFileSync(`${current}.onceki`);

  const restored = restoreFromClosedFile({
    dataFile: current,
    backupDir,
    sourceFile: second,
    openDatabase,
  });
  restored.db.close();
  assert.match(path.basename(restored.archivedPrevious), /veresiye\.db\.onceki-arsiv-\d{4}-\d{2}-\d{2}-\d{6}$/);
  assert.equal(fs.readFileSync(restored.archivedPrevious).equals(oldOnceki), true);
  assert.deepEqual(names(current), ["Iki Deneme"]);
  assert.deepEqual(names(`${current}.onceki`), ["Ana Deneme"]);
  assert.deepEqual(names(restored.safetyFile), ["Ana Deneme"]);
  assert.equal(fs.existsSync(`${current}.onceki`), true);

  const again = restoreFromClosedFile({
    dataFile: current,
    backupDir,
    sourceFile: third,
    openDatabase,
  });
  again.db.close();
  assert.deepEqual(names(current), ["Uc Deneme"]);
  assert.deepEqual(names(`${current}.onceki`), ["Iki Deneme"]);
  assert.deepEqual(names(again.safetyFile), ["Iki Deneme"]);
  assert.deepEqual(names(again.archivedPrevious), ["Ana Deneme"]);
  assert.notEqual(again.archivedPrevious, restored.archivedPrevious);
  const safetyNames = fs.readdirSync(path.join(backupDir, "GeriYukleme")).filter((name) => name.endsWith(".db"));
  assert.equal(safetyNames.length >= 2, true);
  assert.equal(fs.existsSync(restored.safetyFile), true);
  assert.equal(fs.existsSync(again.safetyFile), true);

  const when = new Date("2026-11-14T10:15:30Z");
  const occupied = archiveExistingPrevious(current, when);
  fs.copyFileSync(first, `${current}.onceki`);
  const collided = archiveExistingPrevious(current, when);
  assert.notEqual(occupied, collided);
  assert.match(path.basename(collided), /-01$/);
  assert.deepEqual(names(occupied), ["Iki Deneme"]);
  assert.deepEqual(names(collided), ["Bir Deneme"]);
  assert.equal(fs.existsSync(`${current}.onceki`), false);

  fs.copyFileSync(second, `${current}.onceki`);
  const oncekiBefore = fs.readFileSync(`${current}.onceki`);
  const mainBefore = fs.readFileSync(current);
  const safetyBefore = fs.readdirSync(path.join(backupDir, "GeriYukleme"));
  assert.throws(() => restoreFromClosedFile({
    dataFile: current,
    backupDir,
    sourceFile: third,
    openDatabase,
    failArchive: true,
  }), (error) => error.code === "RESTORE_ARCHIVE");
  assert.equal(fs.readFileSync(current).equals(mainBefore), true);
  assert.equal(fs.readFileSync(`${current}.onceki`).equals(oncekiBefore), true);
  assert.deepEqual(fs.readdirSync(path.join(backupDir, "GeriYukleme")), safetyBefore);
  assert.equal(fs.existsSync(`${current}.yeni`), false);

  fs.mkdirSync(path.join(backupDir, "Gunluk"), { recursive: true });
  fs.copyFileSync(current, path.join(backupDir, "Gunluk", "veresiye-gunluk-2026-10-01-181500.db"));
  fs.writeFileSync(path.join(backupDir, "Gunluk", "veresiye.db.onceki-arsiv-2026-11-14-131500"), "arsiv-gunluk");
  fs.mkdirSync(path.join(backupDir, "Elle"), { recursive: true });
  fs.writeFileSync(path.join(backupDir, "Elle", "veresiye-elle-2026-10-01-120000.db"), "eski-elle");
  fs.writeFileSync(path.join(backupDir, "Elle", "veresiye.db.onceki-arsiv-2026-11-14-131500"), "arsiv-elle");
  rotateDaily(backupDir, { days: 1, dailyCount: 1 }, new Date("2026-11-14T12:00:00Z"));
  rotateManual(backupDir, 0);
  assert.equal(fs.readFileSync(path.join(backupDir, "Gunluk", "veresiye.db.onceki-arsiv-2026-11-14-131500"), "utf8"), "arsiv-gunluk");
  assert.equal(fs.readFileSync(path.join(backupDir, "Elle", "veresiye.db.onceki-arsiv-2026-11-14-131500"), "utf8"), "arsiv-elle");
  assert.equal(fs.existsSync(occupied), true);
  assert.equal(fs.existsSync(collided), true);
  assert.equal(fs.existsSync(restored.safetyFile), true);
});

test("işlenmiş WAL kaydı güvenlik kopyasına girer", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-wal-"));
  const backupDir = path.join(root, "yedek");
  const file = path.join(root, "veresiye.db");
  const db = openDatabase(file, { backupDir });
  db.exec("PRAGMA wal_autocheckpoint = 0");
  db.prepare("INSERT INTO customers (name, name_fold, phone, note, created_at) VALUES ('Wal Deneme', 'wal deneme', '5321110092', '', '2026-11-14T09:00:00Z')").run();
  assert.equal(fs.statSync(`${file}-wal`).size > 0, true);
  const beforeCheckpoint = fs.readFileSync(file);
  db.exec("BEGIN");
  db.prepare("INSERT INTO customers (name, name_fold, phone, note, created_at) VALUES ('Acik Deneme', 'acik deneme', '5321110093', '', '2026-11-14T09:01:00Z')").run();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM customers").get().n, 2);
  db.exec("ROLLBACK");
  checkpointDatabase(db);
  db.close();
  fs.writeFileSync(path.join(root, "kontrol-oncesi.db"), beforeCheckpoint);
  const stale = new DatabaseSync(path.join(root, "kontrol-oncesi.db"), { readOnly: true });
  assert.throws(() => stale.prepare("SELECT COUNT(*) AS n FROM customers").get(), /no such table/);
  stale.close();
  const safety = path.join(root, "kopya.db");
  copyVerifiedDatabase(file, safety);
  assert.deepEqual(names(safety), ["Wal Deneme"]);
  assert.equal(inspectDatabaseFile(safety).check, "ok");
});

test("değiştirme sonrası hata eski veritabanına, o da bozuksa güvenlik kopyasına döner", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-donus-"));
  const backupDir = path.join(root, "yedek");
  const current = path.join(root, "veresiye.db");
  const source = path.join(root, "kaynak.db");
  const live = seed(current, backupDir, "Yerinde Deneme");
  live.close();
  const past = seed(source, backupDir, "Secilen Deneme");
  past.close();
  assert.throws(() => restoreFromClosedFile({
    dataFile: current,
    backupDir,
    sourceFile: source,
    openDatabase,
    failAfterSwap: true,
  }), (error) => {
    assert.equal(error.recovered, true);
    assert.equal(error.usedSafety, false);
    error.db.close();
    return true;
  });
  assert.deepEqual(names(current), ["Yerinde Deneme"]);
  assert.equal(inspectDatabaseFile(current).check, "ok");

  const again = seed(path.join(root, "veresiye-2.db"), backupDir, "Yerinde Iki");
  again.close();
  const sourceTwo = path.join(root, "kaynak-2.db");
  fs.copyFileSync(source, sourceTwo);
  assert.throws(() => restoreFromClosedFile({
    dataFile: path.join(root, "veresiye-2.db"),
    backupDir,
    sourceFile: sourceTwo,
    openDatabase,
    failAfterSwap: true,
    damagePrevious: true,
  }), (error) => {
    assert.equal(error.usedSafety, true);
    error.db.close();
    return true;
  });
  assert.deepEqual(names(path.join(root, "veresiye-2.db")), ["Yerinde Iki"]);
  assert.equal(inspectDatabaseFile(path.join(root, "veresiye-2.db")).check, "ok");
});

test("yarım kalan geri yükleme bir kez eski dosyayı geri alır", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kesinti-"));
  const backupDir = path.join(root, "yedek");
  const file = path.join(root, "veresiye.db");
  const db = seed(file, backupDir, "Kesinti Deneme");
  db.close();
  fs.copyFileSync(file, `${file}.onceki`);
  fs.writeFileSync(file, "yarim");
  fs.writeFileSync(`${file}.yeni`, "kalsin");
  const lines = [];
  const first = recoverInterruptedRestore(file, { backupDir, log: (entry) => lines.push(entry.line) });
  assert.equal(first.recovered, true);
  assert.equal(fs.existsSync(`${file}.yeni`), false);
  assert.equal(fs.readdirSync(path.dirname(file)).some((name) => name.includes(".yeni.bekletilen-") && fs.readFileSync(path.join(path.dirname(file), name), "utf8") === "kalsin"), true);
  assert.deepEqual(names(file), ["Kesinti Deneme"]);
  assert.match(lines.at(-1), /ana dosya bozuk/);
  assert.match(lines.at(-1), /sonuc=basarili/);
  const second = recoverInterruptedRestore(file, { backupDir });
  assert.equal(second.recovered, false);
  assert.deepEqual(names(file), ["Kesinti Deneme"]);
  fs.copyFileSync(file, `${file}.onceki`);
  const kept = recoverInterruptedRestore(file, { backupDir });
  assert.equal(kept.recovered, false);
  assert.equal(kept.pendingPrevious, true);
  assert.deepEqual(names(file), ["Kesinti Deneme"]);
  const ruined = path.join(root, "ikisi-de-bozuk.db");
  fs.writeFileSync(ruined, "ana");
  fs.writeFileSync(`${ruined}.onceki`, "eski");
  assert.throws(() => recoverInterruptedRestore(ruined, { backupDir }), /Boş veritabanı açılmadı/);
  assert.equal(fs.readFileSync(ruined, "utf8"), "ana");
  assert.equal(fs.readFileSync(`${ruined}.onceki`, "utf8"), "eski");
  assert.equal(fs.existsSync(ruined) && fs.statSync(ruined).size === 3, true);
});

test("güvenlik kopyası ve yarım yeni dosyası kurtarma kurallarına uyar", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kurtarma-"));
  const backupDir = path.join(root, "yedek");
  const older = path.join(root, "eski-kopya.db");
  const newer = path.join(root, "yeni-kopya.db");
  const unsupported = path.join(root, "yeni-sema.db");
  const fresh = seed(older, backupDir, "Eski Kopya");
  fresh.close();
  const next = seed(newer, backupDir, "Yeni Kopya");
  next.close();
  fs.copyFileSync(newer, unsupported);
  const tooNew = new DatabaseSync(unsupported);
  tooNew.exec("PRAGMA user_version = 99");
  tooNew.close();
  const folder = path.join(backupDir, "GeriYukleme");
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(older, path.join(folder, "veresiye-geri-yukleme-2026-11-14-120000.db"));
  fs.copyFileSync(newer, path.join(folder, "veresiye-geri-yukleme-2026-11-14-130000.db"));
  fs.copyFileSync(unsupported, path.join(folder, "veresiye-geri-yukleme-2026-11-14-140000.db"));

  const missing = path.join(root, "yok.db");
  fs.copyFileSync(older, `${missing}.onceki`);
  fs.writeFileSync(`${missing}.yeni`, "yarim-yeni");
  const fromOnceki = recoverInterruptedRestore(missing, { backupDir });
  assert.equal(fromOnceki.recovered, true);
  assert.deepEqual(names(missing), ["Eski Kopya"]);
  assert.equal(fs.existsSync(`${missing}.yeni`), false);
  assert.equal(fs.existsSync(`${missing}.onceki`), false);

  const broken = path.join(root, "bozuk.db");
  fs.copyFileSync(older, `${broken}.onceki`);
  fs.writeFileSync(broken, "bozuk-ana");
  const staged = seed(path.join(root, "aday.db"), backupDir, "Aday Yeni");
  staged.close();
  fs.copyFileSync(path.join(root, "aday.db"), `${broken}.yeni`);
  const fromBrokenOnceki = recoverInterruptedRestore(broken, { backupDir });
  assert.equal(fromBrokenOnceki.recovered, true);
  assert.deepEqual(names(broken), ["Eski Kopya"]);
  assert.equal(fs.existsSync(`${broken}.yeni`), false);

  const bothBad = path.join(root, "ikisi.db");
  fs.writeFileSync(bothBad, "ana-bozuk");
  fs.writeFileSync(`${bothBad}.onceki`, "onceki-bozuk");
  const fromSafety = recoverInterruptedRestore(bothBad, { backupDir });
  assert.equal(fromSafety.recovered, true);
  assert.deepEqual(names(bothBad), ["Yeni Kopya"]);
  assert.equal(fromSafety.source.endsWith("veresiye-geri-yukleme-2026-11-14-130000.db"), true);

  const none = path.join(root, "hic.db");
  fs.writeFileSync(`${none}.onceki`, "eski");
  const lines = [];
  assert.throws(() => recoverInterruptedRestore(none, {
    backupDir: path.join(root, "bos-yedek"),
    log: (entry) => lines.push(entry.line),
  }), /Boş veritabanı açılmadı/);
  assert.equal(fs.existsSync(none), false);
  assert.equal(fs.readFileSync(`${none}.onceki`, "utf8"), "eski");
  assert.match(lines.at(-1), /sonuc=basarisiz/);

  const healthy = path.join(root, "saglam.db");
  const healthyDb = seed(healthy, backupDir, "Saglam Ana");
  healthyDb.close();
  fs.writeFileSync(`${healthy}.yeni`, "yarim");
  fs.writeFileSync(`${healthy}.yeni.yaziliyor`, "yarim-yaziliyor");
  const left = recoverInterruptedRestore(healthy, { backupDir });
  assert.equal(left.recovered, false);
  assert.deepEqual(names(healthy), ["Saglam Ana"]);
  assert.equal(fs.existsSync(`${healthy}.yeni`), false);
  assert.equal(fs.existsSync(`${healthy}.yeni.yaziliyor`), false);
  assert.equal(fs.readdirSync(root).some((name) => name.includes("saglam.db.yeni.bekletilen-")), true);
});

test("klasör dışı seçim reddedilir, korunan klasörler temizlenmez", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-sinir-"));
  fs.mkdirSync(path.join(root, "Gunluk"), { recursive: true });
  fs.mkdirSync(path.join(root, "Guncelleme"), { recursive: true });
  fs.mkdirSync(path.join(root, "GeriYukleme"), { recursive: true });
  fs.mkdirSync(path.join(root, "Gelistirme"), { recursive: true });
  fs.writeFileSync(path.join(root, "Gunluk", "veresiye-gunluk-2026-11-14-181500.db"), "x");
  fs.writeFileSync(path.join(root, "Guncelleme", "veresiye-guncelleme-20261114120000.db"), "g");
  fs.writeFileSync(path.join(root, "GeriYukleme", "veresiye-geri-yukleme-2026-11-14-120000.db"), "r");
  fs.writeFileSync(path.join(root, "Gelistirme", "veresiye-gunluk-2026-11-14-181500.db"), "gel");
  fs.writeFileSync(path.join(root, "veresiye-2026-11-13.db"), "eski");
  assert.equal(path.basename(assertRestoreSource(root, "daily", "veresiye-gunluk-2026-11-14-181500.db")), "veresiye-gunluk-2026-11-14-181500.db");
  assert.throws(() => assertRestoreSource(root, "daily", "..\\veresiye.db"), /seçilemedi/);
  assert.throws(() => assertRestoreSource(root, "daily", "Gelistirme\\veresiye-gunluk-2026-11-14-181500.db"), /seçilemedi/);
  assert.throws(() => assertRestoreSource(root, "restore", "..\\..\\data\\veresiye.db"), /seçilemedi/);
  assert.throws(() => assertRestoreSource(root, "legacy", "veresiye-gunluk-2026-11-14-181500.db"), /seçilemedi/);
  rotateDaily(root, { days: 1, dailyCount: 1 }, new Date("2026-11-14T12:00:00Z"));
  rotateManual(root, 1);
  assert.equal(fs.readFileSync(path.join(root, "Guncelleme", "veresiye-guncelleme-20261114120000.db"), "utf8"), "g");
  assert.equal(fs.readFileSync(path.join(root, "GeriYukleme", "veresiye-geri-yukleme-2026-11-14-120000.db"), "utf8"), "r");
  assert.equal(fs.readFileSync(path.join(root, "Gelistirme", "veresiye-gunluk-2026-11-14-181500.db"), "utf8"), "gel");
  assert.equal(fs.readFileSync(path.join(root, "veresiye-2026-11-13.db"), "utf8"), "eski");
  const catalog = listBackupCatalog(root);
  assert.equal(catalog.update.length, 1);
  assert.equal(catalog.restore.length, 1);
  assert.equal(catalog.legacy.length, 1);
  assert.equal(catalog.daily.some((file) => file.name.includes("Gelistirme")), false);
});

function startServer(port, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-geri-http-"));
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DATA: path.join(root, "veresiye.db"),
      VERESIYE_BACKUP: path.join(root, "yedek"),
      ...extra,
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
    const watch = () => {
      if (log.includes("Veresiye hazır")) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on("data", watch);
    child.on("exit", () => {
      clearTimeout(timer);
      reject(new Error(log || "sunucu kapandı"));
    });
  });
  return { root, child, ready, log: () => log };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  const closed = new Promise((resolve) => child.once("exit", resolve));
  child.stdin.write("kapat\n");
  const timer = setTimeout(() => child.kill(), 4000);
  await closed;
  clearTimeout(timer);
}

async function call(port, route, options = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  const setCookie = response.headers.getSetCookie?.() || [];
  return { status: response.status, data, cookie: setCookie[0]?.split(";")[0] || options.cookie };
}

test("sahip yedeği geri yükler, personel ve bozuk istek giremez", async () => {
  const server = startServer(8781);
  try {
    await server.ready;
    const setup = await call(8781, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    assert.equal(setup.status, 200);
    const cookie = setup.cookie;
    const settings = await call(8781, "/api/settings", { cookie });
    assert.equal(settings.data.restoreReady, true);
    const first = await call(8781, "/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Eski Deneme", phone: "5321110001", note: "" },
    });
    assert.equal(first.status, 200);
    const backup = await call(8781, "/api/backup", { method: "POST", cookie });
    assert.equal(backup.status, 200);
    const second = await call(8781, "/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Yeni Deneme", phone: "5321110002", note: "" },
    });
    assert.equal(second.status, 200);
    const wrong = await call(8781, "/api/restore", {
      method: "POST",
      cookie,
      body: { category: "manual", name: backup.data.name, actionPassword: "yanlis" },
    });
    assert.equal(wrong.status, 403);
    const outside = await call(8781, "/api/restore", {
      method: "POST",
      cookie,
      body: { category: "daily", name: "..\\veresiye.db", actionPassword: "yetkili" },
    });
    assert.equal(outside.status, 400);
    fs.mkdirSync(path.join(server.root, "yedek", "Gunluk"), { recursive: true });
    fs.writeFileSync(path.join(server.root, "yedek", "Gunluk", "veresiye-gunluk-2026-11-14-181501.db"), "bozuk");
    const rejected = await call(8781, "/api/restore", {
      method: "POST",
      cookie,
      body: { category: "daily", name: "veresiye-gunluk-2026-11-14-181501.db", actionPassword: "yetkili" },
    });
    assert.equal(rejected.status, 503);
    assert.match(rejected.data.error, /bütünlük/);
    const still = await call(8781, "/api/customers", { cookie });
    assert.equal(still.data.customers.some((row) => row.name === "Yeni Deneme"), true);
    const restored = await call(8781, "/api/restore", {
      method: "POST",
      cookie,
      body: { category: "manual", name: backup.data.name, actionPassword: "yetkili" },
    });
    assert.equal(restored.status, 200);
    assert.match(restored.data.message, /tamamlandı/);
    assert.match(restored.data.message, /şifreleriniz aynı kaldı/);
    assert.ok(restored.cookie, "geri yükleme yeni oturum çerezi vermeli");
    const after = await call(8781, "/api/customers", { cookie: restored.cookie });
    assert.deepEqual(after.data.customers.map((row) => row.name), ["Eski Deneme"]);
    const safetyDir = path.join(server.root, "yedek", "GeriYukleme");
    const safetyName = fs.readdirSync(safetyDir).find((name) => name.endsWith(".db"));
    assert.equal(names(path.join(safetyDir, safetyName)).includes("Yeni Deneme"), true);
    const staff = await call(8781, "/api/staff", {
      method: "POST",
      cookie: restored.cookie,
      body: { displayName: "Gorevli", username: "gorevli", password: "personel", actionPassword: "yetkili" },
    });
    assert.equal(staff.status, 200);
    const desks = await call(8781, "/api/machines", {
      method: "POST",
      cookie: restored.cookie,
      body: { actionPassword: "yetkili", machines: { PC2: staff.data.id } },
    });
    assert.equal(desks.status, 200);
    const staffLogin = await call(8781, "/api/login", {
      method: "POST",
      body: { username: "gorevli", password: "personel", machine: "PC2" },
    });
    assert.equal(staffLogin.status, 200);
    const denied = await call(8781, "/api/restore", {
      method: "POST",
      cookie: staffLogin.cookie,
      body: { category: "manual", name: backup.data.name, actionPassword: "yetkili" },
    });
    assert.equal(denied.status, 403);
  } finally {
    await stopServer(server.child);
  }
});

test("geri yükleme mevcut giriş şifresini korur ve oturumu sürdürür", async () => {
  const mailFile = path.join(os.tmpdir(), `veresiye-geri-mail-${Date.now()}.jsonl`);
  const server = startServer(8921, { VERESIYE_MAIL: "memory", VERESIYE_MAIL_FILE: mailFile });
  try {
    await server.ready;
    const setup = await call(8921, "/api/setup", {
      method: "POST",
      body: {
        displayName: "Eczaci",
        username: "eczaci",
        password: "eski1",
        actionPassword: "yetkili",
        email: "eczaci@gmail.com",
        mailPassword: "mailpass",
      },
    });
    assert.equal(setup.status, 200);
    const cookie = setup.cookie;
    const first = await call(8921, "/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Eski Kart", phone: "5321110088", note: "" },
    });
    assert.equal(first.status, 200);
    const backup = await call(8921, "/api/backup", { method: "POST", cookie });
    assert.equal(backup.status, 200);
    const changed = await call(8921, "/api/password", {
      method: "POST",
      cookie,
      body: { currentPassword: "eski1", newPassword: "yeni1" },
    });
    assert.equal(changed.status, 200);
    const second = await call(8921, "/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Yeni Kart", phone: "5321110089", note: "" },
    });
    assert.equal(second.status, 200);
    const restored = await call(8921, "/api/restore", {
      method: "POST",
      cookie,
      body: { category: "manual", name: backup.data.name, actionPassword: "yetkili" },
    });
    assert.equal(restored.status, 200, JSON.stringify(restored.data));
    assert.match(restored.data.message, /şifreleriniz aynı kaldı/);
    assert.ok(restored.cookie);
    const me = await call(8921, "/api/me", { cookie: restored.cookie });
    assert.equal(me.data.user?.username, "eczaci");
    const customers = await call(8921, "/api/customers", { cookie: restored.cookie });
    assert.deepEqual(customers.data.customers.map((row) => row.name), ["Eski Kart"]);
    const oldLogin = await call(8921, "/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "eski1", machine: "Ana makina" },
    });
    assert.equal(oldLogin.status, 401);
    const newLogin = await call(8921, "/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "yeni1", machine: "Ana makina" },
    });
    assert.equal(newLogin.status, 200);
  } finally {
    await stopServer(server.child);
    try { fs.rmSync(mailFile, { force: true }); } catch { /* yok */ }
  }
});

test("bakım sırasında yeni yazma 503 alır, süren yazma biter", async () => {
  const server = startServer(8782, { VERESIYE_WRITE_HOLD_MS: "600", VERESIYE_RESTORE_WAIT_MS: "3000" });
  try {
    await server.ready;
    const setup = await call(8782, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    const cookie = setup.cookie;
    const backup = await call(8782, "/api/backup", { method: "POST", cookie });
    assert.equal(backup.status, 200);
    const writing = call(8782, "/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Bekleyen Deneme", phone: "5321110003", note: "" },
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const restoring = call(8782, "/api/restore", {
      method: "POST",
      cookie,
      body: { category: "manual", name: backup.data.name, actionPassword: "yetkili" },
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    const blocked = await call(8782, "/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Giremeyen Deneme", phone: "5321110004", note: "" },
    });
    assert.equal(blocked.status, 503);
    const wrote = await writing;
    const restored = await restoring;
    assert.equal(wrote.status, 200);
    assert.equal(restored.status, 200);
    const safetyDir = path.join(server.root, "yedek", "GeriYukleme");
    const safetyName = fs.readdirSync(safetyDir).find((name) => name.endsWith(".db"));
    assert.equal(names(path.join(safetyDir, safetyName)).includes("Bekleyen Deneme"), true);
    const after = await call(8782, "/api/customers", { cookie });
    assert.equal(after.data.customers.some((row) => row.name === "Bekleyen Deneme"), false);
    assert.equal(after.data.customers.some((row) => row.name === "Giremeyen Deneme"), false);
  } finally {
    await stopServer(server.child);
  }
});

test("bekleme süresi aşılırsa geri yükleme iptal edilir", async () => {
  const server = startServer(8783, { VERESIYE_WRITE_HOLD_MS: "1200", VERESIYE_RESTORE_WAIT_MS: "200" });
  try {
    await server.ready;
    const setup = await call(8783, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    const cookie = setup.cookie;
    const backup = await call(8783, "/api/backup", { method: "POST", cookie });
    assert.equal(backup.status, 200);
    const writing = call(8783, "/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Uzun Deneme", phone: "5321110005", note: "" },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const restored = await call(8783, "/api/restore", {
      method: "POST",
      cookie,
      body: { category: "manual", name: backup.data.name, actionPassword: "yetkili" },
    });
    assert.equal(restored.status, 503);
    assert.match(restored.data.error, /iptal edildi/);
    const wrote = await writing;
    assert.equal(wrote.status, 200);
    const after = await call(8783, "/api/customers", { cookie });
    assert.equal(after.data.customers.some((row) => row.name === "Uzun Deneme"), true);
    assert.equal(fs.existsSync(path.join(server.root, "veresiye.db.onceki")), false);
  } finally {
    await stopServer(server.child);
  }
});

test("açılış yarım kalmış geri yüklemeyi tamamlamadan hizmet vermez", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-acil-"));
  const backupDir = path.join(root, "yedek");
  const file = path.join(root, "veresiye.db");
  const db = seed(file, backupDir, "Acilis Deneme");
  db.close();
  fs.copyFileSync(file, `${file}.onceki`);
  fs.writeFileSync(file, "kirik");
  const server = startServer(8784, {
    VERESIYE_DATA: file,
    VERESIYE_BACKUP: backupDir,
  });
  try {
    await server.ready;
    const status = await call(8784, "/api/status");
    assert.equal(status.status, 200);
    assert.equal(server.log().includes("eski veritabanını geri aldı"), true);
  } finally {
    await stopServer(server.child);
  }
  assert.deepEqual(names(file), ["Acilis Deneme"]);
  assert.equal(fs.existsSync(`${file}.onceki`), false);
  assert.match(fs.readFileSync(path.join(root, "kurtarma.log"), "utf8"), /sonuc=basarili/);
});

test("geçerli kopya yoksa sunucu boş veritabanı açmaz", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-bos-yok-"));
  const file = path.join(root, "veresiye.db");
  fs.writeFileSync(`${file}.onceki`, "bozuk");
  const server = startServer(8788, {
    VERESIYE_DATA: file,
    VERESIYE_BACKUP: path.join(root, "yedek"),
  });
  await assert.rejects(server.ready, /Boş veritabanı açılmadı|Geçerli veritabanı|sunucu kapandı/);
  assert.equal(fs.existsSync(file), false);
  assert.match(server.log(), /Boş veritabanı açılmadı/);
  await stopServer(server.child);
});

test("yalnız güvenlik kopyası varsa sunucu onu açmadan hizmet vermez", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-yalniz-kopya-"));
  const backupDir = path.join(root, "yedek");
  const file = path.join(root, "veresiye.db");
  const db = seed(file, backupDir, "Yalniz Kopya");
  checkpointDatabase(db);
  db.close();
  const folder = path.join(backupDir, "GeriYukleme");
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(file, path.join(folder, "veresiye-geri-yukleme-2026-11-14-150000.db"));
  fs.rmSync(file);
  for (const sidecar of [`${file}-wal`, `${file}-shm`]) {
    if (fs.existsSync(sidecar)) fs.rmSync(sidecar);
  }
  const server = startServer(8789, { VERESIYE_DATA: file, VERESIYE_BACKUP: backupDir });
  try {
    await server.ready;
    const status = await call(8789, "/api/status");
    assert.equal(status.status, 200);
    assert.match(server.log(), /eski veritabanını geri aldı/);
  } finally {
    await stopServer(server.child);
  }
  assert.deepEqual(names(file), ["Yalniz Kopya"]);
  assert.match(fs.readFileSync(path.join(root, "kurtarma.log"), "utf8"), /veresiye-geri-yukleme-2026-11-14-150000\.db/);
  assert.match(fs.readFileSync(path.join(root, "kurtarma.log"), "utf8"), /sonuc=basarili/);
});

test("eski yedek ve başka firmanın yedeği kimlik sorulmadan açılır", async () => {
  const server = startServer(8794);
  try {
    await server.ready;
    const setup = await call(8794, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com" },
    });
    assert.equal(setup.status, 200);
    const cookie = setup.cookie;
    const live = new DatabaseSync(path.join(server.root, "veresiye.db"));
    live.exec("PRAGMA busy_timeout = 5000");
    live.prepare("INSERT INTO settings (key, value) VALUES ('firma_adi', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run("Doğan Eczanesi");
    live.close();
    const added = await call(8794, "/api/customers", {
      method: "POST",
      cookie,
      body: { name: "Eski Hasta", phone: "5321110001", note: "" },
    });
    assert.equal(added.status, 200);
    const backup = await call(8794, "/api/backup", { method: "POST", cookie });
    assert.equal(backup.status, 200);
    const kaynak = path.join(server.root, "yedek", "Elle", backup.data.name);
    const eskiAd = "veresiye-elle-2020-01-01-120000.db";
    const baskaAd = "veresiye-elle-2020-01-02-120000.db";
    fs.copyFileSync(kaynak, path.join(server.root, "yedek", "Elle", eskiAd));
    fs.copyFileSync(kaynak, path.join(server.root, "yedek", "Elle", baskaAd));
    const eski = new DatabaseSync(path.join(server.root, "yedek", "Elle", eskiAd));
    eski.prepare("DELETE FROM settings WHERE key = 'firma_adi'").run();
    eski.close();
    const baska = new DatabaseSync(path.join(server.root, "yedek", "Elle", baskaAd));
    baska.prepare("UPDATE settings SET value = ? WHERE key = 'firma_adi'").run("Başka Firma");
    baska.close();
    const reddedilen = await call(8794, "/api/restore", {
      method: "POST",
      cookie,
      body: { category: "manual", name: baskaAd, actionPassword: "yetkili" },
    });
    assert.equal(reddedilen.status, 200, JSON.stringify(reddedilen.data));
    const eskiYedek = await call(8794, "/api/restore", {
      method: "POST",
      cookie: reddedilen.cookie,
      body: { category: "manual", name: eskiAd, actionPassword: "yetkili" },
    });
    assert.equal(eskiYedek.status, 200, JSON.stringify(eskiYedek.data));
  } finally {
    await stopServer(server.child);
  }
});

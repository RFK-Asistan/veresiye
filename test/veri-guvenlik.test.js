import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mirrorBackupFile, vacuumInto } from "../src/backup.js";
import { IntegrityError, assertDatabaseHealthy, insertCustomer, openDatabase } from "../src/db.js";
import { resolveLocations } from "../src/paths.js";

test("acilista synchronous FULL ve butunluk kontrolu aktif", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-guven-"));
  const file = path.join(root, "v.db");
  const db = openDatabase(file);
  assert.equal(String(db.prepare("PRAGMA synchronous").get().synchronous), "2");
  assert.equal(assertDatabaseHealthy(db), "ok");
  db.close();
});

test("kurulu sistemde ikinci yedek kopyasi Belgeler altina gider", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-mirror-"));
  const programFiles = path.join(base, "Program Files");
  const programData = path.join(base, "ProgramData");
  const home = path.join(base, "Users", "eczane");
  const installed = resolveLocations({
    root: path.join(programFiles, "Veresiye"),
    env: {
      ProgramFiles: programFiles,
      ProgramData: programData,
      USERPROFILE: home,
    },
  });
  assert.equal(installed.installed, true);
  assert.equal(installed.dataFile, path.join(programData, "Veresiye", "veresiye.db"));
  assert.equal(installed.backupDir, path.join(programData, "Veresiye", "Yedekler"));
  assert.equal(installed.backupMirrorDir, path.join(home, "Documents", "Veresiye-Yedekler"));
});

test("yedek vacuum sonrasi butunluk dogrulanir ve ayna kopyalanir", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-ayna-"));
  const db = openDatabase(path.join(root, "v.db"));
  insertCustomer(db, {
    name: "Guvenlik Deneme",
    phone: "5321112299",
    note: "",
    createdAt: "2026-11-17T12:00:00.000Z",
    userId: null,
    userName: "test",
    machine: "Ana",
  });
  const backup = path.join(root, "yedek", "ornek.db");
  vacuumInto(db, backup);
  assert.equal(fs.existsSync(backup), true);
  const mirrorRoot = path.join(root, "ayna");
  const mirrored = mirrorBackupFile(backup, mirrorRoot, "Gunluk");
  assert.equal(mirrored, path.join(mirrorRoot, "Gunluk", "ornek.db"));
  assert.equal(fs.existsSync(mirrored), true);
  const check = new DatabaseSync(mirrored, { readOnly: true });
  assert.equal(check.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(check.prepare("SELECT COUNT(*) AS c FROM customers").get().c, 1);
  check.close();
  db.close();
});

test("IntegrityError kodu tanimli", () => {
  const error = new IntegrityError("bozuk");
  assert.equal(error.code, "DB_INTEGRITY");
});

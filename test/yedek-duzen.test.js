import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  ensureScheduledBackup,
  listBackupCatalog,
  manualBackupName,
  rotateDaily,
  vacuumInto,
  writeManualBackup,
} from "../src/backup.js";
import { openDatabase } from "../src/db.js";

function settings() {
  const values = new Map();
  return {
    get: (key) => values.get(key) ?? null,
    set: (key, value) => values.set(key, String(value)),
    values,
  };
}

test("günlük yedek saat taşır, eski dosyaya ve Gelistirme klasörüne dokunmaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-yedek-duzen-"));
  const db = openDatabase(path.join(root, "v.db"));
  const store = settings();
  const when = new Date("2026-11-13T15:15:00Z");
  const result = ensureScheduledBackup(db, root, store, when);
  assert.equal(result.file, path.join(root, "Gunluk", "Veresiye_13.11.2026_18.15_veresiye yedek_günlük.db"));
  assert.equal(store.values.get("backup_keep_days"), "30");
  assert.equal(store.values.get("backup_keep_count"), "30");
  assert.equal(store.values.get("manual_keep_count"), "10");
  fs.mkdirSync(path.join(root, "Gelistirme", "not"), { recursive: true });
  fs.writeFileSync(path.join(root, "Gelistirme", "not", "veresiye-gunluk-2020-01-01-000000.db"), "dur");
  fs.writeFileSync(path.join(root, "veresiye-2026-11-13.db"), "eski-gun");
  fs.writeFileSync(path.join(root, "veresiye-2026-11-14-0223-elle.db"), "eski-elle");
  fs.writeFileSync(path.join(root, "Guncelleme", "veresiye-guncelleme-20200101000000.db"), "guven");
  const dailyRoot = path.join(root, "Gunluk");
  for (let index = 0; index < 31; index += 1) {
    const day = new Date(Date.UTC(2026, 9, 15 + index));
    const name = `veresiye-gunluk-${day.toISOString().slice(0, 10)}-181500.db`;
    fs.writeFileSync(path.join(dailyRoot, name), "x");
  }
  rotateDaily(root, { days: 30, dailyCount: 30 }, new Date("2026-11-14T12:00:00Z"));
  assert.equal(fs.existsSync(path.join(root, "Gelistirme", "not", "veresiye-gunluk-2020-01-01-000000.db")), true);
  assert.equal(fs.readFileSync(path.join(root, "veresiye-2026-11-13.db"), "utf8"), "eski-gun");
  assert.equal(fs.readFileSync(path.join(root, "veresiye-2026-11-14-0223-elle.db"), "utf8"), "eski-elle");
  assert.equal(fs.existsSync(path.join(root, "Guncelleme", "veresiye-guncelleme-20200101000000.db")), true);
  const dailyNames = fs.readdirSync(dailyRoot);
  assert.equal(dailyNames.length, 30);
  assert.equal(dailyNames.includes("veresiye-gunluk-2026-10-15-181500.db"), false);
  const catalog = listBackupCatalog(root);
  assert.equal(catalog.legacy.length, 2);
  assert.equal(catalog.legacy.some((file) => file.kind === "legacy-daily" && file.date === "2026-11-13"), true);
  assert.equal(catalog.legacy.some((file) => file.kind === "legacy-manual" && file.time === "02:23"), true);
  assert.equal(catalog.safety.length, 1);
  db.close();
});

test("18.15 öncesi kapanışın eksiği sonraki gün bir kez tamamlanır", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-eksik-yedek-"));
  const db = openDatabase(path.join(root, "v.db"));
  const store = settings();
  const morning = new Date("2026-11-17T07:00:00Z");
  const first = ensureScheduledBackup(db, root, store, morning);
  assert.equal(first.waiting, true);
  store.set("backup_missed_day", "2026-11-17");
  const sameAfternoon = ensureScheduledBackup(db, root, store, new Date("2026-11-17T14:00:00Z"));
  assert.equal(sameAfternoon.ran, false);
  const nextMorning = ensureScheduledBackup(db, root, store, new Date("2026-11-18T06:00:00Z"));
  assert.equal(nextMorning.ran, true);
  assert.equal(nextMorning.slot, "2026-11-17");
  const repeat = ensureScheduledBackup(db, root, store, new Date("2026-11-18T06:30:00Z"));
  assert.equal(repeat.ran, false);
  assert.equal(store.values.get("backup_keep_count"), "30");
  db.close();
});

test("elle yedek aynı dakikada ikinci dosyanın üstüne yazmaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-elle-"));
  const db = new DatabaseSync(path.join(root, "v.db"));
  db.exec("CREATE TABLE note (value TEXT)");
  const when = new Date("2026-11-14T09:30:45Z");
  const first = writeManualBackup(db, root, when);
  const second = writeManualBackup(db, root, when);
  assert.equal(first, "Veresiye_14.11.2026_12.30_veresiye yedek_elle.db");
  assert.equal(second, "Veresiye_14.11.2026_12.30_veresiye yedek_elle_02.db");
  assert.equal(fs.existsSync(path.join(root, "Elle", first)), true);
  assert.equal(fs.existsSync(path.join(root, "Elle", second)), true);
  assert.throws(() => vacuumInto(db, path.join(root, "Elle", first)), /zaten var/);
  const again = manualBackupName(root, when);
  assert.equal(again.name, "Veresiye_14.11.2026_12.30_veresiye yedek_elle_03.db");
  db.close();
});

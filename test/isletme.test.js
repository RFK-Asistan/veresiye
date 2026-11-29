import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { countGeriye, insertCustomer, insertMovement, listPasifOzet, markGeriye, openDatabase, setPasif, setSetting, schemaVersion } from "../src/db.js";
import { uniqueBackupFile, writeManualBackup, yedekIcindekiFirma } from "../src/backup.js";
import { istanbulToday } from "../public/format.js";

test("eski kayıt geriye dönük sayılmaz, yeni tarih sayılır", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-isletme-"));
  const file = path.join(dir, "veresiye.db");
  const db = openDatabase(file);
  assert.equal(schemaVersion(db), 4);
  const createdAt = "2026-11-20T09:00:00.000Z";
  insertCustomer(db, {
    name: "Deneme Hasta",
    phone: "5551112233",
    note: "",
    createdAt,
    userId: 1,
    userName: "Test",
    machine: "Ana makina",
  });
  const eski = insertMovement(db, {
    customerId: 1,
    memberId: null,
    memberName: "Deneme Hasta",
    type: "veresiye",
    content: "Reçete katılımı",
    amountKurus: 1000,
    roundedKurus: 1000,
    roundingKurus: 0,
    remindOn: null,
    createdAt,
    userId: 1,
    userName: "Test",
    machine: "Ana makina",
  });
  const gun = db.prepare("SELECT olay_tarihi FROM movements WHERE id = ?").get(eski).olay_tarihi;
  assert.equal(gun, istanbulToday(new Date(createdAt)));
  assert.equal(countGeriye(db), 0);
  insertMovement(db, {
    customerId: 1,
    memberId: null,
    memberName: "Deneme Hasta",
    type: "tahsilat",
    content: "Nakit",
    amountKurus: 100,
    roundedKurus: null,
    roundingKurus: null,
    remindOn: null,
    olayTarihi: "2026-11-19",
    icerikNotu: "fiş no:125563",
    createdAt: "2026-11-22T10:00:00.000Z",
    userId: 1,
    userName: "Can",
    machine: "Ana makina",
  });
  assert.equal(countGeriye(db), 1);
  const not = db.prepare("SELECT icerik_notu FROM movements WHERE type = 'tahsilat'").get().icerik_notu;
  assert.equal(not, "fiş no:125563");
  markGeriye(db, 2);
  assert.equal(countGeriye(db), 0);
  setPasif(db, 1, { sebep: "Vefat", not: "", at: createdAt, byName: "Can" });
  const pasif = listPasifOzet(db);
  assert.equal(pasif.length, 1);
  assert.equal(pasif[0].pasif_sebep, "Vefat");
  assert.equal(pasif[0].balance, 900);
  db.close();
});

test("yedek içindeki firma adı birebir okunur ve dosya adına yazılır", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-firma-"));
  const file = path.join(dir, "veresiye.db");
  const db = openDatabase(file);
  setSetting(db, "firma_adi", "Can Eczanesi");
  const ad = writeManualBackup(db, dir);
  assert.match(ad, /Can Eczanesi_\d{2}\.\d{2}\.\d{4}_\d{2}\.\d{2}_veresiye yedek_elle\.db$/);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const yedek = uniqueBackupFile(path.join(dir, "Elle"), "elle", new Date("2026-11-22T12:00:00Z"), "Ayhan Eczanesi");
  fs.copyFileSync(file, yedek.file);
  const kopya = new DatabaseSync(yedek.file);
  kopya.prepare("UPDATE settings SET value = ? WHERE key = 'firma_adi'").run("Ayhan Eczanesi");
  kopya.close();
  assert.equal(yedekIcindekiFirma(yedek.file), "Ayhan Eczanesi");
  assert.equal(yedekIcindekiFirma(path.join(dir, "Elle", ad)), "Can Eczanesi");
  assert.match(yedek.name, /^Ayhan Eczanesi_22\.11\.2026_15\.00_veresiye yedek_elle\.db$/);
  db.close();
});

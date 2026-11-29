import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assertRestoreSource, listBackupCatalog } from "../src/backup.js";
import { openDatabase } from "../src/db.js";
import { backupAndClearLiveData } from "../src/kaldir-yedek.js";
import { uninstallBackupDir } from "../src/paths.js";

test("kaldirma once yedek alir sonra canli veriyi siler", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kaldir-"));
  const programData = path.join(root, "ProgramData");
  const home = path.join(root, "Home");
  const local = path.join(root, "Local");
  const dataRoot = path.join(programData, "Veresiye");
  const dataFile = path.join(dataRoot, "veresiye.db");
  const backupDir = path.join(dataRoot, "Yedekler");
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(path.join(local, "Veresiye", "WebView2"), { recursive: true });
  const db = openDatabase(dataFile, { backupDir });
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run("demo", "1");
  db.close();
  fs.writeFileSync(path.join(local, "Veresiye", "WebView2", "x.txt"), "ok");

  const env = {
    ProgramData: programData,
    USERPROFILE: home,
    LOCALAPPDATA: local,
  };
  const result = await backupAndClearLiveData({
    env,
    now: new Date("2026-11-18T13:20:00"),
  });
  assert.equal(result.backedUp, true);
  assert.match(path.basename(result.backupFile), /^Veresiye_\d{2}\.\d{2}\.\d{4}_\d{2}\.\d{2}_veresiye yedek_kaldırma\.db$/);
  assert.equal(fs.existsSync(result.backupFile), true);
  assert.equal(fs.existsSync(dataRoot), false);
  assert.equal(fs.existsSync(path.join(local, "Veresiye")), false);

  const catalog = listBackupCatalog(path.join(root, "empty-yedek"));
  // Force USERPROFILE for catalog uninstall dir
  const previous = process.env.USERPROFILE;
  process.env.USERPROFILE = home;
  try {
    const listed = listBackupCatalog(path.join(root, "empty-yedek"));
    assert.equal(listed.uninstall.length, 1);
    assert.equal(listed.uninstall[0].category, "uninstall");
    const file = assertRestoreSource(path.join(root, "empty-yedek"), "uninstall", listed.uninstall[0].name);
    assert.equal(file, result.backupFile);
  } finally {
    if (previous == null) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = previous;
  }
  assert.equal(uninstallBackupDir(env), path.join(home, "Documents", "Veresiye-Kaldirma-Yedekleri"));
});

test("kaldirma lisans belgesini bildirir, ulasamazsa marker birakir", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-lisans-kaldir-"));
  const programData = path.join(root, "ProgramData");
  const home = path.join(root, "Home");
  const dataRoot = path.join(programData, "Veresiye");
  fs.mkdirSync(path.join(dataRoot, "lisans"), { recursive: true });
  const numara = "LY-2026-000002-K7MNPQRSTUVW";
  fs.writeFileSync(path.join(dataRoot, "lisans", "belge.lic.json"), JSON.stringify({
    icerik: { lisans_no: numara },
    imza: "a".repeat(88),
  }));
  const env = { ProgramData: programData, USERPROFILE: home, LOCALAPPDATA: path.join(root, "Local") };
  let gelen = null;
  const result = await backupAndClearLiveData({
    env,
    now: new Date("2026-11-22T01:00:00"),
    bildir: async (bildirim) => {
      gelen = bildirim;
      return { bildirildi: false };
    },
  });
  assert.equal(gelen.numara, numara);
  assert.equal(fs.existsSync(dataRoot), false);
  assert.equal(result.lisansBildirildi, false);
  const marker = JSON.parse(fs.readFileSync(result.lisansMarkeri, "utf8"));
  assert.equal(marker.numara, numara);
  assert.equal(marker.imza, "a".repeat(88));
});

test("kurulum kaldirma adiminda kaldir-yedek calisir", () => {
  const script = fs.readFileSync(path.resolve("kurulum", "veresiye.iss"), "utf8");
  assert.match(script, /src\\kaldir-yedek\.js/);
  assert.match(script, /RunOnceId: "kaldiryedek"/);
  assert.match(fs.readFileSync(path.resolve("src", "kaldir-yedek.js"), "utf8"), /backupAndClearLiveData/);
});

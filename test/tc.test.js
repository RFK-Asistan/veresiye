import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { yedekteTcYaz, yedekIcindekiTc } from "../src/backup.js";
import { tcGecerli } from "../src/tc.js";

const GECERLI = "12345678950";
const DIGER = "11111111110";

test("geçerli TC kabul edilir, bozuk TC reddedilir", () => {
  assert.equal(tcGecerli(GECERLI), true);
  assert.equal(tcGecerli("12345678951"), false);
  assert.equal(tcGecerli("01234567890"), false);
  assert.equal(tcGecerli(""), false);
});

test("yedekteki TC düzeltilince yeni numara yazılır", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-tc-"));
  const file = path.join(dir, "yedek.db");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  db.prepare("INSERT INTO settings (key, value) VALUES ('sahip_tc', ?)").run(DIGER);
  db.close();
  assert.equal(yedekteTcYaz(file, DIGER, GECERLI), true);
  assert.equal(yedekIcindekiTc(file), GECERLI);
  assert.equal(yedekteTcYaz(file, DIGER, GECERLI), false);
});

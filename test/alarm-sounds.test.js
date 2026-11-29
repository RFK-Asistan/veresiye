import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sounds = ["zil", "can", "siren", "nobet", "kapi"];

test("alarm ses dosyalari program icinde durur", () => {
  for (const name of sounds) {
    const file = path.join(root, "public", "sounds", `${name}.wav`);
    assert.equal(fs.existsSync(file), true, file);
    const buf = fs.readFileSync(file);
    assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF");
    assert.ok(buf.length > 1000);
  }
});

test("uygulama alarm ses dosyalarina baglanir", () => {
  const app = fs.readFileSync(path.join(root, "public", "app.js"), "utf8");
  for (const name of sounds) {
    assert.match(app, new RegExp(`/sounds/${name}\\.wav`));
  }
  assert.match(app, /snooze-alarm/);
  assert.match(app, /silence-alarm/);
  assert.match(app, /alarm-overlay/);
  assert.match(app, /snooze-dakika/);
  assert.match(app, /data-dakika="5"/);
  assert.match(app, /data-dakika="15"/);
  assert.match(app, /data-dakika="30"/);
  assert.match(app, /data-dakika="45"/);
});

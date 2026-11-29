import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

test("personel ayarlarinda sifre degistirir, sahip terminal sifre sifirlamayi korur", () => {
  const app = fs.readFileSync(path.join("public", "app.js"), "utf8");
  assert.match(app, /ownerDesk \? nav\("ayar", "⚙️", "Ayarlar"\)/);
  assert.match(app, /ownerDesk \? AYAR_PADLERI_ANA : AYAR_PADLERI_TERMINAL/);
  assert.match(app, /Kendi giriş şifrenizi buradan değiştirebilirsiniz/);
  assert.match(app, /data-act="reset-staff"/);
  assert.match(app, /Şifreyi sıfırla/);
  assert.match(app, /Kaldırma yedekleri/);
});

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { yedekKopyaYolu } from "../src/backup.js";

test("yedek kopyası seçilen klasörün içinde yeni bir dosya adı üretir", () => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kopya-"));
  const kaynakKlasor = path.join(kok, "kaynak");
  const hedef = path.join(kok, "hedef");
  fs.mkdirSync(kaynakKlasor);
  fs.mkdirSync(hedef);
  const kaynak = path.join(kaynakKlasor, "Firma_30.11.2026_02.00_veresiye yedek_elle.db");
  fs.writeFileSync(kaynak, "yedek");
  const ilk = yedekKopyaYolu(kaynak, hedef);
  assert.equal(path.dirname(ilk), hedef);
  assert.equal(path.basename(ilk), path.basename(kaynak));
  fs.writeFileSync(ilk, "dolu");
  const ikinci = yedekKopyaYolu(kaynak, hedef);
  assert.equal(path.dirname(ikinci), hedef);
  assert.notEqual(ikinci, ilk);
  fs.rmSync(kok, { recursive: true, force: true });
});

test("olmayan klasöre yedek kopyası verilmez", () => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kopya-"));
  const kaynak = path.join(kok, "yedek.db");
  fs.writeFileSync(kaynak, "yedek");
  assert.throws(() => yedekKopyaYolu(kaynak, path.join(kok, "yok")), /klasör bulunamadı/);
  fs.rmSync(kok, { recursive: true, force: true });
});

test("kurulum sözleşmesi kabul edilmeden geçilemez", () => {
  const metin = fs.readFileSync(path.resolve("kurulum", "sozlesme.txt"), "utf8");
  const kurulum = fs.readFileSync(path.resolve("kurulum", "veresiye.iss"), "utf8");
  const ekran = fs.readFileSync(path.resolve("public", "app.js"), "utf8");
  assert.match(metin, /izinsiz çoğaltamaz/);
  assert.match(metin, /sorumlu tutulamaz/);
  assert.match(kurulum, /LicenseFile=sozlesme\.txt/);
  assert.match(kurulum, /LicenseAccepted=Okudum, kabul ediyorum/);
  assert.match(kurulum, /src\\server\.js/);
  assert.match(ekran, /Dosya yedekten aç/);
  assert.match(ekran, /Başka konuma kopyala/);
  assert.match(ekran, /yedek-yol/);
});

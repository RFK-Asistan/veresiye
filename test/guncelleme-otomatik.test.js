import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { customerBalance, insertCustomer, insertMovement, openDatabase } from "../src/db.js";
import {
  anaMakineyiKontrolEt,
  guncellemeAcik,
  guncellemeBaslangicPlani,
  kararliSurumuOku,
  kilitVar,
  ozetDosyasiOku,
  paketUygula,
  sha256Hex,
  surumKarari,
  terminalGuncellemeKarari,
  yerelAgIstegi,
} from "../src/guncelleme.js";
import { planProgramUpdate } from "../src/service-control.js";
import { readAppVersion } from "../src/upgrade.js";
import { APP_VERSION } from "../src/version.js";

function musteri(db) {
  const now = new Date().toISOString();
  insertCustomer(db, {
    name: "Guncelleme Musteri",
    phone: "5550002211",
    note: "",
    createdAt: now,
    userId: null,
    userName: "Test",
    machine: "Ana makina",
  });
  insertMovement(db, {
    customerId: 1, memberId: null, memberName: "Guncelleme Musteri", type: "veresiye", content: "ELDEN",
    amountKurus: 2500, roundedKurus: 2500, roundingKurus: 0, remindOn: null, createdAt: now,
    userId: null, userName: "Test", machine: "Ana makina",
  });
  insertMovement(db, {
    customerId: 1, memberId: null, memberName: "Guncelleme Musteri", type: "tahsilat", content: "NAKIT",
    amountKurus: 1000, roundedKurus: 1000, roundingKurus: 0, remindOn: null, createdAt: now,
    userId: null, userName: "Test", machine: "Ana makina",
  });
}

function agac(dir, surum) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "surum.txt"), `${surum}\n`, "utf8");
  fs.writeFileSync(path.join(dir, "kimlik.txt"), surum, "utf8");
}

function zipYap(klasor, hedef) {
  execFileSync("tar", ["-a", "-c", "-f", hedef, "-C", klasor, "."], { stdio: "pipe" });
}

function release(surum, ekstra = {}) {
  return {
    tag_name: `v${surum}`,
    draft: false,
    prerelease: false,
    sha256: "a".repeat(64),
    assets: [
      { name: `veresiye-guncelleme-${surum}.zip`, browser_download_url: `https://github.com/RFK-Asistan/veresiye/releases/download/v${surum}/veresiye-guncelleme-${surum}.zip`, digest: `sha256:${"a".repeat(64)}` },
      { name: `veresiye-guncelleme-${surum}.zip.sha256`, sha256: "a".repeat(64) },
    ],
    ...ekstra,
  };
}

test("kararlı sürüm seçilir, taslak ve aynı sürüm seçilmez", () => {
  assert.equal(surumKarari("1.2.0", release("1.3.0")).durum, "yeni");
  assert.equal(surumKarari("1.2.0", release("1.2.0")).neden, "guncel");
  assert.equal(surumKarari("1.2.0", release("1.3.0", { draft: true })).neden, "kararli-degil");
  assert.equal(surumKarari("1.2.0", release("1.3.0", { prerelease: true })).neden, "kararli-degil");
  const bozuk = release("1.3.0");
  bozuk.assets[0].digest = `sha256:${"b".repeat(64)}`;
  assert.equal(surumKarari("1.2.0", bozuk).durum, "butunluk-yok");
  const github = release("1.3.0");
  delete github.sha256;
  delete github.assets[1].sha256;
  assert.equal(surumKarari("1.2.0", github).durum, "yeni");
  assert.equal(surumKarari("1.2.0", github).sha256, "a".repeat(64));
  assert.equal(ozetDosyasiOku(`${"ab".repeat(32)}  veresiye-guncelleme-1.3.0.zip\n`, "veresiye-guncelleme-1.3.0.zip"), "ab".repeat(32));
});

test("internet, GitHub hatası ve zaman aşımı programı durdurmaz", async () => {
  const kopuk = await kararliSurumuOku({ mevcut: "1.2.0", fetchImpl: async () => { throw new Error("network"); } });
  assert.equal(kopuk.durum, "cevrimdisi");
  const zaman = await kararliSurumuOku({
    mevcut: "1.2.0",
    fetchImpl: async () => {
      const error = new Error("aborted");
      error.name = "TimeoutError";
      throw error;
    },
  });
  assert.equal(zaman.durum, "zaman-asimi");
  const reddedildi = await kararliSurumuOku({
    mevcut: "1.2.0",
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  assert.equal(reddedildi.durum, "erisim-hatasi");
});

test("aktif işlem varken güncelleme başlamaz ve terminal yalnız ana makineden karar verir", async () => {
  assert.equal(guncellemeBaslangicPlani({ aktifIslem: 2 }).eylem, "bekle");
  assert.equal(guncellemeBaslangicPlani({ aktifIslem: 0 }).eylem, "uygula");
  assert.equal(terminalGuncellemeKarari("1.2.0", "1.3.0").eylem, "guncelle");
  assert.equal(terminalGuncellemeKarari("1.2.0", "1.2.0").eylem, "ayni");
  assert.equal(terminalGuncellemeKarari("1.3.0", "1.2.0").eylem, "dur");
  assert.equal(yerelAgIstegi("192.168.1.20"), true);
  assert.equal(yerelAgIstegi("8.8.8.8"), false);
  assert.equal(guncellemeAcik({ kok: "D:\\Veresiye-GitHub" }), false);
  assert.equal(guncellemeAcik({ kok: "C:\\Program Files\\Veresiye" }), true);
  const plan = planProgramUpdate({ terminal: false, installed: true, owned: true, state: "çalışıyor" });
  assert.equal(plan.action, "stop-then-replace");
  assert.equal(planProgramUpdate({ terminal: true }).action, "skip");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kontrol-"));
  const env = { ...process.env, ProgramData: root };
  const govde = Buffer.from("paket-icerik");
  const ozet = sha256Hex(govde);
  const karar = release("9.9.9");
  karar.sha256 = ozet;
  karar.assets[0].digest = `sha256:${ozet}`;
  karar.assets[1].sha256 = ozet;
  const bekleyen = await anaMakineyiKontrolEt({
    mevcut: APP_VERSION,
    kok: path.join(root, "program"),
    env,
    aktifIslem: () => 1,
    log() {},
    fetchImpl: async (adres) => {
      if (String(adres).includes("api.github.com")) return { ok: true, status: 200, json: async () => karar };
      return { ok: true, status: 200, arrayBuffer: async () => govde };
    },
  });
  assert.equal(bekleyen.durum, "bekle");
  assert.equal(kilitVar(env), false);
  const bozukOrtami = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kontrol-bozuk-"));
  const bozuk = await anaMakineyiKontrolEt({
    mevcut: APP_VERSION,
    kok: path.join(bozukOrtami, "program"),
    env: { ...process.env, ProgramData: bozukOrtami },
    aktifIslem: () => 0,
    log() {},
    fetchImpl: async (adres) => {
      if (String(adres).includes("api.github.com")) return { ok: true, status: 200, json: async () => karar };
      return { ok: true, status: 200, arrayBuffer: async () => Buffer.from("bozuk") };
    },
  });
  assert.equal(bozuk.durum, "butunluk-yok");
  assert.equal(kilitVar(env), false);
});

test("bozuk paket kurulmaz, yarım kalış ve açılış hatası veriye dokunmadan geri döner", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-otomatik-"));
  const installed = path.join(root, "program");
  const paketKlasor = path.join(root, "paket");
  const zip = path.join(root, "veresiye-guncelleme-1.3.0.zip");
  const data = path.join(root, "veresiye.db");
  const backup = path.join(root, "Yedekler");
  const lisans = path.join(root, "lisans");
  agac(installed, "1.2.0");
  agac(paketKlasor, "1.3.0");
  fs.mkdirSync(lisans, { recursive: true });
  fs.writeFileSync(path.join(lisans, "belge.lic.json"), "{\"lisans_no\":\"TEST\"}", "utf8");
  const db = openDatabase(data);
  musteri(db);
  db.close();
  zipYap(paketKlasor, zip);

  await assert.rejects(() => paketUygula({
    installedDir: installed,
    paketZip: path.join(root, "yok.zip"),
    dataFile: data,
    backupDir: backup,
  }), /açılamadı|bulunamadı|ENOENT/i);
  fs.writeFileSync(path.join(root, "bozuk.zip"), "bu zip degil");
  await assert.rejects(() => paketUygula({
    installedDir: installed,
    paketZip: path.join(root, "bozuk.zip"),
    dataFile: data,
    backupDir: backup,
  }), /açılamadı/);
  assert.equal(readAppVersion(installed), "1.2.0");

  const yasak = path.join(root, "yasak");
  agac(yasak, "1.3.0");
  fs.writeFileSync(path.join(yasak, "belge.lic.json"), "{}", "utf8");
  const yasakZip = path.join(root, "yasak.zip");
  zipYap(yasak, yasakZip);
  await assert.rejects(() => paketUygula({
    installedDir: installed,
    paketZip: yasakZip,
    dataFile: data,
    backupDir: backup,
  }), /kullanıcı verisi/);
  assert.equal(readAppVersion(installed), "1.2.0");
  assert.equal(fs.readFileSync(path.join(lisans, "belge.lic.json"), "utf8").includes("TEST"), true);

  const cagrilar = [];
  await assert.rejects(() => paketUygula({
    installedDir: installed,
    paketZip: zip,
    dataFile: data,
    backupDir: backup,
    failAt: "kopya",
    durdur: async () => cagrilar.push("dur"),
    baslat: async () => cagrilar.push("bas"),
  }), /yarıda kaldı/);
  assert.equal(readAppVersion(installed), "1.2.0");

  await assert.rejects(() => paketUygula({
    installedDir: installed,
    paketZip: zip,
    dataFile: data,
    backupDir: backup,
    durdur: async () => cagrilar.push("dur"),
    baslat: async () => cagrilar.push("bas"),
    dogrula: async () => { throw new Error("acilmadi"); },
  }), /acilmadi/);
  assert.equal(readAppVersion(installed), "1.2.0");
  assert.equal(cagrilar.filter((ad) => ad === "bas").length, 2);
  const geri = openDatabase(data, { backupDir: backup });
  assert.equal(customerBalance(geri, 1), 1500);
  assert.equal(Number(geri.prepare("SELECT COUNT(*) AS n FROM movements WHERE type = 'veresiye'").get().n), 1);
  assert.equal(Number(geri.prepare("SELECT COUNT(*) AS n FROM movements WHERE type = 'tahsilat'").get().n), 1);
  geri.close();

  const tamam = await paketUygula({
    installedDir: installed,
    paketZip: zip,
    dataFile: data,
    backupDir: backup,
    durdur: async () => {},
    baslat: async () => {},
    dogrula: async () => {},
  });
  assert.equal(tamam.version, "1.3.0");
  assert.equal(readAppVersion(installed), "1.3.0");
  assert.equal(fs.existsSync(`${installed}.onceki`), false);
  const sonra = openDatabase(data, { backupDir: backup });
  assert.equal(customerBalance(sonra, 1), 1500);
  sonra.close();
  assert.equal(fs.existsSync(tamam.backupFile), true);
  assert.notEqual(path.resolve(tamam.backupFile), path.resolve(data));
});

test("güncelleme kaynağı lisans sırrı ve GitHub adresini terminale koymaz", () => {
  const kaynak = fs.readFileSync(path.resolve("src", "guncelleme.js"), "utf8");
  const terminal = fs.readFileSync(path.resolve("terminal", "VeresiyeTerminal.cs"), "utf8");
  const yayin = fs.readFileSync(path.resolve("kurulum", "yayinla.ps1"), "utf8");
  assert.equal(kaynak.includes("lisans.js"), false);
  assert.equal(terminal.includes("github.com"), false);
  assert.match(terminal, /\/api\/guncelleme/);
  assert.match(yayin, /Bu surumu GitHub'a yayinla/);
  assert.match(fs.readFileSync(path.resolve("kurulum", "veresiye.iss"), "utf8"), /guncelleme\\\*/);
  assert.equal(APP_VERSION, "1.3.0");
});

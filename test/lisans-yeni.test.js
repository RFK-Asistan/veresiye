import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LisansDeposu } from "../lisans-yeni/depo.js";
import { tcGecerli, terminalBagla } from "../lisans-yeni/cekirdek.js";
import { BellekKapi, istekUygula } from "../lisans-yeni/worker.js";
import { cevrimdisiUyari, yeniAktivasyonDene, yeniKayitKarari } from "../src/lisans-yeni.js";

const TC = "12345678950";
const YANLIS = "11111111110";
const SIR = "deneme-yayin-sirri-32-karakter-oldu";

function istek(method, yol, govde, sir = SIR) {
  return new Request(`https://lisans-yeni.test${yol}`, {
    method,
    headers: {
      authorization: `Bearer ${sir}`,
      "content-type": "application/json",
    },
    body: method === "GET" ? undefined : JSON.stringify(govde || {}),
  });
}

test("TC kuralı yeni lisans çekirdeğinde de geçer", () => {
  assert.equal(tcGecerli(TC), true);
  assert.equal(tcGecerli("12345678951"), false);
});

test("yeni lisans oluşturulur, herkese açık okumada TC yoktur", async () => {
  const depo = new LisansDeposu();
  const env = { depo, YAYIN_SIRRI: SIR };
  const olusan = await istekUygula(istek("POST", "/v1/lisans", {
    firma: "Ayhan Eczanesi",
    tc: TC,
    tur: "sureli",
    baslangic: "2026-11-28",
    bitis: "2027-11-28",
  }), env, "2026-11-28T00:00:00.000Z");
  assert.equal(olusan.status, 200);
  const kayit = await olusan.json();
  assert.equal(kayit.firma, "Ayhan Eczanesi");
  assert.equal(kayit.tc, TC);
  assert.equal(kayit.program, "");
  assert.equal(kayit.cihazLimiti, 1);
  const programli = await istekUygula(istek("POST", "/v1/lisans", {
    firma: "Ayhan Eczanesi",
    tc: TC,
    tur: "sureli",
    baslangic: "2026-11-28",
    bitis: "2027-11-28",
    program: "Veresiye",
    cihazLimiti: 2,
  }), env, "2026-11-28T00:00:00.000Z");
  const ikinci = await programli.json();
  assert.equal(programli.status, 200);
  assert.equal(ikinci.program, "Veresiye");
  assert.equal(ikinci.cihazLimiti, 2);
  assert.equal(ikinci.bagli, false);
  assert.equal(Object.hasOwn(ikinci, "parmakIzi"), false);
  const acik = await istekUygula(istek("GET", `/v1/lisans/oku?numara=${kayit.numara}`), env);
  const govde = await acik.json();
  assert.equal(acik.status, 200);
  assert.equal(govde.numara, kayit.numara);
  assert.equal(Object.hasOwn(govde, "tc"), false);
  const yetkisiz = await istekUygula(istek("POST", "/v1/lisans", { firma: "X", tc: TC }, "yanlis"), env);
  assert.equal(yetkisiz.status, 401);
});

test("ilk bilgisayar bağlanır, ikinci bilgisayar reddedilir", async () => {
  const depo = new LisansDeposu();
  const env = { depo, YAYIN_SIRRI: SIR };
  const olusan = await (await istekUygula(istek("POST", "/v1/lisans", {
    firma: "Deneme Eczanesi",
    tc: TC,
    tur: "suresiz",
    baslangic: "2026-11-28",
  }), env)).json();
  const bir = "a".repeat(64);
  const iki = "b".repeat(64);
  const acik = await istekUygula(istek("GET", `/v1/lisans/oku?numara=${olusan.numara}&parmakIzi=${bir}`, null, ""), env);
  assert.equal(acik.status, 200);
  const govde = await acik.json();
  assert.equal(govde.numara, olusan.numara);
  assert.equal(govde.parmakIzi, undefined);
  assert.equal(govde.tc, undefined);
  const liste = await (await istekUygula(istek("GET", "/v1/lisanslar"), env)).json();
  const satir = liste.kayitlar.find((kayit) => kayit.numara === olusan.numara);
  assert.equal(satir.bagli, true);
  assert.equal(satir.parmakIzi, undefined);
  assert.equal((await istekUygula(istek("GET", `/v1/lisans/oku?numara=${olusan.numara}&parmakIzi=${bir}`, null, ""), env)).status, 200);
  const ret = await istekUygula(istek("GET", `/v1/lisans/oku?numara=${olusan.numara}&parmakIzi=${iki}`, null, ""), env);
  assert.equal(ret.status, 409);
  assert.equal((await istekUygula(istek("GET", `/v1/lisans/oku?numara=${olusan.numara}`, null, ""), env)).status, 200);
});

test("TC düzeltmesi eski numarayı saklar ve doğrulama yeni numarayı ister", async () => {
  const depo = new LisansDeposu();
  const env = { depo, YAYIN_SIRRI: SIR };
  const olusan = await (await istekUygula(istek("POST", "/v1/lisans", {
    firma: "Doğan Eczanesi",
    tc: YANLIS,
    tur: "suresiz",
    baslangic: "2026-11-28",
  }), env, "2026-11-28T00:00:00.000Z")).json();
  const duzeltme = await istekUygula(istek("POST", "/v1/lisans/tc", { numara: olusan.numara, tc: TC }), env, "2026-11-28T01:00:00.000Z");
  const kayit = await duzeltme.json();
  assert.equal(kayit.tc, TC);
  assert.equal(kayit.oncekiTc, YANLIS);
  const eski = await istekUygula(istek("POST", "/v1/lisans/tc-dogrula", { numara: olusan.numara, tc: YANLIS }), env);
  assert.equal(eski.status, 404);
  const yeni = await istekUygula(istek("POST", "/v1/lisans/tc-dogrula", { numara: olusan.numara, tc: TC }), env);
  assert.equal(yeni.status, 200);
});

test("iptal edilmiş lisans süre uzatmaz", async () => {
  const depo = new LisansDeposu();
  const env = { depo, YAYIN_SIRRI: SIR };
  const olusan = await (await istekUygula(istek("POST", "/v1/lisans", {
    firma: "Deneme Eczanesi",
    tc: TC,
    tur: "sureli",
    baslangic: "2026-11-28",
    bitis: "2027-11-28",
  }), env)).json();
  assert.equal((await istekUygula(istek("POST", "/v1/lisans/iptal", { numara: olusan.numara }), env)).status, 200);
  const sure = await istekUygula(istek("POST", "/v1/lisans/sure", { numara: olusan.numara, bitis: "2028-01-01" }), env);
  assert.equal(sure.status, 400);
});

test("kağıt şifresi oturum açar, yanlış şifre ve oturumla kapı kurulumu reddedilir", async () => {
  const depo = new LisansDeposu();
  const env = { depo, kapi: new BellekKapi(), YAYIN_SIRRI: SIR };
  const bos = await istekUygula(istek("GET", "/v1/saglik"), env);
  assert.equal((await bos.json()).kapi, false);
  const kur = await istekUygula(istek("POST", "/v1/kapi", { sifre: "kagit-sifre-123" }), env);
  assert.equal(kur.status, 200);
  const yanlis = await istekUygula(istek("POST", "/v1/oturum", { sifre: "yanlis-sifre" }, ""), env);
  assert.equal(yanlis.status, 401);
  const dogru = await istekUygula(istek("POST", "/v1/oturum", { sifre: "kagit-sifre-123" }, ""), env);
  assert.equal(dogru.status, 200);
  const oturum = (await dogru.json()).oturum;
  assert.equal(typeof oturum, "string");
  const olusan = await istekUygula(istek("POST", "/v1/lisans", {
    firma: "Deneme Eczanesi",
    tc: TC,
    tur: "suresiz",
    baslangic: "2026-11-28",
  }, oturum), env);
  assert.equal(olusan.status, 200);
  const kapi = await istekUygula(istek("POST", "/v1/kapi", { sifre: "baska-sifre-123" }, oturum), env);
  assert.equal(kapi.status, 401);
});

const NUMARA = "DENM-ECZA-TEST-2222";
const BASKA = "BASK-ECZA-TEST-3333";

function sahteBulut() {
  const kayitlar = {
    [NUMARA]: { numara: NUMARA, firma: "Deneme Eczanesi", tur: "sureli", baslangic: "2026-11-28", bitis: "2027-11-28", durum: "aktif" },
    [BASKA]: { numara: BASKA, firma: "Baska Eczanesi", tur: "sureli", baslangic: "2026-11-28", bitis: "2027-11-28", durum: "aktif" },
  };
  const bag = {};
  return async (adres, secenek = {}) => {
    const url = new URL(adres);
    if (secenek.method === "POST") {
      const govde = JSON.parse(secenek.body);
      const tamam = govde.numara === NUMARA && govde.tc === TC;
      return { status: tamam ? 200 : 404, json: async () => (tamam ? { tamam: true } : { hata: "yok" }) };
    }
    const no = url.searchParams.get("numara");
    const kayit = kayitlar[no];
    if (!kayit) return { status: 404, json: async () => ({ hata: "yok" }) };
    const iz = String(url.searchParams.get("parmakIzi") || "");
    if (/^[a-f0-9]{64}$/.test(iz)) {
      if (!bag[no]) bag[no] = iz;
      else if (bag[no] !== iz) {
        return { status: 409, json: async () => ({ hata: "Bu lisans başka bir bilgisayara bağlı. Yeni bir lisans numarası gerekir.", baskaBilgisayar: true }) };
      }
    }
    return { status: 200, json: async () => kayit };
  };
}

test("aktivasyon yeni kaydı firma ve TC tutunca yazar, uyuşmazlığı reddeder", async () => {
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-yeni-aktivasyon-"));
  const getir = sahteBulut();
  const iz = "a".repeat(64);
  const tamam = await yeniAktivasyonDene(NUMARA, { firma: "Deneme Eczanesi", tc: TC, klasor, fetchImpl: getir, parmakIzi: iz });
  assert.equal(tamam.durum, "tamam");
  const dosya = JSON.parse(fs.readFileSync(path.join(klasor, "yeni-kayit.json"), "utf8"));
  assert.equal(dosya.numara, NUMARA);
  assert.equal(dosya.firma, "Deneme Eczanesi");
  assert.equal(dosya.parmak, iz);
  const baskaMakina = await yeniAktivasyonDene(NUMARA, { firma: "Deneme Eczanesi", tc: TC, klasor, fetchImpl: getir, parmakIzi: "b".repeat(64) });
  assert.match(baskaMakina.hata, /başka bir bilgisayara bağlı/);
  const firma = await yeniAktivasyonDene(BASKA, { firma: "Deneme Eczanesi", tc: TC, klasor, fetchImpl: getir, parmakIzi: iz });
  assert.equal(firma.hata, "Lisans bu firmanın kaydı değil.");
  const tc = await yeniAktivasyonDene(NUMARA, { firma: "Deneme Eczanesi", tc: YANLIS, klasor, fetchImpl: getir, parmakIzi: iz });
  assert.equal(tc.hata, "TC lisans kaydıyla uyuşmuyor.");
  const yok = await yeniAktivasyonDene("YKNX-YKNX-YKNX-2222", { firma: "Deneme Eczanesi", tc: TC, klasor, fetchImpl: getir, parmakIzi: iz });
  assert.equal(yok.durum, "yok");
});

test("Aktive Et yeni buluttaki numarayı kabul eder", async () => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-aktive-yeni-"));
  const bulut = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const yaz = (durum, govde) => {
      res.writeHead(durum, { "content-type": "application/json" });
      res.end(JSON.stringify(govde));
    };
    if (req.method === "GET" && url.pathname === "/v1/lisans/oku") {
      if (url.searchParams.get("numara") !== NUMARA) return yaz(404, { hata: "yok" });
      return yaz(200, { numara: NUMARA, firma: "Deneme Eczanesi", tur: "sureli", baslangic: "2026-11-28", bitis: "2027-11-28", durum: "aktif" });
    }
    if (req.method === "POST" && url.pathname === "/v1/lisans/tc-dogrula") {
      let ham = "";
      req.on("data", (parca) => { ham += parca; });
      req.on("end", () => {
        const govde = JSON.parse(ham || "{}");
        const tamam = govde.numara === NUMARA && govde.tc === TC;
        yaz(tamam ? 200 : 404, tamam ? { tamam: true } : { hata: "yok" });
      });
      return;
    }
    yaz(404, { hata: "yok" });
  });
  await new Promise((resolve) => bulut.listen(0, "127.0.0.1", resolve));
  const bulutPort = bulut.address().port;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: "8891",
      VERESIYE_DISCOVER_PORT: "18891",
      VERESIYE_DATA: path.join(kok, "veresiye.db"),
      VERESIYE_BACKUP: path.join(kok, "yedek"),
      VERESIYE_BACKUP_MIRROR: "0",
      VERESIYE_LISANS_DIR: path.join(kok, "lisans"),
      VERESIYE_LISANS_URL: "0",
      VERESIYE_YENI_LISANS_URL: `http://127.0.0.1:${bulutPort}`,
    },
  });
  let log = "";
  child.stdout.on("data", (parca) => { log += parca; });
  child.stderr.on("data", (parca) => { log += parca; });
  const kapat = () => new Promise((resolve) => {
    bulut.close(() => resolve());
    if (child.exitCode !== null) return;
    child.once("exit", () => resolve());
    try { child.stdin.write("kapat\n"); } catch { child.kill(); }
  });
  try {
    const baslangic = Date.now();
    while (!log.includes("Veresiye hazır")) {
      if (child.exitCode !== null || Date.now() - baslangic > 15000) throw new Error(log || "sunucu açılmadı");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const kurulum = await fetch("http://127.0.0.1:8891/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        displayName: "Eczaci",
        username: "eczaci",
        password: "giris",
        actionPassword: "yetkili",
        email: "eczaci@gmail.com",
        firmaAdi: "Deneme Eczanesi",
        telefon: "5321112233",
        tc: TC,
      }),
    });
    assert.equal(kurulum.status, 200, await kurulum.text());
    const aktif = await fetch("http://127.0.0.1:8891/api/lisans/aktive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ numara: NUMARA, yeniOnce: true }),
    });
    const govde = await aktif.json();
    assert.equal(aktif.status, 200, JSON.stringify(govde));
    assert.equal(govde.ok, true);
    assert.equal(govde.lisans.sistem, "yeni");
    assert.equal(govde.lisans.kullanilabilir, true);
    const yok = await fetch("http://127.0.0.1:8891/api/lisans/aktive", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ numara: "YKNX-YKNX-YKNX-2222", yeniOnce: true }),
    });
    const yokGovde = await yok.json();
    assert.equal(yok.status, 200);
    assert.equal(yokGovde.eski, true);
  } finally {
    await kapat();
  }
});

test("iletişim ve giriş özeti herkese açık okumada yoktur, eski TC yeni TC ye bağlanır", async () => {
  const depo = new LisansDeposu();
  const env = { depo, YAYIN_SIRRI: SIR };
  const olusan = await (await istekUygula(istek("POST", "/v1/lisans", {
    firma: "Deneme Eczanesi",
    tc: TC,
    tur: "sureli",
    baslangic: "2026-11-28",
    bitis: "2027-11-28",
  }), env)).json();
  const iletisim = await istekUygula(istek("POST", "/v1/lisans/iletisim", {
    numara: olusan.numara,
    tc: TC,
    yetkili: "Deneme Yetkili",
    eposta: "deneme@gmail.com",
    telefon: "05321112233",
    adres: "Deneme sokak",
  }, ""), env);
  assert.equal(iletisim.status, 200);
  const acik = await (await istekUygula(istek("GET", `/v1/lisans/oku?numara=${olusan.numara}`, null, ""), env)).json();
  assert.equal(acik.eposta, undefined);
  assert.equal(acik.yetkili, undefined);
  assert.equal(acik.tc, undefined);
  const liste = await (await istekUygula(istek("GET", "/v1/lisanslar"), env)).json();
  assert.equal(liste.kayitlar[0].eposta, "deneme@gmail.com");
  assert.equal(liste.kayitlar[0].yetkili, "Deneme Yetkili");
  assert.equal(liste.kayitlar[0].girisOzet, undefined);
  const duzeltilen = await (await istekUygula(istek("POST", "/v1/lisans/tc", { numara: olusan.numara, tc: YANLIS }), env)).json();
  assert.equal(duzeltilen.tc, YANLIS);
  const bag = await istekUygula(istek("POST", "/v1/lisans/tc-durum", { numara: olusan.numara, tc: TC }, ""), env);
  assert.equal(bag.status, 200);
  assert.equal((await bag.json()).tc, YANLIS);
  const yabanci = await istekUygula(istek("POST", "/v1/lisans/tc-durum", { numara: olusan.numara, tc: "10000000146" }, ""), env);
  assert.equal(yabanci.status, 404);
  const aski = await istekUygula(istek("POST", "/v1/lisans/askiya", { numara: olusan.numara }), env);
  assert.equal((await aski.json()).durum, "askida");
  const tuz = "ab".repeat(16);
  const ozet = "cd".repeat(32);
  const giris = await istekUygula(istek("POST", "/v1/lisans/giris-sifirla", { numara: olusan.numara, kullanici: "gecici", tuz, ozet }), env);
  assert.equal(giris.status, 400);
  await istekUygula(istek("POST", "/v1/lisans/aktif", { numara: olusan.numara }), env);
  const giris2 = await istekUygula(istek("POST", "/v1/lisans/giris-sifirla", { numara: olusan.numara, kullanici: "gecici", tuz, ozet }), env);
  assert.equal(giris2.status, 200);
  const okunan = await (await istekUygula(istek("POST", "/v1/lisans/giris-sifirlama", { numara: olusan.numara }, ""), env)).json();
  assert.equal(okunan.var, true);
  assert.equal(okunan.ozet, ozet);
  const liste2 = await (await istekUygula(istek("GET", "/v1/lisanslar"), env)).json();
  assert.equal(liste2.kayitlar[0].girisBekliyor, true);
  assert.equal(liste2.kayitlar[0].girisOzet, undefined);
  const sil = await istekUygula(istek("POST", "/v1/lisans/sil", { numara: olusan.numara }), env);
  assert.equal(sil.status, 200);
  const sonra = await istekUygula(istek("GET", `/v1/lisans/oku?numara=${olusan.numara}`, null, ""), env);
  assert.equal(sonra.status, 404);
  const yetkisizSil = await istekUygula(istek("POST", "/v1/lisans/sil", { numara: olusan.numara }, "yanlis"), env);
  assert.equal(yetkisizSil.status, 401);
});

test("terminal hakkı kadar bilgisayar bağlanır, fazlası reddedilir", async () => {
  const depo = new LisansDeposu();
  const env = { depo, YAYIN_SIRRI: SIR };
  const olusan = await (await istekUygula(istek("POST", "/v1/lisans", {
    firma: "Deneme Eczanesi",
    tc: TC,
    tur: "suresiz",
    baslangic: "2026-11-28",
    ozellikler: [{ kod: "terminal", ad: "Terminal", adet: 1 }, { kod: "rapor", ad: "Rapor", sinirsiz: true }],
  }), env)).json();
  assert.equal(olusan.ozellikler.length, 2);
  assert.equal(olusan.terminalSayisi, 0);
  const ana = "a".repeat(64);
  const terminal = "b".repeat(64);
  const ikinci = "c".repeat(64);
  await istekUygula(istek("GET", `/v1/lisans/oku?numara=${olusan.numara}&parmakIzi=${ana}`, null, ""), env);
  const acik = await (await istekUygula(istek("GET", `/v1/lisans/oku?numara=${olusan.numara}`, null, ""), env)).json();
  assert.equal(acik.ozellikler[0].adet, 1);
  assert.equal(acik.ozellikler[1].sinirsiz, true);
  assert.equal(Object.hasOwn(acik, "terminaller"), false);
  assert.equal(Object.hasOwn(acik, "tc"), false);
  const bag = await istekUygula(istek("POST", "/v1/lisans/terminal", {
    numara: olusan.numara, parmakIzi: ana, terminalParmak: terminal, ad: "Kasa",
  }, ""), env);
  assert.equal(bag.status, 200);
  const ayni = await istekUygula(istek("POST", "/v1/lisans/terminal", {
    numara: olusan.numara, parmakIzi: ana, terminalParmak: terminal, ad: "Kasa",
  }, ""), env);
  assert.equal(ayni.status, 200);
  const ret = await istekUygula(istek("POST", "/v1/lisans/terminal", {
    numara: olusan.numara, parmakIzi: ana, terminalParmak: ikinci, ad: "Depo",
  }, ""), env);
  assert.equal(ret.status, 409);
  assert.match((await ret.json()).hata, /Terminal hakkı doldu/);
  // Aynı donanımı yanlış addan doğru ada taşımak hak tüketmez.
  const tasi = await istekUygula(istek("POST", "/v1/lisans/terminal", {
    numara: olusan.numara, parmakIzi: ana, terminalParmak: terminal, ad: "Depo",
  }, ""), env);
  assert.equal(tasi.status, 200);
  assert.equal((await depo.getir(olusan.numara)).terminaller.length, 1);
  assert.equal((await depo.getir(olusan.numara)).terminaller[0].ad, "Depo");
  const degistir = await istekUygula(istek("POST", "/v1/lisans/terminal", {
    numara: olusan.numara, parmakIzi: ana, terminalParmak: ikinci, ad: "Depo",
  }, ""), env);
  assert.equal(degistir.status, 200);
  assert.equal((await depo.getir(olusan.numara)).terminaller[0].parmak, ikinci);
  const yabanci = await istekUygula(istek("POST", "/v1/lisans/terminal", {
    numara: olusan.numara, parmakIzi: ikinci, terminalParmak: ikinci,
  }, ""), env);
  assert.equal(yabanci.status, 403);
});

test("yanlış ada bağlanan parmak doğru ada taşınır, kota korunur", () => {
  const ayla = "1".repeat(64);
  const ufuk = "2".repeat(64);
  const kayit = {
    ozellikler: [{ kod: "terminal", ad: "Terminal", adet: 2 }],
    terminaller: [{ parmak: ayla, ad: "Ayla" }, { parmak: ufuk, ad: "Ufuk" }],
  };
  // Ufuk donanımı yanlışlıkla Ayla adına yazılmış gibi: Ayla slotundaki iz Ufuk PC.
  const bozuk = {
    ...kayit,
    terminaller: [{ parmak: ufuk, ad: "Ayla" }],
  };
  const tasi = terminalBagla(bozuk, ufuk, "Ufuk");
  assert.equal(tasi.hata, undefined);
  assert.equal(tasi.kayit.terminaller.length, 1);
  assert.equal(tasi.kayit.terminaller[0].ad, "Ufuk");
  assert.equal(tasi.kayit.terminaller[0].parmak, ufuk);
  const aylaGiris = terminalBagla(tasi.kayit, ayla, "Ayla");
  assert.equal(aylaGiris.hata, undefined);
  assert.equal(aylaGiris.kayit.terminaller.length, 2);
  const adlar = aylaGiris.kayit.terminaller.map((o) => o.ad).sort();
  assert.deepEqual(adlar, ["Ayla", "Ufuk"]);
  const fazla = terminalBagla(aylaGiris.kayit, "3".repeat(64), "Depo");
  assert.match(fazla.hata || "", /Terminal hakkı doldu/);
});

test("sınırsız terminal hakkı yeni bilgisayarları bağlamaya devam eder", async () => {
  const depo = new LisansDeposu();
  const env = { depo, YAYIN_SIRRI: SIR };
  const olusan = await (await istekUygula(istek("POST", "/v1/lisans", {
    firma: "Deneme Eczanesi",
    tc: TC,
    tur: "suresiz",
    baslangic: "2026-11-28",
    ozellikler: [{ kod: "terminal", ad: "Terminal", sinirsiz: true }],
  }), env)).json();
  const ana = "d".repeat(64);
  await istekUygula(istek("GET", `/v1/lisans/oku?numara=${olusan.numara}&parmakIzi=${ana}`, null, ""), env);
  for (const harf of ["e", "f", "1"]) {
    const yanit = await istekUygula(istek("POST", "/v1/lisans/terminal", {
      numara: olusan.numara, parmakIzi: ana, terminalParmak: harf.repeat(64),
    }, ""), env);
    assert.equal(yanit.status, 200);
  }
});

test("yeni lisans 7 gün kuralı çevrimdışıyken sayacı düşürür, 404 ve iptal beklemez", () => {
  const kayit = {
    v: 1,
    durum: "aktif",
    tur: "suresiz",
    baslangic: "2026-11-01",
    dogrulama: "2026-11-20T10:00:00.000Z",
    parmak: "a".repeat(64),
    cevrimdisi: true,
  };
  const ayniGun = yeniKayitKarari(kayit, "2026-11-20", kayit.parmak);
  assert.equal(ayniGun.kullanilabilir, true);
  assert.equal(ayniGun.uyari, cevrimdisiUyari(7));
  const birGun = yeniKayitKarari(kayit, "2026-11-21", kayit.parmak);
  assert.equal(birGun.kullanilabilir, true);
  assert.equal(birGun.uyari, cevrimdisiUyari(6));
  const sonGun = yeniKayitKarari({ ...kayit, cevrimdisi: false }, "2026-11-26", kayit.parmak);
  assert.equal(sonGun.uyari, cevrimdisiUyari(1));
  const dolu = yeniKayitKarari(kayit, "2026-11-27", kayit.parmak);
  assert.equal(dolu.kullanilabilir, false);
  assert.match(dolu.neden, /7 gündür/);
  const yok = yeniKayitKarari({ ...kayit, yok: true }, "2026-11-20", kayit.parmak);
  assert.equal(yok.kullanilabilir, false);
  assert.match(yok.neden, /bulunamadı/);
  const iptal = yeniKayitKarari({ ...kayit, durum: "iptal" }, "2026-11-20", kayit.parmak);
  assert.equal(iptal.kullanilabilir, false);
  assert.match(iptal.neden, /iptal/);
  const saat = yeniKayitKarari(kayit, "2026-11-19", kayit.parmak);
  assert.equal(saat.kullanilabilir, false);
  assert.match(saat.neden, /saati/);
  const taze = yeniKayitKarari({ ...kayit, cevrimdisi: false }, "2026-11-20", kayit.parmak);
  assert.equal(taze.kullanilabilir, true);
  assert.equal(taze.uyari, "");
});

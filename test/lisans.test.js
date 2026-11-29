import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { lockPathFor } from "../src/instance.js";
import {
  aktiveEt,
  aktivasyonCoz,
  basvuruGovdesi,
  belgeDogrula,
  belgeVeListeDogrula,
  buBilgisayarParmakIzi,
  canonicalBytes,
  cihazHakki,
  istanbulTarihi,
  kalanGun,
  lisansDosyalariniTemizle,
  aktivasyonGetir,
  bulutIstegiHazirla,
  lisansBelgesiYenile,
  lisansKlasoru,
  lisansOzeti,
  lisansZorunlu,
  sayacMetni,
} from "../src/lisans.js";
import { compileHost, configText, frameworkCompiler } from "../src/service-control.js";
import { PARMAK_IZI } from "../src/lisans-acik-anahtar.js";
import { APP_VERSION } from "../src/version.js";

const GERCEK_BELGE = [
  "E:\\Lisans-Yönetim\\LY-2026-000001.lic.json",
  "D:\\Lisans-Yönetim\\LY-2026-000001.lic.json",
].find((aday) => fs.existsSync(aday)) || "E:\\Lisans-Yönetim\\LY-2026-000001.lic.json";

function ornek(degisiklik = {}) {
  return {
    v: 1,
    lisans_no: "LY-2026-000099",
    sira: 1,
    musteri_id: 1,
    musteri_adi: "Deneme Eczanesi",
    program_id: 1,
    program_kodu: "veresiye",
    program_adi: "Veresiye",
    program_surumu: APP_VERSION,
    ozellikler: [],
    lisans_turu: "sureli",
    baslangic: "2026-11-01",
    bitis: "2026-12-31",
    cihaz_limiti: 1,
    durum: "aktif",
    duzenleme_tarihi: "2026-11-20T01:00:00+03:00",
    ...degisiklik,
  };
}

function anahtarUret() {
  const cift = generateKeyPairSync("ed25519");
  const der = cift.publicKey.export({ format: "der", type: "spki" });
  return { ...cift, ham: der.subarray(der.length - 32) };
}

function zarfla(icerik, anahtar) {
  const imza = sign(null, canonicalBytes(icerik), anahtar.privateKey);
  return {
    algoritma: "Ed25519",
    acik_anahtar_parmak_izi: createHash("sha256").update(anahtar.ham).digest("hex"),
    icerik,
    imza: imza.toString("base64"),
  };
}

function gecici() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-lisans-"));
}

test("gerçek LY belgesi gömülü açık anahtarla doğrulanır", () => {
  const zarf = JSON.parse(fs.readFileSync(GERCEK_BELGE, "utf8"));
  assert.equal(zarf.acik_anahtar_parmak_izi, PARMAK_IZI);
  const bugun = belgeDogrula(zarf, { bugun: "2026-11-20" });
  const bitisGunu = belgeDogrula(zarf, { bugun: "2026-11-21" });
  const ertesi = belgeDogrula(zarf, { bugun: "2026-11-22" });
  assert.equal(bugun.gecerli, true);
  assert.equal(bugun.kullanilabilir, true);
  assert.equal(bugun.icerik.lisans_no, "LY-2026-000001");
  assert.equal(bugun.icerik.program_kodu, "veresiye");
  assert.equal(bugun.icerik.program_surumu, "1.1.8");
  assert.equal(bitisGunu.kullanilabilir, true);
  assert.equal(ertesi.kullanilabilir, false);
  assert.match(ertesi.neden, /süresi dolmuş/);
});

test("bitiş günü İstanbul takviminde dahildir, ertesi gün 00:00'da dolar", () => {
  assert.equal(istanbulTarihi(new Date("2026-11-21T20:59:59Z")), "2026-11-21");
  assert.equal(istanbulTarihi(new Date("2026-11-21T21:00:00Z")), "2026-11-22");
});

test("imzası değiştirilmiş lisans ve bozuk JSON reddedilir, program çökmez", () => {
  const anahtar = anahtarUret();
  const zarf = zarfla(ornek(), anahtar);
  zarf.icerik = { ...zarf.icerik, musteri_adi: "Başka Eczane" };
  const bozukImza = belgeDogrula(zarf, { acikAnahtar: anahtar.ham, bugun: "2026-11-20" });
  assert.equal(bozukImza.gecerli, false);
  assert.match(bozukImza.neden, /İmza geçersiz/);

  const klasor = gecici();
  fs.writeFileSync(path.join(klasor, "belge.lic.json"), "{bozuk", "utf8");
  const ozet = lisansOzeti({
    env: { VERESIYE_LISANS_DIR: klasor, VERESIYE_LISANS_ZORUNLU: "1" },
    bugun: "2026-11-20",
  });
  assert.equal(ozet.durum, "gecersiz");
  assert.equal(ozet.yazilabilir, false);
  assert.match(ozet.uyari, /okunamadı/);
});

test("yanlış program, yanlış sürüm, başlamamış, dolmuş, iptal ve askı reddedilir", () => {
  const anahtar = anahtarUret();
  const secenek = { acikAnahtar: anahtar.ham, bugun: "2026-11-20" };
  const bak = (degisiklik) => belgeDogrula(zarfla(ornek(degisiklik), anahtar), secenek);
  assert.match(bak({ program_kodu: "baska" }).neden, /bu program için değil/);
  assert.match(bak({ program_surumu: "9.9.9" }).neden, /sürümü için değil/);
  assert.equal(bak({ program_surumu: "1.1.7" }).kullanilabilir, true);
  assert.match(bak({ baslangic: "2026-11-21" }).neden, /henüz başlamadı/);
  assert.match(bak({ bitis: "2026-11-19" }).neden, /süresi dolmuş/);
  assert.match(bak({ durum: "iptal" }).neden, /iptal/);
  assert.match(bak({ durum: "askida" }).neden, /askıya/);
  assert.equal(bak({}).kullanilabilir, true);
});

test("aynı bilgisayar ikinci kez yeni cihaz açmaz, limit dolunca yazma kapanır", () => {
  const iz = buBilgisayarParmakIzi();
  assert.ok(iz);
  const klasor = gecici();
  const dosya = path.join(klasor, "cihaz.json");
  const ilk = cihazHakki(1, [], iz, { yaz: true, dosya });
  const kayit = JSON.parse(fs.readFileSync(dosya, "utf8")).parmak_izleri;
  const ikinci = cihazHakki(1, kayit, iz, { yaz: true, dosya });
  assert.equal(ilk.yeniKayit, true);
  assert.equal(ikinci.yeniKayit, false);
  assert.equal(ikinci.tamam, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(dosya, "utf8")).parmak_izleri, [iz]);
  const baska = "a".repeat(64);
  const dolu = cihazHakki(1, [iz], baska, { yaz: true, dosya });
  assert.equal(dolu.tamam, false);
  assert.match(dolu.neden, /Cihaz limiti/);
  assert.deepEqual(JSON.parse(fs.readFileSync(dosya, "utf8")).parmak_izleri, [iz]);
});

test("durum listesi eski aktif belgeyi düşürür, liste yokken belge kendi tarihine bakar", () => {
  const anahtar = anahtarUret();
  const icerik = ornek();
  const belge = zarfla(icerik, anahtar);
  const secenek = { acikAnahtar: anahtar.ham, bugun: "2026-11-20" };
  assert.equal(belgeDogrula(belge, secenek).kullanilabilir, true);
  const liste = zarfla({
    v: 1,
    tur: "durum_listesi",
    kayit_sayisi: 1,
    kayitlar: [{ lisans_no: icerik.lisans_no, sira: 2, durum: "iptal", bitis: icerik.bitis }],
  }, anahtar);
  const sonuc = belgeVeListeDogrula(belge, liste, secenek);
  assert.equal(sonuc.gecerli, true);
  assert.equal(sonuc.kullanilabilir, false);
  assert.match(sonuc.neden, /güncel değil/);
});

test("bulut belgesi yenilenirken isim hatası fırlatmaz", async () => {
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-lisans-"));
  fs.writeFileSync(path.join(klasor, "belge.lic.json"), JSON.stringify({
    icerik: { lisans_no: "FEHF-22G4-5BK5-5PGS", sira: 1, durum: "aktif" },
    imza: "x",
  }));
  const sonuc = await lisansBelgesiYenile({
    env: { VERESIYE_LISANS_DIR: klasor, VERESIYE_LISANS_URL: "https://lisans.invalid" },
    fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  assert.equal(sonuc.cevrimdisi, true);
  fs.rmSync(klasor, { recursive: true, force: true });
});

test("yavaş lisans sunucusu bir kez daha denenir", async () => {
  let cagri = 0;
  const bas = Date.now();
  const sonuc = await aktivasyonGetir("AAAA-BBBB-CCCC-DDDD", {
    zamanAsimiMs: 40,
    fetch: (_adres, istek) => new Promise((_resolve, reject) => {
      cagri += 1;
      const bitir = () => reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
      if (istek.signal.aborted) bitir();
      else istek.signal.addEventListener("abort", bitir, { once: true });
    }),
  });
  assert.equal(cagri, 2);
  assert.match(sonuc.hata, /süre doldu/);
  assert.ok(Date.now() - bas < 3000);
});

test("kesilen lisans bağlantısı ECONNRESET yazar", async () => {
  const sonuc = await aktivasyonGetir("AAAA-BBBB-CCCC-DDDD", {
    fetch: async () => {
      const hata = new Error("socket hang up");
      hata.code = "ECONNRESET";
      throw hata;
    },
  });
  assert.match(sonuc.hata, /ECONNRESET/);
});

test("lisans sunucusunun hata kodu ekrana yazılır", async () => {
  let cagri = 0;
  const sonuc = await aktivasyonGetir("AAAA-BBBB-CCCC-DDDD", {
    fetch: async () => {
      cagri += 1;
      return { ok: false, status: 503, json: async () => ({}) };
    },
  });
  assert.equal(cagri, 2);
  assert.match(sonuc.hata, /HTTP 503/);
});

function bulutDenemeSunucusu(yanitlar) {
  const istekler = [];
  const sunucu = http.createServer((req, res) => {
    const parcalar = [];
    req.on("data", (parca) => parcalar.push(parca));
    req.on("end", () => {
      const adres = new URL(req.url, "http://127.0.0.1");
      let govde = {};
      if (req.method === "GET") {
        govde = {
          numara: adres.searchParams.get("numara") || "",
          parmakIzi: adres.searchParams.get("parmakIzi") || "",
        };
      } else {
        try { govde = JSON.parse(Buffer.concat(parcalar).toString("utf8")); } catch { govde = {}; }
      }
      istekler.push({ yontem: req.method, numara: govde.numara, parmakIzi: govde.parmakIzi, ua: req.headers["user-agent"] || "" });
      const yanit = yanitlar[govde.numara];
      if (yanit === "kes") {
        req.socket.destroy();
        return;
      }
      res.writeHead(yanit.durum, { "content-type": "application/json" });
      res.end(JSON.stringify(yanit.govde || {}));
    });
  });
  return new Promise((resolve) => {
    sunucu.listen(0, "127.0.0.1", () => {
      const port = sunucu.address().port;
      resolve({
        istekler,
        adres: `http://127.0.0.1:${port}/v1/lisans/oku`,
        kapat: () => new Promise((done) => sunucu.close(() => done())),
      });
    });
  });
}

test("lisans numarası buluttan onay ve red alır", async () => {
  const sunucu = await bulutDenemeSunucusu({
    "AAAA-BBBB-CCCC-DDDD": { durum: 404, govde: { hata: "Lisans bulunamadı." } },
    "BBBB-CCCC-DDDD-EEEE": { durum: 409, govde: { hata: "Bu lisans başka bir bilgisayara bağlı. Yeni bir lisans numarası gerekir." } },
    "CCCC-DDDD-EEEE-FFFF": { durum: 410, govde: { hata: "Bu lisans program kaldırıldığı için iptal edildi. Yeniden kurmak için yeni bir lisans numarası almanız gerekir." } },
    "DDDD-EEEE-FFFF-GGGG": { durum: 200, govde: { tur: "yanlis" } },
    "EEEE-FFFF-GGGG-HHHH": { durum: 429, govde: { hata: "Çok fazla deneme. Biraz sonra yeniden deneyin." } },
    "FFFF-GGGG-HHHH-JJJJ": "kes",
  });
  try {
    const ortak = { adres: sunucu.adres, parmakIzi: "ab".repeat(32), zamanAsimiMs: 5000 };
    const yok = await aktivasyonGetir("AAAA-BBBB-CCCC-DDDD", ortak);
    assert.match(yok.hata, /bulutta yok/);
    await assert.rejects(() => aktivasyonGetir("BBBB-CCCC-DDDD-EEEE", ortak), /başka bir bilgisayara/);
    await assert.rejects(() => aktivasyonGetir("CCCC-DDDD-EEEE-FFFF", ortak), /kaldırıldığı için iptal/);
    const bozuk = await aktivasyonGetir("DDDD-EEEE-FFFF-GGGG", ortak);
    assert.match(bozuk.hata, /doğrulanamadı/);
    const cok = await aktivasyonGetir("EEEE-FFFF-GGGG-HHHH", ortak);
    assert.match(cok.hata, /Çok fazla deneme/);
    const kesik = await aktivasyonGetir("FFFF-GGGG-HHHH-JJJJ", ortak);
    assert.match(kesik.hata, /CURL|ECONNRESET|ulaşılamadı/);
    const nodeYok = await aktivasyonGetir("AAAA-BBBB-CCCC-DDDD", { ...ortak, tasima: "node" });
    assert.match(nodeYok.hata, /bulutta yok/);
    assert.ok(sunucu.istekler.length >= 8);
    assert.equal(sunucu.istekler[0].yontem, "GET");
    assert.match(sunucu.istekler[0].ua, /^Veresiye\//);
    assert.equal(sunucu.istekler[0].parmakIzi, "ab".repeat(32));
  } finally {
    await sunucu.kapat();
  }
});

test("pencerenin getirdiği bulut yanıtı onay ve red olarak yazılır", async () => {
  const iz = "ab".repeat(32);
  const hazir = bulutIstegiHazirla("AAAA-BBBB-CCCC-DDDD", { parmakIzi: iz, firma: "Doğan Eczanesi" });
  assert.equal(hazir.adres, "https://veresiye-lisans.dinleverahatla.workers.dev/v1/lisans/oku");
  assert.match(hazir.adresGet, /numara=AAAA-BBBB-CCCC-DDDD/);
  assert.match(hazir.adresGet, /parmakIzi=abab/);
  assert.equal(JSON.parse(hazir.govde).parmakIzi, iz);
  assert.equal(JSON.parse(hazir.govde).firma, "Doğan Eczanesi");
  const ortak = {
    parmakIzi: "",
    fetch: () => { throw new Error("ağ çağrılmamalı"); },
  };
  const yok = await aktivasyonGetir("AAAA-BBBB-CCCC-DDDD", {
    ...ortak,
    bulutYanit: { durum: 404, metin: JSON.stringify({ hata: "Lisans bulunamadı." }) },
  });
  assert.match(yok.hata, /bulutta yok/);
  await assert.rejects(() => aktivasyonGetir("BBBB-CCCC-DDDD-EEEE", {
    ...ortak,
    bulutYanit: { durum: 409, metin: JSON.stringify({ hata: "Bu lisans başka bir bilgisayara bağlı. Yeni bir lisans numarası gerekir." }) },
  }), /başka bir bilgisayara/);
  const kopuk = await aktivasyonGetir("AAAA-BBBB-CCCC-DDDD", {
    ...ortak,
    bulutYanit: { hata: "Bağlantı kesildi: ConnectionReset", kod: "EDGE" },
  });
  assert.match(kopuk.hata, /EDGE/);
  assert.match(kopuk.hata, /ConnectionReset/);
});

test("lisans klasörü veritabanından ayrıdır", () => {
  const kok = gecici();
  const program = path.join(kok, "Program Files", "Veresiye");
  const env = {
    ProgramFiles: path.join(kok, "Program Files"),
    ProgramData: path.join(kok, "ProgramData"),
  };
  assert.equal(lisansKlasoru({ root: kok, env }), path.join(kok, "lisans"));
  assert.equal(
    lisansKlasoru({ root: program, env }),
    path.join(kok, "ProgramData", "Veresiye", "lisans"),
  );
  assert.equal(
    lisansKlasoru({ root: kok, env: { ...env, VERESIYE_LISANS_DIR: path.join(kok, "ozel") } }),
    path.join(kok, "ozel"),
  );
});

test("dosya yokken ve zorunlu değilken yazma açık kalır", () => {
  const klasor = gecici();
  const ozet = lisansOzeti({ env: { VERESIYE_LISANS_DIR: klasor, VERESIYE_LISANS_ZORUNLU: "0" } });
  assert.equal(ozet.zorunlu, false);
  assert.equal(ozet.belgeVar, false);
  assert.equal(ozet.yazilabilir, true);
  assert.equal(ozet.uyari, "");
});

test("kurulu program lisans değişkeni olmadan zorunlu kalır ve kapatılamaz", () => {
  const kok = gecici();
  const program = path.join(kok, "Program Files", "Veresiye");
  const veri = path.join(kok, "ProgramData");
  const env = {
    ProgramFiles: path.join(kok, "Program Files"),
    ProgramData: veri,
    VERESIYE_LISANS_ZORUNLU: "0",
  };
  assert.equal(lisansZorunlu({ root: program, env }), true);
  const ozet = lisansOzeti({ root: program, env });
  assert.equal(ozet.zorunlu, true);
  assert.equal(ozet.yazilabilir, false);
  assert.equal(ozet.klasor, path.join(veri, "Veresiye", "lisans"));
  assert.match(ozet.uyari, /Lisans dosyası yok/);
});

function startServer(port, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-lisans-http-"));
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DISCOVER_PORT: String(port + 100),
      VERESIYE_DATA: path.join(root, "veresiye.db"),
      VERESIYE_BACKUP: path.join(root, "yedek"),
      VERESIYE_BACKUP_MIRROR: "0",
      VERESIYE_LISANS_ZORUNLU: "",
      VERESIYE_LISANS_DIR: path.join(root, "lisans"),
      ...extra,
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 15000);
    const watch = () => {
      if (log.includes("Veresiye hazır")) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on("data", watch);
    child.on("exit", () => {
      clearTimeout(timer);
      reject(new Error(log || "sunucu kapandı"));
    });
  });
  return { root, child, ready, log: () => log };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  const closed = new Promise((resolve) => child.once("exit", resolve));
  child.stdin.write("kapat\n");
  const timer = setTimeout(() => child.kill(), 5000);
  await closed;
  clearTimeout(timer);
}

async function call(port, route, options = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  const setCookie = response.headers.getSetCookie?.() || [];
  return { status: response.status, data, cookie: setCookie[0]?.split(";")[0] || options.cookie };
}

test("lisans dosyası yokken mevcut kayıt akışı sürer", async () => {
  const server = startServer(8910);
  try {
    await server.ready;
    const setup = await call(8910, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(setup.status, 200);
    const durum = await call(8910, "/api/status");
    assert.equal(durum.data.lisans.zorunlu, false);
    assert.equal(durum.data.lisans.uyari, "");
    assert.equal(durum.data.schemaVersion, 4);
    const hasta = await call(8910, "/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { givenName: "Ayşe", surname: "Yılmaz", phone: "5321112233" },
    });
    assert.equal(hasta.status, 200);
  } finally {
    await stopServer(server.child);
  }
});

test("geçerli lisansla aynı bilgisayar tek cihaz sayılır", async () => {
  const server = startServer(8911, { VERESIYE_LISANS_ZORUNLU: "1", VERESIYE_LISANS_BUGUN: "2026-11-20" });
  try {
    fs.mkdirSync(path.join(server.root, "lisans"), { recursive: true });
    fs.copyFileSync(GERCEK_BELGE, path.join(server.root, "lisans", "belge.lic.json"));
    await server.ready;
    const setup = await call(8911, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(setup.status, 200);
    const ilk = await call(8911, "/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { givenName: "Ali", surname: "Demir", phone: "5321112233" },
    });
    const ikinci = await call(8911, "/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { givenName: "Veli", surname: "Demir", phone: "5321112244" },
    });
    assert.equal(ilk.status, 200, server.log());
    assert.equal(ikinci.status, 200, server.log());
    const kayit = JSON.parse(fs.readFileSync(path.join(server.root, "lisans", "cihaz.json"), "utf8"));
    assert.deepEqual(kayit.parmak_izleri, [buBilgisayarParmakIzi()]);
    const durum = await call(8911, "/api/status");
    assert.equal(durum.data.lisans.kullanilabilir, true);
    assert.match(durum.data.lisans.uyari, /Ayhan Eczanesi/);
  } finally {
    await stopServer(server.child);
  }
});

test("zorunlu ve geçersiz lisansta yeni kayıt kapanır, tahsilat yedek ve geri yükleme açık kalır", async () => {
  const acik = startServer(8912);
  let cookie = "";
  let hastaId = 0;
  let yedekAdi = "";
  try {
    await acik.ready;
    const setup = await call(8912, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    cookie = setup.cookie;
    const hasta = await call(8912, "/api/customers", {
      method: "POST",
      cookie,
      body: { givenName: "Fatma", surname: "Kaya", phone: "5321112255" },
    });
    assert.equal(hasta.status, 200, acik.log());
    hastaId = hasta.data.id;
    const hareket = await call(8912, "/api/veresiye", {
      method: "POST",
      cookie,
      body: { customerId: hastaId, amount: "20", content: "İlaç", remindDays: 0 },
    });
    assert.equal(hareket.status, 200, acik.log());
    const yedek = await call(8912, "/api/backup", { method: "POST", cookie });
    assert.equal(yedek.status, 200, acik.log());
    yedekAdi = yedek.data.name;
  } finally {
    await stopServer(acik.child);
  }

  fs.mkdirSync(path.join(acik.root, "lisans"), { recursive: true });
  fs.writeFileSync(path.join(acik.root, "lisans", "belge.lic.json"), "{bozuk", "utf8");
  const kapali = startServer(8913, {
    VERESIYE_LISANS_ZORUNLU: "1",
    VERESIYE_DATA: path.join(acik.root, "veresiye.db"),
    VERESIYE_BACKUP: path.join(acik.root, "yedek"),
    VERESIYE_LISANS_DIR: path.join(acik.root, "lisans"),
  });
  try {
    await kapali.ready;
    const liste = await call(8913, "/api/customers", { cookie });
    assert.equal(liste.status, 200);
    assert.equal(liste.data.customers.length, 1);
    const ekstre = await call(8913, `/api/customers/${hastaId}/statement?from=2026-11-01&to=2026-11-30`, { cookie });
    assert.equal(ekstre.status, 200);
    const defter = await call(8913, "/api/ledger?scope=all", { cookie });
    assert.equal(defter.status, 200);
    const tahsilat = await call(8913, "/api/tahsilat", {
      method: "POST",
      cookie,
      body: { customerId: hastaId, amount: "5", channel: "nakit" },
    });
    assert.equal(tahsilat.status, 200, kapali.log());
    const yedek = await call(8913, "/api/backup", { method: "POST", cookie });
    assert.equal(yedek.status, 200, kapali.log());
    const yeniHasta = await call(8913, "/api/customers", {
      method: "POST",
      cookie,
      body: { givenName: "Yeni", surname: "Hasta", phone: "5321112266" },
    });
    const yeniHareket = await call(8913, "/api/veresiye", {
      method: "POST",
      cookie,
      body: { customerId: hastaId, amount: "10", content: "İlaç", remindDays: 0 },
    });
    assert.equal(yeniHasta.status, 403);
    assert.equal(yeniHareket.status, 403);
    assert.match(yeniHasta.data.error, /Lisans/);
    assert.match(yeniHareket.data.error, /Lisans/);
    const geri = await call(8913, "/api/restore", {
      method: "POST",
      cookie,
      body: { category: "manual", name: yedekAdi, actionPassword: "yetkili" },
    });
    assert.equal(geri.status, 200, kapali.log());
    assert.match(geri.data.message, /Geri yükleme tamamlandı/);
    const sonra = await call(8913, "/api/customers", { cookie: geri.cookie || cookie });
    assert.equal(sonra.status, 200);
    assert.equal(sonra.data.customers.length, 1);
  } finally {
    await stopServer(kapali.child);
  }
});

test("cihaz limiti doluysa yeni hasta engellenir, kayıtlı bilgisayar tekrar yazabilir", async () => {
  const server = startServer(8914, { VERESIYE_LISANS_ZORUNLU: "1", VERESIYE_LISANS_BUGUN: "2026-11-20" });
  try {
    const klasor = path.join(server.root, "lisans");
    fs.mkdirSync(klasor, { recursive: true });
    fs.copyFileSync(GERCEK_BELGE, path.join(klasor, "belge.lic.json"));
    fs.writeFileSync(path.join(klasor, "cihaz.json"), `${JSON.stringify({ v: 1, parmak_izleri: ["b".repeat(64)] }, null, 2)}\n`);
    await server.ready;
    const setup = await call(8914, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    const reddedilen = await call(8914, "/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { givenName: "Ali", surname: "Demir", phone: "5321112233" },
    });
    assert.equal(reddedilen.status, 403);
    assert.match(reddedilen.data.error, /Cihaz limiti/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(klasor, "cihaz.json"), "utf8")).parmak_izleri, ["b".repeat(64)]);
    fs.writeFileSync(
      path.join(klasor, "cihaz.json"),
      `${JSON.stringify({ v: 1, parmak_izleri: [buBilgisayarParmakIzi()] }, null, 2)}\n`,
    );
    const kabul = await call(8914, "/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { givenName: "Ali", surname: "Demir", phone: "5321112233" },
    });
    assert.equal(kabul.status, 200, server.log());
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(klasor, "cihaz.json"), "utf8")).parmak_izleri, [buBilgisayarParmakIzi()]);
  } finally {
    await stopServer(server.child);
  }
});

test("Windows hizmeti lisansı uygular, eksik dosyada yazar, yeniden açılışta aynı cihaz kalır", async () => {
  const csc = frameworkCompiler();
  assert.ok(csc);
  const root = gecici();
  const programData = path.join(root, "ProgramData");
  const lisansDir = path.join(programData, "Veresiye", "lisans");
  const file = path.join(root, "v.db");
  const logDir = path.join(root, "Loglar");
  const exe = path.join(root, "VeresiyeHizmet.exe");
  const port = 8915;
  compileHost({ csc, source: path.resolve("hizmet", "VeresiyeHizmet.cs"), outFile: exe });
  const config = path.join(root, "veresiye.hizmet");
  fs.writeFileSync(config, configText({
    serviceName: "VeresiyeDenemeLisans",
    nodePath: process.execPath,
    root: path.resolve("."),
    dataFile: file,
    backupDir: path.join(root, "yedek"),
    logDir,
    port,
    restartMs: 400,
  }), "utf8");
  const child = spawn(exe, ["--konsol", config], {
    cwd: root,
    env: {
      ...process.env,
      ProgramData: programData,
      VERESIYE_LISANS_ZORUNLU: "1",
      VERESIYE_LISANS_BUGUN: "2026-11-20",
      VERESIYE_LISANS_DIR: lisansDir,
      VERESIYE_BACKUP_MIRROR: "0",
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const hazir = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/status`);
    if (response.status !== 200) return null;
    return response.json();
  };
  try {
    const baslangic = Date.now();
    let durum = null;
    while (!durum) {
      if (Date.now() - baslangic > 15000) throw new Error(log || "hizmet açılmadı");
      durum = await hazir().catch(() => null);
      if (!durum) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(durum.lisans.zorunlu, true, JSON.stringify(durum.lisans));
    assert.equal(durum.lisans.yazilabilir, false, JSON.stringify(durum.lisans));
    assert.equal(durum.lisans.klasor, lisansDir, JSON.stringify(durum.lisans));
    const setup = await call(port, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(setup.status, 200, log);
    const kapali = await call(port, "/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { givenName: "Ali", surname: "Demir", phone: "5321112233" },
    });
    assert.equal(kapali.status, 403);
    assert.match(kapali.data.error, /Lisans/);
    fs.mkdirSync(lisansDir, { recursive: true });
    fs.copyFileSync(GERCEK_BELGE, path.join(lisansDir, "belge.lic.json"));
    const acilan = await call(port, "/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { givenName: "Ali", surname: "Demir", phone: "5321112233" },
    });
    assert.equal(acilan.status, 200, log);
    const pid = JSON.parse(fs.readFileSync(lockPathFor(file), "utf8")).pid;
    process.kill(pid);
    const yeniden = Date.now();
    let geri = false;
    while (Date.now() - yeniden < 12000) {
      const response = await fetch(`http://127.0.0.1:${port}/api/status`).catch(() => null);
      if (response?.status === 200) {
        try {
          const kilit = JSON.parse(fs.readFileSync(lockPathFor(file), "utf8"));
          if (kilit.pid !== pid) {
            geri = true;
            break;
          }
        } catch { /* kilit yenileniyor */ }
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    assert.equal(geri, true);
    const ikinci = await call(port, "/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { givenName: "Veli", surname: "Demir", phone: "5321112244" },
    });
    assert.equal(ikinci.status, 200, log);
    const kayit = JSON.parse(fs.readFileSync(path.join(lisansDir, "cihaz.json"), "utf8"));
    assert.deepEqual(kayit.parmak_izleri, [buBilgisayarParmakIzi()]);
    const hizmetLog = fs.readFileSync(path.join(logDir, "veresiye-hizmet.log"), "utf8");
    assert.match(hizmetLog, /yeniden baslatilacak/);
  } finally {
    if (child.pid) {
      try { execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* kapandı */ }
    }
  }
});

function numaraliKaynak(zarf) {
  const dosya = path.join(gecici(), "lisans.db");
  const db = new DatabaseSync(dosya);
  db.exec(`
    CREATE TABLE licenses (id INTEGER PRIMARY KEY, license_number TEXT, doc_seq INTEGER);
    CREATE TABLE license_documents (license_id INTEGER, seq INTEGER, envelope_json TEXT);
  `);
  db.prepare("INSERT INTO licenses (id, license_number, doc_seq) VALUES (1, ?, 1)").run(zarf.icerik.lisans_no);
  db.prepare("INSERT INTO license_documents (license_id, seq, envelope_json) VALUES (1, 1, ?)").run(JSON.stringify(zarf));
  db.close();
  return dosya;
}

test("lisans numarası imzalı kaynaktan doğrulanır ve cihaza bağlanır", () => {
  const klasor = gecici();
  const env = { VERESIYE_LISANS_DIR: klasor, VERESIYE_LISANS_ZORUNLU: "1" };
  const zarf = JSON.parse(fs.readFileSync(GERCEK_BELGE, "utf8"));
  const kaynak = numaraliKaynak(zarf);
  const ortak = { env, kaynak, yalnizcaKaynak: true };
  const yok = aktiveEt("LY-2026-000099", ortak);
  assert.equal(yok.tamam, false);
  assert.match(yok.hata, /bulunamadı/);
  assert.equal(fs.existsSync(path.join(klasor, "belge.lic.json")), false);
  const ilk = aktiveEt("LY-2026-000001", { ...ortak, bugun: "2026-11-20" });
  assert.equal(ilk.tamam, true, ilk.hata);
  assert.equal(ilk.ozet.lisansNo, "LY-2026-000001");
  const ikinci = aktiveEt("LY-2026-000001", { ...ortak, bugun: "2026-11-21" });
  assert.equal(ikinci.tamam, true, ikinci.hata);
  const kayit = JSON.parse(fs.readFileSync(path.join(klasor, "cihaz.json"), "utf8"));
  assert.deepEqual(kayit.parmak_izleri, [buBilgisayarParmakIzi()]);
  const tekrar = lisansOzeti({ env, bugun: "2026-11-21" });
  assert.equal(tekrar.kullanilabilir, true);
});

test("bozuk imza, süresi dolmuş, iptal ve dolu cihaz aktive edilmez", () => {
  const anahtar = anahtarUret();
  const klasor = gecici();
  const env = { VERESIYE_LISANS_DIR: klasor, VERESIYE_LISANS_ZORUNLU: "1" };
  const ortak = { env, acikAnahtar: anahtar.ham, parmakIzi: "c".repeat(64) };
  const bozuk = zarfla(ornek(), anahtar);
  bozuk.imza = Buffer.alloc(64, 3).toString("base64");
  const imza = aktiveEt(JSON.stringify(bozuk), ortak);
  assert.equal(imza.tamam, false);
  assert.match(imza.hata, /İmza geçersiz/);
  assert.equal(fs.existsSync(path.join(klasor, "belge.lic.json")), false);

  const dolmus = aktiveEt(JSON.stringify(zarfla(ornek({ bitis: "2026-11-19" }), anahtar)), { ...ortak, bugun: "2026-11-20" });
  assert.equal(dolmus.tamam, false);
  assert.match(dolmus.hata, /süresi dolmuş/);
  const iptal = aktiveEt(JSON.stringify(zarfla(ornek({ durum: "iptal" }), anahtar)), { ...ortak, bugun: "2026-11-20" });
  assert.equal(iptal.tamam, false);
  assert.match(iptal.hata, /iptal/);

  fs.writeFileSync(path.join(klasor, "cihaz.json"), `${JSON.stringify({ v: 1, parmak_izleri: ["d".repeat(64)] })}\n`);
  const limit = aktiveEt(JSON.stringify(zarfla(ornek(), anahtar)), { ...ortak, bugun: "2026-11-20" });
  assert.equal(limit.tamam, false);
  assert.match(limit.hata, /Cihaz limiti/);
  assert.equal(aktivasyonCoz("{bozuk").hata.includes("geçersiz"), true);
  assert.equal(aktivasyonCoz("LY-2026-000001-K7MNPQRSTUVW").hata, "Bu lisans numarası bulunamadı.");
  assert.equal(aktivasyonCoz("LY-2026-000001-000000000000").hata, "Lisans numarası geçersiz.");
  assert.equal(aktivasyonCoz("ab2k-7mnp-qrst-uv34").hata, "Bu lisans numarası bulunamadı.");
  assert.equal(aktivasyonCoz("AB2K-7MNP").hata, "Lisans numarası geçersiz.");
});

test("aktivasyon ekranı numarayı sunucuda doğrular ve sonraki açılışta yeniden istemez", async () => {
  const katalog = gecici();
  fs.copyFileSync(GERCEK_BELGE, path.join(katalog, "LY-2026-000001.lic.json"));
  const server = startServer(8916, { VERESIYE_LISANS_ZORUNLU: "1", VERESIYE_LISANS_KAYNAK: katalog, VERESIYE_LISANS_BUGUN: "2026-11-20" });
  try {
    await server.ready;
    const yok = await call(8916, "/api/lisans/aktive", { method: "POST", body: { numara: "LY-2026-000099" } });
    assert.equal(yok.status, 400);
    assert.match(yok.data.error, /bulunamadı/);
    const bozuk = await call(8916, "/api/lisans/aktive", { method: "POST", body: { numara: "numara-degil" } });
    assert.equal(bozuk.status, 400);
    const aktif = await call(8916, "/api/lisans/aktive", { method: "POST", body: { numara: "LY-2026-000001" } });
    assert.equal(aktif.status, 200, server.log());
    assert.equal(aktif.data.lisans.kullanilabilir, true);
    const setup = await call(8916, "/api/setup", {
      method: "POST",
      body: { displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    const hasta = await call(8916, "/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { givenName: "Ali", surname: "Demir", phone: "5321112233" },
    });
    assert.equal(hasta.status, 200, server.log());
    const durum = await call(8916, "/api/status");
    assert.equal(durum.data.lisans.lisansNo, "LY-2026-000001");
    assert.equal(durum.data.lisans.kullanilabilir, true);
    const kayit = JSON.parse(fs.readFileSync(path.join(server.root, "lisans", "cihaz.json"), "utf8"));
    assert.deepEqual(kayit.parmak_izleri, [buBilgisayarParmakIzi()]);
  } finally {
    await stopServer(server.child);
  }
});

test("kalan gün ilk günde alınan süre kadar, ertesi gün bir eksik görünür", () => {
  assert.equal(kalanGun("2027-11-22", "2026-11-22"), 365);
  assert.equal(kalanGun("2027-11-22", "2026-11-23"), 364);
  assert.equal(kalanGun("2027-11-22", "2027-11-22"), 0);
  assert.equal(sayacMetni("sureli", "2027-11-22", "2026-11-22"), "Kalan lisans: 365 gün");
  assert.equal(sayacMetni("sureli", "2027-11-22", "2027-11-22"), "Kalan lisans: son gün");
  assert.equal(sayacMetni("suresiz", null, "2026-11-22"), "Süresiz");
});

test("başka bilgisayarın lisans dosyası ad göstermez ve temizlenince form boş kalır", () => {
  const klasor = gecici();
  const env = { VERESIYE_LISANS_DIR: klasor, VERESIYE_LISANS_ZORUNLU: "1", VERESIYE_LISANS_BUGUN: "2026-11-20" };
  const zarf = JSON.parse(fs.readFileSync(GERCEK_BELGE, "utf8"));
  fs.mkdirSync(klasor, { recursive: true });
  fs.writeFileSync(path.join(klasor, "belge.lic.json"), JSON.stringify(zarf));
  fs.writeFileSync(path.join(klasor, "bagli.json"), JSON.stringify({ v: 1, parmak_izi: "a".repeat(64) }));
  const ozet = lisansOzeti({ env, parmakIzi: "b".repeat(64) });
  assert.equal(ozet.kullanilabilir, false);
  assert.equal(ozet.musteri, "");
  assert.equal(ozet.uyari.includes("Ayhan"), false);
  lisansDosyalariniTemizle(klasor);
  const bos = lisansOzeti({ env });
  assert.equal(bos.belgeVar, false);
  assert.equal(bos.musteri, "");
  assert.equal(bos.lisansNo, "");
});

test("yedekten açılan kurulum lisans ekranından boş veriye döner", async () => {
  const server = startServer(8922, { VERESIYE_LISANS_ZORUNLU: "1" });
  try {
    await server.ready;
    const setup = await call(8922, "/api/setup", {
      method: "POST",
      body: { displayName: "Ada", username: "ada", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(setup.status, 200, server.log());
    fs.writeFileSync(path.join(server.root, "kurulum-yedek.secildi"), "yedek\n");
    const once = await call(8922, "/api/status");
    assert.equal(once.data.kurulumYedekten, true);
    const bos = await call(8922, "/api/kurulum-veri", { method: "POST", body: { secim: "bos" } });
    assert.equal(bos.status, 200, server.log());
    const sonra = await call(8922, "/api/status");
    assert.equal(sonra.data.needsSetup, true);
    assert.equal(sonra.data.kurulumYedekten, false);
    assert.equal(fs.readdirSync(server.root).some((ad) => ad.startsWith("veresiye-birakilan-")), true);
    const yeniden = await call(8922, "/api/setup", {
      method: "POST",
      body: { displayName: "Ada", username: "ada", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(yeniden.status, 200, server.log());
    const kilit = await call(8922, "/api/kurulum-veri", { method: "POST", body: { secim: "bos" } });
    assert.equal(kilit.status, 409);
  } finally {
    await stopServer(server.child);
  }
});

test("boş kurulum lisans adımından ilk seçime döner, kayıt varken dönmez", async () => {
  const server = startServer(8926, { VERESIYE_LISANS_ZORUNLU: "1" });
  try {
    await server.ready;
    const gunluk = path.join(server.root, "yedek", "Gunluk");
    fs.mkdirSync(gunluk, { recursive: true });
    fs.writeFileSync(path.join(gunluk, "veresiye-gunluk-2026-11-23-120219.db"), "yedek");
    const bos = await call(8926, "/api/kurulum-veri", { method: "POST", body: { secim: "bos" } });
    assert.equal(bos.status, 200, server.log());
    const kurulum = await call(8926, "/api/status");
    assert.equal(kurulum.data.kurulumGeri, true);
    assert.equal(kurulum.data.kurulumSecimi, false);
    assert.equal(kurulum.data.needsSetup, true);
    const setup = await call(8926, "/api/setup", {
      method: "POST",
      body: { displayName: "Ada", username: "ada", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(setup.status, 200, server.log());
    const lisansEkrani = await call(8926, "/api/status");
    assert.equal(lisansEkrani.data.needsSetup, false);
    assert.equal(lisansEkrani.data.kurulumGeri, true);
    const dosya = path.join(server.root, "veresiye.db");
    const db = new DatabaseSync(dosya);
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("INSERT INTO customers (name, name_fold, phone, note, note_fold, created_at) VALUES (?, ?, ?, '', '', ?)").run("Deneme", "deneme", "5321112233", "2026-11-27T00:00:00.000Z");
    db.close();
    const kilit = await call(8926, "/api/kurulum-veri", { method: "POST", body: { secim: "geri" } });
    assert.equal(kilit.status, 409, server.log());
    assert.match(kilit.data.error, /Kayıtlar duruyor/);
    const sil = new DatabaseSync(dosya);
    sil.exec("PRAGMA busy_timeout = 5000");
    sil.exec("DELETE FROM customers");
    sil.close();
    const geri = await call(8926, "/api/kurulum-veri", { method: "POST", body: { secim: "geri" } });
    assert.equal(geri.status, 200, server.log());
    const secim = await call(8926, "/api/status");
    assert.equal(secim.data.needsSetup, true);
    assert.equal(secim.data.kurulumSecimi, true);
    assert.equal(secim.data.kurulumGeri, false);
    const arayuz = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
    assert.match(arayuz, /id="kurulum-geri">Seçime dön/);
  } finally {
    await stopServer(server.child);
  }
});

test("başvuru gövdesinde şifre yoktur", () => {
  const govde = basvuruGovdesi({
    firma: "Ada Firma",
    yetkili: "Ada Yılmaz",
    eposta: "Ada@Example.com",
    telefon: "0532 111 22 33",
    password: "gizli",
    actionPassword: "daha-gizli",
  }, "c".repeat(64));
  assert.equal(govde.eposta, "ada@example.com");
  assert.equal(Object.hasOwn(govde, "password"), false);
  assert.equal(Object.hasOwn(govde, "actionPassword"), false);
});

test("arayüz lisansı sunucudan gelen uyarıyla gösterir", () => {
  const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/app.css", import.meta.url), "utf8");
  assert.match(app, /state\.lisans = status\.lisans/);
  assert.match(app, /function lisansSeridi/);
  assert.match(app, /function renderAktivasyon/);
  assert.match(app, /Lisans numarası/);
  assert.match(app, /Aktive Et/);
  assert.match(app, /Kayıtları görüntüle/);
  assert.match(app, /Lisans buluttan kontrol ediliyor/);
  assert.match(app, /bulutta kontrol edilir/);
  assert.match(app, /lisans-bulut/);
  assert.match(app, /searchParams\.set\("numara"/);
  assert.match(app, /\/api\/lisans\/bulut-hazirla/);
  const masa = fs.readFileSync(new URL("../masaustu/VeresiyeMasaustu.cs", import.meta.url), "utf8");
  assert.match(masa, /NavigateWithWebResourceRequest/);
  assert.match(masa, /bulutAsama/);
  assert.match(css, /\.lisans-serit/);
});

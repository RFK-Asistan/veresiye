const PARMAK_IZI = "630a1a84b083c5499b1fcd876b2de841fb543e8b32cc341e64e01a2d9c294c7d";
const ACIK_ANAHTAR = Uint8Array.from(atob("SsUMhDdsl4lrHHfPFOIC5OqSc9ebsPM7xXO93FFGNwg="), (c) => c.charCodeAt(0));
const YENI_NUMARA = /^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/;
const ESKI_NUMARA = /^LY-\d{4}-\d{6}-[A-HJ-NP-Z2-9]{12}$/;
function numaraUygun(deger) {
  const yazi = String(deger || "").trim().toUpperCase();
  return YENI_NUMARA.test(yazi) || ESKI_NUMARA.test(yazi) ? yazi : "";
}
const PENCERE_MS = 10 * 60 * 1000;
const LIMIT = 30;
const KALDIRILDI = "Bu lisans program kaldırıldığı için iptal edildi. Yeniden kurmak için yeni bir lisans numarası almanız gerekir.";

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

function json(durum, govde) {
  return new Response(JSON.stringify(govde), {
    status: durum,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function hazirla(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS belgeler (
      lisans_no TEXT PRIMARY KEY,
      sira INTEGER NOT NULL,
      zarf_json TEXT NOT NULL,
      guncelleme TEXT NOT NULL
    )`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS sorgu_limiti (
      anahtar TEXT PRIMARY KEY,
      pencere INTEGER NOT NULL,
      sayac INTEGER NOT NULL
    )`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS kaldirmalar (
      lisans_no TEXT PRIMARY KEY,
      bildirim TEXT NOT NULL
    )`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS baglar (
      lisans_no TEXT PRIMARY KEY,
      parmak_izi TEXT NOT NULL,
      baglanma TEXT NOT NULL
    )`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS firma_yazimi (
      lisans_no TEXT PRIMARY KEY,
      firma TEXT NOT NULL,
      guncelleme TEXT NOT NULL
    )`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS giris_sifirlama (
      lisans_no TEXT PRIMARY KEY,
      parmak_izi TEXT NOT NULL,
      kullanici TEXT NOT NULL,
      tuz TEXT NOT NULL,
      ozet TEXT NOT NULL,
      guncelleme TEXT NOT NULL
    )`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS adaylar (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      firma TEXT NOT NULL,
      yetkili TEXT NOT NULL,
      eposta TEXT NOT NULL,
      telefon TEXT NOT NULL,
      parmak_izi TEXT NOT NULL,
      durum TEXT NOT NULL,
      olusturma TEXT NOT NULL
    )`,
  ).run();
}

async function parmak(bayt) {
  const ozet = await crypto.subtle.digest("SHA-256", bayt);
  return [...new Uint8Array(ozet)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function esittir(sol, sag) {
  const kod = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", kod.encode(String(sol))),
    crypto.subtle.digest("SHA-256", kod.encode(String(sag))),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let fark = 0;
  for (let i = 0; i < x.length; i += 1) fark |= x[i] ^ y[i];
  return fark === 0;
}

async function imzaGecerli(zarf) {
  if (!zarf || typeof zarf !== "object" || zarf.algoritma !== "Ed25519") return false;
  if (zarf.acik_anahtar_parmak_izi !== PARMAK_IZI) return false;
  if (!zarf.icerik || typeof zarf.icerik !== "object" || typeof zarf.imza !== "string") return false;
  if ((await parmak(ACIK_ANAHTAR)) !== PARMAK_IZI) return false;
  let imza;
  try {
    imza = Uint8Array.from(atob(zarf.imza), (c) => c.charCodeAt(0));
  } catch {
    return false;
  }
  if (imza.length !== 64) return false;
  const anahtar = await crypto.subtle.importKey("raw", ACIK_ANAHTAR, { name: "Ed25519" }, false, ["verify"]);
  const veri = new TextEncoder().encode(canonicalJson(zarf.icerik));
  try {
    return await crypto.subtle.verify({ name: "Ed25519" }, anahtar, imza, veri);
  } catch {
    return false;
  }
}

async function govde(request) {
  const ham = await request.text();
  if (ham.length > 32768) return null;
  try {
    return JSON.parse(ham);
  } catch {
    return null;
  }
}

async function limitAsildi(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "bilinmiyor";
  const anahtar = (await parmak(new TextEncoder().encode(ip))).slice(0, 32);
  const pencere = Math.floor(Date.now() / PENCERE_MS);
  const satir = await env.DB.prepare("SELECT pencere, sayac FROM sorgu_limiti WHERE anahtar = ?").bind(anahtar).first();
  const sayac = satir && satir.pencere === pencere ? Number(satir.sayac) + 1 : 1;
  if (sayac > LIMIT) return true;
  await env.DB.prepare(
    "INSERT INTO sorgu_limiti (anahtar, pencere, sayac) VALUES (?, ?, ?) ON CONFLICT(anahtar) DO UPDATE SET pencere = excluded.pencere, sayac = excluded.sayac",
  ).bind(anahtar, pencere, sayac).run();
  if (sayac === 1) {
    await env.DB.prepare("DELETE FROM sorgu_limiti WHERE pencere < ?").bind(pencere - 2).run();
  }
  return false;
}

async function oku(request, env) {
  if (await limitAsildi(request, env)) return json(429, { hata: "Çok fazla deneme. Biraz sonra yeniden deneyin." });
  const veri = await govde(request);
  const numara = numaraUygun(veri?.numara);
  if (!numara) return json(404, { hata: "Lisans bulunamadı." });
  const satir = await env.DB.prepare("SELECT zarf_json FROM belgeler WHERE lisans_no = ?").bind(numara).first();
  if (!satir) return json(404, { hata: "Lisans bulunamadı." });
  let zarf;
  try {
    zarf = JSON.parse(satir.zarf_json);
  } catch {
    return json(404, { hata: "Lisans bulunamadı." });
  }
  if (!(await imzaGecerli(zarf)) || zarf.icerik.lisans_no !== numara) return json(404, { hata: "Lisans bulunamadı." });
  const kaldirma = await env.DB.prepare("SELECT lisans_no FROM kaldirmalar WHERE lisans_no = ?").bind(numara).first();
  if (kaldirma) return json(410, { hata: KALDIRILDI, kaldirildi: true });
  const iz = String(veri?.parmakIzi || "").trim().toLowerCase();
  if (zarf.icerik.durum !== "iptal" && /^[a-f0-9]{64}$/.test(iz)) {
    const bag = await env.DB.prepare("SELECT parmak_izi FROM baglar WHERE lisans_no = ?").bind(numara).first();
    if (bag && bag.parmak_izi !== iz) {
      return json(409, { hata: "Bu lisans başka bir bilgisayara bağlı. Yeni bir lisans numarası gerekir.", baskaBilgisayar: true });
    }
    if (!bag) {
      await env.DB.prepare(
        "INSERT INTO baglar (lisans_no, parmak_izi, baglanma) VALUES (?, ?, ?)",
      ).bind(numara, iz, new Date().toISOString()).run();
    }
  }
  const firma = kisaMetin(veri?.firma, 160);
  if (firma) {
    await env.DB.prepare(
      "INSERT INTO firma_yazimi (lisans_no, firma, guncelleme) VALUES (?, ?, ?) ON CONFLICT(lisans_no) DO UPDATE SET firma = excluded.firma, guncelleme = excluded.guncelleme",
    ).bind(numara, firma, new Date().toISOString()).run();
  }
  return json(200, zarf);
}

function kisaMetin(deger, uzunluk) {
  const yazi = String(deger || "").trim();
  if (!yazi || yazi.length > uzunluk) return "";
  return yazi;
}

async function adayEkle(request, env) {
  if (await limitAsildi(request, env)) return json(429, { hata: "Çok fazla deneme. Biraz sonra yeniden deneyin." });
  const veri = await govde(request);
  const firma = kisaMetin(veri?.firma, 160);
  const yetkili = kisaMetin(veri?.yetkili, 120);
  const eposta = kisaMetin(veri?.eposta, 160).toLowerCase();
  const telefon = kisaMetin(veri?.telefon, 40);
  const iz = String(veri?.parmakIzi || "").trim().toLowerCase();
  const rakam = telefon.replace(/\D/g, "");
  if (!firma || !yetkili || !eposta.includes("@") || rakam.length < 10 || !/^[a-f0-9]{64}$/.test(iz)) {
    return json(400, { hata: "Başvuru bilgileri eksik." });
  }
  const ayni = await env.DB.prepare(
    "SELECT id FROM adaylar WHERE eposta = ? AND parmak_izi = ? AND durum = 'beklemede'",
  ).bind(eposta, iz).first();
  if (ayni) return json(200, { tamam: true, ayni: true });
  await env.DB.prepare(
    "INSERT INTO adaylar (firma, yetkili, eposta, telefon, parmak_izi, durum, olusturma) VALUES (?, ?, ?, ?, ?, 'beklemede', ?)",
  ).bind(firma, yetkili, eposta, telefon, iz, new Date().toISOString()).run();
  return json(200, { tamam: true, ayni: false });
}

async function adayListesi(request, env) {
  if (!(await yetkili(request, env))) return json(401, { hata: "Yetkisiz." });
  const sonuc = await env.DB.prepare(
    "SELECT id, firma, yetkili, eposta, telefon, parmak_izi, olusturma FROM adaylar WHERE durum = 'beklemede' ORDER BY id",
  ).all();
  const kayitlar = (sonuc.results || []).map((satir) => ({
    firma: satir.firma,
    yetkili: satir.yetkili,
    eposta: satir.eposta,
    telefon: satir.telefon,
    parmakIzi: satir.parmak_izi,
    olusturma: satir.olusturma,
  }));
  return json(200, { kayitlar });
}

async function kaldir(request, env) {
  if (await limitAsildi(request, env)) return json(429, { hata: "Çok fazla deneme. Biraz sonra yeniden deneyin." });
  const veri = await govde(request);
  const numara = numaraUygun(veri?.numara);
  const imza = String(veri?.imza || "").trim();
  if (!numara || !imza) return json(404, { hata: "Lisans bulunamadı." });
  const satir = await env.DB.prepare("SELECT zarf_json FROM belgeler WHERE lisans_no = ?").bind(numara).first();
  if (!satir) return json(404, { hata: "Lisans bulunamadı." });
  let zarf;
  try {
    zarf = JSON.parse(satir.zarf_json);
  } catch {
    return json(404, { hata: "Lisans bulunamadı." });
  }
  if (!(await imzaGecerli(zarf)) || zarf.icerik.lisans_no !== numara || !(await esittir(imza, String(zarf.imza || "")))) {
    return json(404, { hata: "Lisans bulunamadı." });
  }
  if (zarf.icerik.durum === "iptal") return json(200, { tamam: true, zaten: true });
  await env.DB.prepare(
    "INSERT INTO kaldirmalar (lisans_no, bildirim) VALUES (?, ?) ON CONFLICT(lisans_no) DO UPDATE SET bildirim = excluded.bildirim",
  ).bind(numara, new Date().toISOString()).run();
  await env.DB.prepare("DELETE FROM giris_sifirlama WHERE lisans_no = ?").bind(numara).run();
  return json(200, { tamam: true });
}

function girisGovdesi(veri) {
  const numara = numaraUygun(veri?.numara);
  const iz = String(veri?.parmakIzi || "").trim().toLowerCase();
  const kullanici = kisaMetin(veri?.kullanici, 40);
  const tuz = String(veri?.tuz || "").trim().toLowerCase();
  const ozet = String(veri?.ozet || "").trim().toLowerCase();
  return { numara, iz, kullanici, tuz, ozet };
}

async function girisKaydet(request, env) {
  if (!(await yetkili(request, env))) return json(401, { hata: "Yetkisiz." });
  const veri = girisGovdesi(await govde(request));
  if (!veri.numara || veri.kullanici.length < 3 || !/^[a-f0-9]{32}$/.test(veri.tuz) || !/^[a-f0-9]{64}$/.test(veri.ozet)) {
    return json(400, { hata: "Giriş sıfırlama kabul edilmedi." });
  }
  const kaldirma = await env.DB.prepare("SELECT lisans_no FROM kaldirmalar WHERE lisans_no = ?").bind(veri.numara).first();
  if (kaldirma) return json(410, { hata: KALDIRILDI });
  const belge = await env.DB.prepare("SELECT lisans_no FROM belgeler WHERE lisans_no = ?").bind(veri.numara).first();
  if (!belge) return json(404, { hata: "Lisans bulunamadı." });
  const bag = await env.DB.prepare("SELECT parmak_izi FROM baglar WHERE lisans_no = ?").bind(veri.numara).first();
  if (!bag) return json(409, { hata: "Bu lisans henüz bir bilgisayara bağlanmadı." });
  await env.DB.prepare(
    `INSERT INTO giris_sifirlama (lisans_no, parmak_izi, kullanici, tuz, ozet, guncelleme) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(lisans_no) DO UPDATE SET parmak_izi = excluded.parmak_izi, kullanici = excluded.kullanici, tuz = excluded.tuz, ozet = excluded.ozet, guncelleme = excluded.guncelleme`,
  ).bind(veri.numara, bag.parmak_izi, veri.kullanici, veri.tuz, veri.ozet, new Date().toISOString()).run();
  return json(200, { tamam: true });
}

async function girisOku(request, env) {
  if (await limitAsildi(request, env)) return json(429, { hata: "Çok fazla deneme. Biraz sonra yeniden deneyin." });
  const veri = girisGovdesi(await govde(request));
  if (!veri.numara || !/^[a-f0-9]{64}$/.test(veri.iz)) return json(200, { var: false });
  const kaldirma = await env.DB.prepare("SELECT lisans_no FROM kaldirmalar WHERE lisans_no = ?").bind(veri.numara).first();
  if (kaldirma) return json(410, { hata: KALDIRILDI });
  const satir = await env.DB.prepare(
    "SELECT kullanici, tuz, ozet, parmak_izi FROM giris_sifirlama WHERE lisans_no = ?",
  ).bind(veri.numara).first();
  if (!satir || satir.parmak_izi !== veri.iz) return json(200, { var: false });
  return json(200, { var: true, kullanici: satir.kullanici, tuz: satir.tuz, ozet: satir.ozet });
}

async function girisSil(request, env) {
  if (await limitAsildi(request, env)) return json(429, { hata: "Çok fazla deneme. Biraz sonra yeniden deneyin." });
  const veri = girisGovdesi(await govde(request));
  if (!veri.numara || !/^[a-f0-9]{64}$/.test(veri.iz)) return json(200, { tamam: false });
  const satir = await env.DB.prepare("SELECT parmak_izi FROM giris_sifirlama WHERE lisans_no = ?").bind(veri.numara).first();
  if (!satir || satir.parmak_izi !== veri.iz) return json(200, { tamam: false });
  await env.DB.prepare("DELETE FROM giris_sifirlama WHERE lisans_no = ?").bind(veri.numara).run();
  return json(200, { tamam: true });
}

async function yetkili(request, env) {
  const baslik = request.headers.get("Authorization") || "";
  const gelen = baslik.startsWith("Bearer ") ? baslik.slice(7).trim() : "";
  return Boolean(env.YAYIN_SIRRI) && await esittir(gelen, env.YAYIN_SIRRI);
}

async function firmaListesi(request, env) {
  if (!(await yetkili(request, env))) return json(401, { hata: "Yetkisiz." });
  const sonuc = await env.DB.prepare("SELECT lisans_no, firma, guncelleme FROM firma_yazimi ORDER BY guncelleme").all();
  const kayitlar = (sonuc.results || []).map((satir) => ({ numara: satir.lisans_no, firma: satir.firma, guncelleme: satir.guncelleme }));
  return json(200, { kayitlar });
}

async function kaldirmaListesi(request, env) {
  if (!(await yetkili(request, env))) return json(401, { hata: "Yetkisiz." });
  const sonuc = await env.DB.prepare("SELECT lisans_no, bildirim FROM kaldirmalar ORDER BY bildirim").all();
  const kayitlar = (sonuc.results || []).map((satir) => ({ numara: satir.lisans_no, bildirim: satir.bildirim }));
  return json(200, { kayitlar });
}

async function yayin(request, env) {
  if (!(await yetkili(request, env))) return json(401, { hata: "Yetkisiz." });
  const zarf = await govde(request);
  if (!(await imzaGecerli(zarf))) return json(400, { hata: "İmza geçersiz." });
  const icerik = zarf.icerik;
  const numara = numaraUygun(icerik.lisans_no);
  if (!numara || icerik.lisans_no !== numara || !Number.isInteger(icerik.sira) || icerik.sira < 1) {
    return json(400, { hata: "Belge kabul edilmedi." });
  }
  const mevcut = await env.DB.prepare("SELECT sira FROM belgeler WHERE lisans_no = ?").bind(numara).first();
  if (mevcut && Number(mevcut.sira) > icerik.sira) return json(409, { hata: "Daha eski belge yok sayıldı." });
  await env.DB.prepare(
    `INSERT INTO belgeler (lisans_no, sira, zarf_json, guncelleme) VALUES (?, ?, ?, ?)
     ON CONFLICT(lisans_no) DO UPDATE SET sira = excluded.sira, zarf_json = excluded.zarf_json, guncelleme = excluded.guncelleme`,
  ).bind(numara, icerik.sira, JSON.stringify(zarf), new Date().toISOString()).run();
  if (icerik.durum === "iptal") {
    await env.DB.prepare("DELETE FROM kaldirmalar WHERE lisans_no = ?").bind(numara).run();
    await env.DB.prepare("DELETE FROM giris_sifirlama WHERE lisans_no = ?").bind(numara).run();
  }
  return json(200, { tamam: true });
}

export default {
  async fetch(request, env) {
    const yol = new URL(request.url).pathname;
    const izinli = request.method === "POST" && (
      yol === "/v1/lisans/oku"
      || yol === "/v1/lisans/yayin"
      || yol === "/v1/lisans/kaldir"
      || yol === "/v1/lisans/kaldirmalar"
      || yol === "/v1/lisans/firmalar"
      || yol === "/v1/aday"
      || yol === "/v1/adaylar"
      || yol === "/v1/lisans/giris-sifirla"
      || yol === "/v1/lisans/giris-sifirlama"
      || yol === "/v1/lisans/giris-sifirlama-sil"
    );
    if (!izinli) return new Response("Veresiye lisans", { status: 404 });
    try {
      if (env.DB && typeof env.DB.withSession === "function") env.DB = env.DB.withSession("first-primary");
      await hazirla(env);
      if (yol === "/v1/lisans/oku") return await oku(request, env);
      if (yol === "/v1/lisans/kaldir") return await kaldir(request, env);
      if (yol === "/v1/lisans/kaldirmalar") return await kaldirmaListesi(request, env);
      if (yol === "/v1/lisans/firmalar") return await firmaListesi(request, env);
      if (yol === "/v1/aday") return await adayEkle(request, env);
      if (yol === "/v1/adaylar") return await adayListesi(request, env);
      if (yol === "/v1/lisans/giris-sifirla") return await girisKaydet(request, env);
      if (yol === "/v1/lisans/giris-sifirlama") return await girisOku(request, env);
      if (yol === "/v1/lisans/giris-sifirlama-sil") return await girisSil(request, env);
      return await yayin(request, env);
    } catch {
      return json(503, { hata: "Lisans hizmeti şu an yanıt vermiyor." });
    }
  },
};

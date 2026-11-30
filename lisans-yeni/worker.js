/** Ayrı mühürsüz lisans Worker'ı. Canlı veresiye-lisans worker.js dosyasına yazılmaz. */

import { bilgiYaz, durumYaz, girisHazirla, girisTemizle, gunGecerli, herkeseAcik, kayitHazirla, makineBagla, numaraUygun, parmakUygun, programaAcik, tcBilir, tcDuzelt, tcEslesir, terminalBagla } from "./cekirdek.js";
import { LisansDeposu } from "./depo.js";

function jsonListe(ham) {
  if (Array.isArray(ham)) return ham;
  try {
    const veri = JSON.parse(ham || "[]");
    return Array.isArray(veri) ? veri : [];
  } catch {
    return [];
  }
}

function json(durum, govde) {
  return new Response(JSON.stringify(govde), {
    status: durum,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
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

const YINELEME = 100000;
const OTURUM_SURESI = 12 * 60 * 60 * 1000;

function bearer(request) {
  const baslik = request.headers.get("Authorization") || "";
  return baslik.startsWith("Bearer ") ? baslik.slice(7).trim() : "";
}

function b64(bayt) {
  let metin = "";
  const dizi = bayt instanceof Uint8Array ? bayt : new Uint8Array(bayt);
  for (const n of dizi) metin += String.fromCharCode(n);
  return btoa(metin);
}

function b64coz(metin) {
  const ham = atob(String(metin || ""));
  const dizi = new Uint8Array(ham.length);
  for (let i = 0; i < ham.length; i += 1) dizi[i] = ham.charCodeAt(i);
  return dizi;
}

async function sifreOzeti(sifre, tuz, yineleme) {
  const anahtar = await crypto.subtle.importKey("raw", new TextEncoder().encode(sifre), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: tuz, iterations: yineleme },
    anahtar,
    256,
  );
  return b64(bits);
}

async function hmacImza(sir, govde) {
  const anahtar = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(sir || "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return b64(await crypto.subtle.sign("HMAC", anahtar, new TextEncoder().encode(govde)));
}

async function oturumUret(env) {
  const govde = b64(new TextEncoder().encode(JSON.stringify({ exp: Date.now() + OTURUM_SURESI })));
  return `${govde}.${await hmacImza(env.YAYIN_SIRRI, govde)}`;
}

async function oturumGecerli(env, belirtec) {
  const parca = String(belirtec || "").split(".");
  if (parca.length !== 2 || !env.YAYIN_SIRRI) return false;
  const beklenen = await hmacImza(env.YAYIN_SIRRI, parca[0]);
  if (!(await esittir(beklenen, parca[1]))) return false;
  try {
    const veri = JSON.parse(new TextDecoder().decode(b64coz(parca[0])));
    return typeof veri.exp === "number" && veri.exp > Date.now();
  } catch {
    return false;
  }
}

async function sirYetkili(request, env) {
  const gelen = bearer(request);
  return Boolean(env.YAYIN_SIRRI) && await esittir(gelen, env.YAYIN_SIRRI);
}

async function yetkili(request, env) {
  const gelen = bearer(request);
  if (!gelen || !env.YAYIN_SIRRI) return false;
  if (await esittir(gelen, env.YAYIN_SIRRI)) return true;
  return oturumGecerli(env, gelen);
}

export class BellekKapi {
  constructor() {
    this.kayit = null;
  }

  async oku() {
    return this.kayit;
  }

  async yaz(kayit) {
    this.kayit = kayit;
  }
}

function kapiBagla(env, depo) {
  if (env.kapi) return env.kapi;
  if (depo && typeof depo.kapiOku === "function" && typeof depo.kapiYaz === "function") {
    return { oku: () => depo.kapiOku(), yaz: (kayit) => depo.kapiYaz(kayit) };
  }
  return null;
}

function depoBagla(env) {
  if (env.depo) return env.depo;
  if (!env.DB) return null;
  return new D1Depo(env.DB);
}

class D1Depo extends LisansDeposu {
  constructor(db) {
    super();
    this.db = db;
  }

  async hazirla() {
    await this.db.prepare(
      `CREATE TABLE IF NOT EXISTS kayitlar (
        numara TEXT PRIMARY KEY,
        firma TEXT NOT NULL,
        tc TEXT NOT NULL,
        onceki_tc TEXT NOT NULL,
        tur TEXT NOT NULL,
        baslangic TEXT NOT NULL,
        bitis TEXT NOT NULL,
        durum TEXT NOT NULL,
        guncelleme TEXT NOT NULL
      )`,
    ).run();
    await this.db.prepare(
      `CREATE TABLE IF NOT EXISTS kapi (
        id INTEGER PRIMARY KEY,
        tuz TEXT NOT NULL,
        ozet TEXT NOT NULL,
        yineleme INTEGER NOT NULL
      )`,
    ).run();
    for (const sql of [
      "ALTER TABLE kayitlar ADD COLUMN eposta TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN telefon TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN adres TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN giris_kullanici TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN giris_tuz TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN giris_ozet TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN program TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN cihaz_limiti INTEGER NOT NULL DEFAULT 1",
      "ALTER TABLE kayitlar ADD COLUMN notlar TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN parmak_izi TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN yetkili TEXT NOT NULL DEFAULT ''",
      "ALTER TABLE kayitlar ADD COLUMN ozellikler TEXT NOT NULL DEFAULT '[]'",
      "ALTER TABLE kayitlar ADD COLUMN terminaller TEXT NOT NULL DEFAULT '[]'",
    ]) {
      try {
        await this.db.prepare(sql).run();
      } catch (error) {
        const mesaj = error instanceof Error ? error.message : String(error);
        if (!/duplicate column|already exists/i.test(mesaj)) throw error;
      }
    }
  }

  async kapiOku() {
    const row = await this.db.prepare("SELECT tuz, ozet, yineleme FROM kapi WHERE id = 1").first();
    if (!row) return null;
    return { tuz: row.tuz, ozet: row.ozet, yineleme: Number(row.yineleme) };
  }

  async kapiYaz(kayit) {
    await this.db.prepare(
      `INSERT INTO kapi (id, tuz, ozet, yineleme) VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET tuz = excluded.tuz, ozet = excluded.ozet, yineleme = excluded.yineleme`,
    ).bind(kayit.tuz, kayit.ozet, kayit.yineleme).run();
  }

  satir(row) {
    if (!row) return null;
    return {
      numara: row.numara,
      firma: row.firma,
      tc: row.tc,
      oncekiTc: row.onceki_tc,
      tur: row.tur,
      baslangic: row.baslangic,
      bitis: row.bitis,
      durum: row.durum,
      guncelleme: row.guncelleme,
      eposta: row.eposta || "",
      telefon: row.telefon || "",
      adres: row.adres || "",
      yetkili: row.yetkili || "",
      girisKullanici: row.giris_kullanici || "",
      girisTuz: row.giris_tuz || "",
      girisOzet: row.giris_ozet || "",
      program: row.program || "",
      cihazLimiti: Number(row.cihaz_limiti) || 1,
      notlar: row.notlar || "",
      parmakIzi: row.parmak_izi || "",
      ozellikler: jsonListe(row.ozellikler),
      terminaller: jsonListe(row.terminaller),
    };
  }

  async ekle(girdi, simdi) {
    for (let deneme = 0; deneme < 5; deneme += 1) {
      const hazir = kayitHazirla(girdi, simdi);
      if (hazir.hata) return hazir;
      try {
        const kayit = hazir.kayit;
        await this.db.prepare(
          `INSERT INTO kayitlar (numara, firma, tc, onceki_tc, tur, baslangic, bitis, durum, guncelleme, program, cihaz_limiti, notlar, parmak_izi, yetkili, ozellikler, terminaller)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(kayit.numara, kayit.firma, kayit.tc, kayit.oncekiTc, kayit.tur, kayit.baslangic, kayit.bitis, kayit.durum, kayit.guncelleme, kayit.program || "", kayit.cihazLimiti || 1, kayit.notlar || "", "", kayit.yetkili || "", JSON.stringify(kayit.ozellikler || []), "[]").run();
        return hazir;
      } catch {
        /* numara çakışırsa yeniden dene */
      }
    }
    return { hata: "Lisans numarası üretilemedi." };
  }

  async getir(numara) {
    const no = numaraUygun(numara);
    if (!no) return null;
    const row = await this.db.prepare("SELECT * FROM kayitlar WHERE numara = ?").bind(no).first();
    return this.satir(row);
  }

  async liste() {
    const sonuc = await this.db.prepare("SELECT * FROM kayitlar ORDER BY firma, numara").all();
    return (sonuc.results || []).map((row) => this.satir(row));
  }

  async yaz(kayit) {
    await this.db.prepare(
      `UPDATE kayitlar SET firma = ?, tc = ?, onceki_tc = ?, tur = ?, baslangic = ?, bitis = ?, durum = ?, guncelleme = ?, eposta = ?, telefon = ?, adres = ?, giris_kullanici = ?, giris_tuz = ?, giris_ozet = ?, program = ?, cihaz_limiti = ?, notlar = ?, parmak_izi = ?, yetkili = ?, ozellikler = ?, terminaller = ? WHERE numara = ?`,
    ).bind(kayit.firma, kayit.tc, kayit.oncekiTc, kayit.tur, kayit.baslangic, kayit.bitis, kayit.durum, kayit.guncelleme, kayit.eposta || "", kayit.telefon || "", kayit.adres || "", kayit.girisKullanici || "", kayit.girisTuz || "", kayit.girisOzet || "", kayit.program || "", kayit.cihazLimiti || 1, kayit.notlar || "", kayit.parmakIzi || "", kayit.yetkili || "", JSON.stringify(kayit.ozellikler || []), JSON.stringify(kayit.terminaller || []), kayit.numara).run();
    return kayit;
  }

  async iptal(numara, simdi) {
    const kayit = await this.getir(numara);
    if (!kayit) return { hata: "Lisans bulunamadı." };
    return { kayit: await this.yaz({ ...kayit, durum: "iptal", guncelleme: simdi }) };
  }

  async sure(numara, bitis, simdi) {
    const kayit = await this.getir(numara);
    if (!kayit) return { hata: "Lisans bulunamadı." };
    if (kayit.durum === "iptal") return { hata: "İptal edilmiş lisansın süresi değişmez." };
    const gun = gunGecerli(bitis);
    if (!gun) return { hata: "Bitiş tarihi geçersiz." };
    if (gun < kayit.baslangic) return { hata: "Bitiş tarihi başlangıçtan önce." };
    return { kayit: await this.yaz({ ...kayit, tur: "sureli", bitis: gun, durum: "aktif", guncelleme: simdi }) };
  }

  async tc(numara, yeniTc, simdi) {
    const kayit = await this.getir(numara);
    const sonuc = tcDuzelt(kayit, yeniTc, simdi);
    if (sonuc.kayit) await this.yaz(sonuc.kayit);
    return sonuc;
  }

  async tcDogru(numara, tc) {
    return tcEslesir(await this.getir(numara), tc);
  }

  async tcDurum(numara, tc) {
    const kayit = await this.getir(numara);
    if (!tcBilir(kayit, tc)) return null;
    return { tc: kayit.tc, oncekiTc: kayit.oncekiTc || "" };
  }

  async bilgi(numara, girdi, simdi) {
    const sonuc = bilgiYaz(await this.getir(numara), girdi, simdi);
    if (sonuc.kayit) await this.yaz(sonuc.kayit);
    return sonuc;
  }

  async durum(numara, durum, simdi) {
    const sonuc = durumYaz(await this.getir(numara), durum, simdi);
    if (sonuc.kayit) await this.yaz(sonuc.kayit);
    return sonuc;
  }

  async giris(numara, girdi, simdi) {
    const sonuc = girisHazirla(await this.getir(numara), girdi, simdi);
    if (sonuc.kayit) await this.yaz(sonuc.kayit);
    return sonuc;
  }

  async girisOku(numara) {
    const kayit = await this.getir(numara);
    if (!kayit?.girisOzet) return { var: false };
    return { var: true, kullanici: kayit.girisKullanici, tuz: kayit.girisTuz, ozet: kayit.girisOzet };
  }

  async girisSil(numara, simdi) {
    const kayit = await this.getir(numara);
    if (!kayit) return { hata: "Lisans bulunamadı." };
    const sonuc = girisTemizle(kayit, simdi);
    await this.yaz(sonuc.kayit);
    return sonuc;
  }

  async sil(numara) {
    const no = numaraUygun(numara);
    if (!no) return { hata: "Lisans numarası geçersiz." };
    const kayit = await this.getir(no);
    if (!kayit) return { hata: "Lisans bulunamadı." };
    await this.db.prepare("DELETE FROM kayitlar WHERE numara = ?").bind(no).run();
    return { tamam: true };
  }
}

async function govde(request) {
  try {
    const veri = await request.json();
    return veri && typeof veri === "object" ? veri : {};
  } catch {
    return {};
  }
}

export async function istekUygula(request, env, simdi = new Date().toISOString()) {
  const yol = new URL(request.url).pathname;
  const depo = depoBagla(env);
  if (!depo) return json(503, { hata: "Lisans deposu hazır değil." });
  if (typeof depo.hazirla === "function") await depo.hazirla();
  const kapi = kapiBagla(env, depo);
  if (request.method === "GET" && yol === "/v1/saglik") {
    const kayit = kapi ? await kapi.oku() : null;
    return json(200, { durum: "hazir", sistem: "yeni", kapi: Boolean(kayit) });
  }
  if (request.method === "POST" && yol === "/v1/kapi") {
    if (!(await sirYetkili(request, env))) return json(401, { hata: "Yetkisiz." });
    if (!kapi) return json(503, { hata: "Kağıt şifresi kaydı hazır değil." });
    const veri = await govde(request);
    const sifre = String(veri.sifre || "");
    if (sifre.trim().length < 8) return json(400, { hata: "Kağıt şifresi çok kısa." });
    const tuz = crypto.getRandomValues(new Uint8Array(16));
    const ozet = await sifreOzeti(sifre, tuz, YINELEME);
    await kapi.yaz({ tuz: b64(tuz), ozet, yineleme: YINELEME });
    return json(200, { tamam: true });
  }
  if (request.method === "POST" && yol === "/v1/oturum") {
    if (!kapi) return json(503, { hata: "Kağıt şifresi kaydı hazır değil." });
    const kayit = await kapi.oku();
    if (!kayit) return json(404, { hata: "Kağıt şifresi henüz tanıtılmadı." });
    const veri = await govde(request);
    const sifre = String(veri.sifre || "");
    const ozet = await sifreOzeti(sifre, b64coz(kayit.tuz), Number(kayit.yineleme) || YINELEME);
    if (!(await esittir(ozet, kayit.ozet))) return json(401, { hata: "Kağıt şifresi kabul edilmedi." });
    return json(200, { oturum: await oturumUret(env) });
  }
  if (request.method === "GET" && yol === "/v1/lisans/oku") {
    const url = new URL(request.url);
    const kayit = await depo.getir(url.searchParams.get("numara"));
    if (!kayit) return json(404, { hata: "Bu lisans numarası bulunamadı." });
    const bag = makineBagla(kayit, url.searchParams.get("parmakIzi"));
    if (bag.baska) return json(409, { hata: bag.hata, baskaBilgisayar: true });
    if (bag.baglandi && typeof depo.yaz === "function") await depo.yaz(bag.kayit);
    return json(200, herkeseAcik(bag.kayit || kayit));
  }
  if (request.method === "POST" && yol === "/v1/lisans/terminal") {
    const veri = await govde(request);
    const kayit = await depo.getir(veri.numara);
    if (!kayit) return json(404, { hata: "Bu lisans numarası bulunamadı." });
    const ana = parmakUygun(veri.parmakIzi);
    if (!ana || ana !== parmakUygun(kayit.parmakIzi)) return json(403, { hata: "Ana makine doğrulanamadı." });
    const sonuc = terminalBagla(kayit, veri.terminalParmak, veri.ad);
    if (sonuc.hata) return json(409, { hata: sonuc.hata, terminalDolu: Boolean(sonuc.terminalDolu) });
    if ((sonuc.baglandi || sonuc.degisti) && typeof depo.yaz === "function") await depo.yaz(sonuc.kayit);
    const guncel = sonuc.kayit || kayit;
    return json(200, herkeseAcik(guncel));
  }
  if (request.method === "POST" && yol === "/v1/lisans/tc-dogrula") {
    const veri = await govde(request);
    const tamam = await depo.tcDogru(veri.numara, veri.tc);
    return json(tamam ? 200 : 404, tamam ? { tamam: true } : { hata: "TC lisans kaydıyla uyuşmuyor." });
  }
  if (request.method === "POST" && yol === "/v1/lisans/iletisim") {
    const veri = await govde(request);
    if (!(await depo.tcDogru(veri.numara, veri.tc))) return json(404, { hata: "TC lisans kaydıyla uyuşmuyor." });
    const sonuc = await depo.bilgi(veri.numara, veri, simdi);
    if (sonuc.hata) return json(400, { hata: sonuc.hata });
    return json(200, { tamam: true });
  }
  if (request.method === "POST" && yol === "/v1/lisans/tc-durum") {
    const veri = await govde(request);
    const durum = await depo.tcDurum(veri.numara, veri.tc);
    if (!durum) return json(404, { hata: "TC lisans kaydıyla uyuşmuyor." });
    return json(200, durum);
  }
  if (request.method === "POST" && yol === "/v1/lisans/giris-sifirlama") {
    const veri = await govde(request);
    return json(200, await depo.girisOku(veri.numara));
  }
  if (request.method === "POST" && yol === "/v1/lisans/giris-sifirlama-sil") {
    const veri = await govde(request);
    const sonuc = await depo.girisSil(veri.numara, simdi);
    if (sonuc.hata) return json(404, { hata: sonuc.hata });
    return json(200, { tamam: true });
  }
  if (!(await yetkili(request, env))) return json(401, { hata: "Yetkisiz." });
  if (request.method === "POST" && yol === "/v1/lisans") {
    const sonuc = await depo.ekle(await govde(request), simdi);
    if (sonuc.hata) return json(400, { hata: sonuc.hata });
    return json(200, programaAcik(sonuc.kayit));
  }
  if (request.method === "GET" && yol === "/v1/lisanslar") {
    const kayitlar = (await depo.liste()).map((kayit) => programaAcik(kayit));
    return json(200, { kayitlar });
  }
  if (request.method === "POST" && yol === "/v1/lisans/iptal") {
    const veri = await govde(request);
    const sonuc = await depo.iptal(veri.numara, simdi);
    if (sonuc.hata) return json(404, { hata: sonuc.hata });
    return json(200, programaAcik(sonuc.kayit));
  }
  if (request.method === "POST" && yol === "/v1/lisans/sure") {
    const veri = await govde(request);
    const sonuc = await depo.sure(veri.numara, veri.bitis, simdi);
    if (sonuc.hata) return json(400, { hata: sonuc.hata });
    return json(200, programaAcik(sonuc.kayit));
  }
  if (request.method === "POST" && yol === "/v1/lisans/tc") {
    const veri = await govde(request);
    const sonuc = await depo.tc(veri.numara, veri.tc, simdi);
    if (sonuc.hata) return json(400, { hata: sonuc.hata });
    return json(200, programaAcik(sonuc.kayit));
  }
  if (request.method === "POST" && yol === "/v1/lisans/bilgi") {
    const veri = await govde(request);
    const sonuc = await depo.bilgi(veri.numara, veri, simdi);
    if (sonuc.hata) return json(400, { hata: sonuc.hata });
    return json(200, programaAcik(sonuc.kayit));
  }
  if (request.method === "POST" && (yol === "/v1/lisans/askiya" || yol === "/v1/lisans/aktif")) {
    const veri = await govde(request);
    const sonuc = await depo.durum(veri.numara, yol.endsWith("/aktif") ? "aktif" : "askida", simdi);
    if (sonuc.hata) return json(400, { hata: sonuc.hata });
    return json(200, programaAcik(sonuc.kayit));
  }
  if (request.method === "POST" && yol === "/v1/lisans/giris-sifirla") {
    const veri = await govde(request);
    const sonuc = await depo.giris(veri.numara, veri, simdi);
    if (sonuc.hata) return json(400, { hata: sonuc.hata });
    return json(200, { tamam: true, kullanici: sonuc.kayit.girisKullanici });
  }
  if (request.method === "POST" && yol === "/v1/lisans/sil") {
    const veri = await govde(request);
    const sonuc = await depo.sil(veri.numara);
    if (sonuc.hata) return json(404, { hata: sonuc.hata });
    return json(200, { tamam: true });
  }
  return json(404, { hata: "Yol bulunamadı." });
}

export default {
  async fetch(request, env) {
    try {
      return await istekUygula(request, env);
    } catch {
      return json(503, { hata: "Lisans hizmeti şu an yanıt vermiyor." });
    }
  },
};

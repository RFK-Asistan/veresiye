/** Mühürsüz lisans kaydının Veresiye tarafı. Eski imzalı belge yolu durur. */

import fs from "node:fs";
import path from "node:path";
import { APP_VERSION } from "./version.js";
import { tcGecerli } from "./tc.js";

const YENI_NUMARA = /^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/;
const PARMAK = /^[a-f0-9]{64}$/;
export const YENI_BASKA_MAKINA = "Bu lisans başka bir bilgisayara bağlı. Yeni bir lisans numarası gerekir.";
export const YENI_TERMINAL_BASKA = "Bu lisansla daha önceden başka bir bilgisayarda terminal kurulumu aktive edilmiştir.";
export const YENI_CEVRIMDISI_GUN = 7;

export function cevrimdisiUyari(kalan) {
  const gun = Math.max(0, Number(kalan) || 0);
  return `${gun} gün içinde internet bağlantınızı yapmanız gerekiyor, aksi takdirde program erişiminiz askıya alınacaktır.`;
}

function tarihGun(deger) {
  const yazi = String(deger || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(yazi)) return yazi;
  const an = Date.parse(yazi);
  if (!Number.isFinite(an)) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(an));
}

function gunAraligi(once, sonra) {
  const a = Date.parse(`${once}T00:00:00Z`);
  const b = Date.parse(`${sonra}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function terminalHakkiOku(kayit) {
  const liste = Array.isArray(kayit?.ozellikler) ? kayit.ozellikler : [];
  const hak = liste.find((oge) => oge && (oge.kod === "terminal" || String(oge.kod || "").startsWith("terminal-")));
  if (!hak) return { sinirsiz: false, adet: 0 };
  if (hak.sinirsiz === true || hak.sinirsiz === "true") return { sinirsiz: true, adet: null };
  return { sinirsiz: false, adet: Number(hak.adet) || 0 };
}

function parmakUygun(deger) {
  const yazi = String(deger || "").trim().toLowerCase();
  return PARMAK.test(yazi) ? yazi : "";
}

export function yeniNumaraMi(deger) {
  return YENI_NUMARA.test(String(deger || "").trim().toUpperCase());
}

export const YENI_LISANS_KOK = "https://veresiye-lisans-yeni.dinleverahatla.workers.dev";

export function yeniLisansAdresi(env = process.env) {
  const ozel = String(env.VERESIYE_YENI_LISANS_URL || "").trim();
  if (ozel === "0") return "";
  return (ozel || YENI_LISANS_KOK).replace(/\/$/, "");
}

export function yeniKayitYolu(klasor) {
  return path.join(klasor, "yeni-kayit.json");
}

export function yeniKayitOku(klasor) {
  try {
    const veri = JSON.parse(fs.readFileSync(yeniKayitYolu(klasor), "utf8"));
    if (!veri || veri.v !== 1 || typeof veri.numara !== "string") return null;
    return veri;
  } catch {
    return null;
  }
}

export function yeniKayitYaz(klasor, kayit) {
  fs.mkdirSync(klasor, { recursive: true });
  const dosya = yeniKayitYolu(klasor);
  const gecici = `${dosya}.${process.pid}.tmp`;
  fs.writeFileSync(gecici, `${JSON.stringify(kayit, null, 2)}\n`, "utf8");
  fs.renameSync(gecici, dosya);
}

export function yeniKayitKarari(kayit, bugun, parmak = "") {
  if (!kayit) return { kullanilabilir: false, neden: "Yeni lisans kaydı yok." };
  if (kayit.baska) return { kullanilabilir: false, neden: YENI_BASKA_MAKINA };
  const kayitli = parmakUygun(kayit.parmak);
  const gelen = parmakUygun(parmak);
  if (kayitli && gelen && kayitli !== gelen) return { kullanilabilir: false, neden: YENI_BASKA_MAKINA };
  if (kayitli && !gelen) return { kullanilabilir: false, neden: "Bu bilgisayarın kimliği okunamadı." };
  if (kayit.durum === "iptal") return { kullanilabilir: false, neden: "Lisans iptal edilmiş." };
  if (kayit.durum === "askida") return { kullanilabilir: false, neden: "Lisans askıya alınmış." };
  if (kayit.durum !== "aktif") return { kullanilabilir: false, neden: "Lisans kullanılamıyor." };
  if (kayit.baslangic && bugun < kayit.baslangic) return { kullanilabilir: false, neden: "Lisans henüz başlamadı." };
  if (kayit.tur !== "suresiz" && kayit.bitis && bugun > kayit.bitis) return { kullanilabilir: false, neden: "Lisans süresi dolmuş." };
  if (kayit.yok) return { kullanilabilir: false, neden: "Bu lisans numarası bulunamadı." };
  const dogrulama = tarihGun(kayit.dogrulama);
  if (dogrulama && bugun && dogrulama > bugun) {
    return { kullanilabilir: false, neden: "Bilgisayar saati lisans kontrolünden geri. Kayıt doğrulanamadı." };
  }
  const gecen = dogrulama && bugun ? gunAraligi(dogrulama, bugun) : null;
  if (gecen != null && gecen >= YENI_CEVRIMDISI_GUN) {
    return { kullanilabilir: false, neden: "İnternet bağlantısı 7 gündür doğrulanamadı. Program erişimi askıya alındı." };
  }
  const uyari = gecen != null && gecen < YENI_CEVRIMDISI_GUN && (kayit.cevrimdisi || gecen > 0)
    ? cevrimdisiUyari(YENI_CEVRIMDISI_GUN - gecen)
    : "";
  return { kullanilabilir: true, neden: "", uyari };
}

async function jsonIste(adres, { method = "GET", govde, fetchImpl, signal } = {}) {
  const getir = fetchImpl || fetch;
  const yanit = await getir(adres, {
    method,
    headers: {
      "user-agent": `Veresiye/${APP_VERSION}`,
      ...(govde ? { "content-type": "application/json" } : {}),
    },
    body: govde ? JSON.stringify(govde) : undefined,
    signal: signal || AbortSignal.timeout(8000),
  });
  let veri = {};
  try {
    veri = await yanit.json();
  } catch {
    veri = {};
  }
  return { durum: yanit.status, veri };
}

export async function yeniLisansGetir(numara, secenek = {}) {
  const kok = yeniLisansAdresi(secenek.env);
  if (!kok) return { hata: "Yeni lisans adresi kapalı." };
  try {
    const sorgu = new URLSearchParams({ numara });
    const iz = parmakUygun(secenek.parmakIzi);
    if (iz) sorgu.set("parmakIzi", iz);
    const { durum, veri } = await jsonIste(`${kok}/v1/lisans/oku?${sorgu}`, secenek);
    if (durum === 409 || veri?.baskaBilgisayar) return { hata: veri?.hata || YENI_BASKA_MAKINA, baska: true };
    if (durum === 404) return { hata: "Bu lisans numarası bulunamadı.", yok: true };
    if (durum !== 200 || !veri || veri.numara !== numara) return { hata: "Yeni lisans okunamadı.", ulasilamadi: true };
    return { kayit: veri };
  } catch {
    return { hata: "Yeni lisans hizmetine ulaşılamadı.", ulasilamadi: true };
  }
}

export async function yeniTerminalBagla(numara, parmakIzi, terminalParmak, ad = "", secenek = {}) {
  const kok = yeniLisansAdresi(secenek.env);
  if (!kok) return { hata: "Yeni lisans adresi kapalı.", ulasilamadi: true };
  try {
    const { durum, veri } = await jsonIste(`${kok}/v1/lisans/terminal`, {
      ...secenek,
      method: "POST",
      govde: { numara, parmakIzi, terminalParmak, ad },
    });
    if (durum === 409) return { hata: veri?.hata || YENI_TERMINAL_BASKA, terminalDolu: true };
    if (durum !== 200) return { hata: veri?.hata || "Terminal kaydı doğrulanamadı.", ulasilamadi: true };
    return { tamam: true, ozellikler: veri?.ozellikler || [] };
  } catch {
    return { hata: "Terminal kaydı doğrulanamadı.", ulasilamadi: true };
  }
}

export async function yeniTcDogrula(numara, tc, secenek = {}) {
  const kok = yeniLisansAdresi(secenek.env);
  if (!kok) return false;
  try {
    const { durum, veri } = await jsonIste(`${kok}/v1/lisans/tc-dogrula`, {
      ...secenek,
      method: "POST",
      govde: { numara, tc },
    });
    return durum === 200 && veri.tamam === true;
  } catch {
    return false;
  }
}

export async function yeniIletisimGonder(numara, tc, iletisim = {}, secenek = {}) {
  const kok = yeniLisansAdresi(secenek.env);
  if (!kok) return false;
  try {
    const { durum } = await jsonIste(`${kok}/v1/lisans/iletisim`, {
      ...secenek,
      method: "POST",
      govde: { numara, tc, eposta: iletisim.eposta || "", telefon: iletisim.telefon || "", adres: iletisim.adres || "" },
    });
    return durum === 200;
  } catch {
    return false;
  }
}

export async function yeniTcDurumu(numara, tc, secenek = {}) {
  const kok = yeniLisansAdresi(secenek.env);
  if (!kok) return null;
  try {
    const { durum, veri } = await jsonIste(`${kok}/v1/lisans/tc-durum`, {
      ...secenek,
      method: "POST",
      govde: { numara, tc },
    });
    if (durum !== 200 || !veri?.tc) return null;
    return veri;
  } catch {
    return null;
  }
}

export async function yeniGirisGetir(numara, secenek = {}) {
  const kok = yeniLisansAdresi(secenek.env);
  if (!kok) return null;
  try {
    const { durum, veri } = await jsonIste(`${kok}/v1/lisans/giris-sifirlama`, {
      ...secenek,
      method: "POST",
      govde: { numara },
    });
    if (durum !== 200 || !veri?.var) return null;
    return veri;
  } catch {
    return null;
  }
}

export async function yeniGirisBirak(numara, secenek = {}) {
  const kok = yeniLisansAdresi(secenek.env);
  if (!kok) return;
  try {
    await jsonIste(`${kok}/v1/lisans/giris-sifirlama-sil`, {
      ...secenek,
      method: "POST",
      govde: { numara },
    });
  } catch { /* sonraki açılışta yeniden bakılır */ }
}

export async function yeniAktivasyonDene(numara, { firma = "", tc = "", klasor, fetchImpl, env, parmakIzi = "" } = {}) {
  const yazi = String(numara || "").trim().toUpperCase();
  const iz = parmakUygun(parmakIzi);
  if (!iz) return { durum: "ret", hata: "Bu bilgisayarın kimliği okunamadı." };
  const gelen = await yeniLisansGetir(yazi, { fetchImpl, env, parmakIzi: iz });
  if (gelen.baska) return { durum: "ret", hata: gelen.hata || YENI_BASKA_MAKINA };
  if (!gelen.kayit) {
    const erisilemedi = Boolean(gelen.hata)
      && gelen.hata !== "Bu lisans numarası bulunamadı."
      && gelen.hata !== "Yeni lisans adresi kapalı.";
    return { durum: "yok", erisilemedi, hata: gelen.hata || "Bu lisans numarası bulunamadı." };
  }
  const uzakFirma = String(gelen.kayit.firma || "").replace(/\s+/g, " ").trim();
  const yerelFirma = String(firma || "").replace(/\s+/g, " ").trim();
  if (!yerelFirma || yerelFirma !== uzakFirma) return { durum: "ret", hata: "Lisans bu firmanın kaydı değil." };
  if (!tcGecerli(tc)) return { durum: "ret", hata: "Önce ana makina TC numarasını kaydedin." };
  if (!(await yeniTcDogrula(yazi, tc, { fetchImpl, env }))) return { durum: "ret", hata: "TC lisans kaydıyla uyuşmuyor." };
  if (gelen.kayit.durum !== "aktif") return { durum: "ret", hata: "Lisans kullanılamıyor." };
  if (!klasor) return { durum: "ret", hata: "Lisans kaydedilemedi." };
  yeniKayitYaz(klasor, {
    v: 1,
    numara: gelen.kayit.numara,
    firma: uzakFirma,
    tur: gelen.kayit.tur,
    baslangic: gelen.kayit.baslangic,
    bitis: gelen.kayit.bitis || "",
    durum: gelen.kayit.durum,
    dogrulama: new Date().toISOString(),
    parmak: iz,
    ozellikler: Array.isArray(gelen.kayit.ozellikler) ? gelen.kayit.ozellikler : [],
  });
  return { durum: "tamam" };
}

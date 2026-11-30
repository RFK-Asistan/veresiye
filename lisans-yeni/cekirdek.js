/** Mühürsüz lisans kaydı. Eski worker.js dosyasına bağlı değildir. */

const ALFABE = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const NUMARA = /^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/;

export function tcYazi(deger) {
  return String(deger || "").replace(/\D/g, "");
}

export function tcGecerli(deger) {
  const tc = tcYazi(deger);
  if (!/^[1-9][0-9]{10}$/.test(tc)) return false;
  const hane = [...tc].map((ch) => Number(ch));
  const tek = hane[0] + hane[2] + hane[4] + hane[6] + hane[8];
  const cift = hane[1] + hane[3] + hane[5] + hane[7];
  const onuncu = (tek * 7 - cift) % 10;
  if (onuncu < 0 || onuncu !== hane[9]) return false;
  const toplam = hane.slice(0, 10).reduce((acc, n) => acc + n, 0);
  return toplam % 10 === hane[10];
}

export function numaraUygun(deger) {
  const yazi = String(deger || "").trim().toUpperCase();
  return NUMARA.test(yazi) ? yazi : "";
}

export function numaraUret(rastgele = Math.random) {
  const hane = () => ALFABE[Math.floor(rastgele() * ALFABE.length)];
  const grup = () => `${hane()}${hane()}${hane()}${hane()}`;
  return `${grup()}-${grup()}-${grup()}-${grup()}`;
}

export function gunGecerli(deger) {
  const yazi = String(deger || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yazi)) return "";
  const [yil, ay, gun] = yazi.split("-").map(Number);
  const tarih = new Date(Date.UTC(yil, ay - 1, gun));
  if (tarih.getUTCFullYear() !== yil || tarih.getUTCMonth() !== ay - 1 || tarih.getUTCDate() !== gun) return "";
  return yazi;
}

const PARMAK = /^[a-f0-9]{64}$/;
export const BASKA_MAKINA = "Bu lisans başka bir bilgisayara bağlı. Yeni bir lisans numarası gerekir.";
export const TERMINAL_BASKA = "Bu lisansla daha önceden başka bir bilgisayarda terminal kurulumu aktive edilmiştir.";

export function parmakUygun(deger) {
  const yazi = String(deger || "").trim().toLowerCase();
  return PARMAK.test(yazi) ? yazi : "";
}

export function makineBagla(kayit, parmak) {
  if (!kayit) return { hata: "Lisans bulunamadı." };
  const iz = parmakUygun(parmak);
  if (!iz) return { kayit };
  const mevcut = parmakUygun(kayit.parmakIzi);
  if (!mevcut) return { kayit: { ...kayit, parmakIzi: iz }, baglandi: true };
  if (mevcut === iz) return { kayit };
  return { hata: BASKA_MAKINA, baska: true };
}

export function ozellikleriAl(ham) {
  if (ham == null || ham === "") return [];
  if (!Array.isArray(ham)) return null;
  const sonuc = [];
  const gorulen = new Set();
  for (const oge of ham) {
    if (!oge || typeof oge !== "object") return null;
    const ad = String(oge.ad || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const kod = String(oge.kod || "").trim().toLowerCase();
    if (!ad || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(kod) || gorulen.has(kod)) return null;
    gorulen.add(kod);
    if (oge.sinirsiz === true) {
      sonuc.push({ kod, ad, sinirsiz: true });
      continue;
    }
    const adet = Number(oge.adet);
    if (!Number.isInteger(adet) || adet < 1 || adet > 100) return null;
    sonuc.push({ kod, ad, adet });
  }
  if (sonuc.length > 30) return null;
  return sonuc;
}

export function terminalHakki(kayit) {
  const liste = Array.isArray(kayit?.ozellikler) ? kayit.ozellikler : [];
  const hak = liste.find((oge) => oge && (oge.kod === "terminal" || String(oge.kod || "").startsWith("terminal-")));
  if (!hak) return { sinirsiz: false, adet: 0 };
  if (hak.sinirsiz === true || hak.sinirsiz === "true") return { sinirsiz: true, adet: null };
  return { sinirsiz: false, adet: Number(hak.adet) || 0 };
}

export function terminalBagla(kayit, terminalParmak, ad = "") {
  if (!kayit) return { hata: "Lisans bulunamadı." };
  const iz = parmakUygun(terminalParmak);
  if (!iz) return { hata: "Terminal bilgisayarının kimliği okunamadı." };
  const hak = terminalHakki(kayit);
  const liste = (Array.isArray(kayit.terminaller) ? kayit.terminaller : [])
    .filter((oge) => parmakUygun(oge?.parmak))
    .map((oge) => ({ parmak: parmakUygun(oge.parmak), ad: String(oge.ad || "").slice(0, 40) }));
  const adTemiz = String(ad || "").replace(/\s+/g, " ").trim().slice(0, 40);
  const ayniAd = (sol, sag) => sol.localeCompare(sag, "tr", { sensitivity: "accent" }) === 0;
  const eskiParmak = liste.find((oge) => oge.parmak === iz) || null;
  const eskiAd = adTemiz ? liste.find((oge) => ayniAd(oge.ad, adTemiz)) || null : null;
  if (eskiParmak && (!adTemiz || ayniAd(eskiParmak.ad, adTemiz))) {
    return { kayit: { ...kayit, terminaller: liste }, ayni: true };
  }
  // Aynı donanımı başka ada taşı veya aynı adın bilgisayarını değiştir; ekstra hak tüketme.
  const sonraki = liste.filter((oge) => oge.parmak !== iz && (!adTemiz || !ayniAd(oge.ad, adTemiz)));
  const bilinen = Boolean(eskiParmak || eskiAd);
  if (!bilinen && !hak.sinirsiz && sonraki.length >= hak.adet) {
    const dolu = hak.adet > 0
      ? `Terminal hakkı doldu (${liste.length}/${hak.adet}). Bu lisansla daha önce başka bilgisayarlar bağlanmış.`
      : "Bu lisansta terminal hakkı yok.";
    return { hata: dolu, terminalDolu: true };
  }
  sonraki.push({ parmak: iz, ad: adTemiz });
  return {
    kayit: { ...kayit, terminaller: sonraki },
    baglandi: true,
    degisti: Boolean(eskiParmak || eskiAd),
  };
}

function programAdi(deger) {
  return String(deger || "").replace(/\s+/g, " ").trim().slice(0, 80);
}

function cihazLimiti(deger) {
  if (deger == null || deger === "") return 1;
  const sayi = Number(deger);
  return Number.isInteger(sayi) && sayi >= 1 && sayi <= 100 ? sayi : 0;
}

function notMetni(deger) {
  return String(deger || "").replace(/\s+/g, " ").trim().slice(0, 300);
}

function gunFarki(baslangic, bitis) {
  const ms = Date.parse(`${bitis}T00:00:00Z`) - Date.parse(`${baslangic}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

export function kayitHazirla(girdi, simdi, numara = "") {
  const firma = String(girdi?.firma || "").replace(/\s+/g, " ").trim();
  const tc = tcYazi(girdi?.tc);
  const tur = girdi?.tur === "suresiz" || girdi?.tur === "sureli" || girdi?.tur === "deneme" ? girdi.tur : "";
  const baslangic = gunGecerli(girdi?.baslangic);
  const bitis = tur === "suresiz" ? "" : gunGecerli(girdi?.bitis);
  const cihaz = cihazLimiti(girdi?.cihazLimiti);
  if (firma.length < 2 || firma.length > 160) return { hata: "Firma adı geçersiz." };
  if (!tcGecerli(tc)) return { hata: "TC kimlik numarası geçersiz." };
  if (!tur) return { hata: "Lisans türü geçersiz." };
  if (!baslangic) return { hata: "Başlangıç tarihi geçersiz." };
  if (tur !== "suresiz" && !bitis) return { hata: "Bitiş tarihi geçersiz." };
  if (tur !== "suresiz" && bitis < baslangic) return { hata: "Bitiş tarihi başlangıçtan önce." };
  if (tur === "deneme" && gunFarki(baslangic, bitis) > 90) return { hata: "Deneme lisansı en fazla 90 gün olabilir." };
  if (!cihaz) return { hata: "Cihaz limiti geçersiz." };
  const ozellikler = ozellikleriAl(girdi?.ozellikler);
  if (ozellikler == null) return { hata: "Özellik hakları geçersiz." };
  const no = numaraUygun(numara) || numaraUygun(girdi?.numara) || numaraUret();
  return {
    kayit: {
      numara: no,
      firma,
      tc,
      oncekiTc: "",
      tur,
      baslangic,
      bitis,
      durum: "aktif",
      guncelleme: simdi,
      eposta: "",
      telefon: "",
      adres: "",
      girisKullanici: "",
      girisTuz: "",
      girisOzet: "",
      program: programAdi(girdi?.program),
      cihazLimiti: cihaz,
      notlar: notMetni(girdi?.notlar),
      parmakIzi: "",
      yetkili: "",
      ozellikler,
      terminaller: [],
    },
  };
}

export function iletisimTemizle(girdi) {
  const yetkili = String(girdi?.yetkili || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const eposta = String(girdi?.eposta || "").trim().slice(0, 160);
  const telefon = String(girdi?.telefon || "").replace(/[^\d+\s()-]/g, "").trim().slice(0, 24);
  const adres = String(girdi?.adres || "").replace(/\s+/g, " ").trim().slice(0, 300);
  return { yetkili, eposta, telefon, adres };
}

export function tcBilir(kayit, tc) {
  const yazi = tcYazi(tc);
  if (!kayit || !tcGecerli(yazi)) return false;
  if (yazi === tcYazi(kayit.tc)) return true;
  return String(kayit.oncekiTc || "").split(",").map((parca) => tcYazi(parca)).includes(yazi);
}

export function herkeseAcik(kayit) {
  if (!kayit) return null;
  return {
    numara: kayit.numara,
    firma: kayit.firma,
    tur: kayit.tur,
    baslangic: kayit.baslangic,
    bitis: kayit.bitis || "",
    durum: kayit.durum,
    guncelleme: kayit.guncelleme,
    ozellikler: Array.isArray(kayit.ozellikler) ? kayit.ozellikler : [],
  };
}

export function tcEslesir(kayit, tc) {
  return Boolean(kayit) && tcGecerli(tc) && tcYazi(tc) === kayit.tc;
}

export function tcDuzelt(kayit, yeniTc, simdi) {
  const tc = tcYazi(yeniTc);
  if (!kayit) return { hata: "Lisans bulunamadı." };
  if (!tcGecerli(tc)) return { hata: "TC kimlik numarası geçersiz." };
  if (tc === kayit.tc) return { kayit };
  const oncekiler = new Set(String(kayit.oncekiTc || "").split(",").filter(Boolean));
  oncekiler.add(kayit.tc);
  return {
    kayit: {
      ...kayit,
      tc,
      oncekiTc: [...oncekiler].join(","),
      guncelleme: simdi,
    },
  };
}

export function bilgiYaz(kayit, girdi, simdi) {
  if (!kayit) return { hata: "Lisans bulunamadı." };
  return { kayit: { ...kayit, ...iletisimTemizle(girdi), guncelleme: simdi } };
}

export function durumYaz(kayit, durum, simdi) {
  if (!kayit) return { hata: "Lisans bulunamadı." };
  if (kayit.durum === "iptal") return { hata: "İptal edilmiş lisansın durumu değişmez." };
  if (durum !== "aktif" && durum !== "askida") return { hata: "Durum geçersiz." };
  return { kayit: { ...kayit, durum, guncelleme: simdi } };
}

export function girisHazirla(kayit, girdi, simdi) {
  if (!kayit) return { hata: "Lisans bulunamadı." };
  if (kayit.durum !== "aktif") return { hata: "Yalnız aktif lisansın girişi sıfırlanır." };
  const kullanici = String(girdi?.kullanici || "").trim();
  const tuz = String(girdi?.tuz || "").trim().toLowerCase();
  const ozet = String(girdi?.ozet || "").trim().toLowerCase();
  if (kullanici.length < 3 || kullanici.length > 40) return { hata: "Kullanıcı adı geçersiz." };
  if (!/^[a-f0-9]{32}$/.test(tuz) || !/^[a-f0-9]{64}$/.test(ozet)) return { hata: "Giriş doğrulaması geçersiz." };
  return { kayit: { ...kayit, girisKullanici: kullanici, girisTuz: tuz, girisOzet: ozet, guncelleme: simdi } };
}

export function girisTemizle(kayit, simdi) {
  if (!kayit) return { hata: "Lisans bulunamadı." };
  return { kayit: { ...kayit, girisKullanici: "", girisTuz: "", girisOzet: "", guncelleme: simdi } };
}

export function programaAcik(kayit) {
  if (!kayit) return null;
  return {
    numara: kayit.numara,
    firma: kayit.firma,
    tc: kayit.tc,
    oncekiTc: kayit.oncekiTc || "",
    tur: kayit.tur,
    baslangic: kayit.baslangic,
    bitis: kayit.bitis || "",
    durum: kayit.durum,
    guncelleme: kayit.guncelleme,
    eposta: kayit.eposta || "",
    telefon: kayit.telefon || "",
    adres: kayit.adres || "",
    yetkili: kayit.yetkili || "",
    girisBekliyor: Boolean(kayit.girisOzet),
    girisKullanici: kayit.girisKullanici || "",
    program: kayit.program || "",
    cihazLimiti: Number(kayit.cihazLimiti) || 1,
    notlar: kayit.notlar || "",
    bagli: Boolean(parmakUygun(kayit.parmakIzi)),
    ozellikler: Array.isArray(kayit.ozellikler) ? kayit.ozellikler : [],
    terminalSayisi: Array.isArray(kayit.terminaller) ? kayit.terminaller.length : 0,
  };
}

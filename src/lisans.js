import { execFileSync, spawn } from "node:child_process";
import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { istanbulToday } from "../public/format.js";
import { ACIK_ANAHTAR, ALGORITMA, PARMAK_IZI } from "./lisans-acik-anahtar.js";
import { isInstalledRoot, programDataRoot, uninstallBackupDir } from "./paths.js";
import { APP_VERSION } from "./version.js";
import { yeniKayitKarari, yeniKayitOku } from "./lisans-yeni.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const YENI_NUMARA = /^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/;
const ESKI_NUMARA = /^LY-\d{4}-\d{6}(?:-[A-HJ-NP-Z2-9]{12})?$/;
const LISANS_NUMARASI = new RegExp(`${YENI_NUMARA.source}|${ESKI_NUMARA.source}`);
const BULUT_NUMARASI = new RegExp(`${YENI_NUMARA.source}|^LY-\\d{4}-\\d{6}-[A-HJ-NP-Z2-9]{12}$`);
const VARSAYILAN_BULUT = "https://veresiye-lisans.dinleverahatla.workers.dev/v1/lisans/oku";
const PROVA_OKU = "https://dogan-yazilim-lisans-prova.dinleverahatla.workers.dev/prova/v1/oku";
const PROVA_ACIK_ANAHTAR = Buffer.from("6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iw=", "base64");
export const KALDIRILDI_MESAJI = "Bu lisans program kaldırıldığı için iptal edildi. Yeniden kurmak için yeni bir lisans numarası almanız gerekir.";

export class LisansKaldirildi extends Error {
  constructor(mesaj = KALDIRILDI_MESAJI) {
    super(mesaj);
    this.name = "LisansKaldirildi";
  }
}

export const BASKA_BILGISAYAR_MESAJI = "Bu lisans başka bir bilgisayara bağlı. Yeni bir lisans numarası gerekir.";

export class LisansBaskaBilgisayar extends Error {
  constructor(mesaj = BASKA_BILGISAYAR_MESAJI) {
    super(mesaj);
    this.name = "LisansBaskaBilgisayar";
  }
}

export function kalanGun(bitis, bugun) {
  if (!TARIH.test(String(bitis || "")) || !TARIH.test(String(bugun || ""))) return null;
  const ms = Date.parse(`${bitis}T00:00:00Z`) - Date.parse(`${bugun}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

export function sayacMetni(tur, bitis, bugun) {
  if (tur === "suresiz") return "Süresiz";
  const kalan = kalanGun(bitis, bugun);
  if (kalan == null || kalan < 0) return "";
  if (kalan === 0) return "Kalan lisans: son gün";
  return `Kalan lisans: ${kalan} gün`;
}

function lisansBugun(secenek) {
  if (secenek.bugun && TARIH.test(secenek.bugun)) return secenek.bugun;
  const env = secenek.env || process.env;
  const zoraki = env.VERESIYE_LISANS_BUGUN;
  if (typeof zoraki === "string" && TARIH.test(zoraki)) return zoraki;
  return "";
}

function gorunenGun(klasor, sistem) {
  if (!TARIH.test(sistem)) return istanbulToday();
  if (!klasor || !fs.existsSync(klasor)) return sistem;
  const dosya = path.join(klasor, "gun.json");
  let kayitli = "";
  try {
    kayitli = JSON.parse(fs.readFileSync(dosya, "utf8")).gun;
  } catch {
    kayitli = "";
  }
  if (!TARIH.test(kayitli)) kayitli = "";
  const gun = kayitli > sistem ? kayitli : sistem;
  if (gun !== kayitli) {
    try {
      fs.writeFileSync(dosya, `${JSON.stringify({ v: 1, gun })}\n`, "utf8");
    } catch {
      return gun;
    }
  }
  return gun;
}

function bagliOku(dosya) {
  if (!fs.existsSync(dosya)) return "";
  try {
    const veri = JSON.parse(fs.readFileSync(dosya, "utf8"));
    const iz = String(veri?.parmak_izi || "");
    return /^[a-f0-9]{64}$/.test(iz) ? iz : "";
  } catch {
    return "";
  }
}

function bagliYaz(dosya, iz) {
  fs.mkdirSync(path.dirname(dosya), { recursive: true });
  const gecici = `${dosya}.${process.pid}.tmp`;
  fs.writeFileSync(gecici, `${JSON.stringify({ v: 1, parmak_izi: iz }, null, 2)}\n`, "utf8");
  fs.renameSync(gecici, dosya);
}

export function lisansDosyalariniTemizle(klasor) {
  if (!klasor || !fs.existsSync(klasor)) return;
  let adlar = [];
  try {
    adlar = fs.readdirSync(klasor);
  } catch {
    return;
  }
  for (const ad of adlar) {
    if (ad === "gun.json" || ad === "basvuru.json") continue;
    if (ad.endsWith(".lic.json") || ad === "cihaz.json" || ad === "bagli.json") {
      try { fs.rmSync(path.join(klasor, ad), { force: true }); } catch { /* dosya açık kaldı */ }
    }
  }
}
const SPKI_ONEK = Buffer.from("302a300506032b6570032100", "hex");
const TURLER = new Set(["deneme", "sureli", "suresiz"]);
const DURUMLAR = new Set(["aktif", "askida", "iptal", "suresi_dolmus"]);
const TARIH = /^\d{4}-\d{2}-\d{2}$/;

let kimlikOnbellek = "";

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

export function canonicalBytes(payload) {
  return Buffer.from(canonicalJson(payload), "utf8");
}

export function parmakIzi(ham) {
  return createHash("sha256").update(ham).digest("hex");
}

export function acikAnahtarNesnesi(ham = ACIK_ANAHTAR) {
  if (!Buffer.isBuffer(ham) || ham.length !== 32) {
    throw new Error("Ed25519 açık anahtarı 32 bayt olmalıdır.");
  }
  return createPublicKey({ key: Buffer.concat([SPKI_ONEK, ham]), format: "der", type: "spki" });
}

function esitMetin(sol, sag) {
  const left = Buffer.from(String(sol));
  const right = Buffer.from(String(sag));
  return left.length === right.length && timingSafeEqual(left, right);
}

function sonuc(gecerli, kullanilabilir, neden, icerik) {
  return { gecerli, kullanilabilir, neden, icerik };
}

function tamSayi(deger) {
  return Number.isInteger(deger);
}

function tarih(deger) {
  if (deger == null) return null;
  if (typeof deger !== "string" || !TARIH.test(deger)) throw new Error("tarih");
  const yil = Number(deger.slice(0, 4));
  const ay = Number(deger.slice(5, 7));
  const gun = Number(deger.slice(8, 10));
  const kontrol = new Date(Date.UTC(yil, ay - 1, gun));
  if (kontrol.getUTCFullYear() !== yil || kontrol.getUTCMonth() !== ay - 1 || kontrol.getUTCDate() !== gun) {
    throw new Error("tarih");
  }
  return deger;
}

function imzayiAc(zarf, acikAnahtar) {
  if (!zarf || typeof zarf !== "object" || Array.isArray(zarf)) return { hata: "Belge biçimi geçersiz." };
  if (zarf.algoritma !== ALGORITMA) return { hata: "İmza algoritması desteklenmiyor." };
  const icerik = zarf.icerik;
  const imza = zarf.imza;
  if (!icerik || typeof icerik !== "object" || Array.isArray(icerik) || typeof imza !== "string") {
    return { hata: "Belge biçimi geçersiz." };
  }
  if (typeof zarf.acik_anahtar_parmak_izi !== "string" || !esitMetin(zarf.acik_anahtar_parmak_izi, parmakIzi(acikAnahtar))) {
    return { hata: "Açık anahtar parmak izi uyuşmuyor." };
  }
  try {
    const bayt = Buffer.from(imza, "base64");
    if (bayt.length !== 64) return { hata: "İmza geçersiz." };
    const gecerli = verify(null, canonicalBytes(icerik), acikAnahtarNesnesi(acikAnahtar), bayt);
    if (!gecerli) return { hata: "İmza geçersiz." };
  } catch {
    return { hata: "İmza geçersiz." };
  }
  return { icerik };
}

function surumKiyas(sol, sag) {
  const parcala = (deger) => String(deger || "0").split(".").map((part) => Number(part) || 0);
  const a = parcala(sol);
  const b = parcala(sag);
  const uzun = Math.max(a.length, b.length);
  for (let i = 0; i < uzun; i += 1) {
    const fark = (a[i] || 0) - (b[i] || 0);
    if (fark) return fark > 0 ? 1 : -1;
  }
  return 0;
}

function kullanim(icerik, bugun, programKodu, programSurumu) {
  let tur;
  let durum;
  let baslangic;
  let bitis;
  try {
    tur = icerik.lisans_turu;
    durum = icerik.durum;
    baslangic = tarih(icerik.baslangic);
    bitis = tarih(icerik.bitis);
    if (
      !TURLER.has(tur)
      || !DURUMLAR.has(durum)
      || baslangic == null
      || typeof icerik.lisans_no !== "string"
      || !icerik.lisans_no.trim()
      || typeof icerik.musteri_adi !== "string"
      || !icerik.musteri_adi.trim()
      || typeof icerik.program_adi !== "string"
      || !icerik.program_adi.trim()
      || typeof icerik.program_kodu !== "string"
      || typeof icerik.program_surumu !== "string"
      || !tamSayi(icerik.sira)
      || !tamSayi(icerik.cihaz_limiti)
      || icerik.cihaz_limiti < 1
    ) {
      return sonuc(true, false, "Belge içeriği geçersiz.", icerik);
    }
    if (tur === "suresiz" && bitis != null) return sonuc(true, false, "Belge içeriği geçersiz.", icerik);
    if (tur !== "suresiz" && bitis == null) return sonuc(true, false, "Belge içeriği geçersiz.", icerik);
  } catch {
    return sonuc(true, false, "Belge içeriği geçersiz.", icerik);
  }
  if (icerik.program_kodu !== programKodu) return sonuc(true, false, "Lisans bu program için değil.", icerik);
  if (surumKiyas(icerik.program_surumu, programSurumu) > 0) return sonuc(true, false, "Lisans bu program sürümü için değil.", icerik);
  if (durum === "iptal") return sonuc(true, false, "Lisans iptal edilmiş.", icerik);
  if (durum === "askida") return sonuc(true, false, "Lisans askıya alınmış.", icerik);
  if (durum === "suresi_dolmus") return sonuc(true, false, "Lisans süresi dolmuş.", icerik);
  if (bugun < baslangic) return sonuc(true, false, "Lisans henüz başlamadı.", icerik);
  if (bitis != null && bugun > bitis) return sonuc(true, false, "Lisans süresi dolmuş.", icerik);
  return sonuc(true, true, "Lisans geçerli.", icerik);
}

function dogrulamaAnahtari(zarf, secenek) {
  if (secenek.acikAnahtar) return secenek.acikAnahtar;
  const iz = zarf && typeof zarf.acik_anahtar_parmak_izi === "string" ? zarf.acik_anahtar_parmak_izi : "";
  if (iz && esitMetin(iz, parmakIzi(PROVA_ACIK_ANAHTAR))) return PROVA_ACIK_ANAHTAR;
  return ACIK_ANAHTAR;
}

export function belgeDogrula(zarf, secenek = {}) {
  const anahtar = dogrulamaAnahtari(zarf, secenek);
  const bugun = lisansBugun(secenek) || istanbulToday();
  const acilan = imzayiAc(zarf, anahtar);
  if (acilan.hata) return sonuc(false, false, acilan.hata, null);
  if (acilan.icerik.tur === "durum_listesi") return sonuc(true, false, "Bu bir lisans belgesi değil.", acilan.icerik);
  if (acilan.icerik.v !== 1) return sonuc(true, false, "Belge sürümü desteklenmiyor.", acilan.icerik);
  return kullanim(
    acilan.icerik,
    bugun,
    secenek.programKodu || "veresiye",
    secenek.programSurumu || APP_VERSION,
  );
}

function listeDogrula(zarf, acikAnahtar) {
  const acilan = imzayiAc(zarf, acikAnahtar);
  if (acilan.hata) return { hata: acilan.hata };
  const icerik = acilan.icerik;
  const kayitlar = icerik.kayitlar;
  if (icerik.v !== 1 || icerik.tur !== "durum_listesi" || !Array.isArray(kayitlar) || icerik.kayit_sayisi !== kayitlar.length) {
    return { hata: "Durum listesi geçersiz." };
  }
  const gorulen = new Set();
  for (const kayit of kayitlar) {
    if (!kayit || typeof kayit !== "object" || Array.isArray(kayit)) return { hata: "Durum listesi geçersiz." };
    const no = kayit.lisans_no;
    if (
      typeof no !== "string"
      || !no
      || gorulen.has(no)
      || !tamSayi(kayit.sira)
      || !DURUMLAR.has(kayit.durum)
      || (kayit.bitis != null && typeof kayit.bitis !== "string")
    ) {
      return { hata: "Durum listesi geçersiz." };
    }
    gorulen.add(no);
  }
  return { icerik };
}

export function belgeVeListeDogrula(belge, liste, secenek = {}) {
  const anahtar = dogrulamaAnahtari(belge, secenek);
  const listeSonuc = listeDogrula(liste, anahtar);
  if (listeSonuc.hata) return sonuc(false, false, listeSonuc.hata, null);
  const belgeSonuc = belgeDogrula(belge, secenek);
  if (!belgeSonuc.gecerli || !belgeSonuc.icerik) return belgeSonuc;
  const kayit = listeSonuc.icerik.kayitlar.find((item) => item.lisans_no === belgeSonuc.icerik.lisans_no);
  if (!kayit) return sonuc(true, false, "Lisans durum listesinde yok.", belgeSonuc.icerik);
  if (kayit.sira !== belgeSonuc.icerik.sira || kayit.durum !== belgeSonuc.icerik.durum || kayit.bitis !== belgeSonuc.icerik.bitis) {
    return sonuc(true, false, "Bu belge güncel değil.", belgeSonuc.icerik);
  }
  return belgeSonuc;
}

export function istanbulTarihi(an = new Date()) {
  return istanbulToday(an);
}

export function lisansKlasoru({ root = ROOT, env = process.env } = {}) {
  if (env.VERESIYE_LISANS_DIR) return path.resolve(env.VERESIYE_LISANS_DIR);
  if (isInstalledRoot(root, env)) return path.join(programDataRoot(env), "lisans");
  return path.join(root, "lisans");
}

export function lisansZorunlu({ root = ROOT, env = process.env } = {}) {
  if (isInstalledRoot(root, env)) return true;
  return env.VERESIYE_LISANS_ZORUNLU === "1";
}

export function makineKimligi() {
  if (process.platform !== "win32") return null;
  try {
    const cikti = execFileSync("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 5000,
    });
    const eslesen = /MachineGuid\s+REG_\w+\s+(\S+)/i.exec(cikti);
    return eslesen ? eslesen[1].trim() : null;
  } catch {
    return null;
  }
}

export function buBilgisayarParmakIzi() {
  if (kimlikOnbellek) return kimlikOnbellek;
  const kimlik = makineKimligi();
  if (!kimlik) return null;
  kimlikOnbellek = createHash("sha256").update(kimlik.trim().toLowerCase(), "utf8").digest("hex");
  return kimlikOnbellek;
}

function belgeDosyasi(klasor) {
  let adlar;
  try {
    adlar = fs.readdirSync(klasor);
  } catch {
    return null;
  }
  const aday = adlar.filter((ad) => ad.endsWith(".lic.json") && ad !== "durum-listesi.lic.json");
  if (aday.includes("belge.lic.json")) return path.join(klasor, "belge.lic.json");
  if (!aday.length) return null;
  aday.sort((sol, sag) => fs.statSync(path.join(klasor, sag)).mtimeMs - fs.statSync(path.join(klasor, sol)).mtimeMs);
  return path.join(klasor, aday[0]);
}

function cihazOku(dosya) {
  if (!fs.existsSync(dosya)) return [];
  const veri = JSON.parse(fs.readFileSync(dosya, "utf8"));
  if (!veri || veri.v !== 1 || !Array.isArray(veri.parmak_izleri)) throw new Error("Cihaz kaydı okunamadı.");
  if (!veri.parmak_izleri.every((iz) => typeof iz === "string" && iz)) throw new Error("Cihaz kaydı okunamadı.");
  return veri.parmak_izleri;
}

function cihazYaz(dosya, izler) {
  fs.mkdirSync(path.dirname(dosya), { recursive: true });
  const gecici = `${dosya}.${process.pid}.tmp`;
  fs.writeFileSync(gecici, `${JSON.stringify({ v: 1, parmak_izleri: izler }, null, 2)}\n`, "utf8");
  fs.renameSync(gecici, dosya);
}

export function cihazHakki(limit, kayitli, yeni, { yaz = false, dosya = "" } = {}) {
  if (!tamSayi(limit) || limit < 1) return { tamam: false, neden: "Cihaz limiti geçersiz.", izler: [] };
  const izler = Array.isArray(kayitli) ? kayitli.filter((iz) => typeof iz === "string" && iz) : [];
  if (typeof yeni !== "string" || !yeni.trim()) {
    return { tamam: false, neden: "Bu bilgisayarın kimliği okunamadı. Yeni hasta ve yeni veresiye kaydı kapalı.", izler };
  }
  if (izler.includes(yeni)) return { tamam: true, neden: "", yeniKayit: false, izler };
  if (new Set(izler).size >= limit) {
    return { tamam: false, neden: "Cihaz limiti doldu. Yeni hasta ve yeni veresiye kaydı kapalı.", izler };
  }
  const guncel = [...izler, yeni];
  if (yaz && dosya) cihazYaz(dosya, guncel);
  return { tamam: true, neden: "", yeniKayit: true, izler: guncel };
}

function gecerliMetin(ozet) {
  const bitis = ozet.bitis ? ` Bitiş ${ozet.bitis.split("-").reverse().join(".")}.` : " Süresiz.";
  const musteri = ozet.musteri ? ` ${ozet.musteri}.` : "";
  const sayac = ozet.sayac ? ` ${ozet.sayac}.` : "";
  return `Lisans geçerli.${musteri}${bitis}${sayac}`;
}

function uyariMetni(neden, zorunlu) {
  if (!zorunlu || neden.includes("kapalı")) return neden;
  return `${neden} Yeni hasta ve yeni veresiye kaydı kapalı.`;
}

function durumKodu(neden) {
  if (neden.includes("iptal")) return "iptal";
  if (neden.includes("askıya")) return "askida";
  if (neden.includes("süresi dolmuş") || neden.includes("başlamadı")) return neden.includes("başlamadı") ? "baslamadi" : "suresi_dolmus";
  if (neden.includes("Cihaz") || neden.includes("bağlı") || neden.includes("kimliği")) return neden.includes("Cihaz") ? "cihaz" : "baska";
  return "gecersiz";
}

function bosOzet(zorunlu, klasor) {
  return {
    zorunlu,
    klasor,
    belgeVar: false,
    kullanilabilir: false,
    yazilabilir: !zorunlu,
    uyari: zorunlu ? "Lisans dosyası yok. Yeni hasta ve yeni veresiye kaydı kapalı." : "",
    durum: "yok",
    lisansNo: "",
    musteri: "",
    tur: "",
    baslangic: "",
    bitis: "",
    kalanGun: null,
    sayac: "",
  };
}

function uygula(taban, durum, neden) {
  return {
    ...taban,
    musteri: "",
    kalanGun: null,
    sayac: "",
    kullanilabilir: false,
    yazilabilir: !taban.zorunlu,
    durum,
    uyari: uyariMetni(neden, taban.zorunlu),
  };
}

export function lisansOzeti(secenek = {}) {
  const env = secenek.env || process.env;
  const root = secenek.root || ROOT;
  const zorunlu = lisansZorunlu({ root, env });
  const klasor = lisansKlasoru({ root, env });
  const taban = bosOzet(zorunlu, klasor);
  try {
    const sabitOn = lisansBugun(secenek);
    const gun = sabitOn || gorunenGun(klasor, istanbulToday());
    const yeni = yeniKayitOku(klasor);
    if (yeni) {
      const karar = yeniKayitKarari(yeni, gun, buBilgisayarParmakIzi() || "");
      const bitis = typeof yeni.bitis === "string" ? yeni.bitis : "";
      return {
        ...taban,
        belgeVar: true,
        sistem: "yeni",
        kullanilabilir: karar.kullanilabilir,
        yazilabilir: karar.kullanilabilir || !zorunlu,
        durum: karar.kullanilabilir ? "gecerli" : durumKodu(karar.neden),
        uyari: karar.uyari || (karar.kullanilabilir ? "" : karar.neden),
        ozellikler: Array.isArray(yeni.ozellikler) ? yeni.ozellikler : [],
        lisansNo: yeni.numara,
        musteri: typeof yeni.firma === "string" ? yeni.firma : "",
        tur: yeni.tur === "suresiz" ? "suresiz" : "sureli",
        baslangic: typeof yeni.baslangic === "string" ? yeni.baslangic : "",
        bitis,
        kalanGun: yeni.tur === "suresiz" ? null : kalanGun(bitis, gun),
        sayac: sayacMetni(yeni.tur === "suresiz" ? "suresiz" : "sureli", bitis, gun),
      };
    }
    const yol = belgeDosyasi(klasor);
    if (!yol) return taban;
    taban.belgeVar = true;
    let zarf;
    try {
      zarf = JSON.parse(fs.readFileSync(yol, "utf8"));
    } catch {
      return uygula(taban, "gecersiz", "Lisans dosyası okunamadı.");
    }
    const sabitGun = lisansBugun(secenek);
    const bugun = sabitGun || gorunenGun(klasor, istanbulToday());
    const dogrulama = { ...secenek, bugun };
    let belge = belgeDogrula(zarf, dogrulama);
    const listeYol = path.join(klasor, "durum-listesi.lic.json");
    if (fs.existsSync(listeYol)) {
      try {
        belge = belgeVeListeDogrula(zarf, JSON.parse(fs.readFileSync(listeYol, "utf8")), dogrulama);
      } catch {
        belge = sonuc(false, false, "Durum listesi okunamadı.", belge.icerik);
      }
    }
    const icerik = belge.icerik || {};
    taban.lisansNo = typeof icerik.lisans_no === "string" ? icerik.lisans_no : "";
    taban.musteri = typeof icerik.musteri_adi === "string" ? icerik.musteri_adi : "";
    taban.tur = icerik.lisans_turu === "suresiz" || icerik.lisans_turu === "sureli" ? icerik.lisans_turu : "";
    taban.baslangic = typeof icerik.baslangic === "string" ? icerik.baslangic : "";
    taban.bitis = typeof icerik.bitis === "string" ? icerik.bitis : "";
    if (!belge.kullanilabilir) return uygula(taban, durumKodu(belge.neden), belge.neden);
    const parmak = Object.hasOwn(secenek, "parmakIzi") ? secenek.parmakIzi : buBilgisayarParmakIzi();
    if (zorunlu) {
      const bagliDosya = path.join(klasor, "bagli.json");
      const bagli = bagliOku(bagliDosya);
      if (bagli && bagli !== parmak) {
        return uygula(taban, "baska", BASKA_BILGISAYAR_MESAJI);
      }
      const cihazDosya = path.join(klasor, "cihaz.json");
      let kayitli;
      try {
        kayitli = cihazOku(cihazDosya);
      } catch {
        return uygula(taban, "cihaz", "Cihaz kaydı okunamadı.");
      }
      const hak = cihazHakki(icerik.cihaz_limiti, kayitli, parmak, {
        yaz: Boolean(secenek.kaydet),
        dosya: cihazDosya,
      });
      if (!hak.tamam) return uygula(taban, "cihaz", hak.neden);
      if (!bagli) {
        if (!secenek.kaydet || typeof parmak !== "string" || !parmak) {
          return uygula(taban, "bag", "Lisans bu bilgisayarda doğrulanamadı. Numarayı yeniden girin.");
        }
        bagliYaz(bagliDosya, parmak);
      }
    }
    taban.kalanGun = icerik.lisans_turu === "suresiz" ? null : kalanGun(taban.bitis, dogrulama.bugun);
    taban.sayac = sayacMetni(icerik.lisans_turu, taban.bitis, dogrulama.bugun);
    return {
      ...taban,
      kullanilabilir: true,
      yazilabilir: true,
      durum: "gecerli",
      uyari: gecerliMetin(taban),
    };
  } catch {
    return uygula(taban, "gecersiz", "Lisans doğrulanamadı.");
  }
}

function belgeYaz(dosya, zarf) {
  fs.mkdirSync(path.dirname(dosya), { recursive: true });
  const gecici = `${dosya}.${process.pid}.tmp`;
  fs.writeFileSync(gecici, `${JSON.stringify(zarf, null, 2)}\n`, "utf8");
  fs.renameSync(gecici, dosya);
}

function zarfGecerliMi(zarf) {
  return Boolean(zarf && typeof zarf === "object" && !Array.isArray(zarf) && zarf.icerik && zarf.imza);
}

function zarfDosyadan(dosya, numara) {
  try {
    const zarf = JSON.parse(fs.readFileSync(dosya, "utf8"));
    if (zarfGecerliMi(zarf) && zarf.icerik.lisans_no === numara) return zarf;
  } catch { /* bu dosya lisans belgesi değil */ }
  return null;
}

function zarfVeritabanindan(dosya, numara) {
  let db;
  try {
    db = new DatabaseSync(dosya, { readOnly: true });
    const satir = db.prepare(`
      SELECT d.envelope_json AS zarf
      FROM licenses l
      JOIN license_documents d ON d.license_id = l.id AND d.seq = l.doc_seq
      WHERE l.license_number = ?
    `).get(numara);
    if (!satir?.zarf) return null;
    const zarf = JSON.parse(satir.zarf);
    return zarfGecerliMi(zarf) ? zarf : null;
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* salt okunur kaynak kapandı */ }
  }
}

function lisansKaynaklari(secenek = {}) {
  const env = secenek.env || process.env;
  const liste = [];
  if (secenek.kaynak) liste.push(secenek.kaynak);
  if (env.VERESIYE_LISANS_KAYNAK) liste.push(env.VERESIYE_LISANS_KAYNAK);
  return [...new Set(liste.filter(Boolean))];
}

export function bulutAdresi(env = process.env) {
  if (env.VERESIYE_LISANS_URL === "0") return "";
  return env.VERESIYE_LISANS_URL || VARSAYILAN_BULUT;
}

export function lisansOkumaAdresi(env = process.env) {
  // Üretim okuma adresi ile başvuru/kaldırma aynı bulut noktasını kullanır.
  // Prova yalnız açık prova düğmesi / VERESIYE_PROVA_KOK ile seçilir.
  return bulutAdresi(env);
}

function provaOkumaAdresiMi(adres) {
  try {
    const url = new URL(adres);
    return url.hostname === "dogan-yazilim-lisans-prova.dinleverahatla.workers.dev"
      && url.pathname.endsWith("/prova/v1/oku");
  } catch {
    return false;
  }
}

function okumaSecenek(adres, secenek) {
  if (!provaOkumaAdresiMi(adres) || secenek.acikAnahtar) return secenek;
  return { ...secenek, acikAnahtar: PROVA_ACIK_ANAHTAR };
}

function zarfiAyikla(veri) {
  if (veri && typeof veri === "object" && !Array.isArray(veri) && veri.zarf && typeof veri.zarf === "object") return veri.zarf;
  return veri;
}

function sifirlamaAdresi(env, yol) {
  const oku = bulutAdresi(env);
  if (!oku || !oku.endsWith("/v1/lisans/oku")) return "";
  return `${oku.slice(0, -"/oku".length)}/${yol}`;
}

export async function girisSifirlamasiniGetir(numara, secenek = {}) {
  const yazi = String(numara || "").trim();
  if (!BULUT_NUMARASI.test(yazi)) return null;
  const env = secenek.env || process.env;
  const adres = secenek.adres ?? sifirlamaAdresi(env, "giris-sifirlama");
  if (!adres) return null;
  const parmak = Object.hasOwn(secenek, "parmakIzi") ? secenek.parmakIzi : buBilgisayarParmakIzi();
  const kontrol = new AbortController();
  const zaman = setTimeout(() => kontrol.abort(), secenek.zamanAsimiMs || 2500);
  try {
    const yanit = await lisansIstegi(adres, JSON.stringify({ numara: yazi, parmakIzi: parmak || "" }), secenek, kontrol.signal);
    if (!yanit.ok) return null;
    const veri = await yanit.json();
    if (!veri?.var) return null;
    return veri;
  } catch {
    return null;
  } finally {
    clearTimeout(zaman);
  }
}

export async function girisSifirlamasiniBirak(numara, secenek = {}) {
  const yazi = String(numara || "").trim();
  const env = secenek.env || process.env;
  const adres = secenek.adres ?? sifirlamaAdresi(env, "giris-sifirlama-sil");
  if (!adres || !BULUT_NUMARASI.test(yazi)) return;
  const parmak = Object.hasOwn(secenek, "parmakIzi") ? secenek.parmakIzi : buBilgisayarParmakIzi();
  const kontrol = new AbortController();
  const zaman = setTimeout(() => kontrol.abort(), secenek.zamanAsimiMs || 2500);
  try {
    await lisansIstegi(adres, JSON.stringify({ numara: yazi, parmakIzi: parmak || "" }), secenek, kontrol.signal);
  } catch { /* talimat yerelde uygulandi, sonraki acilista yeniden bakilir */ }
  finally { clearTimeout(zaman); }
}

const BULUT_BEKLEME_MS = 12000;

function bulutBekleme(secenek) {
  const deger = Number(secenek.zamanAsimiMs);
  return Number.isFinite(deger) && deger > 0 ? deger : 2500;
}

function baglantiHatasi(error) {
  const kod = error?.cause?.code || error?.code || "";
  if (error?.name === "AbortError" || kod === "ABORT_ERR") {
    return "Lisans sunucusu yanıt vermeden süre doldu. Bağlantı gelince yeniden deneyin.";
  }
  if (kod) {
    const ayrinti = String(error?.message || "").replace(/\s+/g, " ").trim();
    const ek = ayrinti && ayrinti.length < 120 && !kod.includes(ayrinti) ? `: ${ayrinti}` : "";
    return `Lisans sunucusuna ulaşılamadı (${kod}${ek}). Bağlantı gelince yeniden deneyin.`;
  }
  return "Lisans sunucusuna ulaşılamadı. Bağlantı gelince yeniden deneyin.";
}

function yanitNesnesi(durum, metin) {
  let jsonMu = false;
  try {
    if (metin) {
      JSON.parse(metin);
      jsonMu = true;
    }
  } catch {
    jsonMu = false;
  }
  return {
    status: durum,
    ok: durum >= 200 && durum < 300,
    metin,
    headers: {
      get(ad) {
        return String(ad).toLowerCase() === "content-type" && jsonMu ? "application/json" : null;
      },
    },
    async json() {
      return metin ? JSON.parse(metin) : {};
    },
  };
}

function curlProgrami() {
  if (process.platform !== "win32") return "";
  const kok = process.env.SystemRoot || "C:\\Windows";
  const adaylar = process.arch === "ia32"
    ? [path.join(kok, "Sysnative", "curl.exe"), path.join(kok, "System32", "curl.exe")]
    : [path.join(kok, "System32", "curl.exe")];
  return adaylar.find((aday) => {
    try { return fs.existsSync(aday); } catch { return false; }
  }) || "";
}

const CURL_ISARET = "__VERESIYE_DURUM_";

function curlMetniniAyir(metin) {
  const yer = metin.lastIndexOf(`\n${CURL_ISARET}`);
  if (yer < 0) return null;
  const kuyruk = metin.slice(yer + 1 + CURL_ISARET.length);
  const eslesen = /^(\d{3})__$/.exec(kuyruk);
  if (!eslesen) return null;
  return { durum: Number(eslesen[1]), govde: metin.slice(0, yer) };
}

function bulutPostCurl(adres, govde, sinyal, beklemeMs, kip, yontem = "POST") {
  const curl = curlProgrami();
  if (!curl) return Promise.reject(Object.assign(new Error("curl yok"), { code: "CURL_YOK" }));
  const saniye = Math.max(1, Math.ceil(beklemeMs / 1000));
  const arg = [
    "-sS",
      "--ssl-no-revoke",
      "--max-time", String(saniye),
      "-H", "content-type: application/json",
      "-H", `user-agent: Veresiye/${APP_VERSION}`,
      "-H", "accept: application/json",
      "-w", `\n${CURL_ISARET}%{http_code}__`,
    ];
    if (yontem !== "GET") arg.push("-X", "POST", "--data-binary", "@-", adres);
    else arg.push(adres);
    if (kip === "v6") arg.unshift("-6");
    if (kip === "v4") arg.unshift("-4");
    if (kip === "v4" || String(adres).startsWith("http:")) arg.unshift("--http1.1");
    return new Promise((resolve, reject) => {
    if (sinyal?.aborted) {
      reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
      return;
    }
    const cocuk = spawn(curl, arg, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    let bitti = false;
    const bitir = (hata, deger) => {
      if (bitti) return;
      bitti = true;
      sinyal?.removeEventListener("abort", iptal);
      if (hata) reject(hata);
      else resolve(deger);
    };
    const iptal = () => {
      cocuk.kill();
      bitir(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
    };
    sinyal?.addEventListener("abort", iptal, { once: true });
    cocuk.stdout.on("data", (parca) => stdout.push(parca));
    cocuk.stderr.on("data", (parca) => stderr.push(parca));
    cocuk.on("error", (hata) => bitir(hata));
    cocuk.on("close", (kod) => {
      const metin = Buffer.concat(stdout).toString("utf8");
      const hataMetni = Buffer.concat(stderr).toString("utf8").replace(/^curl:\s*\(\d+\)\s*/i, "").split(/\r?\n/)[0].trim();
      const ayrilan = curlMetniniAyir(metin);
      if (ayrilan && (kod === 0 || ayrilan.durum >= 100)) {
        bitir(null, yanitNesnesi(ayrilan.durum, ayrilan.govde));
        return;
      }
      if (kod === 28) {
        bitir(Object.assign(new Error(hataMetni || "The operation was aborted"), { name: "AbortError", code: "ABORT_ERR" }));
        return;
      }
      bitir(Object.assign(new Error(hataMetni || `curl ${kod}`), { code: `CURL ${kod ?? "yok"}` }));
    });
    cocuk.stdin.on("error", () => {});
    if (yontem === "GET") cocuk.stdin.end();
    else cocuk.stdin.end(govde);
  });
}

function bulutPostNode(adres, govde, sinyal) {
  const hedef = new URL(adres);
  const istemci = hedef.protocol === "http:" ? http : https;
  return new Promise((resolve, reject) => {
    const istek = istemci.request({
      protocol: hedef.protocol,
      hostname: hedef.hostname,
      port: hedef.port || (hedef.protocol === "http:" ? 80 : 443),
      path: `${hedef.pathname}${hedef.search}`,
      method: "POST",
      family: 4,
      servername: hedef.hostname,
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(govde),
        "user-agent": `Veresiye/${APP_VERSION}`,
        accept: "application/json",
      },
    }, (yanit) => {
      const parcalar = [];
      yanit.on("data", (parca) => parcalar.push(parca));
      yanit.on("error", reject);
      yanit.on("end", () => {
        resolve(yanitNesnesi(yanit.statusCode || 0, Buffer.concat(parcalar).toString("utf8")));
      });
    });
    const iptal = () => istek.destroy(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
    if (sinyal?.aborted) iptal();
    else sinyal?.addEventListener("abort", iptal, { once: true });
    istek.on("error", reject);
    istek.end(govde);
  });
}

function bulutGetNode(adres, sinyal, aile) {
  const hedef = new URL(adres);
  const istemci = hedef.protocol === "http:" ? http : https;
  return new Promise((resolve, reject) => {
    const istek = istemci.request({
      protocol: hedef.protocol,
      hostname: hedef.hostname,
      port: hedef.port || (hedef.protocol === "http:" ? 80 : 443),
      path: `${hedef.pathname}${hedef.search}`,
      method: "GET",
      family: aile,
      servername: hedef.hostname,
      headers: {
        accept: "application/json",
        "user-agent": `Veresiye/${APP_VERSION}`,
      },
    }, (yanit) => {
      const parcalar = [];
      yanit.on("data", (parca) => parcalar.push(parca));
      yanit.on("error", reject);
      yanit.on("end", () => {
        resolve(yanitNesnesi(yanit.statusCode || 0, Buffer.concat(parcalar).toString("utf8")));
      });
    });
    const iptal = () => istek.destroy(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
    if (sinyal?.aborted) iptal();
    else sinyal?.addEventListener("abort", iptal, { once: true });
    istek.on("error", reject);
    istek.end();
  });
}

function tarayiciProgrami() {
  if (process.platform !== "win32") return "";
  const tek = process.env.ProgramFiles || "";
  const cift = process.env["ProgramFiles(x86)"] || "";
  const adaylar = [
    path.join(tek, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(cift, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(tek, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(cift, "Google", "Chrome", "Application", "chrome.exe"),
  ];
  return adaylar.find((aday) => {
    try { return Boolean(aday) && fs.existsSync(aday); } catch { return false; }
  }) || "";
}

function jsonAyikla(metin) {
  const yazi = String(metin || "");
  const bas = yazi.indexOf("{");
  const son = yazi.lastIndexOf("}");
  if (bas < 0 || son <= bas) return "";
  const parca = yazi.slice(bas, son + 1);
  JSON.parse(parca);
  return parca;
}

function durumTahmin(metin) {
  const veri = JSON.parse(metin);
  const hata = String(veri?.hata || "");
  if (hata.includes("başka")) return 409;
  if (hata.includes("kaldırıl")) return 410;
  if (hata.includes("Çok fazla")) return 429;
  if (hata) return 404;
  return 200;
}

function resmiLisansAdresi(adres) {
  try {
    return new URL(adres).hostname === "veresiye-lisans.dinleverahatla.workers.dev";
  } catch {
    return false;
  }
}

function dosyaAdresi(yol) {
  return `file:///${encodeURI(yol.replace(/\\/g, "/")).replace(/#/g, "%23")}`;
}

function bulutPostTarayici(adres, govde, sinyal, beklemeMs) {
  const program = tarayiciProgrami();
  if (!program || !resmiLisansAdresi(adres)) {
    return Promise.reject(Object.assign(new Error("tarayıcı yok"), { code: "TARAYICI_YOK" }));
  }
  const kok = path.join(process.env.TEMP || process.env.TMP || ".", `veresiye-lisans-${process.pid}-${Date.now()}`);
  const profil = path.join(kok, "profil");
  fs.mkdirSync(profil, { recursive: true });
  const sayfa = path.join(kok, "lisans.html");
  const html = `<!doctype html><meta charset="utf-8"><pre id="sonuc">bekliyor</pre><script>
fetch(${JSON.stringify(adres)},{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(govde)}})
.then(async (yanit)=>{const metin=await yanit.text();document.getElementById("sonuc").textContent=JSON.stringify({durum:yanit.status,metin});})
.catch((hata)=>{document.getElementById("sonuc").textContent=JSON.stringify({hata:String(hata&&hata.message||hata)});});
</script>`;
  fs.writeFileSync(sayfa, html, "utf8");
  const butce = Math.max(4000, beklemeMs);
  return new Promise((resolve, reject) => {
    const cocuk = spawn(program, [
      "--headless=new",
      "--disable-gpu",
      "--disable-web-security",
      "--no-first-run",
      "--disable-extensions",
      `--user-data-dir=${profil}`,
      `--virtual-time-budget=${butce}`,
      "--dump-dom",
      dosyaAdresi(sayfa),
    ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    let bitti = false;
    const temizle = () => { try { fs.rmSync(kok, { recursive: true, force: true }); } catch { /* dosya durur */ } };
    const bitir = (hata, deger) => {
      if (bitti) return;
      bitti = true;
      sinyal?.removeEventListener("abort", iptal);
      temizle();
      if (hata) reject(hata);
      else resolve(deger);
    };
    const iptal = () => {
      cocuk.kill();
      bitir(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
    };
    if (sinyal?.aborted) iptal();
    else sinyal?.addEventListener("abort", iptal, { once: true });
    cocuk.stdout.on("data", (parca) => stdout.push(parca));
    cocuk.on("error", (hata) => bitir(hata));
    cocuk.on("close", () => {
      try {
        const ham = Buffer.concat(stdout).toString("utf8")
          .replace(/&quot;/g, "\"")
          .replace(/&#39;/g, "'")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&amp;/g, "&");
        const sonucMetni = ham.match(/id="sonuc">([\s\S]*?)<\/pre>/);
        const json = (sonucMetni?.[1] || "").trim();
        const veri = JSON.parse(json);
        if (veri.hata && veri.durum == null) {
          bitir(Object.assign(new Error(String(veri.hata)), { code: "TARAYICI" }));
          return;
        }
        bitir(null, yanitNesnesi(Number(veri.durum) || 0, String(veri.metin || "")));
      } catch {
        bitir(Object.assign(new Error("Tarayıcı lisans sayfasını açamadı."), { code: "TARAYICI" }));
      }
    });
  });
}

function kisaBekle(ms, sinyal) {
  return new Promise((resolve, reject) => {
    const zaman = setTimeout(() => {
      sinyal?.removeEventListener("abort", iptal);
      resolve();
    }, ms);
    const iptal = () => {
      clearTimeout(zaman);
      reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
    };
    if (sinyal?.aborted) iptal();
    else sinyal?.addEventListener("abort", iptal, { once: true });
  });
}

async function hataAyiklamaKapisi(profil, sinyal) {
  const dosya = path.join(profil, "DevToolsActivePort");
  const son = Date.now() + 8000;
  while (Date.now() < son) {
    if (sinyal?.aborted) throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    try {
      const satir = fs.readFileSync(dosya, "utf8").split(/\r?\n/);
      const kapi = Number(satir[0]);
      if (kapi > 0) return kapi;
    } catch { /* kapı henüz yazılmadı */ }
    await kisaBekle(150, sinyal);
  }
  throw Object.assign(new Error("Tarayıcı lisans sayfasını açamadı."), { code: "TARAYICI" });
}

export async function bulutGetGorunur(adres, sinyal, beklemeMs) {
  const program = tarayiciProgrami();
  if (!program || !resmiLisansAdresi(adres)) {
    return Promise.reject(Object.assign(new Error("tarayıcı yok"), { code: "TARAYICI_YOK" }));
  }
  const kok = path.join(process.env.TEMP || process.env.TMP || ".", `veresiye-lisans-${process.pid}-${Date.now()}`);
  fs.mkdirSync(kok, { recursive: true });
  const cocuk = spawn(program, [
    "--remote-debugging-port=0",
    `--user-data-dir=${kok}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "about:blank",
  ], { windowsHide: true, stdio: "ignore" });
  let soket;
  const oldur = () => {
    try { soket?.close(); } catch { /* soket kapanır */ }
    try {
      spawn("taskkill", ["/PID", String(cocuk.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } catch { /* süreç kapanır */ }
    setTimeout(() => {
      try { fs.rmSync(kok, { recursive: true, force: true }); } catch { /* profil durur */ }
    }, 400);
  };
  return (async () => {
    try {
      const kapi = await hataAyiklamaKapisi(kok, sinyal);
      let bilgi;
      for (let deneme = 0; deneme < 20; deneme += 1) {
        try {
          bilgi = await fetch(`http://127.0.0.1:${kapi}/json/version`).then((yanit) => yanit.json());
          if (bilgi?.webSocketDebuggerUrl) break;
        } catch { /* kapı hazırlanıyor */ }
        await kisaBekle(150, sinyal);
      }
      if (!bilgi?.webSocketDebuggerUrl) {
        throw Object.assign(new Error("Tarayıcı lisans sayfasını açamadı."), { code: "TARAYICI" });
      }
      soket = new WebSocket(bilgi.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        const acildi = () => resolve();
        const bozuldu = () => reject(Object.assign(new Error("Tarayıcı lisans sayfasını açamadı."), { code: "TARAYICI" }));
        soket.addEventListener("open", acildi, { once: true });
        soket.addEventListener("error", bozuldu, { once: true });
      });
      const bekleyen = new Map();
      let sira = 0;
      soket.addEventListener("message", (olay) => {
        let mesaj;
        try { mesaj = JSON.parse(String(olay.data)); } catch { return; }
        const istek = mesaj.id ? bekleyen.get(mesaj.id) : null;
        if (!istek) return;
        bekleyen.delete(mesaj.id);
        if (mesaj.error) istek.reject(new Error(mesaj.error.message || "Tarayıcı komutu olmadı."));
        else istek.resolve(mesaj.result);
      });
      const gonder = (yontem, parametre, oturum) => new Promise((resolve, reject) => {
        const no = ++sira;
        bekleyen.set(no, { resolve, reject });
        soket.send(JSON.stringify({ id: no, method: yontem, params: parametre, sessionId: oturum }));
      });
      const hedef = await gonder("Target.createTarget", { url: adres });
      const oturum = await gonder("Target.attachToTarget", { targetId: hedef.targetId, flatten: true });
      const son = Date.now() + Math.max(4000, Math.min(beklemeMs, 15000));
      let metin = "";
      while (Date.now() < son) {
        if (sinyal?.aborted) throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
        try {
          const deger = await gonder("Runtime.evaluate", {
            expression: "document.body && document.body.innerText ? document.body.innerText : ''",
            returnByValue: true,
          }, oturum.sessionId);
          metin = String(deger?.result?.value || "");
          if (metin.includes("{") && metin.includes("}")) break;
        } catch { /* sayfa henüz hazır değil */ }
        await kisaBekle(200, sinyal);
      }
      const json = jsonAyikla(metin);
      return yanitNesnesi(durumTahmin(json), json);
    } finally {
      oldur();
    }
  })();
}

function bulutGetTarayici(adres, sinyal, beklemeMs) {
  const program = tarayiciProgrami();
  let hedef;
  try { hedef = new URL(adres); } catch { hedef = null; }
  if (!program || hedef?.hostname !== "veresiye-lisans.dinleverahatla.workers.dev") {
    return Promise.reject(Object.assign(new Error("tarayıcı yok"), { code: "TARAYICI_YOK" }));
  }
  const profil = path.join(process.env.TEMP || process.env.TMP || ".", `veresiye-lisans-${process.pid}-${Date.now()}`);
  fs.mkdirSync(profil, { recursive: true });
  const butce = Math.max(3000, beklemeMs);
  return new Promise((resolve, reject) => {
    const cocuk = spawn(program, [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--disable-extensions",
      `--user-data-dir=${profil}`,
      `--virtual-time-budget=${butce}`,
      "--dump-dom",
      adres,
    ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    let bitti = false;
    const temizle = () => { try { fs.rmSync(profil, { recursive: true, force: true }); } catch { /* profil durur */ } };
    const bitir = (hata, deger) => {
      if (bitti) return;
      bitti = true;
      sinyal?.removeEventListener("abort", iptal);
      temizle();
      if (hata) reject(hata);
      else resolve(deger);
    };
    const iptal = () => {
      cocuk.kill();
      bitir(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }));
    };
    if (sinyal?.aborted) iptal();
    else sinyal?.addEventListener("abort", iptal, { once: true });
    cocuk.stdout.on("data", (parca) => stdout.push(parca));
    cocuk.on("error", (hata) => bitir(hata));
    cocuk.on("close", () => {
      try {
        const json = jsonAyikla(Buffer.concat(stdout).toString("utf8"));
        bitir(null, yanitNesnesi(durumTahmin(json), json));
      } catch {
        bitir(Object.assign(new Error("Tarayıcı lisans sayfasını açamadı."), { code: "TARAYICI" }));
      }
    });
  });
}

async function lisansGet(adres, secenek, sinyal) {
  const bekleme = bulutBekleme(secenek);
  let yanit;
  let sonHata;
  const curlDene = secenek.tasima !== "node" && curlProgrami();
  if (curlDene) {
    const kipler = String(adres).startsWith("https:") ? ["varsayilan", "v6", "v4"] : [""];
    for (const kip of kipler) {
      try {
        yanit = await bulutPostCurl(adres, "", sinyal, bekleme, kip, "GET");
        sonHata = null;
        break;
      } catch (error) {
        if (error?.name === "AbortError" || error?.code === "ABORT_ERR") throw error;
        sonHata = error;
      }
    }
  }
  if (!yanit) {
    try {
      yanit = await bulutGetNode(adres, sinyal, 6);
    } catch (error) {
      if (error?.name === "AbortError" || error?.code === "ABORT_ERR") throw error;
      try {
        yanit = await bulutGetNode(adres, sinyal, 4);
      } catch (ikinci) {
        if (ikinci?.name === "AbortError" || ikinci?.code === "ABORT_ERR") throw ikinci;
        sonHata = sonHata || ikinci;
      }
    }
  }
  if (!yanit) {
    try {
      yanit = await bulutGetTarayici(adres, sinyal, bekleme);
    } catch (error) {
      if (error?.code !== "TARAYICI_YOK") sonHata = error;
    }
  }
  if (!yanit) throw sonHata || Object.assign(new Error("Lisans sunucusuna ulaşılamadı."), { code: "GET" });
  if (String(yanit.metin || "").trim() === "Veresiye lisans") {
    const hata = new Error("Veresiye lisans");
    hata.code = "ESKI_GET";
    throw hata;
  }
  return yanit;
}

export function bulutGetAdresi(adres, govde) {
  const veri = typeof govde === "string" ? JSON.parse(govde) : govde;
  const url = new URL(adres);
  url.searchParams.set("numara", String(veri?.numara || ""));
  url.searchParams.set("parmakIzi", String(veri?.parmakIzi || ""));
  if (veri?.firma) url.searchParams.set("firma", String(veri.firma));
  return url.href;
}

async function lisansIstegi(adres, govde, secenek, sinyal) {
  if (secenek.fetch) {
    return secenek.fetch(adres, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `Veresiye/${APP_VERSION}` },
      body: govde,
      signal: sinyal,
    });
  }
  if (secenek.tasima !== "node" && curlProgrami()) {
    const kipler = String(adres).startsWith("https:") ? ["varsayilan", "v6", "v4"] : ["v4"];
    let sonHata;
    for (const kip of kipler) {
      try {
        return await bulutPostCurl(adres, govde, sinyal, bulutBekleme(secenek), kip);
      } catch (error) {
        if (error?.name === "AbortError" || error?.code === "ABORT_ERR") throw error;
        sonHata = error;
        if (error?.code === "CURL_YOK" || error?.code === "ENOENT" || sinyal?.aborted) break;
      }
    }
    if (sonHata && sonHata.code !== "CURL_YOK" && sonHata.code !== "ENOENT") throw sonHata;
  }
  return bulutPostNode(adres, govde, sinyal);
}

export function bulutIstegiHazirla(numara, secenek = {}) {
  const ham = String(numara || "").trim();
  const yazi = ham.startsWith("{") ? ham : ham.toUpperCase();
  if (!BULUT_NUMARASI.test(yazi)) return { hata: "Lisans numarası geçersiz." };
  const adres = secenek.adres ?? lisansOkumaAdresi(secenek.env || process.env);
  if (!adres) return { hata: "Lisans sunucusu tanımlı değil." };
  const parmak = Object.hasOwn(secenek, "parmakIzi") ? secenek.parmakIzi : buBilgisayarParmakIzi();
  const govde = JSON.stringify({
    numara: yazi,
    parmakIzi: parmak || "",
    ...(String(secenek.firma || "").trim() ? { firma: String(secenek.firma).trim() } : {}),
  });
  return { adres, govde, numara: yazi, adresGet: bulutGetAdresi(adres, govde) };
}

function bulutYanitNesnesi(yanit) {
  if (yanit?.hata) {
    const hata = new Error(String(yanit.hata));
    hata.code = String(yanit.kod || "EDGE");
    throw hata;
  }
  const metin = String(yanit?.metin || "");
  if (metin.length > 65536) {
    const hata = new Error("Buluttan gelen lisans yanıtı okunamadı.");
    hata.code = "LISANS_BELGE";
    throw hata;
  }
  return yanitNesnesi(Number(yanit?.durum) || 0, metin);
}

async function bulutOku(numara, secenek) {
  const yazi = String(numara || "").trim();
  if (!BULUT_NUMARASI.test(yazi)) return null;
  const adres = secenek.adres ?? lisansOkumaAdresi(secenek.env || process.env);
  if (!adres) return null;
  const okuma = okumaSecenek(adres, secenek);
  const parmak = Object.hasOwn(secenek, "parmakIzi") ? secenek.parmakIzi : buBilgisayarParmakIzi();
  const kontrol = new AbortController();
  const zaman = setTimeout(() => kontrol.abort(), bulutBekleme(secenek));
  const govde = JSON.stringify({
        numara: yazi,
        parmakIzi: parmak || "",
        ...(String(secenek.firma || "").trim() ? { firma: String(secenek.firma).trim() } : {}),
  });
  let sonuc;
  try {
    let yanit = null;
    let tarayiciHatasi = null;
    const pencereHata = Boolean(secenek.bulutYanit?.hata);
    const eskiPencere = String(secenek.bulutYanit?.metin || "").trim() === "Veresiye lisans" && !pencereHata;
    const pencereGovde = Boolean(secenek.bulutYanit) && !pencereHata && !eskiPencere;
    const gercekTarayici = !secenek.fetch && secenek.baglantiYeniden && resmiLisansAdresi(adres);
    if (pencereGovde) yanit = bulutYanitNesnesi(secenek.bulutYanit);
    else if (pencereHata && !gercekTarayici) yanit = bulutYanitNesnesi(secenek.bulutYanit);
    if (!yanit && gercekTarayici) {
      try {
        yanit = await bulutGetGorunur(bulutGetAdresi(adres, govde), kontrol.signal, bulutBekleme(secenek));
      } catch (error) {
        if (error?.name === "AbortError" || error?.code === "ABORT_ERR") throw error;
        if (error?.code !== "TARAYICI_YOK") tarayiciHatasi = error;
      }
    }
    if (!yanit && tarayiciHatasi) throw tarayiciHatasi;
    if (!yanit && !secenek.fetch && !pencereGovde) {
      try {
        yanit = await lisansGet(bulutGetAdresi(adres, govde), secenek, kontrol.signal);
      } catch (error) {
        if (error?.name === "AbortError" || error?.code === "ABORT_ERR") throw error;
        yanit = null;
      }
    }
    if (!yanit) yanit = await lisansIstegi(adres, govde, secenek, kontrol.signal);
    let veri = {};
    try {
      veri = await yanit.json();
    } catch {
      const hata = new Error("Buluttan gelen lisans yanıtı okunamadı.");
      hata.code = "LISANS_BELGE";
      throw hata;
    }
    const bulutMesaji = String(veri?.hata || "").trim();
    if (yanit.status === 404) sonuc = { tur: "yok" };
    else if (yanit.status === 410) sonuc = { tur: "kaldirildi", govde: veri };
    else if (yanit.status === 409) sonuc = { tur: "baska", govde: veri };
    else if (yanit.status === 429) sonuc = { tur: "ret", mesaj: bulutMesaji || "Çok fazla deneme. Biraz sonra yeniden deneyin." };
    else if (!yanit.ok) sonuc = { tur: "http", durum: yanit.status, mesaj: bulutMesaji };
    else sonuc = { tur: "belge", zarf: provaOkumaAdresiMi(adres) ? zarfiAyikla(veri) : veri };
  } finally {
    clearTimeout(zaman);
  }
  if (sonuc.tur === "yok") {
    if (secenek.yenidenDene || secenek.bulutYanit) {
      const hata = new Error("Bu lisans numarası bulutta yok. Numarayı kontrol edin.");
      hata.code = "LISANS_YOK";
      throw hata;
    }
    await new Promise((resolve) => setTimeout(resolve, 800));
    return bulutOku(numara, { ...secenek, yenidenDene: true });
  }
  if (sonuc.tur === "kaldirildi") throw new LisansKaldirildi(sonuc.govde?.hata || KALDIRILDI_MESAJI);
  if (sonuc.tur === "baska") throw new LisansBaskaBilgisayar(sonuc.govde?.hata || BASKA_BILGISAYAR_MESAJI);
  if (sonuc.tur === "ret") {
    const hata = new Error(sonuc.mesaj);
    hata.code = "LISANS_RET";
    throw hata;
  }
  if (sonuc.tur === "http") {
    const hata = new Error(sonuc.mesaj || "Lisans sunucusuna ulaşılamadı.");
    hata.code = `HTTP ${sonuc.durum}`;
    throw hata;
  }
  const zarf = sonuc.zarf;
  if (!zarfGecerliMi(zarf) || zarf.icerik.lisans_no !== yazi) {
    const hata = new Error("Buluttan gelen lisans belgesi doğrulanamadı.");
    hata.code = "LISANS_BELGE";
    throw hata;
  }
  const dogrulama = belgeDogrula(zarf, okuma);
  if (!dogrulama.gecerli) {
    const hata = new Error(dogrulama.neden || "Lisans belgesi geçersiz.");
    hata.code = "LISANS_BELGE";
    throw hata;
  }
  return zarf;
}

function lisansKarari(error) {
  return error?.code === "LISANS_YOK" || error?.code === "LISANS_BELGE" || error?.code === "LISANS_RET";
}

export async function buluttanBelge(numara, secenek = {}) {
  try {
    return await bulutOku(numara, secenek);
  } catch (error) {
    if (error instanceof LisansKaldirildi || error instanceof LisansBaskaBilgisayar || lisansKarari(error) || !secenek.baglantiYeniden || secenek.baglantiDenendi) throw error;
    return buluttanBelge(numara, { ...secenek, baglantiDenendi: true });
  }
}

export async function lisansBelgesiYenile(secenek = {}) {
  const env = secenek.env || process.env;
  const root = secenek.root || ROOT;
  const klasor = lisansKlasoru({ root, env });
  const yol = belgeDosyasi(klasor);
  if (!yol) return { yenilendi: false };
  let mevcut;
  try {
    mevcut = JSON.parse(fs.readFileSync(yol, "utf8"));
  } catch {
    return { yenilendi: false };
  }
  const numara = mevcut?.icerik?.lisans_no;
  if (!BULUT_NUMARASI.test(numara || "")) return { yenilendi: false };
  let uzak;
  try {
    uzak = await buluttanBelge(numara, secenek);
  } catch (error) {
    if (error instanceof LisansKaldirildi || error instanceof LisansBaskaBilgisayar) {
      lisansDosyalariniTemizle(klasor);
      return { yenilendi: false, temizlendi: true, hata: error.message };
    }
    if (lisansKarari(error)) return { yenilendi: false };
    return { yenilendi: false, cevrimdisi: true };
  }
  if (!uzak?.icerik) return { yenilendi: false };
  const eskiSira = Number(mevcut?.icerik?.sira || 0);
  const yeniSira = Number(uzak.icerik.sira || 0);
  if (yeniSira < eskiSira) return { yenilendi: false };
  belgeYaz(path.join(klasor, "belge.lic.json"), uzak);
  return { yenilendi: yeniSira > eskiSira || JSON.stringify(uzak) !== JSON.stringify(mevcut) };
}

export function imzaliBelgeBul(numara, secenek = {}) {
  for (const kaynak of lisansKaynaklari(secenek)) {
    if (!fs.existsSync(kaynak)) continue;
    const bilgi = fs.statSync(kaynak);
    if (bilgi.isFile() && kaynak.toLowerCase().endsWith(".db")) {
      const zarf = zarfVeritabanindan(kaynak, numara);
      if (zarf) return zarf;
      continue;
    }
    if (bilgi.isFile()) {
      const zarf = zarfDosyadan(kaynak, numara);
      if (zarf) return zarf;
      continue;
    }
    if (!bilgi.isDirectory()) continue;
    const veri = path.join(kaynak, "data", "lisans.db");
    if (fs.existsSync(veri)) {
      const zarf = zarfVeritabanindan(veri, numara);
      if (zarf) return zarf;
    }
    let adlar = [];
    try { adlar = fs.readdirSync(kaynak); } catch { adlar = []; }
    for (const ad of adlar) {
      if (!ad.endsWith(".lic.json")) continue;
      const zarf = zarfDosyadan(path.join(kaynak, ad), numara);
      if (zarf) return zarf;
    }
  }
  return null;
}

export function aktivasyonCoz(metin, secenek = {}) {
  const ham = String(metin || "").trim();
  const yazi = ham.startsWith("{") ? ham : ham.toUpperCase();
  if (!yazi) return { hata: "Lisans numarasını yazın." };
  if (LISANS_NUMARASI.test(yazi)) {
    const zarf = imzaliBelgeBul(yazi, secenek);
    if (!zarf) return { hata: "Bu lisans numarası bulunamadı." };
    return { zarf };
  }
  try {
    const zarf = yazi.startsWith("{")
      ? JSON.parse(yazi)
      : JSON.parse(Buffer.from(yazi, "base64url").toString("utf8"));
    if (!zarfGecerliMi(zarf)) return { hata: "Aktivasyon kodu lisans belgesi değil." };
    return { zarf };
  } catch {
    return { hata: "Lisans numarası geçersiz." };
  }
}

export function aktiveEt(metin, secenek = {}) {
  const cozum = aktivasyonCoz(metin, secenek);
  if (cozum.hata) return { tamam: false, hata: cozum.hata };
  const env = secenek.env || process.env;
  const root = secenek.root || ROOT;
  const klasor = lisansKlasoru({ root, env });
  const bugun = lisansBugun(secenek) || gorunenGun(klasor, istanbulToday());
  const dogrulama = { ...secenek, bugun };
  const belge = belgeDogrula(cozum.zarf, dogrulama);
  if (!belge.gecerli) return { tamam: false, hata: belge.neden };
  const hedef = path.join(klasor, "belge.lic.json");
  if (!belge.kullanilabilir) {
    try {
      belgeYaz(hedef, cozum.zarf);
    } catch {
      return { tamam: false, hata: "Lisans kaydedilemedi." };
    }
    const ozet = lisansOzeti({ ...secenek, env, root, bugun, kaydet: false });
    return { tamam: false, hata: ozet.uyari || belge.neden, ozet };
  }
  const parmak = Object.hasOwn(secenek, "parmakIzi") ? secenek.parmakIzi : buBilgisayarParmakIzi();
  const cihazDosya = path.join(klasor, "cihaz.json");
  let kayitli = [];
  try {
    kayitli = cihazOku(cihazDosya);
  } catch {
    return { tamam: false, hata: "Cihaz kaydı okunamadı." };
  }
  const hak = cihazHakki(belge.icerik.cihaz_limiti, kayitli, parmak, { yaz: false });
  if (!hak.tamam) return { tamam: false, hata: hak.neden };
  try {
    belgeYaz(hedef, cozum.zarf);
  } catch {
    return { tamam: false, hata: "Lisans kaydedilemedi." };
  }
  const ozet = lisansOzeti({ ...secenek, env, root, bugun, kaydet: true, parmakIzi: parmak });
  if (!ozet.kullanilabilir) return { tamam: false, hata: ozet.uyari || "Lisans aktive edilemedi.", ozet };
  return { tamam: true, hata: "", ozet };
}

function iptalMesaji(sonuc) {
  if (sonuc?.hata === "Lisans iptal edilmiş.") {
    return { ...sonuc, hata: KALDIRILDI_MESAJI };
  }
  return sonuc;
}

export function kaldirmaDosyasi(env = process.env) {
  const klasor = uninstallBackupDir(env);
  return klasor ? path.join(klasor, "lisans-kaldirma.json") : "";
}

export async function lisansKaldirmayiBildir(bildirim, secenek = {}) {
  const numara = String(bildirim?.numara || "").trim();
  const imza = String(bildirim?.imza || "").trim();
  if (!BULUT_NUMARASI.test(numara) || !imza) return { bildirildi: false, yok: true };
  const adres = secenek.adres || VARSAYILAN_BULUT.replace(/\/oku$/, "/kaldir");
  const kontrol = new AbortController();
  const zaman = setTimeout(() => kontrol.abort(), secenek.zamanAsimiMs || 8000);
  try {
    const yanit = await lisansIstegi(adres, JSON.stringify({ numara, imza }), secenek, kontrol.signal);
    if (yanit.status === 200) return { bildirildi: true };
    const tur = String(yanit.headers?.get?.("content-type") || "");
    if (yanit.status === 404 && tur.includes("json")) return { bildirildi: false, yok: true };
    return { bildirildi: false };
  } catch {
    return { bildirildi: false };
  } finally {
    clearTimeout(zaman);
  }
}

export function kaldirmaMarkeriYaz(bildirim, env = process.env) {
  const dosya = kaldirmaDosyasi(env);
  if (!dosya) return "";
  fs.mkdirSync(path.dirname(dosya), { recursive: true });
  fs.writeFileSync(dosya, `${JSON.stringify({ numara: bildirim.numara, imza: bildirim.imza })}\n`, "utf8");
  return dosya;
}

export async function bekleyenKaldirmayiGonder(secenek = {}) {
  const env = secenek.env || process.env;
  const dosya = kaldirmaDosyasi(env);
  if (!dosya || !fs.existsSync(dosya)) return { bildirildi: false };
  let bildirim;
  try {
    bildirim = JSON.parse(fs.readFileSync(dosya, "utf8"));
  } catch {
    return { bildirildi: false };
  }
  const sonuc = await lisansKaldirmayiBildir(bildirim, secenek);
  if (sonuc.bildirildi || sonuc.yok) {
    try { fs.rmSync(dosya); } catch { /* bildirim dosyası yerinde kalır */ }
  }
  return sonuc;
}

export async function aktivasyonGetir(metin, secenek = {}) {
  const ham = String(metin || "").trim();
  const yazi = ham.startsWith("{") ? ham : ham.toUpperCase();
  if (!BULUT_NUMARASI.test(yazi)) return iptalMesaji(aktiveEt(yazi, secenek));
  const adres = secenek.adres ?? lisansOkumaAdresi(secenek.env || process.env);
  const okuma = okumaSecenek(adres, { ...secenek, adres });
  let cevrimdisi = false;
  let baglantiMesaji = "";
  try {
    const uzak = await buluttanBelge(yazi, {
      ...okuma,
      zamanAsimiMs: secenek.zamanAsimiMs || 20000,
      baglantiYeniden: true,
    });
    if (uzak) return iptalMesaji(aktiveEt(JSON.stringify(uzak), okuma));
  } catch (error) {
    if (error instanceof LisansKaldirildi || error instanceof LisansBaskaBilgisayar) throw error;
    if (lisansKarari(error)) return { tamam: false, hata: error.message };
    if (secenek.bulutYanit && !secenek.fetch && !secenek.getDenendi && error?.code !== "TARAYICI") {
      return aktivasyonGetir(metin, { ...secenek, bulutYanit: undefined, getDenendi: true });
    }
    cevrimdisi = true;
    baglantiMesaji = baglantiHatasi(error);
  }
  const yerel = aktiveEt(yazi, secenek);
  if (!yerel.tamam && yerel.hata === "Bu lisans numarası bulunamadı." && cevrimdisi) {
    return { tamam: false, hata: baglantiMesaji || "Lisans sunucusuna ulaşılamadı. Bağlantı gelince yeniden deneyin." };
  }
  return iptalMesaji(yerel);
}

function basvuruDosyasi(secenek = {}) {
  return path.join(lisansKlasoru(secenek), "basvuru.json");
}

export function basvuruGovdesi(alanlar, parmak) {
  const telefon = String(alanlar?.telefon || "").replace(/\s+/g, " ").trim();
  return {
    firma: String(alanlar?.firma || "").trim(),
    yetkili: String(alanlar?.yetkili || "").trim(),
    eposta: String(alanlar?.eposta || "").trim().toLowerCase(),
    telefon,
    parmakIzi: String(parmak || ""),
  };
}

function basvuruTamam(govde) {
  const rakam = govde.telefon.replace(/\D/g, "");
  return Boolean(govde.firma && govde.yetkili && govde.eposta.includes("@") && rakam.length >= 10 && rakam.length <= 15);
}

export async function basvuruGonder(alanlar, secenek = {}) {
  const govde = basvuruGovdesi(alanlar, Object.hasOwn(secenek, "parmakIzi") ? secenek.parmakIzi : buBilgisayarParmakIzi());
  if (!basvuruTamam(govde)) return { gonderildi: false, eksik: true };
  const klasor = lisansKlasoru(secenek);
  const dosya = path.join(klasor, "basvuru.json");
  fs.mkdirSync(klasor, { recursive: true });
  fs.writeFileSync(dosya, `${JSON.stringify({ v: 1, ...govde })}\n`, "utf8");
  const taban = secenek.adres ?? bulutAdresi(secenek.env || process.env);
  const adres = taban ? taban.replace(/\/oku$/, "/aday") : "";
  if (!adres) return { gonderildi: false, bekliyor: true };
  const kontrol = new AbortController();
  const zaman = setTimeout(() => kontrol.abort(), secenek.zamanAsimiMs || 8000);
  try {
    const yanit = await lisansIstegi(adres, JSON.stringify(govde), secenek, kontrol.signal);
    if (yanit.status !== 200) return { gonderildi: false, bekliyor: true };
    try { fs.rmSync(dosya, { force: true }); } catch { /* yeniden denenecek */ }
    return { gonderildi: true, bekliyor: false };
  } catch {
    return { gonderildi: false, bekliyor: true };
  } finally {
    clearTimeout(zaman);
  }
}

export async function bekleyenBasvuruyuGonder(secenek = {}) {
  const dosya = basvuruDosyasi(secenek);
  if (!fs.existsSync(dosya)) return { gonderildi: false };
  let kayit;
  try {
    kayit = JSON.parse(fs.readFileSync(dosya, "utf8"));
  } catch {
    return { gonderildi: false };
  }
  return basvuruGonder(kayit, secenek);
}

export { PARMAK_IZI };

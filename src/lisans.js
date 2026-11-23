import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { istanbulToday } from "../public/format.js";
import { ACIK_ANAHTAR, ALGORITMA, PARMAK_IZI } from "./lisans-acik-anahtar.js";
import { isInstalledRoot, programDataRoot, uninstallBackupDir } from "./paths.js";
import { APP_VERSION } from "./version.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const YENI_NUMARA = /^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){3}$/;
const ESKI_NUMARA = /^LY-\d{4}-\d{6}(?:-[A-HJ-NP-Z2-9]{12})?$/;
const LISANS_NUMARASI = new RegExp(`${YENI_NUMARA.source}|${ESKI_NUMARA.source}`);
const BULUT_NUMARASI = new RegExp(`${YENI_NUMARA.source}|^LY-\\d{4}-\\d{6}-[A-HJ-NP-Z2-9]{12}$`);
const VARSAYILAN_BULUT = "https://veresiye-lisans.dinleverahatla.workers.dev/v1/lisans/oku";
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

export function belgeDogrula(zarf, secenek = {}) {
  const anahtar = secenek.acikAnahtar || ACIK_ANAHTAR;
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
  const anahtar = secenek.acikAnahtar || ACIK_ANAHTAR;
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
  if (neden.includes("Cihaz")) return "cihaz";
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
    const yanit = await (secenek.fetch || fetch)(adres, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `Veresiye/${APP_VERSION}` },
      body: JSON.stringify({ numara: yazi, parmakIzi: parmak || "" }),
      signal: kontrol.signal,
    });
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
    await (secenek.fetch || fetch)(adres, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `Veresiye/${APP_VERSION}` },
      body: JSON.stringify({ numara: yazi, parmakIzi: parmak || "" }),
      signal: kontrol.signal,
    });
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
  if (kod) return `Lisans sunucusuna ulaşılamadı (${kod}). Bağlantı gelince yeniden deneyin.`;
  return "Lisans sunucusuna ulaşılamadı. Bağlantı gelince yeniden deneyin.";
}

async function bulutOku(numara, secenek) {
  const yazi = String(numara || "").trim();
  if (!BULUT_NUMARASI.test(yazi)) return null;
  const adres = secenek.adres ?? bulutAdresi(secenek.env || process.env);
  if (!adres) return null;
  const parmak = Object.hasOwn(secenek, "parmakIzi") ? secenek.parmakIzi : buBilgisayarParmakIzi();
  const kontrol = new AbortController();
  const zaman = setTimeout(() => kontrol.abort(), bulutBekleme(secenek));
  let yanit;
  try {
    yanit = await (secenek.fetch || fetch)(adres, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `Veresiye/${APP_VERSION}` },
      body: JSON.stringify({
        numara: yazi,
        parmakIzi: parmak || "",
        ...(String(secenek.firma || "").trim() ? { firma: String(secenek.firma).trim() } : {}),
      }),
      signal: kontrol.signal,
    });
  } finally {
    clearTimeout(zaman);
  }
  if (yanit.status === 404) {
    if (secenek.yenidenDene) return null;
    await new Promise((resolve) => setTimeout(resolve, 800));
    return bulutOku(numara, { ...secenek, yenidenDene: true });
  }
  if (yanit.status === 410) {
    const govde = await yanit.json().catch(() => ({}));
    throw new LisansKaldirildi(govde?.hata || KALDIRILDI_MESAJI);
  }
  if (yanit.status === 409) {
    const govde = await yanit.json().catch(() => ({}));
    throw new LisansBaskaBilgisayar(govde?.hata || BASKA_BILGISAYAR_MESAJI);
  }
  if (!yanit.ok) {
    const hata = new Error("Lisans sunucusuna ulaşılamadı.");
    hata.code = `HTTP ${yanit.status}`;
    throw hata;
  }
  const zarf = await yanit.json();
  if (!zarfGecerliMi(zarf) || zarf.icerik.lisans_no !== yazi) return null;
  if (!belgeDogrula(zarf, secenek).gecerli) return null;
  return zarf;
}

export async function buluttanBelge(numara, secenek = {}) {
  try {
    return await bulutOku(numara, secenek);
  } catch (error) {
    if (error instanceof LisansKaldirildi || error instanceof LisansBaskaBilgisayar || !secenek.baglantiYeniden || secenek.baglantiDenendi) throw error;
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
    const yanit = await (secenek.fetch || fetch)(adres, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `Veresiye/${APP_VERSION}` },
      body: JSON.stringify({ numara, imza }),
      signal: kontrol.signal,
    });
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
  let cevrimdisi = false;
  let baglantiMesaji = "";
  try {
    const uzak = await buluttanBelge(yazi, {
      ...secenek,
      zamanAsimiMs: secenek.zamanAsimiMs || BULUT_BEKLEME_MS,
      baglantiYeniden: true,
    });
    if (uzak) return iptalMesaji(aktiveEt(JSON.stringify(uzak), secenek));
  } catch (error) {
    if (error instanceof LisansKaldirildi || error instanceof LisansBaskaBilgisayar) throw error;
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
    const yanit = await (secenek.fetch || fetch)(adres, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `Veresiye/${APP_VERSION}` },
      body: JSON.stringify(govde),
      signal: kontrol.signal,
    });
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

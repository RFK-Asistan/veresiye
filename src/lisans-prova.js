import { belgeDogrula, aktiveEt } from "./lisans.js";
import { APP_VERSION } from "./version.js";

export const PROVA_KOK = "https://dogan-yazilim-lisans-prova.dinleverahatla.workers.dev";
export const PROVA_ACIK_ANAHTAR = Buffer.from("6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iw=", "base64");
const URETIM_KONAK = "veresiye-lisans.dinleverahatla.workers.dev";

export function provaOkuAdresi(env = process.env) {
  const kok = String(env.VERESIYE_PROVA_KOK || PROVA_KOK).replace(/\/$/, "");
  if (kok.includes(URETIM_KONAK)) throw new Error("Üretim adresi prova kapısından açılmaz.");
  return `${kok}/prova/v1/oku`;
}

export async function provaBelgeGetir(numara, secenek = {}) {
  const yazi = String(numara || "").trim().toUpperCase();
  const adres = new URL(secenek.adres || provaOkuAdresi(secenek.env || process.env));
  adres.searchParams.set("numara", yazi);
  const getir = secenek.fetch || fetch;
  const yanit = await getir(adres);
  const veri = await yanit.json();
  if (!yanit.ok) {
    const hata = new Error(veri?.hata || "Prova lisans belgesi alınamadı.");
    hata.code = `HTTP ${yanit.status}`;
    throw hata;
  }
  const dogrulama = belgeDogrula(veri.zarf, {
    acikAnahtar: PROVA_ACIK_ANAHTAR,
    bugun: secenek.bugun,
    programKodu: "veresiye",
    programSurumu: secenek.programSurumu || APP_VERSION,
  });
  return { zarf: veri.zarf, dogrulama };
}

export async function provaAktiveEt(numara, secenek = {}) {
  let gelen;
  try {
    gelen = await provaBelgeGetir(numara, secenek);
  } catch (error) {
    return { tamam: false, hata: error.message || "Prova kapısına ulaşılamadı." };
  }
  if (!gelen.dogrulama.gecerli) return { tamam: false, hata: gelen.dogrulama.neden || "Lisans belgesi geçersiz." };
  return aktiveEt(JSON.stringify(gelen.zarf), {
    ...secenek,
    acikAnahtar: PROVA_ACIK_ANAHTAR,
    programKodu: "veresiye",
    programSurumu: secenek.programSurumu || APP_VERSION,
  });
}

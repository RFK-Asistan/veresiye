import { addDaysYmd, daysBetween } from "../public/format.js";

const AYLAR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const HAFTA = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];

export function hareketTutari(row) {
  if (row.type === "veresiye") return Number(row.roundedKurus ?? row.rounded_kurus ?? 0);
  if (row.type === "tahsilat" || row.type === "iskonto") return Number(row.amountKurus ?? row.amount_kurus ?? 0);
  return 0;
}

export function hareketGunu(row) {
  const gun = String(row.olayTarihi || row.olay_tarihi || row.gun || "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(gun)) return gun;
  return String(row.createdAt || row.created_at || "").slice(0, 10);
}

function haftaIndeksi(ymd) {
  const [year, month, day] = ymd.split("-").map(Number);
  const js = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return (js + 6) % 7;
}

function kovaListesi(grup, from, to) {
  if (grup === "hafta") return HAFTA.map((label, index) => ({ key: String(index), label }));
  if (grup === "ay") return AYLAR.map((label, index) => ({ key: String(index + 1).padStart(2, "0"), label }));
  if (grup === "yil") {
    const start = Number(from.slice(0, 4));
    const end = Number(to.slice(0, 4));
    const list = [];
    for (let year = start; year <= end; year += 1) list.push({ key: String(year), label: String(year) });
    return list.length ? list : [{ key: from.slice(0, 4), label: from.slice(0, 4) }];
  }
  const list = [];
  let cursor = from;
  let guard = 0;
  while (cursor <= to && guard < 400) {
    list.push({ key: cursor, label: `${cursor.slice(8, 10)}.${cursor.slice(5, 7)}` });
    cursor = addDaysYmd(cursor, 1);
    guard += 1;
  }
  return list;
}

function kovaAnahtari(grup, ymd) {
  if (grup === "hafta") return String(haftaIndeksi(ymd));
  if (grup === "ay") return ymd.slice(5, 7);
  if (grup === "yil") return ymd.slice(0, 4);
  return ymd;
}

export function grupCubuklari(hareketler, grup, from, to) {
  let bas = from;
  let kisit = false;
  if (grup === "gun" && daysBetween(from, to) > 366) {
    bas = addDaysYmd(to, -366);
    kisit = true;
  }
  const kovalar = kovaListesi(grup, bas, to);
  const toplam = new Map(kovalar.map((kova) => [kova.key, { label: kova.label, veresiye: 0, tahsilat: 0, iskonto: 0 }]));
  for (const hareket of hareketler) {
    const gun = hareketGunu(hareket);
    if (!gun || gun < bas || gun > to) continue;
    const key = kovaAnahtari(grup, gun);
    if (!key || !toplam.has(key)) continue;
    const kutu = toplam.get(key);
    const tutar = hareketTutari(hareket);
    if (hareket.type === "veresiye") kutu.veresiye += tutar;
    else if (hareket.type === "tahsilat") kutu.tahsilat += tutar;
    else if (hareket.type === "iskonto") kutu.iskonto += tutar;
  }
  return {
    cubuklar: kovalar.map((kova) => ({ key: kova.key, ...toplam.get(kova.key) })),
    kisit,
    cizimBaslangic: bas,
  };
}

export function surePuani(gun) {
  const gecen = Math.max(0, Number(gun) || 0);
  if (gecen <= 30) return 10;
  const hafta = Math.ceil((gecen - 30) / 7);
  return Math.max(0, 10 - hafta);
}

function agirlik(ornekler) {
  const toplam = ornekler.reduce((sum, item) => sum + item.kurus, 0);
  if (!toplam) return { ortalamaGun: null, dagilim: 0, puan: null };
  const ortalama = ornekler.reduce((sum, item) => sum + item.kurus * item.gun, 0) / toplam;
  const varyans = ornekler.reduce((sum, item) => sum + item.kurus * (item.gun - ortalama) ** 2, 0) / toplam;
  const dagilim = Math.sqrt(Math.max(0, varyans));
  return { ortalamaGun: ortalama, dagilim, puan: ortalama + dagilim };
}

export function geriOdemeOlcusu(hareketler, bitis) {
  const borclar = hareketler
    .filter((row) => row.type === "veresiye" && hareketTutari(row) > 0)
    .map((row) => ({ gun: hareketGunu(row), tutar: hareketTutari(row), kalan: hareketTutari(row) }))
    .filter((row) => row.gun && row.gun <= bitis)
    .sort((a, b) => a.gun.localeCompare(b.gun) || a.tutar - b.tutar);
  const odemeler = hareketler
    .filter((row) => row.type === "tahsilat" && hareketTutari(row) > 0)
    .map((row) => ({ gun: hareketGunu(row), kalan: hareketTutari(row) }))
    .filter((row) => row.gun && row.gun <= bitis)
    .sort((a, b) => a.gun.localeCompare(b.gun));
  const ornekler = [];
  let index = 0;
  for (const borc of borclar) {
    while (borc.kalan > 0 && index < odemeler.length) {
      const odeme = odemeler[index];
      const pay = Math.min(borc.kalan, odeme.kalan);
      const gun = odeme.gun < borc.gun ? 0 : daysBetween(borc.gun, odeme.gun);
      ornekler.push({ kurus: pay, gun });
      borc.kalan -= pay;
      odeme.kalan -= pay;
      if (odeme.kalan === 0) index += 1;
    }
    if (borc.kalan > 0) ornekler.push({ kurus: borc.kalan, gun: Math.max(0, daysBetween(borc.gun, bitis)) });
  }
  const veresiyeKurus = borclar.reduce((sum, row) => sum + row.tutar, 0);
  return { veresiyeKurus, ...agirlik(ornekler) };
}

export function onlukPuan(hareketler, bitis) {
  const borclar = hareketler
    .filter((row) => row.type === "veresiye" && hareketTutari(row) > 0)
    .map((row) => ({ gun: hareketGunu(row), tutar: hareketTutari(row), kalan: hareketTutari(row) }))
    .filter((row) => row.gun && row.gun <= bitis)
    .sort((a, b) => a.gun.localeCompare(b.gun) || a.tutar - b.tutar);
  const odemeler = hareketler
    .filter((row) => row.type === "tahsilat" && hareketTutari(row) > 0)
    .map((row) => ({ gun: hareketGunu(row), kalan: hareketTutari(row) }))
    .filter((row) => row.gun && row.gun <= bitis)
    .sort((a, b) => a.gun.localeCompare(b.gun));
  if (!borclar.length) return null;
  const parcalar = [];
  let index = 0;
  for (const borc of borclar) {
    while (borc.kalan > 0 && index < odemeler.length) {
      const odeme = odemeler[index];
      const pay = Math.min(borc.kalan, odeme.kalan);
      const gun = odeme.gun < borc.gun ? 0 : daysBetween(borc.gun, odeme.gun);
      parcalar.push({ kurus: pay, puan: surePuani(gun) });
      borc.kalan -= pay;
      odeme.kalan -= pay;
      if (odeme.kalan === 0) index += 1;
    }
    if (borc.kalan > 0) parcalar.push({ kurus: borc.kalan, puan: 0 });
  }
  const toplam = borclar.reduce((sum, row) => sum + row.tutar, 0);
  if (!toplam) return null;
  const ortalama = parcalar.reduce((sum, row) => sum + row.kurus * row.puan, 0) / toplam;
  return Math.max(0, Math.min(10, Math.round(ortalama)));
}

function tutarAgirligi(kurus) {
  const lira = Math.max(0, Number(kurus) || 0) / 100;
  return Math.log10(lira + 10);
}

const YILDIZ_TABAN_GUN = 90;

export function zararPuani(kart) {
  if (kart.ortalamaGun == null || !(kart.veresiyeKurus > 0)) return null;
  return kart.ortalamaGun * tutarAgirligi(kart.veresiyeKurus);
}

export function yildizKademeleri(kartlar) {
  const aday = kartlar
    .map((kart) => ({ ...kart, zarar: zararPuani(kart) }))
    .filter((kart) => kart.zarar != null);
  const sonuc = new Map();
  if (!aday.length) return sonuc;
  const enBuyuk = aday.reduce((max, kart) => Math.max(max, kart.zarar), 0);
  const tavan = Math.max(enBuyuk, YILDIZ_TABAN_GUN * Math.log10(110));
  for (const kart of aday) {
    const steps = Math.round(25 - (kart.zarar / tavan) * 24);
    sonuc.set(kart.id, Math.max(1, Math.min(25, steps)));
  }
  return sonuc;
}

function aySayisi(from, to) {
  const start = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7));
  const end = Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7));
  return Math.max(1, end - start + 1);
}

export function analizOzeti(hareketler, from, to) {
  const icinde = hareketler.filter((row) => {
    const gun = hareketGunu(row);
    return gun >= from && gun <= to;
  });
  const topla = (type) => icinde.filter((row) => row.type === type).reduce((sum, row) => sum + hareketTutari(row), 0);
  const veresiye = topla("veresiye");
  const tahsilat = topla("tahsilat");
  const iskonto = topla("iskonto");
  const gun = Math.max(1, daysBetween(from, to) + 1);
  const olcu = geriOdemeOlcusu(icinde, to);
  const odemeler = [...new Set(icinde.filter((row) => row.type === "tahsilat" && hareketTutari(row) > 0).map(hareketGunu))].sort();
  return {
    veresiye,
    tahsilat,
    iskonto,
    ortGun: Math.round(veresiye / gun),
    ortAy: Math.round(veresiye / aySayisi(from, to)),
    ortYil: Math.round(veresiye / Math.max(1, Number(to.slice(0, 4)) - Number(from.slice(0, 4)) + 1)),
    ortGeriGun: olcu.ortalamaGun == null ? null : Math.round(olcu.ortalamaGun),
    odemeIlk: odemeler[0] || "",
    odemeSon: odemeler[odemeler.length - 1] || "",
    odemeGunSayisi: odemeler.length,
    odemeGunleri: odemeler,
  };
}

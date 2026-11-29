/** Ana makina sahibinin TC kimlik numarası. Giriş kullanıcı adı değildir. */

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

export function tcListesi(deger) {
  return String(deger || "")
    .split(/[^0-9]+/)
    .map((parca) => tcYazi(parca))
    .filter((parca) => tcGecerli(parca));
}

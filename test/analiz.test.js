import assert from "node:assert/strict";
import test from "node:test";
import { analizOzeti, grupCubuklari, geriOdemeOlcusu, onlukPuan, surePuani, yildizKademeleri, zararPuani } from "../src/analiz.js";

test("aylık grafik on iki ayı yan yana toplar", () => {
  const grafik = grupCubuklari([
    { type: "veresiye", olayTarihi: "2026-01-10", roundedKurus: 1000 },
    { type: "tahsilat", olayTarihi: "2026-01-20", amountKurus: 400 },
    { type: "iskonto", olayTarihi: "2026-03-02", amountKurus: 150 },
    { type: "veresiye", olayTarihi: "2026-11-28", roundedKurus: 500 },
  ], "ay", "2026-01-01", "2026-12-31");
  assert.equal(grafik.cubuklar.length, 12);
  assert.equal(grafik.cubuklar[0].label, "Ocak");
  assert.equal(grafik.cubuklar[0].veresiye, 1000);
  assert.equal(grafik.cubuklar[0].tahsilat, 400);
  assert.equal(grafik.cubuklar[2].label, "Mart");
  assert.equal(grafik.cubuklar[2].iskonto, 150);
  assert.equal(grafik.cubuklar[10].label, "Kasım");
  assert.equal(grafik.cubuklar[10].veresiye, 500);
});

test("haftalık grafik cumartesi ve pazarı da gösterir", () => {
  const grafik = grupCubuklari([
    { type: "veresiye", olayTarihi: "2026-11-23", roundedKurus: 1000 },
    { type: "veresiye", olayTarihi: "2026-11-28", roundedKurus: 700 },
    { type: "tahsilat", olayTarihi: "2026-11-29", amountKurus: 200 },
    { type: "tahsilat", olayTarihi: "2026-11-27", amountKurus: 300 },
  ], "hafta", "2026-11-23", "2026-11-29");
  assert.deepEqual(grafik.cubuklar.map((item) => item.label), ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"]);
  assert.equal(grafik.cubuklar[0].veresiye, 1000);
  assert.equal(grafik.cubuklar[5].label, "Cumartesi");
  assert.equal(grafik.cubuklar[5].veresiye, 700);
  assert.equal(grafik.cubuklar[6].label, "Pazar");
  assert.equal(grafik.cubuklar[6].tahsilat, 200);
  assert.equal(grafik.cubuklar[4].tahsilat, 300);
});

test("gün gün görünüm cumartesi ve pazarı da çizer", () => {
  const grafik = grupCubuklari([
    { type: "veresiye", olayTarihi: "2026-11-28", roundedKurus: 700 },
    { type: "tahsilat", olayTarihi: "2026-11-29", amountKurus: 200 },
  ], "gun", "2026-11-27", "2026-11-29");
  assert.deepEqual(grafik.cubuklar.map((item) => item.label), ["27.11", "28.11", "29.11"]);
  assert.equal(grafik.cubuklar[1].veresiye, 700);
  assert.equal(grafik.cubuklar[2].tahsilat, 200);
});

test("iskonto geri ödeme sayılmaz, açık veresiye süreyi uzatır", () => {
  const olcu = geriOdemeOlcusu([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 1000 },
    { type: "iskonto", olayTarihi: "2026-01-02", amountKurus: 1000 },
  ], "2026-01-11");
  assert.equal(Math.round(olcu.ortalamaGun), 10);
});

test("aynı gün kapanan veresiye sıfır gün sayılır", () => {
  const olcu = geriOdemeOlcusu([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 1000 },
    { type: "tahsilat", olayTarihi: "2026-01-01", amountKurus: 1000 },
  ], "2026-02-01");
  assert.equal(olcu.ortalamaGun, 0);
});

test("yıldızlar ortalama vadeyle tutarın oranına göre dağılır", () => {
  const hizli = geriOdemeOlcusu([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 1000 },
    { type: "tahsilat", olayTarihi: "2026-01-01", amountKurus: 1000 },
  ], "2026-03-01");
  const yavas = geriOdemeOlcusu([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 1000 },
    { type: "tahsilat", olayTarihi: "2026-01-31", amountKurus: 1000 },
  ], "2026-03-01");
  const harita = yildizKademeleri([
    { id: 1, ...hizli },
    { id: 2, ...yavas },
  ]);
  assert.equal(harita.get(1), 25);
  assert.ok(harita.get(2) >= 18);
  assert.ok(harita.get(2) < 25);
  const tek = yildizKademeleri([{ id: 7, ...hizli }]);
  assert.equal(tek.get(7), 25);
  const yoksuz = yildizKademeleri([{ id: 8, veresiyeKurus: 0, ortalamaGun: null }]);
  assert.equal(yoksuz.has(8), false);
});

test("aynı tutarda bir gün farkı yıldızı ayırmaz", () => {
  const erken = geriOdemeOlcusu([
    { type: "veresiye", olayTarihi: "2026-11-22", roundedKurus: 10000 },
  ], "2026-11-29");
  const gec = geriOdemeOlcusu([
    { type: "veresiye", olayTarihi: "2026-11-23", roundedKurus: 10000 },
  ], "2026-11-29");
  const harita = yildizKademeleri([{ id: 1, ...erken }, { id: 2, ...gec }]);
  assert.ok(Math.abs(harita.get(1) - harita.get(2)) <= 1);
});

test("aynı gecikmede büyük tutar daha az yıldız alır", () => {
  const bitis = "2026-04-01";
  const kucuk = geriOdemeOlcusu([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 1000 },
  ], bitis);
  const buyuk = geriOdemeOlcusu([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 500000000 },
  ], bitis);
  assert.equal(Math.round(kucuk.ortalamaGun), Math.round(buyuk.ortalamaGun));
  assert.ok(zararPuani(buyuk) > zararPuani(kucuk) * 4);
  const harita = yildizKademeleri([
    { id: 1, ...kucuk },
    { id: 2, ...buyuk },
  ]);
  assert.equal(harita.get(2), 1);
  assert.ok(harita.get(1) >= 18);
  assert.ok(harita.get(1) > harita.get(2));
});

test("kendi puanı bir ay içinde kapanan borca on verir", () => {
  assert.equal(surePuani(30), 10);
  assert.equal(surePuani(37), 9);
  assert.equal(surePuani(44), 8);
  assert.equal(surePuani(100), 0);
  assert.equal(onlukPuan([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 100000 },
    { type: "tahsilat", olayTarihi: "2026-01-20", amountKurus: 100000 },
  ], "2026-03-01"), 10);
});

test("küçük peşin ödeme kalan borcu on puana çıkarmaz", () => {
  assert.equal(onlukPuan([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 100000 },
    { type: "tahsilat", olayTarihi: "2026-01-02", amountKurus: 1000 },
  ], "2026-01-03"), 0);
});

test("kısmi ödemeler tutarlarıyla tartılır", () => {
  const puan = onlukPuan([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 100000 },
    { type: "tahsilat", olayTarihi: "2026-01-31", amountKurus: 50000 },
    { type: "tahsilat", olayTarihi: "2026-02-14", amountKurus: 50000 },
  ], "2026-03-01");
  assert.equal(puan, 9);
});

test("özet ortalama veresiyeyi ve ödeme aralığını yazar", () => {
  const ozet = analizOzeti([
    { type: "veresiye", olayTarihi: "2026-01-01", roundedKurus: 3100 },
    { type: "tahsilat", olayTarihi: "2026-01-11", amountKurus: 1000 },
    { type: "tahsilat", olayTarihi: "2026-01-21", amountKurus: 500 },
  ], "2026-01-01", "2026-01-31");
  assert.equal(ozet.veresiye, 3100);
  assert.equal(ozet.ortAy, 3100);
  assert.equal(ozet.ortGun, 100);
  assert.equal(ozet.odemeIlk, "2026-01-11");
  assert.equal(ozet.odemeSon, "2026-01-21");
  assert.equal(ozet.odemeGunSayisi, 2);
  assert.equal(ozet.ortGeriGun, 22);
});

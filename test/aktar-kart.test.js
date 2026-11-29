import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  addAktarimUyari,
  addAktifUyari,
  addMember,
  aktarHareketler,
  aktarimDetay,
  countAktarimUyari,
  countAktifUyari,
  deleteMember,
  getMovement,
  insertCustomer,
  insertMovement,
  listAktarimUyari,
  listAktifUyari,
  markAktarimGoruldu,
  markAktifGoruldu,
  openDatabase,
  searchCustomers,
  updateCustomer,
} from "../src/db.js";

function kart(db, name) {
  return insertCustomer(db, {
    name, phone: "5321112200", note: "", createdAt: "2026-11-29T12:00:00.000Z",
    userId: null, userName: "Test", machine: "PC2",
  });
}

function hareket(db, customerId, fields) {
  return insertMovement(db, {
    customerId,
    memberId: fields.memberId ?? null,
    memberName: fields.memberName || "Kendisi",
    type: fields.type || "veresiye",
    content: fields.content || "İtriyat",
    amountKurus: fields.amountKurus ?? 1000,
    roundedKurus: fields.roundedKurus ?? fields.amountKurus ?? 1000,
    roundingKurus: 0,
    remindOn: null,
    createdAt: fields.createdAt || "2026-11-29T12:00:00.000Z",
    userId: null,
    userName: "Terminal",
    machine: "PC2",
  });
}

test("yakın silinince eski satırdaki ad durur", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "yakin-sil-")), "v.db");
  const db = openDatabase(file);
  const hasta = kart(db, "Ahmet Beker");
  const yakin = addMember(db, { customerId: hasta, name: "Canan Beker", relation: "Eş", createdAt: "2026-11-29T12:00:00.000Z" });
  const satir = hareket(db, hasta, { memberId: yakin, memberName: "Canan Beker", amountKurus: 100 });
  deleteMember(db, yakin);
  const kalan = getMovement(db, satir);
  assert.equal(kalan.member_name, "Canan Beker");
  assert.equal(kalan.customer_id, hasta);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM family_members WHERE id = ?").get(yakin).n, 0);
  db.close();
});

test("seçilen satırlar başka karta gider, yakın adı satırda kalır", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aktar-satir-")), "v.db");
  const db = openDatabase(file);
  const ahmet = kart(db, "Ahmet Beker");
  const sevim = kart(db, "Sevim Bulut");
  const bir = hareket(db, ahmet, { memberName: "Eşi", amountKurus: 35000, content: "Muayene" });
  const iki = hareket(db, ahmet, { memberName: "Ahmet Beker", amountKurus: 10000, createdAt: "2026-11-29T13:00:00.000Z" });
  const iskonto = hareket(db, ahmet, { type: "iskonto", memberName: "Ahmet Beker", amountKurus: 500, createdAt: "2026-11-29T13:00:00.000Z" });
  const adet = aktarHareketler(db, ahmet, sevim, [bir]);
  assert.equal(adet.adet, 1);
  assert.deepEqual(adet.ids, [bir]);
  assert.equal(getMovement(db, bir).customer_id, sevim);
  assert.equal(getMovement(db, bir).member_name, "Eşi");
  assert.equal(getMovement(db, bir).member_id, null);
  assert.equal(getMovement(db, iki).customer_id, ahmet);
  assert.equal(getMovement(db, iskonto).customer_id, ahmet);
  const hepsi = aktarHareketler(db, ahmet, sevim, []);
  assert.equal(hepsi.adet, 2);
  assert.deepEqual([...hepsi.ids].sort((a, b) => a - b), [iki, iskonto].sort((a, b) => a - b));
  assert.equal(getMovement(db, iki).customer_id, sevim);
  assert.equal(getMovement(db, iskonto).customer_id, sevim);
  assert.equal(aktarHareketler(db, ahmet, sevim, [iki]).adet, 0);
  assert.equal(getMovement(db, iki).customer_id, sevim);
  db.close();
});

test("hasta isim, telefon ve tc ile bulunur", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hasta-ara-")), "v.db");
  const db = openDatabase(file);
  const ahmet = kart(db, "Ahmet Beker");
  const sevim = kart(db, "Sevim Bulut");
  updateCustomer(db, ahmet, { phone: "5551234569", tc: "10000000146" });
  updateCustomer(db, sevim, { phone: "5320001122", tc: "" });
  assert.deepEqual(searchCustomers(db, "sevim").map((row) => row.id), [sevim]);
  assert.deepEqual(searchCustomers(db, "555123").map((row) => row.id), [ahmet]);
  assert.deepEqual(searchCustomers(db, "10000000146").map((row) => row.id), [ahmet]);
  addMember(db, { customerId: ahmet, name: "Sevim Beker", relation: "Eşi", tc: "11111111110", createdAt: "2026-11-29T12:00:00.000Z" });
  assert.deepEqual(searchCustomers(db, "11111111110").map((row) => row.id), [ahmet]);
  assert.equal(searchCustomers(db, "11111111110")[0].family[0].tc, "11111111110");
  db.close();
});

test("yeniden açılan kart görülene kadar listede kalır", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aktif-uyari-")), "v.db");
  const db = openDatabase(file);
  addAktifUyari(db, {
    at: "2026-11-29T18:00:00.000Z",
    userName: "Ayhan",
    machine: "Ana makina",
    customerId: 4,
    customerName: "Cem Tutar",
    ozet: "Cem Tutar kartı yeniden açıldı.",
  });
  assert.equal(countAktifUyari(db), 1);
  const satir = listAktifUyari(db)[0];
  assert.match(satir.ozet, /yeniden açıldı/);
  markAktifGoruldu(db, satir.id);
  assert.equal(countAktifUyari(db), 0);
  db.close();
});

test("terminal aktarımı görülene kadar listede kalır", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aktar-uyari-")), "v.db");
  const db = openDatabase(file);
  addAktarimUyari(db, {
    at: "2026-11-29T16:00:00.000Z",
    userName: "Kasiyer",
    machine: "PC2",
    kaynakId: 2,
    kaynakAd: "Sevim Bulut",
    hedefId: 1,
    hedefAd: "Ahmet Beker",
    adet: 3,
    ozet: "3 kayıt Sevim Bulut kartından Ahmet Beker kartına aktarıldı.",
  });
  assert.equal(countAktarimUyari(db), 1);
  const satir = listAktarimUyari(db)[0];
  assert.match(satir.ozet, /Ahmet Beker/);
  markAktarimGoruldu(db, satir.id);
  assert.equal(countAktarimUyari(db), 0);
  db.close();
});

test("aktarılan ekstre satırları sonradan okunur", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aktar-detay-")), "v.db");
  const db = openDatabase(file);
  const ahmet = kart(db, "Ahmet Beker");
  const sevim = kart(db, "Sevim Bulut");
  const satir = hareket(db, ahmet, { memberName: "Eşi", amountKurus: 35000, content: "Muayene" });
  const sonuc = aktarHareketler(db, ahmet, sevim, [satir]);
  addAktarimUyari(db, {
    at: "2026-11-29T16:00:00.000Z",
    userName: "Kasiyer",
    machine: "PC2",
    kaynakId: ahmet,
    kaynakAd: "Ahmet Beker",
    hedefId: sevim,
    hedefAd: "Sevim Bulut",
    adet: sonuc.adet,
    ozet: "1 kayıt Ahmet Beker kartından Sevim Bulut kartına aktarıldı.",
    hareketIds: sonuc.ids.join(","),
  });
  const uyari = listAktarimUyari(db)[0];
  const detay = aktarimDetay(db, uyari.id);
  assert.equal(detay.satirlar.length, 1);
  assert.equal(detay.satirlar[0].content, "Muayene");
  assert.equal(detay.satirlar[0].member_name, "Eşi");
  assert.equal(detay.satirlar[0].customer_id, sevim);
  assert.equal(detay.satirlar[0].amount_kurus, 35000);
  db.close();
});

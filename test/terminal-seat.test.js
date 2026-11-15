import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";
import { openDatabase } from "../src/db.js";
import { fileAnchor, openLicenseStore } from "../src/license-store.js";
import { deviceIdFromKey, openSeatStore } from "../src/terminal-seat.js";
import { APP_VERSION } from "../src/version.js";
import { signDocument, testKeyPair } from "./license-sign.js";

const OZET = "ab".repeat(32);

function device() {
  const pair = crypto.generateKeyPairSync("ed25519");
  const der = pair.publicKey.export({ type: "spki", format: "der" });
  const anahtar = der.subarray(der.length - 32).toString("base64");
  return {
    anahtar,
    sign(message) {
      return crypto.sign(null, Buffer.from(message), pair.privateKey).toString("base64");
    },
  };
}

function harness(koltuk = 2) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-koltuk-"));
  const keys = testKeyPair();
  const license = openLicenseStore({
    file: path.join(root, "lisans.durum"),
    anchor: fileAnchor(path.join(root, "lisans.sira")),
    publicKey: keys.publicKey,
  });
  license.accept(signDocument({
    tur: "ana", numara: "ECZANE0001", sira: 1, sure: "suresiz", koltuk, ozet: OZET,
  }, keys.privateKey));
  const seats = openSeatStore({
    license,
    file: path.join(root, "cihaz.koltuk"),
    nesil: path.join(root, "cihaz.nesil"),
  });
  return { root, keys, license, seats };
}

function readSeatFile(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "cihaz.koltuk"), "utf8"));
}

test("ilk terminal koltuğu alır, aynı cihaz aynı koltuğu kullanır", async () => {
  const { root, seats } = harness(2);
  const first = device();
  const taken = await seats.claim(first.anahtar, "ECZANE0001");
  assert.equal(taken.no, 1);
  assert.equal(taken.cihaz, deviceIdFromKey(first.anahtar));
  const again = await seats.claim(first.anahtar, "ECZANE0001");
  assert.equal(again.no, 1);
  assert.equal(readSeatFile(root).koltuklar.length, 1);
  assert.equal(fs.readFileSync(path.join(root, "cihaz.nesil"), "utf8").trim(), "1");
});

test("son boş koltuk verilir, dolunca ve iptalde yeni cihaz giremez", async () => {
  const { root, keys, license, seats } = harness(1);
  const first = device();
  const second = device();
  assert.equal((await seats.claim(first.anahtar, "ECZANE0001")).no, 1);
  await assert.rejects(seats.claim(second.anahtar, "ECZANE0001"), (error) => error.code === "koltuk");
  license.accept(signDocument({
    tur: "kota", numara: "ECZANE0001", sira: 2, sure: "suresiz", koltuk: 2, ozet: OZET,
  }, keys.privateKey));
  assert.equal((await seats.claim(second.anahtar, "ECZANE0001")).no, 2);
  const blocked = device();
  license.accept(signDocument({
    tur: "cihaz", numara: "ECZANE0001", sira: 3, sure: "suresiz", koltuk: 2, ozet: OZET,
    eskiCihaz: deviceIdFromKey(blocked.anahtar), yeniAnahtar: device().anahtar,
  }, keys.privateKey));
  await assert.rejects(seats.claim(blocked.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
  assert.equal(readSeatFile(root).koltuklar.some((item) => item.cihaz === deviceIdFromKey(blocked.anahtar)), false);
});

test("eşzamanlı talepler aynı koltuğu vermez", async () => {
  const { seats } = harness(2);
  const left = device();
  const right = device();
  const [a, b] = await Promise.all([
    seats.claim(left.anahtar, "ECZANE0001"),
    seats.claim(right.anahtar, "ECZANE0001"),
  ]);
  assert.notEqual(a.no, b.no);
  assert.notEqual(a.cihaz, b.cihaz);
  const [again, other] = await Promise.all([
    seats.claim(left.anahtar, "ECZANE0001"),
    seats.claim(left.anahtar, "ECZANE0001"),
  ]);
  assert.equal(again.no, a.no);
  assert.equal(other.no, a.no);
});

test("eski veritabanı ve eski koltuk dosyası tahsisi geri alamaz", async () => {
  const { root, keys, seats } = harness(2);
  const dbFile = path.join(root, "v.db");
  const db = openDatabase(dbFile);
  db.close();
  const before = fs.readFileSync(dbFile);
  const first = device();
  const second = device();
  const taken = await seats.claim(first.anahtar, "ECZANE0001");
  const snapshot = fs.readFileSync(path.join(root, "cihaz.koltuk"));
  await seats.claim(second.anahtar, "ECZANE0001");
  fs.writeFileSync(dbFile, before);
  const restored = openDatabase(dbFile);
  restored.close();
  assert.equal(fs.readFileSync(dbFile).includes(Buffer.from(taken.cihaz)), false);
  fs.writeFileSync(path.join(root, "cihaz.koltuk"), snapshot);
  const reopened = openSeatStore({
    license: openLicenseStore({
      file: path.join(root, "lisans.durum"),
      anchor: fileAnchor(path.join(root, "lisans.sira")),
      publicKey: keys.publicKey,
    }),
    file: path.join(root, "cihaz.koltuk"),
    nesil: path.join(root, "cihaz.nesil"),
  });
  await assert.rejects(reopened.claim(first.anahtar, "ECZANE0001"), (error) => error.code === "kayit");
  assert.equal(fs.readFileSync(path.join(root, "cihaz.nesil"), "utf8").trim(), "2");
});

test("lisansla çelişen koltuk dosyası güvenilir sayılmaz", async () => {
  const { root, seats } = harness(1);
  const first = device();
  await seats.claim(first.anahtar, "ECZANE0001");
  const broken = readSeatFile(root);
  broken.numara = "BASKA0001";
  fs.writeFileSync(path.join(root, "cihaz.koltuk"), JSON.stringify(broken));
  await assert.rejects(seats.claim(first.anahtar, "ECZANE0001"), (error) => error.code === "kayit");
  await assert.rejects(seats.claim(device().anahtar, "BASKA0001"), (error) => error.code === "lisans");
});

test("geçerli lisansta terminal bileti koltuk bağlar, ana makine bağlamaz", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-koltuk-http-"));
  const keys = testKeyPair();
  const license = openLicenseStore({
    file: path.join(root, "lisans.durum"),
    anchor: fileAnchor(path.join(root, "lisans.sira")),
    publicKey: keys.publicKey,
  });
  license.accept(signDocument({
    tur: "ana", numara: "ECZANE0001", sira: 1, sure: "suresiz", koltuk: 1, ozet: OZET,
  }, keys.privateKey));
  const port = 8836;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DISCOVER_PORT: "8837",
      VERESIYE_DATA: path.join(root, "v.db"),
      VERESIYE_BACKUP: path.join(root, "yedek"),
      VERESIYE_LISANS_ANAHTAR: keys.publicKey,
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
      child.stdout.on("data", () => {
        if (log.includes("Veresiye hazır")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const call = async (urlPath, body) => {
      const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
      });
      return { status: response.status, body: await response.json() };
    };
    const setup = await call("/api/setup", {
      displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili",
    });
    assert.equal(setup.status, 200);
    const ticketFor = async (terminal) => {
      const asked = await call("/api/terminal/soru", {});
      const signed = await call("/api/terminal/imza", {
        soruId: asked.body.soruId,
        acikAnahtar: terminal.anahtar,
        imza: terminal.sign(asked.body.soru),
      });
      assert.equal(signed.status, 200);
      assert.equal(signed.body.lisans, "ECZANE0001");
      return signed.body.bilet;
    };
    const owner = await call("/api/login", { username: "eczaci", password: "giris", machine: "Ana makina" });
    assert.equal(owner.status, 200);
    assert.equal(fs.existsSync(path.join(root, "cihaz.koltuk")), false);
    const bare = await call("/api/login", { username: "eczaci", password: "giris", machine: "PC2" });
    assert.equal(bare.status, 401);
    const invalid = await call("/api/login", { username: "eczaci", password: "giris", machine: "PC2", bilet: "yok" });
    assert.equal(invalid.status, 401);
    const first = device();
    const other = device();
    const bilet = await ticketFor(first);
    const entered = await call("/api/login", {
      username: "eczaci", password: "giris", machine: "PC2", bilet, cihaz: other.anahtar,
    });
    assert.equal(entered.status, 200);
    const stored = readSeatFile(root);
    assert.equal(stored.koltuklar.length, 1);
    assert.equal(stored.koltuklar[0].cihaz, deviceIdFromKey(first.anahtar));
    assert.notEqual(stored.koltuklar[0].anahtar, other.anahtar);
    const reused = await ticketFor(first);
    const same = await call("/api/login", { username: "eczaci", password: "giris", machine: "PC2", bilet: reused });
    assert.equal(same.status, 200);
    assert.equal(readSeatFile(root).koltuklar.length, 1);
    const full = await ticketFor(other);
    const rejected = await call("/api/login", { username: "eczaci", password: "giris", machine: "PC2", bilet: full });
    assert.equal(rejected.status, 401);
    const screen = fs.readFileSync(path.join("src", "server.js"), "utf8");
    assert.equal(screen.includes("/api/terminal/koltuk"), false);
    assert.equal(APP_VERSION, "1.1.3");
  } finally {
    if (child.exitCode === null) child.kill();
  }
});

test("silinen veya sahte güncel iptal satırı imzalı geçmişten kurulur", async () => {
  const { root, keys, seats } = harness(1);
  const holder = device();
  const outsider = device();
  const id = deviceIdFromKey(holder.anahtar);
  await seats.claim(holder.anahtar, "ECZANE0001");
  await seats.applyDocument(signDocument({
    tur: "iptal", numara: "ECZANE0001", sira: 2, sure: "suresiz", koltuk: 1, ozet: OZET, eskiCihaz: id, koltukNo: 1,
  }, keys.privateKey));
  const seatFile = path.join(root, "cihaz.koltuk");
  const nesilFile = path.join(root, "cihaz.nesil");
  const removed = readSeatFile(root);
  removed.koltuklar = [];
  fs.writeFileSync(seatFile, JSON.stringify(removed));
  await seats.reconcile();
  let stored = readSeatFile(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].no, 1);
  assert.equal(stored.koltuklar[0].durum, "iptal");
  assert.equal(stored.koltuklar[0].cihaz, id);
  assert.equal(stored.gecmis.filter((item) => item.durum === "iptal").length, 1);
  const nesil = fs.readFileSync(nesilFile, "utf8");
  await seats.reconcile();
  assert.equal(fs.readFileSync(nesilFile, "utf8"), nesil);
  assert.equal(readSeatFile(root).gecmis.filter((item) => item.durum === "iptal").length, 1);
  await assert.rejects(seats.claim(holder.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
  await assert.rejects(seats.claim(outsider.anahtar, "ECZANE0001"), (error) => error.code === "koltuk");
  const current = readSeatFile(root);
  const forgedNesil = current.nesil + 5;
  fs.writeFileSync(seatFile, JSON.stringify({
    ...current,
    sira: current.sira,
    nesil: forgedNesil,
    koltuklar: [{ no: 1, cihaz: id, anahtar: holder.anahtar, durum: "acik" }],
    gecmis: [],
  }));
  fs.writeFileSync(nesilFile, `${forgedNesil}\n`);
  await seats.reconcile();
  stored = readSeatFile(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].no, 1);
  assert.equal(stored.koltuklar[0].durum, "iptal");
  assert.equal(stored.koltuklar[0].cihaz, id);
  await assert.rejects(seats.claim(holder.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
  await assert.rejects(seats.claim(device().anahtar, "ECZANE0001"), (error) => error.code === "koltuk");
});

test("silinen veya sahte güncel devir satırı imzalı geçmişten kurulur", async () => {
  const { root, keys, seats } = harness(1);
  const holder = device();
  const next = device();
  const outsider = device();
  const oldId = deviceIdFromKey(holder.anahtar);
  const nextId = deviceIdFromKey(next.anahtar);
  await seats.claim(holder.anahtar, "ECZANE0001");
  await seats.applyDocument(signDocument({
    tur: "devir", numara: "ECZANE0001", sira: 2, sure: "suresiz", koltuk: 1, ozet: OZET,
    eskiCihaz: oldId, yeniCihaz: nextId, koltukNo: 1,
  }, keys.privateKey));
  const seatFile = path.join(root, "cihaz.koltuk");
  const nesilFile = path.join(root, "cihaz.nesil");
  const removed = readSeatFile(root);
  removed.koltuklar = [];
  fs.writeFileSync(seatFile, JSON.stringify(removed));
  await seats.reconcile();
  let stored = readSeatFile(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].no, 1);
  assert.equal(stored.koltuklar[0].durum, "bekleyen");
  assert.equal(stored.koltuklar[0].cihaz, nextId);
  assert.equal(stored.gecmis.filter((item) => item.durum === "devir").length, 1);
  const nesil = fs.readFileSync(nesilFile, "utf8");
  await seats.reconcile();
  assert.equal(fs.readFileSync(nesilFile, "utf8"), nesil);
  assert.equal(readSeatFile(root).gecmis.filter((item) => item.durum === "devir").length, 1);
  await assert.rejects(seats.claim(holder.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
  await assert.rejects(seats.claim(outsider.anahtar, "ECZANE0001"), (error) => error.code === "koltuk");
  const current = readSeatFile(root);
  const forgedNesil = current.nesil + 5;
  fs.writeFileSync(seatFile, JSON.stringify({
    ...current,
    nesil: forgedNesil,
    koltuklar: [{ no: 1, cihaz: oldId, anahtar: holder.anahtar, durum: "acik" }],
    gecmis: [],
  }));
  fs.writeFileSync(nesilFile, `${forgedNesil}\n`);
  await seats.reconcile();
  stored = readSeatFile(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].no, 1);
  assert.equal(stored.koltuklar[0].durum, "bekleyen");
  assert.equal(stored.koltuklar[0].cihaz, nextId);
  await assert.rejects(seats.claim(holder.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
  await assert.rejects(seats.claim(device().anahtar, "ECZANE0001"), (error) => error.code === "koltuk");
  const bound = await seats.claim(next.anahtar, "ECZANE0001");
  assert.equal(bound.no, 1);
  assert.equal(readSeatFile(root).koltuklar[0].anahtar, next.anahtar);
});

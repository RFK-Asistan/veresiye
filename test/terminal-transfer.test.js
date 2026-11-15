import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";
import { fileAnchor, openLicenseStore } from "../src/license-store.js";
import { deviceIdFromKey, openSeatStore } from "../src/terminal-seat.js";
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

function harness(koltuk = 1) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-devir-"));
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

function readSeat(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "cihaz.koltuk"), "utf8"));
}

function paper(extra) {
  return {
    numara: "ECZANE0001",
    sure: "suresiz",
    koltuk: 1,
    ozet: OZET,
    ...extra,
  };
}

test("geçersiz imza ve eski sıra reddedilir", async () => {
  const { root, keys, seats } = harness(1);
  const holder = device();
  await seats.claim(holder.anahtar, "ECZANE0001");
  const before = fs.readFileSync(path.join(root, "lisans.sira"), "utf8");
  const broken = signDocument(paper({
    tur: "iptal", sira: 2, eskiCihaz: deviceIdFromKey(holder.anahtar), koltukNo: 1,
  }), keys.privateKey);
  broken.imza = `${broken.imza.slice(0, -2)}AA`;
  await assert.rejects(seats.applyDocument(broken), (error) => error.code === "imza");
  const iptal = signDocument(paper({
    tur: "iptal", sira: 2, eskiCihaz: deviceIdFromKey(holder.anahtar), koltukNo: 1,
  }), keys.privateKey);
  await seats.applyDocument(iptal);
  await assert.rejects(seats.applyDocument(iptal), (error) => error.code === "sira");
  assert.equal(readSeat(root).koltuklar.length, 1);
  assert.equal(fs.readFileSync(path.join(root, "lisans.sira"), "utf8") !== before, true);
  const sequence = fs.readFileSync(path.join(root, "lisans.sira"), "utf8");
  const stored = readSeat(root);
  await assert.rejects(seats.applyDocument(signDocument(paper({
    tur: "iptal", sira: 3, eskiCihaz: deviceIdFromKey(holder.anahtar), koltukNo: 1,
  }), keys.privateKey)), (error) => error.code === "cihaz");
  assert.equal(fs.readFileSync(path.join(root, "lisans.sira"), "utf8"), sequence);
  assert.deepEqual(readSeat(root), stored);
});

test("iptal edilen koltuk boşalmaz ve cihaz giremez", async () => {
  const { root, keys, seats } = harness(2);
  const first = device();
  const second = device();
  const outsider = device();
  assert.equal((await seats.claim(first.anahtar, "ECZANE0001")).no, 1);
  assert.equal((await seats.claim(second.anahtar, "ECZANE0001")).no, 2);
  const published = await seats.applyDocument(signDocument(paper({
    tur: "iptal", sira: 2, koltuk: 2, eskiCihaz: deviceIdFromKey(first.anahtar), koltukNo: 1,
  }), keys.privateKey));
  assert.equal(published.numara, "ECZANE0001");
  assert.equal(published.koltuk, 2);
  assert.equal(published.sure, "suresiz");
  assert.equal(published.bitis, null);
  assert.equal(published.iptaller.includes(deviceIdFromKey(first.anahtar)), true);
  const stored = readSeat(root);
  assert.equal(stored.koltuklar.length, 2);
  assert.equal(stored.koltuklar.find((item) => item.no === 1).durum, "iptal");
  assert.equal(stored.koltuklar.find((item) => item.no === 1).cihaz, deviceIdFromKey(first.anahtar));
  assert.equal(stored.gecmis.some((item) => item.no === 1 && item.durum === "iptal"), true);
  await assert.rejects(seats.claim(first.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
  await assert.rejects(seats.claim(outsider.anahtar, "ECZANE0001"), (error) => error.code === "koltuk");
  assert.equal(readSeat(root).koltuklar.map((item) => item.no).join(","), "1,2");
});

test("devir aynı koltuk numarasını yeni cihaza verir", async () => {
  const { root, keys, seats } = harness(1);
  const current = device();
  const next = device();
  const stranger = device();
  await seats.claim(current.anahtar, "ECZANE0001");
  await assert.rejects(seats.applyDocument(signDocument(paper({
    tur: "devir", sira: 2, eskiCihaz: deviceIdFromKey(current.anahtar), yeniCihaz: deviceIdFromKey(next.anahtar), koltukNo: 2,
  }), keys.privateKey)), (error) => error.code === "koltuk");
  assert.equal(fs.readFileSync(path.join(root, "lisans.sira"), "utf8").trim(), "1");
  const published = await seats.applyDocument(signDocument(paper({
    tur: "devir", sira: 2, eskiCihaz: deviceIdFromKey(current.anahtar), yeniCihaz: deviceIdFromKey(next.anahtar), koltukNo: 1,
  }), keys.privateKey));
  assert.equal(published.bitis, null);
  assert.equal(published.koltuk, 1);
  assert.equal(published.iptaller.includes(deviceIdFromKey(current.anahtar)), true);
  let stored = readSeat(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].no, 1);
  assert.equal(stored.koltuklar[0].durum, "bekleyen");
  assert.equal(stored.koltuklar[0].cihaz, deviceIdFromKey(next.anahtar));
  assert.equal(stored.gecmis.some((item) => item.durum === "devir" && item.no === 1), true);
  await assert.rejects(seats.claim(current.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
  await assert.rejects(seats.claim(stranger.anahtar, "ECZANE0001"), (error) => error.code === "koltuk");
  const bound = await seats.claim(next.anahtar, "ECZANE0001");
  assert.equal(bound.no, 1);
  stored = readSeat(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].durum, "acik");
  assert.equal(stored.koltuklar[0].anahtar, next.anahtar);
});

test("yarım kalan devir imzalı geçmişten tamamlanır", async () => {
  const { root, keys, license, seats } = harness(1);
  const current = device();
  const next = device();
  await seats.claim(current.anahtar, "ECZANE0001");
  const envelope = signDocument(paper({
    tur: "devir", sira: 2, eskiCihaz: deviceIdFromKey(current.anahtar), yeniCihaz: deviceIdFromKey(next.anahtar), koltukNo: 1,
  }), keys.privateKey);
  license.accept(envelope);
  assert.equal(readSeat(root).koltuklar[0].durum, "acik");
  await seats.reconcile();
  assert.equal(readSeat(root).koltuklar.length, 1);
  assert.equal(readSeat(root).koltuklar[0].durum, "bekleyen");
  assert.equal(readSeat(root).koltuklar[0].cihaz, deviceIdFromKey(next.anahtar));
  await seats.reconcile();
  assert.equal(readSeat(root).koltuklar.length, 1);
  assert.equal(readSeat(root).gecmis.filter((item) => item.durum === "devir").length, 1);
  await assert.rejects(seats.claim(current.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
});

test("eski koltuk dosyası ve nesil demiri iptali geri alamaz", async () => {
  const { root, keys, seats } = harness(1);
  const current = device();
  await seats.claim(current.anahtar, "ECZANE0001");
  const seatCopy = fs.readFileSync(path.join(root, "cihaz.koltuk"));
  const nesilCopy = fs.readFileSync(path.join(root, "cihaz.nesil"));
  await seats.applyDocument(signDocument(paper({
    tur: "iptal", sira: 2, eskiCihaz: deviceIdFromKey(current.anahtar), koltukNo: 1,
  }), keys.privateKey));
  fs.writeFileSync(path.join(root, "cihaz.koltuk"), seatCopy);
  fs.writeFileSync(path.join(root, "cihaz.nesil"), nesilCopy);
  await seats.reconcile();
  const stored = readSeat(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].no, 1);
  assert.equal(stored.koltuklar[0].durum, "iptal");
  assert.equal(stored.koltuklar[0].cihaz, deviceIdFromKey(current.anahtar));
  await assert.rejects(seats.claim(current.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
});

test("eşzamanlı devirler aynı koltuğu ikiye ayırmaz", async () => {
  const { root, keys, seats } = harness(1);
  const current = device();
  const left = device();
  const right = device();
  await seats.claim(current.anahtar, "ECZANE0001");
  const docs = [left, right].map((item, index) => signDocument(paper({
    tur: "devir",
    sira: index + 2,
    eskiCihaz: deviceIdFromKey(current.anahtar),
    yeniCihaz: deviceIdFromKey(item.anahtar),
    koltukNo: 1,
  }), keys.privateKey));
  const outcomes = await Promise.all(docs.map((envelope) => (
    seats.applyDocument(envelope).then(() => "ok", (error) => error.code)
  )));
  assert.equal(outcomes.filter((item) => item === "ok").length, 1);
  const stored = readSeat(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].no, 1);
  const winner = stored.koltuklar[0].cihaz;
  assert.equal(winner === deviceIdFromKey(left.anahtar) || winner === deviceIdFromKey(right.anahtar), true);
});

test("bekleyen devir yeni imzalı belgeyle düzelir", async () => {
  const { root, keys, seats } = harness(1);
  const current = device();
  const wrong = device();
  const right = device();
  const oldId = deviceIdFromKey(current.anahtar);
  const wrongId = deviceIdFromKey(wrong.anahtar);
  const rightId = deviceIdFromKey(right.anahtar);
  await seats.claim(current.anahtar, "ECZANE0001");
  await seats.applyDocument(signDocument(paper({
    tur: "devir", sira: 2, eskiCihaz: oldId, yeniCihaz: wrongId, koltukNo: 1,
  }), keys.privateKey));
  const published = await seats.applyDocument(signDocument(paper({
    tur: "devir", sira: 3, eskiCihaz: wrongId, yeniCihaz: rightId, koltukNo: 1,
  }), keys.privateKey));
  assert.equal(published.numara, "ECZANE0001");
  assert.equal(published.koltuk, 1);
  assert.equal(published.bitis, null);
  assert.equal(published.iptaller.includes(oldId), true);
  assert.equal(published.iptaller.includes(wrongId), true);
  let stored = readSeat(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].no, 1);
  assert.equal(stored.koltuklar[0].durum, "bekleyen");
  assert.equal(stored.koltuklar[0].cihaz, rightId);
  assert.equal(stored.gecmis.filter((item) => item.durum === "devir").length, 2);
  await assert.rejects(seats.claim(current.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
  await assert.rejects(seats.claim(wrong.anahtar, "ECZANE0001"), (error) => error.code === "iptal");
  await assert.rejects(seats.claim(device().anahtar, "ECZANE0001"), (error) => error.code === "koltuk");
  const sequence = fs.readFileSync(path.join(root, "lisans.sira"), "utf8");
  await assert.rejects(seats.applyDocument(signDocument(paper({
    tur: "devir", sira: 4, eskiCihaz: rightId, yeniCihaz: oldId, koltukNo: 1,
  }), keys.privateKey)), (error) => error.code === "cihaz");
  assert.equal(fs.readFileSync(path.join(root, "lisans.sira"), "utf8"), sequence);
  assert.equal(readSeat(root).koltuklar[0].cihaz, rightId);
  assert.equal(readSeat(root).koltuklar[0].durum, "bekleyen");
  const bound = await seats.claim(right.anahtar, "ECZANE0001");
  assert.equal(bound.no, 1);
  stored = readSeat(root);
  assert.equal(stored.koltuklar.length, 1);
  assert.equal(stored.koltuklar[0].anahtar, right.anahtar);
  assert.equal(stored.koltuklar[0].durum, "acik");
});

function startServer(port, discoverPort, root, extra) {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DISCOVER_PORT: String(discoverPort),
      VERESIYE_DATA: path.join(root, "v.db"),
      VERESIYE_BACKUP: path.join(root, "yedek"),
      ...extra,
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 10000);
    child.stdout.on("data", () => {
      if (log.includes("Veresiye hazır")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return { child, ready };
}

async function stop(child) {
  if (child.exitCode !== null) return;
  await new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill();
  });
}

test("personel belge gönderemez, yeni cihaz imzalı biletle bağlanır", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-devir-http-"));
  const keys = testKeyPair();
  const license = openLicenseStore({
    file: path.join(root, "lisans.durum"),
    anchor: fileAnchor(path.join(root, "lisans.sira")),
    publicKey: keys.publicKey,
  });
  license.accept(signDocument({
    tur: "ana", numara: "ECZANE0001", sira: 1, sure: "suresiz", koltuk: 1, ozet: OZET,
  }, keys.privateKey));
  const { child, ready } = startServer(8871, 8872, root, { VERESIYE_LISANS_ANAHTAR: keys.publicKey });
  const call = async (urlPath, options = {}) => {
    const response = await fetch(`http://127.0.0.1:8871${urlPath}`, {
      method: options.method || "GET",
      headers: {
        "Content-Type": "application/json",
        ...(options.cookie ? { Cookie: options.cookie } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    return {
      status: response.status,
      data: await response.json(),
      cookie: setCookie[0]?.split(";")[0] || options.cookie,
    };
  };
  const ticketFor = async (terminal) => {
    const asked = await call("/api/terminal/soru", { method: "POST", body: {} });
    const signed = await call("/api/terminal/imza", {
      method: "POST",
      body: { soruId: asked.data.soruId, acikAnahtar: terminal.anahtar, imza: terminal.sign(asked.data.soru) },
    });
    assert.equal(signed.status, 200);
    return signed.data.bilet;
  };
  try {
    await ready;
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(setup.status, 200);
    const staff = await call("/api/staff", {
      method: "POST",
      cookie: setup.cookie,
      body: { displayName: "Ayşe", username: "ayse", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(staff.status, 200);
    const assigned = await call("/api/machines", {
      method: "POST",
      cookie: setup.cookie,
      body: { actionPassword: "yetkili", machines: { PC2: staff.data.id } },
    });
    assert.equal(assigned.status, 200);
    const current = device();
    const next = device();
    const entered = await call("/api/login", {
      method: "POST",
      body: { username: "ayse", password: "giris", machine: "PC2", bilet: await ticketFor(current) },
    });
    assert.equal(entered.status, 200);
    const envelope = signDocument(paper({
      tur: "devir",
      sira: 2,
      eskiCihaz: deviceIdFromKey(current.anahtar),
      yeniCihaz: deviceIdFromKey(next.anahtar),
      koltukNo: 1,
    }), keys.privateKey);
    const denied = await call("/api/lisans/belge", { method: "POST", cookie: entered.cookie, body: envelope });
    assert.equal(denied.status, 403);
    const forged = { ...envelope, imza: `${envelope.imza.slice(0, -2)}AA` };
    const invalid = await call("/api/lisans/belge", { method: "POST", cookie: setup.cookie, body: forged });
    assert.equal(invalid.status, 400);
    const moved = await call("/api/lisans/belge", { method: "POST", cookie: setup.cookie, body: envelope });
    assert.equal(moved.status, 200);
    assert.equal(moved.data.numara, "ECZANE0001");
    assert.equal(moved.data.koltuk, 1);
    assert.equal(moved.data.iptaller.includes(deviceIdFromKey(current.anahtar)), true);
    const again = await call("/api/lisans/belge", { method: "POST", cookie: setup.cookie, body: envelope });
    assert.equal(again.status, 400);
    const oldLogin = await call("/api/login", {
      method: "POST",
      body: { username: "ayse", password: "giris", machine: "PC2", bilet: await ticketFor(current) },
    });
    assert.equal(oldLogin.status, 401);
    const fresh = await call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "PC2", bilet: await ticketFor(next) },
    });
    assert.equal(fresh.status, 200);
    const stored = readSeat(root);
    assert.equal(stored.koltuklar.length, 1);
    assert.equal(stored.koltuklar[0].no, 1);
    assert.equal(stored.koltuklar[0].cihaz, deviceIdFromKey(next.anahtar));
    assert.equal(stored.koltuklar[0].anahtar, next.anahtar);
  } finally {
    await stop(child);
  }
});

test("süresi dolmuş lisansta yenileme belgesi işlenir", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-yenileme-http-"));
  const keys = testKeyPair();
  const license = openLicenseStore({
    file: path.join(root, "lisans.durum"),
    anchor: fileAnchor(path.join(root, "lisans.sira")),
    publicKey: keys.publicKey,
  });
  license.accept(signDocument({
    tur: "ana", numara: "ECZANE0001", sira: 1, sure: "sureli", bitis: "2026-11-16", koltuk: 0, ozet: OZET,
  }, keys.privateKey));
  const { child, ready } = startServer(8873, 8874, root, {
    VERESIYE_LISANS_ANAHTAR: keys.publicKey,
    VERESIYE_LISANS_BUGUN: "2026-11-16",
  });
  const call = async (urlPath, options = {}) => {
    const response = await fetch(`http://127.0.0.1:8873${urlPath}`, {
      method: options.method || "GET",
      headers: {
        "Content-Type": "application/json",
        ...(options.cookie ? { Cookie: options.cookie } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    return {
      status: response.status,
      data: await response.json(),
      cookie: setCookie[0]?.split(";")[0] || options.cookie,
    };
  };
  try {
    await ready;
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(setup.status, 200);
    const first = await call("/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { name: "Cemal Can", phone: "5321112256", note: "" },
    });
    assert.equal(first.status, 200);
    const expired = await call("/api/lisans/belge", {
      method: "POST",
      cookie: setup.cookie,
      body: signDocument({
        tur: "yenileme", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2026-11-15", koltuk: 0, ozet: OZET,
      }, keys.privateKey),
    });
    assert.equal(expired.status, 200);
    assert.equal(expired.data.bitis, "2026-11-15");
    assert.equal(expired.data.koltuk, 0);
    const blocked = await call("/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { name: "Yeni Hasta", phone: "5321112266", note: "" },
    });
    assert.equal(blocked.status, 403);
    const renewed = await call("/api/lisans/belge", {
      method: "POST",
      cookie: setup.cookie,
      body: signDocument({
        tur: "yenileme", numara: "ECZANE0001", sira: 3, sure: "sureli", bitis: "2026-12-01", koltuk: 0, ozet: OZET,
      }, keys.privateKey),
    });
    assert.equal(renewed.status, 200);
    assert.equal(renewed.data.numara, "ECZANE0001");
    assert.equal(renewed.data.bitis, "2026-12-01");
    const opened = await call("/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { name: "Ayşe Can", phone: "5321112277", note: "" },
    });
    assert.equal(opened.status, 200);
  } finally {
    await stop(child);
  }
});

async function expiredSeatDocument(port, discoverPort, tur) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-sure-belge-"));
  const keys = testKeyPair();
  const license = openLicenseStore({
    file: path.join(root, "lisans.durum"),
    anchor: fileAnchor(path.join(root, "lisans.sira")),
    publicKey: keys.publicKey,
  });
  license.accept(signDocument({
    tur: "ana", numara: "ECZANE0001", sira: 1, sure: "sureli", bitis: "2026-11-16", koltuk: 1, ozet: OZET,
  }, keys.privateKey));
  const { child, ready } = startServer(port, discoverPort, root, {
    VERESIYE_LISANS_ANAHTAR: keys.publicKey,
    VERESIYE_LISANS_BUGUN: "2026-11-16",
  });
  const call = async (urlPath, options = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method: options.method || "GET",
      headers: {
        "Content-Type": "application/json",
        ...(options.cookie ? { Cookie: options.cookie } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    return {
      status: response.status,
      data: await response.json(),
      cookie: setCookie[0]?.split(";")[0] || options.cookie,
    };
  };
  const ticketFor = async (terminal) => {
    const asked = await call("/api/terminal/soru", { method: "POST", body: {} });
    const signed = await call("/api/terminal/imza", {
      method: "POST",
      body: { soruId: asked.data.soruId, acikAnahtar: terminal.anahtar, imza: terminal.sign(asked.data.soru) },
    });
    assert.equal(signed.status, 200);
    return signed.data.bilet;
  };
  const current = device();
  const next = device();
  try {
    await ready;
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(setup.status, 200);
    const patient = await call("/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { name: "Cemal Can", phone: "5321112256", note: "" },
    });
    assert.equal(patient.status, 200);
    const debt = await call("/api/veresiye", {
      method: "POST",
      cookie: setup.cookie,
      body: { customerId: patient.data.id, content: "ELDEN", amount: "40", rounded: "40", remindDays: 0, requestId: `${tur}-acik-1` },
    });
    assert.equal(debt.status, 200);
    const entered = await call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "PC2", bilet: await ticketFor(current) },
    });
    assert.equal(entered.status, 200);
    const closed = await call("/api/lisans/belge", {
      method: "POST",
      cookie: setup.cookie,
      body: signDocument({
        tur: "yenileme", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2026-11-15", koltuk: 1, ozet: OZET,
      }, keys.privateKey),
    });
    assert.equal(closed.status, 200);
    const blockedCustomer = await call("/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { name: "Yeni Hasta", phone: "5321112266", note: "" },
    });
    const blockedDebt = await call("/api/veresiye", {
      method: "POST",
      cookie: setup.cookie,
      body: { customerId: patient.data.id, content: "ELDEN", amount: "10", rounded: "10", remindDays: 0, requestId: `${tur}-kapali-2` },
    });
    assert.equal(blockedCustomer.status, 403);
    assert.equal(blockedDebt.status, 403);
    const oldId = deviceIdFromKey(current.anahtar);
    const belge = {
      tur,
      numara: "ECZANE0001",
      sira: 3,
      sure: "sureli",
      bitis: "2026-11-15",
      koltuk: 1,
      ozet: OZET,
      eskiCihaz: oldId,
      koltukNo: 1,
    };
    if (tur === "devir") belge.yeniCihaz = deviceIdFromKey(next.anahtar);
    const accepted = await call("/api/lisans/belge", {
      method: "POST",
      cookie: setup.cookie,
      body: signDocument(belge, keys.privateKey),
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.numara, "ECZANE0001");
    assert.equal(accepted.data.bitis, "2026-11-15");
    assert.equal(accepted.data.koltuk, 1);
    assert.equal(accepted.data.iptaller.includes(oldId), true);
    const stillCustomer = await call("/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { name: "Başka Hasta", phone: "5321112277", note: "" },
    });
    const stillDebt = await call("/api/veresiye", {
      method: "POST",
      cookie: setup.cookie,
      body: { customerId: patient.data.id, content: "ELDEN", amount: "5", rounded: "5", remindDays: 0, requestId: `${tur}-kapali-3` },
    });
    assert.equal(stillCustomer.status, 403);
    assert.equal(stillDebt.status, 403);
    const oldLogin = await call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "PC2", bilet: await ticketFor(current) },
    });
    assert.equal(oldLogin.status, 401);
    const stored = readSeat(root);
    assert.equal(stored.koltuklar.length, 1);
    assert.equal(stored.koltuklar[0].no, 1);
    if (tur === "iptal") {
      assert.equal(stored.koltuklar[0].durum, "iptal");
      assert.equal(stored.koltuklar[0].cihaz, oldId);
    } else {
      assert.equal(stored.koltuklar[0].durum, "bekleyen");
      assert.equal(stored.koltuklar[0].cihaz, deviceIdFromKey(next.anahtar));
      const fresh = await call("/api/login", {
        method: "POST",
        body: { username: "eczaci", password: "giris", machine: "PC2", bilet: await ticketFor(next) },
      });
      assert.equal(fresh.status, 200);
      const bound = readSeat(root);
      assert.equal(bound.koltuklar.length, 1);
      assert.equal(bound.koltuklar[0].no, 1);
      assert.equal(bound.koltuklar[0].anahtar, next.anahtar);
    }
  } finally {
    await stop(child);
  }
}

test("süresi dolmuş lisansta iptal belgesi işlenir, yazma kapalı kalır", async () => {
  await expiredSeatDocument(8875, 8876, "iptal");
});

test("süresi dolmuş lisansta devir belgesi işlenir, yazma kapalı kalır", async () => {
  await expiredSeatDocument(8877, 8878, "devir");
});

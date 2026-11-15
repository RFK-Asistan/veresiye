import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";
import { fileAnchor, openLicenseStore } from "../src/license-store.js";
import { APP_VERSION } from "../src/version.js";
import { signDocument, testKeyPair } from "./license-sign.js";

const OZET = "ab".repeat(32);
const CLOSED = "Lisans süresi doldu. Kayıt alınmıyor.";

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

function belge(sira, bitis) {
  return {
    tur: sira === 1 ? "ana" : "yenileme",
    numara: "ECZANE0001",
    sira,
    sure: "sureli",
    bitis,
    koltuk: 1,
    ozet: OZET,
  };
}

function startServer(port, discoverPort, root, extra = {}) {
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

test("süresi dolan lisans yazmayı kapatır, yenileme yeniden açar", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-sure-"));
  const keys = testKeyPair();
  const license = openLicenseStore({
    file: path.join(root, "lisans.durum"),
    anchor: fileAnchor(path.join(root, "lisans.sira")),
    publicKey: keys.publicKey,
  });
  license.accept(signDocument(belge(1, "2026-11-16"), keys.privateKey));
  const { child, ready } = startServer(8861, 8862, root, {
    VERESIYE_LISANS_ANAHTAR: keys.publicKey,
    VERESIYE_LISANS_BUGUN: "2026-11-16",
  });
  const call = async (urlPath, options = {}) => {
    const response = await fetch(`http://127.0.0.1:8861${urlPath}`, {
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
      body: {
        soruId: asked.data.soruId,
        acikAnahtar: terminal.anahtar,
        imza: terminal.sign(asked.data.soru),
      },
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
    const owner = setup.cookie;
    const openMe = await call("/api/me", { cookie: owner });
    assert.equal(openMe.data.lisans.yazma, true);
    assert.equal(openMe.data.lisans.neden, "");
    const terminalKey = device();
    const entered = await call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "PC2", bilet: await ticketFor(terminalKey) },
    });
    assert.equal(entered.status, 200);
    const terminal = entered.cookie;
    const patient = await call("/api/customers", {
      method: "POST",
      cookie: owner,
      body: { name: "Cemal Can", phone: "5321112256", note: "" },
    });
    assert.equal(patient.status, 200);
    const debt = await call("/api/veresiye", {
      method: "POST",
      cookie: owner,
      body: { customerId: patient.data.id, content: "ELDEN", amount: "40", rounded: "40", remindDays: 0, requestId: "sure-acik-1" },
    });
    assert.equal(debt.status, 200);
    const list = await call("/api/customers", { cookie: terminal });
    assert.equal(list.status, 200);
    assert.equal(list.data.customers.length, 1);
    const statement = await call(`/api/customers/${patient.data.id}/statement?from=2026-11-01&to=2026-11-16`, { cookie: terminal });
    assert.equal(statement.status, 200);
    assert.equal(statement.data.customer.name, "Cemal Can");
    const before = await call(`/api/customers/${patient.data.id}`, { cookie: owner });
    const movement = before.data.movements[0];

    license.accept(signDocument(belge(2, "2026-11-15"), keys.privateKey));
    const closed = license.reload();
    assert.equal(closed.mode, "gecerli");
    assert.equal(closed.cihazGuveni, true);
    assert.equal(closed.bitis, "2026-11-15");
    const ownerClosed = await call("/api/me", { cookie: owner });
    const terminalClosed = await call("/api/me", { cookie: terminal });
    assert.equal(ownerClosed.data.lisans.yazma, false);
    assert.equal(terminalClosed.data.lisans.yazma, false);
    assert.equal(ownerClosed.data.lisans.neden, "sure");
    const again = await call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "PC2", bilet: await ticketFor(terminalKey) },
    });
    assert.equal(again.status, 200);
    const bare = await call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "PC2" },
    });
    assert.equal(bare.status, 401);

    const rejected = [];
    rejected.push(await call("/api/customers", {
      method: "POST", cookie: owner, body: { name: "Yeni Hasta", phone: "5321112266", note: "" },
    }));
    rejected.push(await call("/api/customers", {
      method: "POST", cookie: terminal, body: { name: "Terminal Hasta", phone: "5321112277", note: "" },
    }));
    rejected.push(await call("/api/veresiye", {
      method: "POST",
      cookie: owner,
      body: { customerId: patient.data.id, content: "ELDEN", amount: "10", rounded: "10", remindDays: 0, requestId: "sure-kapali-2" },
    }));
    rejected.push(await call("/api/tahsilat", {
      method: "POST",
      cookie: terminal,
      body: { customerId: patient.data.id, amount: "10", writeoff: "0" },
    }));
    rejected.push(await call("/api/movements/change", {
      method: "POST",
      cookie: owner,
      body: { id: movement.id, action: "edit", version: movement.version, content: "ELDEN", amount: "10", rounded: "10", remindDays: 0, actionPassword: "yetkili" },
    }));
    rejected.push(await call("/api/movements/change", {
      method: "POST",
      cookie: terminal,
      body: { id: movement.id, action: "delete", version: movement.version, actionPassword: "yetkili" },
    }));
    for (const item of rejected) {
      assert.equal(item.status, 403);
      assert.equal(item.data.error, CLOSED);
    }
    const stillList = await call("/api/customers", { cookie: owner });
    assert.equal(stillList.status, 200);
    assert.equal(stillList.data.customers.length, 1);
    const stillCard = await call(`/api/customers/${patient.data.id}`, { cookie: terminal });
    assert.equal(stillCard.data.movements.length, 1);
    assert.equal(stillCard.data.movements[0].roundedKurus, movement.roundedKurus);
    assert.equal(stillCard.data.movements[0].version, movement.version);
    assert.equal(stillCard.data.customer.balance, before.data.customer.balance);
    const stillSheet = await call(`/api/customers/${patient.data.id}/statement?from=2026-11-01&to=2026-11-16`, { cookie: owner });
    assert.equal(stillSheet.status, 200);

    license.accept(signDocument(belge(3, "2026-12-01"), keys.privateKey));
    const reopened = await call("/api/me", { cookie: terminal });
    assert.equal(reopened.data.lisans.yazma, true);
    const added = await call("/api/customers", {
      method: "POST",
      cookie: terminal,
      body: { name: "Ayşe Can", phone: "5321112288", note: "" },
    });
    assert.equal(added.status, 200);
    const after = await call("/api/customers", { cookie: owner });
    assert.equal(after.data.customers.length, 2);
    assert.equal(APP_VERSION, "1.1.3");
  } finally {
    await stop(child);
  }
});

test("lisanssız kullanım yazmaya devam eder", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-lisanssiz-"));
  const { child, ready } = startServer(8863, 8864, root);
  const call = async (urlPath, options = {}) => {
    const response = await fetch(`http://127.0.0.1:8863${urlPath}`, {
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
    const me = await call("/api/me", { cookie: setup.cookie });
    assert.equal(me.data.lisans.yazma, true);
    assert.equal(me.data.lisans.neden, "");
    const patient = await call("/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { name: "Cemal Can", phone: "5321112256", note: "" },
    });
    assert.equal(patient.status, 200);
    assert.equal(fs.existsSync(path.join(root, "lisans.durum")), false);
  } finally {
    await stop(child);
  }
});

test("süresiz lisans ana makineden müşteri ve veresiye yazar", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-suresiz-"));
  const keys = testKeyPair();
  const license = openLicenseStore({
    file: path.join(root, "lisans.durum"),
    anchor: fileAnchor(path.join(root, "lisans.sira")),
    publicKey: keys.publicKey,
  });
  license.accept(signDocument({
    tur: "ana",
    numara: "ECZANE0001",
    sira: 1,
    sure: "suresiz",
    koltuk: 1,
    ozet: OZET,
  }, keys.privateKey));
  const view = license.reload();
  assert.equal(view.mode, "gecerli");
  assert.equal(view.cihazGuveni, true);
  assert.equal(view.sure, "suresiz");
  assert.equal(view.bitis, null);
  const { child, ready } = startServer(8865, 8866, root, {
    VERESIYE_LISANS_ANAHTAR: keys.publicKey,
  });
  const call = async (urlPath, options = {}) => {
    const response = await fetch(`http://127.0.0.1:8865${urlPath}`, {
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
    const patient = await call("/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { name: "Cemal Can", phone: "5321112256", note: "" },
    });
    assert.equal(patient.status, 200);
    assert.equal(patient.data.name, "Cemal Can");
    const debt = await call("/api/veresiye", {
      method: "POST",
      cookie: setup.cookie,
      body: {
        customerId: patient.data.id,
        content: "ELDEN",
        amount: "40",
        rounded: "40",
        remindDays: 0,
        requestId: "suresiz-kayit-1",
      },
    });
    assert.equal(debt.status, 200);
    const card = await call(`/api/customers/${patient.data.id}`, { cookie: setup.cookie });
    assert.equal(card.status, 200);
    assert.equal(card.data.movements.length, 1);
    assert.equal(card.data.customer.balance, debt.data.balance);
  } finally {
    await stop(child);
  }
});

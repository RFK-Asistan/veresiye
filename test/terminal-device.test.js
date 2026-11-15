import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";
import { openDatabase, setSetting } from "../src/db.js";
import { frameworkCompiler } from "../src/service-control.js";
import { createTerminalGate, TerminalGateError, verifyDeviceSignature } from "../src/terminal-device.js";
import { APP_VERSION } from "../src/version.js";
import { takeTicket } from "../public/format.js";

const windows = process.platform === "win32";

function nodeKey() {
  const pair = crypto.generateKeyPairSync("ed25519");
  const raw = pair.publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  return {
    publicKey: raw.toString("base64"),
    sign(message) {
      return crypto.sign(null, Buffer.from(message), pair.privateKey).toString("base64");
    },
  };
}

function compileHelper(dir) {
  const helper = path.join(dir, "VeresiyeTerminal.exe");
  const compiled = spawnSync(frameworkCompiler(), [
    "/nologo", "/target:winexe", "/optimize+",
    "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "/r:System.Numerics.dll",
    `/out:${helper}`,
    path.resolve("terminal", "VeresiyeTerminal.cs"),
    path.resolve("terminal", "Ed25519.cs"),
  ], { encoding: "utf8" });
  assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout);
  return helper;
}

function runHelper(helper, args, env) {
  return spawnSync(helper, args, {
    encoding: "utf8",
    timeout: 20000,
    env: { ...process.env, ...env },
  });
}

test("soru ve bilet tek kullanımlık ve sürelidir", () => {
  let clock = 1_000;
  const gate = createTerminalGate({ now: () => clock, lisans: "ECZANE0001" });
  const device = nodeKey();
  const first = gate.issueChallenge();
  assert.equal(gate.acceptSignature({
    soruId: first.soruId,
    acikAnahtar: device.publicKey,
    imza: device.sign(first.soru),
  }).lisans, "ECZANE0001");
  assert.throws(() => gate.acceptSignature({
    soruId: first.soruId,
    acikAnahtar: device.publicKey,
    imza: device.sign(first.soru),
  }), (error) => error instanceof TerminalGateError && error.code === "soru");

  const expired = gate.issueChallenge();
  clock += 60_000;
  assert.throws(() => gate.acceptSignature({
    soruId: expired.soruId,
    acikAnahtar: device.publicKey,
    imza: device.sign(expired.soru),
  }), (error) => error.code === "sure");

  clock += 1;
  const fresh = gate.issueChallenge();
  const signed = gate.acceptSignature({
    soruId: fresh.soruId,
    acikAnahtar: device.publicKey,
    imza: device.sign(fresh.soru),
  });
  assert.equal(verifyDeviceSignature(fresh.soru, device.sign("baska"), device.publicKey), false);
  const used = gate.consume(signed.bilet);
  assert.equal(used.cihaz, device.publicKey);
  assert.equal(used.lisans, "ECZANE0001");
  assert.throws(() => gate.consume(signed.bilet), (error) => error.code === "bilet");
  const again = gate.issueChallenge();
  const ticket = gate.acceptSignature({
    soruId: again.soruId,
    acikAnahtar: device.publicKey,
    imza: device.sign(again.soru),
  });
  clock += 60_000;
  assert.throws(() => gate.consume(ticket.bilet), (error) => error.code === "sure");
  assert.equal(ticket.bilet.length >= 42, true);
});

test("bozuk imza reddedilir", () => {
  const gate = createTerminalGate({ lisans: "ECZANE0001" });
  const device = nodeKey();
  const issued = gate.issueChallenge();
  const signature = Buffer.from(device.sign(issued.soru), "base64");
  signature[0] ^= 1;
  assert.throws(() => gate.acceptSignature({
    soruId: issued.soruId,
    acikAnahtar: device.publicKey,
    imza: signature.toString("base64"),
  }), (error) => error.code === "imza");
  assert.throws(() => gate.acceptSignature({
    soruId: issued.soruId,
    acikAnahtar: device.publicKey,
    imza: device.sign(issued.soru),
  }), (error) => error.code === "soru");
});

test("kısayolsuz sayfa bilet almaz ve tarayıcı özel anahtar tutmaz", () => {
  assert.equal(takeTicket(""), "");
  assert.equal(takeTicket("#acilis"), "");
  assert.equal(takeTicket("#bilet=abc_123-XYZ"), "abc_123-XYZ");
  const page = fs.readFileSync(path.join("public", "app.js"), "utf8");
  const terminal = fs.readFileSync(path.join("terminal", "VeresiyeTerminal.cs"), "utf8");
  assert.match(page, /takeTicket\(location\.hash\)/);
  assert.match(page, /url\.hash = ""/);
  assert.match(page, /body\.bilet = launchTicket/);
  assert.equal(page.includes("127.0.0.1"), false);
  assert.equal(page.includes("localStorage.setItem(\"bilet\""), false);
  assert.equal(page.includes("sessionStorage.setItem(\"bilet\""), false);
  assert.equal(page.includes("cihaz.anahtar"), false);
  assert.match(terminal, /#bilet=/);
  assert.match(terminal, /\/\?acilis=1/);
  assert.equal(terminal.includes("CRYPTPROTECT_LOCAL_MACHINE"), false);
  assert.equal(terminal.includes("LocalMachine"), false);
  assert.equal(terminal.includes("MachineName"), false);
  assert.match(terminal, /UiForbidden = 0x1/);
  assert.equal(APP_VERSION, "1.1.3");
});

test("terminal anahtarı bu Windows kullanıcısında korunur", { skip: windows ? false : "DPAPI yalnız Windows'ta çalışır" }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-cihaz-"));
  const keyDir = path.join(root, "anahtar");
  const helper = compileHelper(root);
  const env = { VERESIYE_CIHAZ_DIR: keyDir, COMPUTERNAME: "BirinciAd" };
  const first = runHelper(helper, ["--cihaz-durum"], env);
  assert.equal(first.status, 0, first.stderr || first.stdout);
  const created = JSON.parse(first.stdout);
  const keyFile = path.join(keyDir, "cihaz.anahtar");
  assert.equal(created.dosya, keyFile);
  assert.equal(created.dosya.includes(`${path.sep}terminal${path.sep}`), false);
  const bytes = fs.readFileSync(keyFile);
  assert.equal(bytes.subarray(0, 4).toString(), "VYC1");
  assert.equal(bytes.includes(Buffer.from(created.acikAnahtar)), false);
  const same = runHelper(helper, ["--cihaz-durum"], { ...env, COMPUTERNAME: "IkinciAd" });
  assert.equal(same.status, 0, same.stdout);
  assert.equal(JSON.parse(same.stdout).acikAnahtar, created.acikAnahtar);
  assert.equal(fs.readFileSync(keyFile).equals(bytes), true);

  const signed = runHelper(helper, ["--cihaz-imza", "deneme-soru"], env);
  const proof = JSON.parse(signed.stdout);
  assert.equal(verifyDeviceSignature("deneme-soru", proof.imza, proof.acikAnahtar), true);
  assert.equal(verifyDeviceSignature("baska-soru", proof.imza, proof.acikAnahtar), false);

  bytes[bytes.length - 1] ^= 0xff;
  fs.writeFileSync(keyFile, bytes);
  const broken = runHelper(helper, ["--cihaz-imza", "deneme-soru"], env);
  assert.equal(broken.status, 4);
  assert.match(broken.stdout, /cozulemedi/);
  assert.equal(fs.readFileSync(keyFile).equals(bytes), true);

  const acl = spawnSync("icacls", [keyFile], { encoding: "utf8" });
  const rules = acl.stdout.split(/\r?\n/).filter((line) => line.includes(":")).join("\n");
  assert.match(rules, /SYSTEM:\(F\)/);
  assert.doesNotMatch(rules, /Everyone|Herkes|Authenticated Users|Doğrulanan|BUILTIN\\Users|BUILTIN\\Kullanıcılar/);
});

test("imzalı bilet bir kez girişe yarar", { skip: windows ? false : "Terminal derlemesi bu aşamada Windows'ta doğrulanır" }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-bilet-"));
  const data = path.join(root, "v.db");
  fs.mkdirSync(root, { recursive: true });
  const db = openDatabase(data);
  setSetting(db, "lisans_numarasi", "ECZANE0001");
  db.close();
  const port = 8821;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DISCOVER_PORT: "8822",
      VERESIYE_DATA: data,
      VERESIYE_BACKUP: path.join(root, "yedek"),
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const helper = compileHelper(root);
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
    const base = `http://127.0.0.1:${port}`;
    const call = async (urlPath, options = {}) => {
      const response = await fetch(base + urlPath, {
        method: options.method || "GET",
        headers: { "Content-Type": "application/json" },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      const body = response.status === 204 ? null : await response.json();
      return { status: response.status, body };
    };
    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(setup.status, 200);
    const opened = runHelper(helper, ["--cihaz-bilet", "--adres", "127.0.0.1", "--port", String(port)], {
      VERESIYE_CIHAZ_DIR: path.join(root, "anahtar"),
    });
    assert.equal(opened.status, 0, opened.stdout);
    const ticket = JSON.parse(opened.stdout);
    assert.equal(ticket.lisans, "ECZANE0001");
    assert.equal(Object.hasOwn(ticket, "imza"), false);
    assert.equal(fs.readFileSync(path.join(root, "anahtar", "cihaz.anahtar")).includes(Buffer.from(ticket.acikAnahtar)), false);
    const plain = await call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "Ana makina" },
    });
    assert.equal(plain.status, 200);
    const first = await call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "Ana makina", bilet: ticket.bilet },
    });
    assert.equal(first.status, 200);
    const second = await call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "Ana makina", bilet: ticket.bilet },
    });
    assert.equal(second.status, 401);
  } finally {
    if (child.exitCode === null) child.kill();
  }
});

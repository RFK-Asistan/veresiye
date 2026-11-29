import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { hashPassword, verifyPassword } from "../src/auth.js";
import { createUser, findUserByUsername, openDatabase, ownerGirisiniYenile } from "../src/db.js";
import { girisSifirlamasiniGetir } from "../src/lisans.js";

test("ana makina girisi yenilenir, personel adi carpisirsa durur", () => {
  const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-giris-")), "veresiye.db"));
  const eski = hashPassword("eski-sifre");
  const ownerId = createUser(db, {
    username: "Deva",
    displayName: "Deva Şifa",
    passwordHash: eski.hash,
    passwordSalt: eski.salt,
    role: "owner",
    createdAt: new Date().toISOString(),
  });
  const personel = hashPassword("personel");
  createUser(db, {
    username: "Sefa",
    displayName: "Sefa",
    passwordHash: personel.hash,
    passwordSalt: personel.salt,
    role: "staff",
    createdAt: new Date().toISOString(),
  });
  db.prepare("INSERT INTO sessions (token, user_id, machine, created_at, expires_at) VALUES ('oturum', ?, 'Ana makina', ?, ?)")
    .run(ownerId, new Date().toISOString(), new Date(Date.now() + 60000).toISOString());
  const carpisma = ownerGirisiniYenile(db, { username: "Sefa", passwordHash: "ab".repeat(32), passwordSalt: "cd".repeat(16) });
  assert.equal(carpisma.tamam, false);
  assert.equal(findUserByUsername(db, "Deva").username, "Deva");
  const yeni = hashPassword("gecici-sifre");
  const sonuc = ownerGirisiniYenile(db, { username: "DevaYeni", passwordHash: yeni.hash, passwordSalt: yeni.salt });
  assert.equal(sonuc.tamam, true);
  const hesap = findUserByUsername(db, "DevaYeni");
  assert.equal(verifyPassword("gecici-sifre", hesap.password_salt, hesap.password_hash), true);
  assert.equal(verifyPassword("eski-sifre", hesap.password_salt, hesap.password_hash), false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
  db.close();
});

test("sifirlama yalniz bu bilgisayarin kaydini alir", async () => {
  const gelen = await girisSifirlamasiniGetir("3TWH-3PDF-R4FG-U5BV", {
    parmakIzi: "a".repeat(64),
    fetch: async (_adres, secenek) => {
      const govde = JSON.parse(secenek.body);
      assert.equal(govde.parmakIzi, "a".repeat(64));
      return { ok: true, json: async () => ({ var: true, kullanici: "DevaYeni", tuz: "ab".repeat(16), ozet: "cd".repeat(32) }) };
    },
    env: { VERESIYE_LISANS_URL: "https://ornek.invalid/v1/lisans/oku" },
  });
  assert.equal(gelen.kullanici, "DevaYeni");
  const yok = await girisSifirlamasiniGetir("3TWH-3PDF-R4FG-U5BV", {
    fetch: async () => ({ ok: true, json: async () => ({ var: false }) }),
    env: { VERESIYE_LISANS_URL: "https://ornek.invalid/v1/lisans/oku" },
  });
  assert.equal(yok, null);
});

function calisanPython() {
  const adaylar = [
    path.join("D:\\Lisans-Yönetim", ".venv", "Scripts", "python.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python312", "python.exe"),
  ];
  for (const aday of adaylar) {
    if (!aday || !fs.existsSync(aday)) continue;
    const deneme = spawnSync(aday, ["-c", "import hashlib"], { encoding: "utf8" });
    if (deneme.status === 0) return aday;
  }
  return "";
}

test("lisans programinin sifre ozeti veresiye ile ayni", () => {
  const python = calisanPython();
  assert.ok(python, "scrypt karşılaştırması için çalışan Python yok");
  const result = spawnSync(python, ["-c", "import hashlib,json; tuz='ab'*16; print(json.dumps(hashlib.scrypt('gecici'.encode(), salt=tuz.encode(), n=16384, r=8, p=1, dklen=32).hex()))"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const ozet = JSON.parse(result.stdout);
  assert.equal(verifyPassword("gecici", "ab".repeat(16), ozet), true);
  assert.equal(verifyPassword("baska", "ab".repeat(16), ozet), false);
});

test("terminal ayarlari ve alarm one cikarma kaynakta durur", () => {
  const app = fs.readFileSync(path.resolve("public", "app.js"), "utf8");
  assert.match(app, /if \(!state\.me\?\.ownerDesk\)/);
  assert.match(app, /alarm-ac/);
  assert.match(app, /alarm-kapat/);
  const masa = fs.readFileSync(path.resolve("masaustu", "VeresiyeMasaustu.cs"), "utf8");
  const terminal = fs.readFileSync(path.resolve("terminal", "VeresiyeTerminal.cs"), "utf8");
  assert.match(masa, /SetForegroundWindow/);
  assert.match(terminal, /SetForegroundWindow/);
  assert.match(masa, /alarm-ac/);
  assert.match(terminal, /alarm-ac/);
});

test("terminaldeki sahip ayarlarda yedek ve personel listesi yok", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-ayar-"));
  const dataRoot = path.join(root, "ProgramData");
  const appDir = path.join(root, "app");
  fs.mkdirSync(path.join(appDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(appDir, "public"), { recursive: true });
  for (const name of fs.readdirSync("src")) fs.copyFileSync(path.join("src", name), path.join(appDir, "src", name));
  for (const name of fs.readdirSync("public")) fs.cpSync(path.join("public", name), path.join(appDir, "public", name), { recursive: true });
  const port = 8877;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: appDir,
    env: {
      ...process.env,
      ProgramData: dataRoot,
      ProgramFiles: path.join(root, "ProgramFiles"),
      "ProgramFiles(x86)": path.join(root, "ProgramFiles"),
      VERESIYE_PORT: String(port),
      VERESIYE_DISCOVER_PORT: "18877",
      VERESIYE_LISANS_URL: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = `http://127.0.0.1:${port}`;
  const call = async (urlPath, options = {}) => {
    const response = await fetch(base + urlPath, {
      method: options.method || "GET",
      headers: { "Content-Type": "application/json", ...(options.cookie ? { Cookie: options.cookie } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    return { status: response.status, data: await response.json(), cookie: setCookie[0]?.split(";")[0] || options.cookie };
  };
  try {
    const started = Date.now();
    while (Date.now() - started < 8000) {
      try {
        if ((await fetch(`${base}/api/status`)).status === 200) break;
      } catch { /* aciliyor */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const setup = await call("/api/setup", { method: "POST", body: { displayName: "Deva", username: "Deva", password: "giris", actionPassword: "yetkili" } });
    assert.equal(setup.status, 200);
    const ana = await call("/api/settings", { cookie: setup.cookie });
    assert.equal(typeof ana.data.backupDir, "string");
    const terminalGiris = await call("/api/login", { method: "POST", body: { username: "Deva", password: "giris", machine: "PC2" } });
    assert.equal(terminalGiris.status, 200);
    const terminal = await call("/api/settings", { cookie: terminalGiris.cookie });
    assert.equal(terminal.status, 200);
    assert.equal(terminal.data.backupDir, undefined);
    assert.equal(terminal.data.users, undefined);
    assert.ok(Array.isArray(terminal.data.hatirlatmalar));
  } finally {
    child.kill();
  }
});

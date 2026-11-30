import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

const HTTP_PORT = 8844;
const DISCOVER_PORT = 18844;

function sourceRows(script) {
  const rows = [];
  for (const line of script.split(/\r?\n/)) {
    const match = line.match(/^Source: "\{#Stage\}\\([^"]+)";.*Components: ([^;]+)/);
    if (match) rows.push({ source: match[1], components: match[2].trim() });
  }
  return rows;
}

function startServer(appDir, dataRoot, extra = {}) {
  const env = {
    ...process.env,
    ProgramFiles: path.dirname(appDir),
    "ProgramFiles(x86)": path.dirname(appDir),
    ProgramData: dataRoot,
    VERESIYE_LISANS_BUGUN: "2026-11-20",
    VERESIYE_PORT: String(HTTP_PORT),
    VERESIYE_DISCOVER_PORT: String(DISCOVER_PORT),
    ...extra,
  };
  delete env.VERESIYE_DATA;
  delete env.VERESIYE_BACKUP;
  delete env.VERESIYE_LOG;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: appDir,
    env,
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  child.log = () => log;
  return child;
}

async function waitReady(child) {
  const started = Date.now();
  while (Date.now() - started < 8000) {
    if (child.exitCode !== null) throw new Error(child.log() || "sunucu kapandi");
    try {
      const response = await fetch(`http://127.0.0.1:${HTTP_PORT}/api/status`);
      if (response.status === 200) return response.json();
    } catch { /* henuz dinlemiyor */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(child.log() || "sunucu acilmadi");
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      resolve(-1);
    }, 8000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
    try { child.stdin.write("kapat\n"); } catch { child.kill(); }
  });
}

test("kurulum paketi bos veritabani acar, var olani korur ve kaldirinca veriyi birakir", async () => {
  const script = fs.readFileSync(path.resolve("kurulum", "veresiye.iss"), "utf8");
  const rows = sourceRows(script);
  assert.equal(rows.length > 0, true);
  assert.equal(rows.some((row) => /\.db\b|main\.py/i.test(row.source)), false);
  assert.equal(script.includes("UninstallDelete"), false);
  assert.equal(script.includes("ProgramData"), false);
  assert.match(script, /kurulum-hazirla\.js/);
  assert.match(script, /kaldir-yedek\.js/);
  assert.match(script, /BackupBeforeStart/);
  assert.match(script, /BackupBlocked/);
  assert.match(script, /service-control\.js kaldir/);
  assert.match(script, /Veresiye\.exe/);
  assert.equal(script.includes("if not EnsureServiceRunning"), false);
  assert.match(fs.readFileSync(path.resolve("public", "index.html"), "utf8"), /ANA MAKİNEYE BAĞLANTI YOK/);
  assert.equal(rows.some((row) => row.source === "src\\*" && row.components === "ana"), true);
  assert.equal(rows.some((row) => row.source === "public\\*" && row.components === "ana"), true);
  assert.equal(rows.some((row) => row.source === "runtime\\node.exe" && row.components === "ana"), true);
  assert.equal(rows.some((row) => row.source === "surum.txt" && row.components === "ana or terminal"), true);
    assert.match(script, /#define AppVersion "1\.3\.2"/);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-kurulum-"));
  const appDir = path.join(root, "Program Files", "Veresiye");
  const dataRoot = path.join(root, "ProgramData");
  const dbFile = path.join(dataRoot, "Veresiye", "veresiye.db");
  fs.cpSync(path.resolve("src"), path.join(appDir, "src"), { recursive: true });
  fs.cpSync(path.resolve("public"), path.join(appDir, "public"), { recursive: true });

  const katalog = path.join(root, "lisans-katalog");
  fs.mkdirSync(katalog, { recursive: true });
  const lisansKaynak = ["E:\\Lisans-Yönetim\\LY-2026-000001.lic.json", "D:\\Lisans-Yönetim\\LY-2026-000001.lic.json"]
    .find((dosya) => fs.existsSync(dosya));
  assert.ok(lisansKaynak, "LY-2026-000001.lic.json bulunamadı.");
  fs.copyFileSync(lisansKaynak, path.join(katalog, "LY-2026-000001.lic.json"));
  const child = startServer(appDir, dataRoot, { VERESIYE_LISANS_KAYNAK: katalog });
  try {
    const status = await waitReady(child);
    assert.equal(status.needsSetup, true);
    assert.equal(status.schemaVersion, 4);
    assert.equal(status.appVersion, "1.3.2");
    const setup = await fetch(`http://127.0.0.1:${HTTP_PORT}/api/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Eczaci", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" }),
    });
    const cookie = (setup.headers.getSetCookie?.() || [])[0].split(";")[0];
    const aktif = await fetch(`http://127.0.0.1:${HTTP_PORT}/api/lisans/aktive`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ numara: "LY-2026-000001" }),
    });
    const aktifGovde = await aktif.text();
    assert.equal(aktif.status, 200, `${child.log()}\n${aktifGovde}`);
    const created = await fetch(`http://127.0.0.1:${HTTP_PORT}/api/customers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: "Kurulum Deneme", phone: "5321112255", note: "" }),
    });
    assert.equal(created.status, 200);
  } finally {
    assert.equal(await stopChild(child), 0);
  }

  const fresh = new DatabaseSync(dbFile, { readOnly: true });
  assert.equal(Number(fresh.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
  assert.equal(Number(fresh.prepare("SELECT COUNT(*) AS n FROM users").get().n), 1);
  assert.equal(Number(fresh.prepare("PRAGMA user_version").get().user_version), 4);
  assert.equal(fresh.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  fresh.close();

  const again = startServer(appDir, dataRoot);
  try {
    await waitReady(again);
    const login = await fetch(`http://127.0.0.1:${HTTP_PORT}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "eczaci", password: "giris", machine: "Ana makina" }),
    });
    const cookie = (login.headers.getSetCookie?.() || [])[0].split(";")[0];
    const found = await fetch(`http://127.0.0.1:${HTTP_PORT}/api/customers?q=Kurulum`, { headers: { Cookie: cookie } });
    const body = await found.json();
    assert.equal(body.customers.some((row) => row.name === "Kurulum Deneme"), true);
  } finally {
    assert.equal(await stopChild(again), 0);
  }

  fs.mkdirSync(path.join(dataRoot, "Veresiye", "Yedekler"), { recursive: true });
  fs.writeFileSync(path.join(dataRoot, "Veresiye", "Yedekler", "koru.txt"), "dur");
  fs.rmSync(appDir, { recursive: true, force: true });
  assert.equal(fs.existsSync(path.join(appDir, "src", "server.js")), false);
  assert.equal(fs.existsSync(dbFile), true);
  assert.equal(fs.existsSync(path.join(dataRoot, "Veresiye", "Yedekler", "koru.txt")), true);
  const kept = new DatabaseSync(dbFile, { readOnly: true });
  assert.equal(Number(kept.prepare("SELECT COUNT(*) AS n FROM customers").get().n), 1);
  assert.equal(kept.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  kept.close();
});

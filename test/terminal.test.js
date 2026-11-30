import assert from "node:assert/strict";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CHOOSE,
  NOT_FOUND,
  findManual,
  findServers,
  broadcastTargets,
  directedBroadcast,
  selectionState,
  startAnnouncer,
  versionWarning,
} from "../src/discover.js";
import { frameworkCompiler } from "../src/service-control.js";
import { APP_VERSION } from "../src/version.js";

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else found.push(full);
  }
  return found;
}

function databaseFiles(dir) {
  return walk(dir).filter((file) => /\.(db|db-wal|db-shm)$/i.test(file) || file.toLowerCase().includes("yedek"));
}

function startServer(port, discoverPort, root) {
  fs.mkdirSync(path.join(root, "veri", "yedek"), { recursive: true });
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      VERESIYE_PORT: String(port),
      VERESIYE_DISCOVER_PORT: String(discoverPort),
      VERESIYE_DATA: path.join(root, "veri", "v.db"),
      VERESIYE_BACKUP: path.join(root, "veri", "yedek"),
    },
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(log || "sunucu açılmadı")), 8000);
    const check = () => {
      if (log.includes(`Keşif: UDP ${discoverPort}`)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on("data", check);
    child.stderr.on("data", check);
  });
  return { child, ready };
}

function stopServer(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(), 4000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
}

test("keşif her açık adaptörün alt ağ yayın adresine gider", () => {
  assert.equal(directedBroadcast("192.168.1.4", "255.255.255.0"), "192.168.1.255");
  assert.equal(directedBroadcast("172.22.80.1", "255.255.240.0"), "172.22.95.255");
  assert.equal(directedBroadcast("10.1.1.5", "255.255.255.255"), "");
  const targets = broadcastTargets({
    Ethernet: [{ family: "IPv4", address: "192.168.1.4", netmask: "255.255.255.0", internal: false }],
    Sanal: [{ family: "IPv4", address: "172.22.80.1", netmask: "255.255.240.0", internal: false }],
    Loopback: [{ family: "IPv4", address: "127.0.0.1", netmask: "255.0.0.0", internal: true }],
  });
  assert.equal(targets.includes("192.168.1.255"), true);
  assert.equal(targets.includes("172.22.95.255"), true);
  assert.equal(targets.includes("255.255.255.255"), true);
  assert.equal(targets.includes("127.0.0.1"), true);
  assert.equal(targets.includes("192.168.1.4"), false);
});

test("surum uyarisi ve birden fazla sunucu secimi", () => {
  assert.equal(versionWarning("1.0.0", "1.1.0"), "");
  assert.equal(versionWarning("1.1.0", "1.1.1"), "");
  assert.equal(versionWarning("1.1.1", "1.1.2"), "");
  assert.equal(versionWarning("1.1.2", "1.1.3"), "");
  assert.equal(versionWarning("1.1.3", "1.1.4"), "");
  assert.equal(versionWarning("2.0.0", "1.0.0"), "Sunucu sürümü bu terminal ile uyumsuz. Terminal 2.0.0, sunucu 1.0.0.");
  const missing = selectionState([]);
  assert.equal(missing.action, "missing");
  assert.equal(missing.message, NOT_FOUND);
  const many = selectionState([{ warning: "" }, { warning: "" }]);
  assert.equal(many.action, "choose");
  assert.equal(many.message, CHOOSE);
});

test("terminal ana bilgisayari bulur, sahte duyuruyu eler ve tahsilati paylasir", { timeout: 60000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-terminal-"));
  const helperDir = path.join(root, "terminal");
  fs.mkdirSync(helperDir);
  const helper = path.join(helperDir, "VeresiyeTerminal.exe");
  const lib = path.resolve("masaustu", "lib");
  const compiled = spawnSync(frameworkCompiler(), [
    "/nologo", "/target:winexe", "/optimize+",
    "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "/r:System.IO.Compression.FileSystem.dll",
    `/r:${path.join(lib, "Microsoft.Web.WebView2.Core.dll")}`,
    `/r:${path.join(lib, "Microsoft.Web.WebView2.WinForms.dll")}`,
    `/out:${helper}`,
    path.resolve("terminal", "VeresiyeTerminal.cs"),
  ], { encoding: "utf8" });
  assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout);
  const httpPort = 8791;
  const discoverPort = 8792;
  let running = startServer(httpPort, discoverPort, root);
  await running.ready;
  const base = `http://127.0.0.1:${httpPort}`;
  const call = async (urlPath, options = {}) => {
    const response = await fetch(base + urlPath, {
      method: options.method || "GET",
      headers: {
        "Content-Type": "application/json",
        ...(options.cookie ? { Cookie: options.cookie } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    const data = response.status === 204 ? null : await response.json();
    return { status: response.status, data, cookie: setCookie[0]?.split(";")[0] || options.cookie };
  };
  try {
    const locked = await call("/api/customers/1");
    assert.equal(locked.status, 401);
    const identity = await call("/api/discover?n=kesif1234");
    assert.equal(identity.status, 200);
    assert.deepEqual(Object.keys(identity.data).sort(), ["host", "id", "name", "nonce", "port", "version"]);
    assert.equal(identity.data.nonce, "kesif1234");
    assert.equal(identity.data.version, APP_VERSION);

    const setup = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Eczacı", username: "eczaci", password: "giris", actionPassword: "yetkili", email: "eczaci@gmail.com", mailPassword: "mailpass" },
    });
    assert.equal(setup.status, 200);
    const patient = await call("/api/customers", {
      method: "POST",
      cookie: setup.cookie,
      body: { name: "Terminal Deneme", phone: "5550001122", note: "" },
    });
    const entry = await call("/api/veresiye", {
      method: "POST",
      cookie: setup.cookie,
      body: {
        customerId: patient.data.id,
        content: "ELDEN",
        amount: "100",
        rounded: "100",
        remindDays: 0,
        requestId: "terminal-veresiye-01",
      },
    });
    assert.equal(entry.status, 200);
    assert.equal(entry.data.balance, 10000);

    const logins = await Promise.all(Array.from({ length: 10 }, () => call("/api/login", {
      method: "POST",
      body: { username: "eczaci", password: "giris", machine: "Ana makina" },
    })));
    assert.equal(logins.every((item) => item.status === 200), true);
    const cookies = logins.map((item) => item.cookie);
    const readBalance = (cookie) => call(`/api/customers/${patient.data.id}`, { cookie });
    const five = await Promise.all(cookies.slice(0, 5).map(readBalance));
    const ten = await Promise.all(cookies.map(readBalance));
    assert.equal(five.every((item) => item.data.customer.balance === 10000), true);
    assert.equal(ten.every((item) => item.data.customer.balance === 10000), true);

    const paid = await call("/api/tahsilat", {
      method: "POST",
      cookie: cookies[0],
      body: { customerId: patient.data.id, amount: "25", channel: "nakit", requestId: "terminal-tahsilat-01" },
    });
    assert.equal(paid.status, 200);
    assert.equal(paid.data.balance, 7500);
    const after = await Promise.all(cookies.map(readBalance));
    assert.equal(after.every((item) => item.data.customer.balance === 7500), true);
    assert.equal(after.every((item) => item.data.movements.some((row) => row.type === "tahsilat")), true);

    const scans = await Promise.all(Array.from({ length: 5 }, () => findServers({ discoverPort, timeoutMs: 900 })));
    assert.equal(scans.every((item) => item.action === "open" && item.servers[0].port === httpPort), true);
    const warned = await findServers({ discoverPort, timeoutMs: 900, terminalVersion: "2.0.0" });
    assert.equal(warned.action, "warn");
    assert.match(warned.message, /uyumsuz/);
    const manual = await findManual({ address: "127.0.0.1", port: httpPort });
    assert.equal(manual.servers[0].id, identity.data.id);
    await assert.rejects(findManual({ address: "127.0.0.1", port: 1 }), new RegExp(NOT_FOUND.replace(".", "\\.")));

    const output = path.join(root, "bul.json");
    const opened = spawnSync(helper, ["--bul", "--kesif-port", String(discoverPort), "--surum", "1.0.0", "--cikti", output], { encoding: "utf8", timeout: 8000 });
    assert.equal(opened.status, 0, opened.stderr || opened.stdout);
    const openedBody = JSON.parse(fs.readFileSync(output, "utf8"));
    assert.equal(openedBody.servers[0].port, httpPort);
    const mismatch = spawnSync(helper, ["--bul", "--kesif-port", String(discoverPort), "--surum", "2.0.0", "--cikti", output], { encoding: "utf8", timeout: 8000 });
    assert.equal(mismatch.status, 3);
    assert.match(fs.readFileSync(output, "utf8"), /uyumsuz/);
    const typed = spawnSync(helper, ["--adres", "127.0.0.1", "--port", String(httpPort), "--surum", "1.0.0", "--cikti", output], { encoding: "utf8", timeout: 8000 });
    assert.equal(typed.status, 0, `${typed.stdout}\n${fs.existsSync(output) ? fs.readFileSync(output, "utf8") : ""}`);
    assert.equal(databaseFiles(helperDir).length, 0);

    const firstId = scans[0].servers[0].id;
    await stopServer(running.child);
    running = startServer(8795, discoverPort, root);
    await running.ready;
    const moved = await findServers({ discoverPort, timeoutMs: 900 });
    assert.equal(moved.servers.length, 1);
    assert.equal(moved.servers[0].port, 8795);
    assert.equal(moved.servers[0].id, firstId);
    await stopServer(running.child);
    running = null;
    const down = await findServers({ discoverPort, timeoutMs: 500 });
    assert.equal(down.action, "missing");
    assert.equal(down.message, NOT_FOUND);
    const quiet = spawnSync(helper, ["--bul", "--kesif-port", String(discoverPort), "--cikti", output], { encoding: "utf8", timeout: 8000 });
    assert.equal(quiet.status, 2);
    assert.match(fs.readFileSync(output, "utf8"), /Ana bilgisayar bulunamadı/);
  } finally {
    if (running) await stopServer(running.child);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("yalnizca udp duyurusu sunucu sayilmaz", async () => {
  const port = 8798;
  const discoverPort = 8799;
  const server = http.createServer((req, res) => {
    const nonce = new URL(req.url, "http://127.0.0.1").searchParams.get("n");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      name: "Veresiye",
      id: "cd".repeat(16),
      port,
      version: "1.0.0",
      host: "sahte",
      nonce,
    }));
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const announcer = startAnnouncer({
    httpPort: port,
    discoverPort,
    identity: () => "ab".repeat(16),
    version: "1.0.0",
    host: "sahte",
  });
  try {
    await announcer.ready;
    const found = await findServers({ discoverPort, timeoutMs: 700 });
    assert.equal(found.servers.length, 0);
    assert.equal(found.message, NOT_FOUND);
  } finally {
    announcer.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("yeni paket terminalde veritabani acmaz, ana kurulumda sunucuyu tasir", () => {
  const script = fs.readFileSync(path.resolve("kurulum", "veresiye.iss"), "utf8");
  const rows = [];
  for (const line of script.split(/\r?\n/)) {
    const match = line.match(/^Source: "\{#Stage\}\\([^"]+)";.*Components: ([^;]+)/);
    if (match) rows.push({ source: match[1], components: match[2].trim() });
  }
  assert.equal(rows.length > 0, true);
  assert.equal(rows.some((row) => /\.db\b|main\.py/i.test(row.source)), false);
  assert.equal(rows.filter((row) => row.components === "terminal").map((row) => row.source).join(","), "terminal\\Microsoft.Web.WebView2.Core.dll,terminal\\Microsoft.Web.WebView2.WinForms.dll,terminal\\WebView2Loader.dll,terminal\\VeresiyeTerminal.exe");
  assert.equal(rows.some((row) => row.source === "runtime\\node.exe" && row.components === "ana"), true);
  assert.equal(rows.some((row) => row.source === "src\\*" && row.components === "ana"), true);
  assert.equal(rows.some((row) => row.source === "surum.txt" && row.components === "ana or terminal"), true);
  assert.equal(rows.some((row) => row.source === "assets\\veresiye.ico" && row.components === "ana or terminal"), true);
  assert.equal(rows.some((row) => row.components === "terminal" && /node\.exe|server\.js/.test(row.source)), false);
  assert.match(script, /sc\.exe', 'stop Veresiye'/);
  assert.match(script, /sc\.exe', 'start Veresiye'/);
  assert.match(script, /guncelleme\.bekliyor/);
  assert.match(script, /if IsTerminal then Exit/);
  assert.equal(script.includes("sc.exe delete"), false);
  assert.equal(script.includes("sc delete"), false);
  assert.match(script, /profile=private remoteip=localsubnet/);
  assert.match(script, /protocol=UDP localport=8734 profile=private remoteip=localsubnet/);
  assert.match(script, /PrivilegesRequired=admin/);
  assert.match(script, /not IsTerminal/);
  assert.match(script, /RaiseException/);
  assert.equal(script.includes("portproxy"), false);
  assert.equal(script.includes("UninstallDelete"), false);
  assert.equal(/schtasks|runas|requireAdministrator/i.test(script), false);
  assert.equal(APP_VERSION, "1.3.2");

  const terminal = fs.readFileSync(path.resolve("terminal", "VeresiyeTerminal.cs"), "utf8");
  assert.match(terminal, /return "1\.1\.8"/);
  assert.match(terminal, /255\.255\.255\.255/);
  assert.match(terminal, /parmak-iste/);
  assert.match(terminal, /PostWebMessageAsString\("parmak\\n"/);
  const manifest = fs.readFileSync(path.resolve("hizmet", "asInvoker.manifest"), "utf8");
  assert.match(manifest, /level="asInvoker"/);
  assert.equal(manifest.includes("requireAdministrator"), false);

  const packedServer = fs.readFileSync(path.resolve("src", "server.js"), "utf8");
  const packedBackup = fs.readFileSync(path.resolve("src", "backup.js"), "utf8");
  const packedVersion = fs.readFileSync(path.resolve("src", "version.js"), "utf8");
  assert.match(packedServer, /recoverInterruptedRestore/);
  assert.equal(packedServer.includes("function queueChange"), false);
  assert.match(packedServer, /Veresiye Terminal programı ile açın/);
  assert.match(packedServer, /void bulutuYokla\(\)/);
  assert.match(packedBackup, /archiveExistingPrevious/);
  assert.match(packedBackup, /GeriYukleme/);
  assert.match(packedVersion, /APP_VERSION = "1\.3\.2"/);
  assert.match(packedVersion, /SCHEMA_VERSION = 4/);
  const packedDiscover = fs.readFileSync(path.resolve("src", "discover.js"), "utf8");
  assert.match(packedDiscover, /VERESIYE1/);
  assert.match(packedDiscover, /broadcastTargets/);
  const packedControl = fs.readFileSync(path.resolve("src", "service-control.js"), "utf8");
  assert.match(packedControl, /windowsVerbatimArguments/);
  assert.match(packedControl, /planServiceRegistration/);
  assert.match(packedControl, /Hizmet başka bir programa ait/);
  assert.equal(packedControl.includes("cmd.exe"), false);
  assert.match(fs.readFileSync(path.resolve("kurulum", "Veresiye.url"), "utf8"), /URL=http:\/\/127\.0\.0\.1:8733/);
});

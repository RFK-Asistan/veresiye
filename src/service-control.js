import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { programDataRoot, resolveLocations } from "./paths.js";

const SERVICE_NAME = "Veresiye";

export function frameworkCompiler(env = process.env) {
  const file = path.join(env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  return fs.existsSync(file) ? file : null;
}

export function productionDefinition({
  root,
  env = process.env,
  nodePath,
  port = Number(env.VERESIYE_PORT || 8733),
  serviceName = SERVICE_NAME,
  restartMs = 5000,
} = {}) {
  const locations = resolveLocations({ root, env });
  const home = path.join(programDataRoot(env), "Hizmet");
  const bundledNode = path.join(root, "runtime", "node.exe");
  const bundledHost = path.join(root, "hizmet", "VeresiyeHizmet.exe");
  const shipped = fs.existsSync(bundledHost);
  return {
    serviceName,
    hostExe: shipped ? bundledHost : path.join(home, "VeresiyeHizmet.exe"),
    configFile: shipped ? path.join(root, "hizmet", "veresiye.hizmet") : path.join(home, "veresiye.hizmet"),
    source: path.join(root, "hizmet", "VeresiyeHizmet.cs"),
    nodePath: nodePath || (fs.existsSync(bundledNode) ? bundledNode : process.execPath),
    root,
    dataFile: locations.dataFile,
    backupDir: locations.backupDir,
    logDir: path.join(programDataRoot(env), "Loglar"),
    port,
    restartMs,
    listenHost: "0.0.0.0",
    startType: "demand",
    recovery: "restart/5000/restart/10000/restart/30000",
  };
}

export function configText(def) {
  return [
    `serviceName=${def.serviceName}`,
    `node=${def.nodePath}`,
    `root=${def.root}`,
    `data=${def.dataFile}`,
    `backup=${def.backupDir}`,
    `log=${def.logDir}`,
    `port=${def.port}`,
    `restartMs=${def.restartMs}`,
    "",
  ].join("\r\n");
}

export function serviceBinaryPath(def) {
  return `"\\"${def.hostExe}\\" \\"${def.configFile}\\""`;
}

export function installCommands(def) {
  const binary = serviceBinaryPath(def);
  return {
    binary,
    create: ["create", def.serviceName, "binPath=", binary, "start=", "demand"],
    description: ["description", def.serviceName, "\"Veresiye sunucusu\""],
    failure: ["failure", def.serviceName, "reset=", "86400", "actions=", def.recovery],
    start: ["start", def.serviceName],
    stop: ["stop", def.serviceName],
    delete: ["delete", def.serviceName],
    query: ["query", def.serviceName],
    qc: ["qc", def.serviceName],
    config: ["config", def.serviceName, "binPath=", binary, "start=", "demand"],
  };
}

export function planServiceRegistration(def, qcStatus, qcOutput) {
  const text = String(qcOutput || "");
  if ((qcStatus ?? 1) !== 0) {
    if (/1060/.test(text)) return { action: "create", reason: "", commands: [] };
    return { action: "reject", reason: "Hizmet kimliği doğrulanamadı. Kayıt değiştirilmedi.", commands: [] };
  }
  const name = text.match(/SERVICE_NAME:\s*(\S+)/)?.[1] || "";
  const start = text.match(/START_TYPE\s*:\s*\d+\s+(\S+)/)?.[1] || "";
  const binary = text.match(/BINARY_PATH_NAME\s*:\s*(.+)/)?.[1]?.trim() || "";
  const unverified = "Hizmet kimliği doğrulanamadı. Kayıt değiştirilmedi.";
  if (!name || !start || !binary || name.toLowerCase() !== String(def.serviceName).toLowerCase()) {
    return { action: "reject", reason: unverified, commands: [] };
  }
  const paths = [...binary.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  const host = def.hostExe.replaceAll("/", "\\");
  const config = def.configFile.replaceAll("/", "\\");
  const sameProgram = paths.length === 2
    && paths[0].toLowerCase() === host.toLowerCase()
    && paths[1].toLowerCase() === config.toLowerCase();
  if (!sameProgram) {
    return { action: "reject", reason: "Hizmet başka bir programa ait. Kayıt değiştirilmedi.", commands: [] };
  }
  const canonical = `"${host}" "${config}"`;
  if (start === "DEMAND_START" && binary === canonical) {
    return { action: "keep", reason: "", commands: [] };
  }
  return { action: "config", reason: "", commands: [installCommands(def).config] };
}

export function readServiceQueryState(output) {
  const text = String(output || "");
  if (/1060/.test(text)) return "yok";
  const state = text.match(/STATE\s*:\s*\d+\s+([A-Z_]+)/)?.[1] || "";
  if (state === "STOPPED") return "durdu";
  if (state === "RUNNING") return "çalışıyor";
  if (state === "STOP_PENDING" || state === "START_PENDING") return "bekliyor";
  return state ? "bilinmiyor" : "yok";
}

export function planProgramUpdate({ terminal = false, installed = false, owned = false, state = "yok" } = {}) {
  if (terminal) return { action: "skip", stop: false, start: false, replace: false, reason: "" };
  if (installed && !owned) {
    return {
      action: "refuse",
      stop: false,
      start: false,
      replace: false,
      reason: "Hizmet başka bir programa ait. Dosyalar değiştirilmedi.",
    };
  }
  if (!installed) return { action: "install", stop: false, start: true, replace: true, reason: "" };
  if (state === "durdu") return { action: "replace", stop: false, start: true, replace: true, reason: "" };
  if (state === "çalışıyor" || state === "bekliyor") {
    return { action: "stop-then-replace", stop: true, start: true, replace: true, reason: "" };
  }
  return {
    action: "refuse",
    stop: false,
    start: false,
    replace: false,
    reason: "Hizmet durumu okunamadı. Dosyalar değiştirilmedi.",
  };
}

export function portIsBusy(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port, timeout: 400 });
    const finish = (busy) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(busy);
    };
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

export function startAllowed({ portBusy, serviceState }) {
  if (serviceState === "çalışıyor") return { ok: true, action: "zaten" };
  if (portBusy) return { ok: false, reason: "Port dolu. Hizmet başlatılmadı." };
  return { ok: true, action: "start" };
}

export function describeServiceQuery(output, code) {
  const text = String(output || "");
  if (code !== 0 || /1060/.test(text)) return { installed: false, state: "yok" };
  if (/RUNNING/.test(text)) return { installed: true, state: "çalışıyor" };
  if (/STOPPED/.test(text)) return { installed: true, state: "durdu" };
  return { installed: true, state: "bilinmiyor" };
}

export function serviceOwnedByInstall(output, hostExe) {
  const text = String(output || "").toLowerCase();
  const marker = String(hostExe || "").replaceAll("/", "\\").toLowerCase();
  return marker.length > 0 && text.includes(marker);
}

export function compileHost({ csc, source, outFile }) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const manifest = path.join(path.dirname(source), "asInvoker.manifest");
  const args = [
    "/nologo",
    "/target:winexe",
    "/optimize+",
    "/r:System.ServiceProcess.dll",
  ];
  if (fs.existsSync(manifest)) args.push(`/win32manifest:${manifest}`);
  args.push(`/out:${outFile}`, source);
  execFileSync(csc, args, { stdio: "pipe" });
}

function isAdmin() {
  const result = spawnSync("net.exe", ["session"], { encoding: "utf8" });
  return result.status === 0;
}

function runSc(args) {
  const result = spawnSync("sc.exe", args, { encoding: "utf8", windowsVerbatimArguments: true });
  return { status: result.status ?? 1, output: `${result.stdout || ""}\n${result.stderr || ""}` };
}

function serviceState(name) {
  const query = runSc(["query", name]);
  return describeServiceQuery(query.output, query.status);
}

function installRegistration(def) {
  const config = runSc(installCommands(def).qc);
  if ((config.status ?? 1) !== 0 || /1060/.test(config.output)) return "yok";
  return serviceOwnedByInstall(config.output, def.hostExe) ? "bu" : "baska";
}

function failureNote(def) {
  return path.join(path.dirname(def.configFile), "kur-hata.txt");
}

function fail(def, message, code = 1) {
  const line = String(message || "Windows hizmeti kurulamadı.").trim() || "Windows hizmeti kurulamadı.";
  console.error(line);
  try {
    fs.mkdirSync(path.dirname(def.configFile), { recursive: true });
    fs.writeFileSync(failureNote(def), `${line}\n`, "utf8");
  } catch { /* mesaj ekrana yazıldı */ }
  process.exit(code || 1);
}

async function commandKur() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const def = productionDefinition({ root });
  const current = runSc(installCommands(def).qc);
  const plan = planServiceRegistration(def, current.status, current.output);
  if (plan.action === "reject") fail(def, plan.reason);
  if (plan.action === "keep") {
    try { fs.rmSync(failureNote(def), { force: true }); } catch { /* hata dosyası yok */ }
    console.log("Hizmet kaydı doğrulandı. Hizmet başlatılmadı.");
    console.log(current.output.trim());
    return;
  }
  if (plan.action === "config") {
    if (!isAdmin()) fail(def, "Hizmet ayarı yönetici yetkisi ister. Kayıt değiştirilmedi.");
    const result = runSc(plan.commands[0]);
    if (result.status !== 0) fail(def, result.output, result.status);
    try { fs.rmSync(failureNote(def), { force: true }); } catch { /* hata dosyası yok */ }
    console.log("Hizmet ayarı güncellendi. Hizmet başlatılmadı.");
    return;
  }
  if (await portIsBusy(def.port)) {
    fail(def, `${def.port} kullanımda. Hizmet kurulmadı. Önce çalışan sunucuyu kapatın.`);
  }
  if (!isAdmin()) fail(def, "Hizmet kurulumu yönetici PowerShell ister. Kurulmadı.");
  fs.mkdirSync(path.dirname(def.hostExe), { recursive: true });
  fs.mkdirSync(def.logDir, { recursive: true });
  fs.writeFileSync(def.configFile, configText(def), "utf8");
  if (!fs.existsSync(def.hostExe)) {
    const csc = frameworkCompiler();
    if (!csc) fail(def, "Windows derleyicisi bulunamadı. Hizmet kurulmadı.");
    compileHost({ csc, source: def.source, outFile: def.hostExe });
  }
  const registered = registerService(def, { start: true });
  if (!registered.ok) fail(def, registered.output, registered.status);
  console.log(`Hizmet kuruldu ve başlatıldı. Günlük: ${def.logDir}`);
  console.log(`Veritabanı: ${def.dataFile}`);
}

function registerService(def, { start = false } = {}) {
  const commands = installCommands(def);
  const steps = [commands.create, commands.description, commands.failure];
  if (start) steps.push(commands.start);
  let created = false;
  for (const args of steps) {
    const result = runSc(args);
    if (args[0] === "create" && result.status === 0) created = true;
    if (result.status !== 0) {
      if (created && args[0] !== "create") runSc(commands.delete);
      return { ok: false, status: result.status || 1, output: result.output };
    }
  }
  try { fs.rmSync(failureNote(def), { force: true }); } catch { /* hata dosyası yok */ }
  return { ok: true, status: 0, output: "" };
}

async function commandKaydet() {
  const root = process.argv[3]
    ? path.resolve(process.argv[3])
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const def = productionDefinition({ root });
  if (def.serviceName !== "Veresiye") fail(def, "Hizmet adı Veresiye olmalı.");
  if (await portIsBusy(def.port)) fail(def, `${def.port} kullanımda. Hizmet kaydı oluşturulmadı.`);
  if (!isAdmin()) fail(def, "Hizmet kaydı yönetici yetkisi ister. Oluşturulmadı.");
  const current = serviceState(def.serviceName);
  if (current.installed) fail(def, "Hizmet zaten kurulu. İkinci kayıt oluşturulmadı.");
  const registered = registerService(def, { start: false });
  if (!registered.ok) fail(def, registered.output, registered.status);
  console.log("Hizmet kaydı oluşturuldu. Hizmet başlatılmadı.");
  console.log(serviceBinaryPath(def));
}

async function commandBaslat() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const def = productionDefinition({ root });
  if (installRegistration(def) !== "bu") {
    console.error("Bu kurulumun hizmet kaydı yok. Hizmet başlatılmadı.");
    process.exit(1);
  }
  const state = serviceState(def.serviceName);
  if (!state.installed) {
    console.error("Hizmet kurulu değil.");
    process.exit(1);
  }
  const decision = startAllowed({ portBusy: await portIsBusy(def.port), serviceState: state.state });
  if (!decision.ok) {
    console.error(decision.reason);
    process.exit(1);
  }
  if (decision.action === "zaten") {
    console.log("Hizmet zaten çalışıyor.");
    return;
  }
  const result = runSc(installCommands(def).start);
  if (result.status !== 0) {
    console.error(result.output.trim());
    process.exit(result.status);
  }
  console.log("Hizmet başlatıldı.");
}

function commandDurdur() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const def = productionDefinition({ root });
  if (installRegistration(def) !== "bu") {
    console.log("Bu kurulumun hizmet kaydı yok. Mevcut kayıt değiştirilmedi.");
    return;
  }
  const result = runSc(installCommands(def).stop);
  if (result.status !== 0 && !/1062|STOPPED/.test(result.output)) {
    console.error(result.output.trim());
    process.exit(result.status);
  }
  console.log("Hizmet durduruldu.");
}

function commandKaldir() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const def = productionDefinition({ root });
  if (installRegistration(def) !== "bu") {
    console.log("Bu kurulumun hizmet kaydı yok. Mevcut kayıt değiştirilmedi.");
    return;
  }
  runSc(installCommands(def).stop);
  const result = runSc(installCommands(def).delete);
  if (result.status !== 0 && !/1060/.test(result.output)) {
    console.error(result.output.trim());
    process.exit(result.status);
  }
  console.log("Hizmet kaldırıldı. Veritabanı yerinde kaldı.");
}

function commandDurum() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const def = productionDefinition({ root });
  const query = runSc(installCommands(def).query);
  const state = describeServiceQuery(query.output, query.status);
  const config = runSc(installCommands(def).qc);
  const automatic = /AUTO_START/.test(config.output);
  if (!state.installed) {
    console.log("Hizmet kurulu değil.");
    console.log(`Kurmak için yönetici olarak: powershell -ExecutionPolicy Bypass -File hizmet\\hizmet.ps1 kur`);
    return;
  }
  console.log(`Hizmet ${state.state}.`);
  console.log(automatic ? "Açılış: otomatik." : "Açılış: otomatik değil.");
  console.log(`Veritabanı: ${def.dataFile}`);
  console.log(`Günlük: ${def.logDir}`);
  console.log(`Adres: http://127.0.0.1:${def.port}`);
}

const startedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (startedDirectly) {
  const command = process.argv[2];
  const commands = {
    kur: commandKur,
    kaydet: commandKaydet,
    baslat: commandBaslat,
    durdur: commandDurdur,
    kaldir: commandKaldir,
    durum: commandDurum,
  };
  const run = commands[command];
  if (!run) {
    console.error("Komut: kur, kaydet, baslat, durdur, kaldir, durum");
    process.exit(2);
  }
  Promise.resolve(run()).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

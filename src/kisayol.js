import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NAMES = ["Veresiye.lnk", "Veresiye.url"];

function psQuote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function uniqueDesktops({ user = "", common = "", installer = "" } = {}) {
  const roles = [
    ["user", user],
    ["common", common],
    ["installer", installer],
  ];
  const seen = new Set();
  const desktops = [];
  for (const [role, dir] of roles) {
    if (!dir) continue;
    const resolved = path.resolve(dir);
    const key = resolved.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    desktops.push({ role, path: resolved });
  }
  return desktops;
}

export function planDesktopShortcut({ appDir, desktops }) {
  const home = desktops.find((item) => item.role === "installer")
    || desktops.find((item) => item.role === "common")
    || desktops[0];
  if (!home) throw new Error("Masaüstü klasörü yok.");
  const remove = [];
  for (const desk of desktops) {
    for (const name of NAMES) remove.push(path.join(desk.path, name));
  }
  return {
    remove,
    create: {
      path: path.join(home.path, "Veresiye.lnk"),
      target: path.join(appDir, "Veresiye.exe"),
      icon: path.join(appDir, "assets", "veresiye.ico"),
      workdir: appDir,
    },
  };
}

export function iconRefreshCommand(files) {
  const notes = files.map((file) => `[VeresiyeShell.Notify]::SHChangeNotify(0x2000, 0x1005, ${psQuote(file)}, [IntPtr]::Zero)`).join("\n");
  return `
Add-Type -Namespace VeresiyeShell -Name Notify -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("shell32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
public static extern void SHChangeNotify(int eventId, uint flags, string item1, System.IntPtr item2);
[System.Runtime.InteropServices.DllImport("user32.dll", SetLastError=true)]
public static extern bool SystemParametersInfo(uint action, uint param, System.IntPtr value, uint winIni);
"@
${notes}
[VeresiyeShell.Notify]::SHChangeNotify(0x08000000, 0x1000, $null, [IntPtr]::Zero)
[VeresiyeShell.Notify]::SystemParametersInfo(0x58, 0, [IntPtr]::Zero, 0x02) | Out-Null
$ie = Join-Path $env:SystemRoot 'System32\\ie4uinit.exe'
if (Test-Path -LiteralPath $ie) { & $ie -show }
`;
}

function runPowerShell(script) {
  const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "Kısayol yazılamadı.");
  return result.stdout || "";
}

export function writeShortcut(created) {
  runPowerShell(`
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut(${psQuote(created.path)})
$link.TargetPath = ${psQuote(created.target)}
$link.WorkingDirectory = ${psQuote(created.workdir)}
$link.IconLocation = ${psQuote(`${created.icon},0`)}
$link.Description = 'Veresiye'
$link.WindowStyle = 1
$link.Save()
`);
}

export function readShortcut(file) {
  const output = runPowerShell(`
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut(${psQuote(file)})
Write-Output $link.TargetPath
Write-Output $link.IconLocation
Write-Output $link.WorkingDirectory
`);
  const [target = "", icon = "", workdir = ""] = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return { target, icon, workdir };
}

export function applyDesktopShortcut(plan, { refresh = false } = {}) {
  fs.mkdirSync(path.dirname(plan.create.path), { recursive: true });
  writeShortcut(plan.create);
  const created = path.resolve(plan.create.path).toLowerCase();
  for (const file of plan.remove) {
    if (path.resolve(file).toLowerCase() === created) continue;
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  }
  if (refresh) {
    try {
      runPowerShell(iconRefreshCommand([plan.create.target, plan.create.icon, plan.create.path]));
    } catch {
      /* kısayol yazıldı; önbellek yenilenemese de kurulum sürer */
    }
  }
  return plan.create;
}

function argValue(args, name) {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : "";
}

const direct = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct && process.argv.includes("--uygula")) {
  const args = process.argv.slice(2);
  const appDir = argValue(args, "--uygula");
  const desktops = uniqueDesktops({
    user: argValue(args, "--kullanici"),
    common: argValue(args, "--ortak"),
    installer: argValue(args, "--kurulum"),
  });
  const plan = planDesktopShortcut({ appDir, desktops });
  applyDesktopShortcut(plan, { refresh: argValue(args, "--onbellek") !== "yok" });
}

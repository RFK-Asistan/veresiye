import fs from "node:fs";
import path from "node:path";

function insideDir(child, parent) {
  const left = path.resolve(child);
  const right = path.resolve(parent);
  const nested = process.platform === "win32"
    ? { left: left.toLowerCase(), right: right.toLowerCase() }
    : { left, right };
  return nested.left === nested.right || nested.left.startsWith(nested.right + path.sep);
}

export function programDataRoot(env = process.env) {
  const base = env.ProgramData || (process.platform === "win32" ? "C:\\ProgramData" : path.join(env.HOME || "/", ".local", "share"));
  return path.join(base, "Veresiye");
}

export function uninstallBackupDir(env = process.env) {
  const home = env.USERPROFILE || env.HOME || "";
  if (!home) return null;
  return path.join(home, "Documents", "Veresiye-Kaldirma-Yedekleri");
}

export function isInstalledRoot(root, env = process.env) {
  const dirs = [env.ProgramFiles, env["ProgramFiles(x86)"]].filter(Boolean);
  return dirs.some((dir) => insideDir(root, dir));
}

function resolveBackupMirror(installed, env) {
  const raw = env.VERESIYE_BACKUP_MIRROR;
  if (raw === "0" || raw === "off" || raw === "false") return null;
  if (raw) return path.resolve(raw);
  // Kurulu eczane: ana makinanın Belgeler klasörüne ikinci yedek kopyası.
  if (!installed) return null;
  const home = env.USERPROFILE || env.HOME || "";
  if (!home) return null;
  return path.join(home, "Documents", "Veresiye-Yedekler");
}

export function resolveLocations({ root, env = process.env } = {}) {
  const installed = isInstalledRoot(root, env);
  const dataRoot = programDataRoot(env);
  const dataFile = env.VERESIYE_DATA
    ? path.resolve(env.VERESIYE_DATA)
    : installed
      ? path.join(dataRoot, "veresiye.db")
      : path.join(root, "data", "veresiye.db");
  const backupDir = env.VERESIYE_BACKUP
    ? path.resolve(env.VERESIYE_BACKUP)
    : installed
      ? path.join(dataRoot, "Yedekler")
      : path.join(root, "yedekler");
  const logDir = env.VERESIYE_LOG
    ? path.resolve(env.VERESIYE_LOG)
    : installed
      ? path.join(dataRoot, "Loglar")
      : null;
  const backupMirrorDir = resolveBackupMirror(installed, env);
  return { installed, dataFile, backupDir, backupMirrorDir, logDir };
}

export function databaseSidecars(file) {
  return [`${file}-wal`, `${file}-shm`];
}

export function removeDatabaseSidecars(file) {
  for (const sidecar of databaseSidecars(file)) {
    if (fs.existsSync(sidecar)) fs.rmSync(sidecar);
  }
}

export function appendLog(dir, message) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    fs.appendFileSync(path.join(dir, `veresiye-${day}.log`), `${new Date().toISOString()} ${message}\n`, "utf8");
  } catch (error) {
    console.error("Günlük yazılamadı:", error.message);
  }
}

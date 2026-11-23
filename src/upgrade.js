import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { uniqueBackupFile, vacuumInto } from "./backup.js";
import { checkpointDatabase, schemaVersion } from "./db.js";

export function compareVersions(left, right) {
  const parse = (value) => String(value || "0").split(".").map((part) => Number(part) || 0);
  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (a[index] || 0) - (b[index] || 0);
    if (diff) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function upgradeAllowed(installed, incoming) {
  if (!installed) return { ok: true, action: "kur" };
  const diff = compareVersions(incoming, installed);
  if (diff < 0) return { ok: false, reason: "Kurulu sürüm daha yeni. Eski sürüm kurulamaz." };
  if (diff === 0) return { ok: true, action: "aynı" };
  return { ok: true, action: "guncelle" };
}

export function readAppVersion(dir) {
  const file = path.join(dir, "surum.txt");
  if (!fs.existsSync(file)) return "";
  return fs.readFileSync(file, "utf8").trim();
}

function insideDir(child, parent) {
  const left = path.resolve(child).toLowerCase();
  const right = path.resolve(parent).toLowerCase();
  return left === right || left.startsWith(`${right}${path.sep}`);
}

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, dest);
    else fs.copyFileSync(source, dest);
  }
}

export function backupDatabaseFile(file, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const version = schemaVersion(db);
    checkpointDatabase(db);
    let firma = "";
    try {
      firma = db.prepare("SELECT value FROM settings WHERE key = 'firma_adi'").get()?.value || "";
    } catch { /* eski dosyada ayar tablosu yok */ }
    const dest = uniqueBackupFile(path.join(dir, "Guncelleme"), "veresiye-guncelleme", new Date(), firma);
    vacuumInto(db, dest.file);
    return { file: dest.file, schemaVersion: version };
  } finally {
    db.close();
  }
}

export function finishHeldUpgrade(installedDir) {
  const previous = `${installedDir}.onceki`;
  if (fs.existsSync(previous)) fs.rmSync(previous, { recursive: true, force: true });
}

export function revertHeldUpgrade(installedDir) {
  const previous = `${installedDir}.onceki`;
  if (!fs.existsSync(previous)) throw new Error("Önceki sürüm bulunamadı.");
  const broken = `${installedDir}.bozuk`;
  if (fs.existsSync(broken)) fs.rmSync(broken, { recursive: true, force: true });
  if (fs.existsSync(installedDir)) fs.renameSync(installedDir, broken);
  try {
    fs.renameSync(previous, installedDir);
  } catch (error) {
    if (fs.existsSync(broken) && !fs.existsSync(installedDir)) fs.renameSync(broken, installedDir);
    throw error;
  }
  if (fs.existsSync(broken)) fs.rmSync(broken, { recursive: true, force: true });
}

export async function upgradeProgram({ installedDir, packageDir, dataFile, backupDir, stop, failAt, holdPrevious = false }) {
  const installed = readAppVersion(installedDir);
  const incoming = readAppVersion(packageDir);
  const decision = upgradeAllowed(installed, incoming);
  if (!decision.ok) {
    const error = new Error(decision.reason);
    error.code = "DOWNGRADE";
    throw error;
  }
  if (dataFile && insideDir(dataFile, installedDir)) {
    throw new Error("Veritabanı program klasörünün içinde. Güncelleme durdu.");
  }
  if (backupDir && insideDir(backupDir, installedDir)) {
    throw new Error("Yedek klasörü program klasörünün içinde. Güncelleme durdu.");
  }
  if (stop) await stop();
  let backupFile = "";
  if (dataFile && fs.existsSync(dataFile)) {
    if (!backupDir) throw new Error("Güncelleme yedeği için klasör gerekli.");
    backupFile = backupDatabaseFile(dataFile, backupDir).file;
  }
  const previous = `${installedDir}.onceki`;
  if (fs.existsSync(previous)) fs.rmSync(previous, { recursive: true, force: true });
  fs.renameSync(installedDir, previous);
  try {
    if (failAt === "kopya") throw new Error("Güncelleme yarıda kaldı.");
    copyTree(packageDir, installedDir);
    if (readAppVersion(installedDir) !== incoming) throw new Error("Sürüm dosyası yazılamadı.");
    if (!holdPrevious) fs.rmSync(previous, { recursive: true, force: true });
    return { version: incoming, backupFile, previous: holdPrevious ? previous : "" };
  } catch (error) {
    if (fs.existsSync(installedDir)) fs.rmSync(installedDir, { recursive: true, force: true });
    if (fs.existsSync(previous)) fs.renameSync(previous, installedDir);
    error.backupFile = backupFile;
    throw error;
  }
}

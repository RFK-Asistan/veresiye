import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mirrorBackupFile } from "./backup.js";
import { backupDatabaseFile, compareVersions } from "./upgrade.js";

export const TRANSFER_MARKER = "aktarim.bekliyor";

export function transferMarkerFile(dataFile) {
  return path.join(path.dirname(dataFile), TRANSFER_MARKER);
}

export function shouldOfferTransfer(previousVersion, nextVersion, userCount) {
  if (!Number.isInteger(userCount) || userCount <= 0) return false;
  const next = String(nextVersion || "").trim();
  if (!next) return false;
  const previous = String(previousVersion || "").trim();
  if (!previous || previous === "-") return true;
  return compareVersions(next, previous) > 0;
}

function countUsersInFile(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
    if (!table) return 0;
    return Number(db.prepare("SELECT COUNT(*) AS n FROM users").get().n);
  } finally {
    db.close();
  }
}

export function readTransferMarker(dataFile) {
  const file = transferMarkerFile(dataFile);
  if (!fs.existsSync(file)) return null;
  try {
    const body = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!body || typeof body !== "object") return { from: "", to: "", backup: "" };
    return {
      from: String(body.from || ""),
      to: String(body.to || ""),
      backup: String(body.backup || ""),
    };
  } catch {
    return { from: "", to: "", backup: "" };
  }
}

export function clearTransferMarker(dataFile) {
  const file = transferMarkerFile(dataFile);
  if (fs.existsSync(file)) fs.rmSync(file);
}

function writeMarker(dataFile, payload) {
  const file = transferMarkerFile(dataFile);
  const partial = `${file}.yaziliyor`;
  fs.writeFileSync(partial, JSON.stringify(payload), "utf8");
  fs.renameSync(partial, file);
}

export function prepareVersionInstall({ dataFile, backupDir, mirrorDir, previousVersion, nextVersion }) {
  if (!dataFile || !fs.existsSync(dataFile)) {
    return { backedUp: false, ask: false, backupFile: "", mirrorFile: "", mirrorError: "" };
  }
  if (!backupDir) throw new Error("Güncelleme yedeği için klasör gerekli.");
  const backup = backupDatabaseFile(dataFile, backupDir);
  let mirrorFile = "";
  let mirrorError = "";
  if (mirrorDir) {
    try {
      mirrorFile = mirrorBackupFile(backup.file, mirrorDir, "Guncelleme");
    } catch (error) {
      mirrorError = error.message;
    }
  }
  const users = countUsersInFile(dataFile);
  const ask = shouldOfferTransfer(previousVersion, nextVersion, users);
  if (ask) {
    writeMarker(dataFile, {
      from: String(previousVersion || "").trim(),
      to: String(nextVersion || "").trim(),
      backup: path.basename(backup.file),
    });
  }
  return { backedUp: true, ask, backupFile: backup.file, mirrorFile, mirrorError };
}

function fileStamp(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function parkDatabaseFile(dataFile, now = new Date()) {
  if (!fs.existsSync(dataFile)) throw new Error("Bırakılacak veritabanı yok.");
  const dir = path.dirname(dataFile);
  const stamp = fileStamp(now);
  let parked = "";
  for (let extra = 0; extra < 100; extra += 1) {
    const suffix = extra === 0 ? "" : `-${String(extra).padStart(2, "0")}`;
    const candidate = path.join(dir, `veresiye-birakilan-${stamp}${suffix}.db`);
    if (!fs.existsSync(candidate)) {
      parked = candidate;
      break;
    }
  }
  if (!parked) throw new Error("Bırakılan veritabanı adı çakıştı.");
  fs.renameSync(dataFile, parked);
  for (const suffix of ["-wal", "-shm"]) {
    const side = `${dataFile}${suffix}`;
    if (fs.existsSync(side)) fs.renameSync(side, `${parked}${suffix}`);
  }
  return parked;
}

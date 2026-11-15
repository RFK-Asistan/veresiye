import fs from "node:fs";
import path from "node:path";

export function lockPathFor(dbFile) {
  return `${dbFile}.sunucu`;
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function acquireServerLock(dbFile, info = {}) {
  const lockPath = lockPathFor(dbFile);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, port: info.port || null }));
      fs.fsyncSync(fd);
      return {
        lockPath,
        release() {
          try { fs.closeSync(fd); } catch { /* kapalı */ }
          try { fs.rmSync(lockPath, { force: true }); } catch { /* silinmiş */ }
        },
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let current = null;
      let age = 0;
      try {
        current = JSON.parse(fs.readFileSync(lockPath, "utf8"));
        age = Date.now() - fs.statSync(lockPath).mtimeMs;
      } catch {
        current = null;
      }
      if (current && processAlive(Number(current.pid))) {
        const held = new Error(`Bu veritabanı başka bir sunucuda açık. PID ${current.pid}`);
        held.code = "SERVER_LOCK";
        throw held;
      }
      if (!current && age < 2000) {
        pause(50);
        continue;
      }
      try {
        fs.rmSync(lockPath, { force: true });
      } catch {
        pause(50);
      }
    }
  }
  const failed = new Error("Sunucu kilidi alınamadı.");
  failed.code = "SERVER_LOCK";
  throw failed;
}

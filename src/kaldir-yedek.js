import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { copyDatabaseFile } from "./backup.js";
import { programDataRoot, removeDatabaseSidecars, uninstallBackupDir } from "./paths.js";

const startedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

function stampName(now = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const clock = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `veresiye-kaldirma-${day}-${clock}.db`;
}

function uniqueName(dir, base) {
  let candidate = path.join(dir, base);
  if (!fs.existsSync(candidate)) return candidate;
  for (let index = 2; index <= 99; index += 1) {
    const tagged = base.replace(/\.db$/, `-${String(index).padStart(2, "0")}.db`);
    candidate = path.join(dir, tagged);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, base.replace(/\.db$/, `-${Date.now()}.db`));
}

export async function backupAndClearLiveData({ env = process.env, now = new Date() } = {}) {
  const dataRoot = programDataRoot(env);
  const dataFile = path.join(dataRoot, "veresiye.db");
  const result = { backedUp: false, backupFile: null, cleared: false, dataRoot };
  if (fs.existsSync(dataFile)) {
    const destDir = uninstallBackupDir(env);
    if (!destDir) throw new Error("Kaldırma yedeği için Belgeler klasörü bulunamadı.");
    fs.mkdirSync(destDir, { recursive: true });
    const dest = uniqueName(destDir, stampName(now));
    await copyDatabaseFile(dataFile, dest);
    result.backedUp = true;
    result.backupFile = dest;
  }
  if (fs.existsSync(dataRoot)) {
    removeDatabaseSidecars(dataFile);
    fs.rmSync(dataRoot, { recursive: true, force: true });
    result.cleared = true;
  }
  const local = path.join(env.LOCALAPPDATA || "", "Veresiye");
  if (local && fs.existsSync(local)) fs.rmSync(local, { recursive: true, force: true });
  return result;
}

async function main() {
  const result = await backupAndClearLiveData();
  if (result.backedUp) console.log(`Kaldırma yedeği: ${result.backupFile}`);
  else console.log("Canlı veri yok; yedek atlandı.");
  if (result.cleared) console.log(`Canlı veri temizlendi: ${result.dataRoot}`);
  else console.log("Temizlenecek canlı klasör yok.");
}

if (startedDirectly) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}

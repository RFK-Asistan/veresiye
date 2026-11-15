import fs from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";

try {
  const source = workerData.source;
  const dest = workerData.dest;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const partial = `${dest}.yaziliyor`;
  if (fs.existsSync(partial)) fs.rmSync(partial);
  const db = new DatabaseSync(source);
  db.exec("PRAGMA busy_timeout = 8000");
  const sqlDest = partial.replaceAll("\\", "/").replaceAll("'", "''");
  db.exec(`VACUUM INTO '${sqlDest}'`);
  db.close();
  if (fs.existsSync(dest)) throw new Error("Yedek dosyası zaten var.");
  fs.renameSync(partial, dest);
  parentPort.postMessage({ ok: true });
} catch (error) {
  try {
    if (workerData?.dest && fs.existsSync(`${workerData.dest}.yaziliyor`)) fs.rmSync(`${workerData.dest}.yaziliyor`);
  } catch { /* yarım dosya kalabilir */ }
  parentPort.postMessage({ ok: false, error: error.message });
}

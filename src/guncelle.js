import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveLocations } from "./paths.js";
import { backupDatabaseFile } from "./upgrade.js";

function prepareDatabase() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const locations = resolveLocations({ root });
  if (!fs.existsSync(locations.dataFile)) {
    console.log("Güncellenecek veritabanı henüz yok.");
    return;
  }
  const backup = backupDatabaseFile(locations.dataFile, locations.backupDir);
  console.log(`Güncelleme yedeği: ${backup.file}`);
  console.log(`Veritabanı duruyor: ${locations.dataFile}`);
}

const startedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (startedDirectly) {
  if (process.argv[2] !== "hazirlik") {
    console.error("Komut: hazirlik");
    process.exit(2);
  }
  try {
    prepareDatabase();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

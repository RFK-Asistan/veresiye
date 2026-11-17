import { prepareVersionInstall } from "./aktarim.js";
import { resolveLocations } from "./paths.js";
import { readAppVersion } from "./upgrade.js";
import { APP_VERSION } from "./version.js";

function installEnv(locked) {
  if (!locked) return process.env;
  const env = { ...process.env };
  delete env.VERESIYE_DATA;
  delete env.VERESIYE_BACKUP;
  delete env.VERESIYE_BACKUP_MIRROR;
  delete env.VERESIYE_LOG;
  return env;
}

const locked = process.argv.includes("--kurulu");
const previous = process.argv[2] && process.argv[2] !== "--kurulu" ? process.argv[2] : "";
const root = process.cwd();
const locations = resolveLocations({ root, env: installEnv(locked) });
const next = readAppVersion(root) || APP_VERSION;

try {
  const result = prepareVersionInstall({
    dataFile: locations.dataFile,
    backupDir: locations.backupDir,
    mirrorDir: locations.backupMirrorDir,
    previousVersion: previous,
    nextVersion: next,
  });
  if (!result.backedUp) {
    console.log("Aktarılacak önceki veritabanı yok.");
  } else {
    console.log(`Kurulum yedeği: ${result.backupFile}`);
    if (result.mirrorFile) console.log(`İkinci yedek kopyası: ${result.mirrorFile}`);
    if (result.mirrorError) console.error(`İkinci yedek kopyası alınamadı: ${result.mirrorError}`);
  }
} catch (error) {
  console.error(error.message || "Kurulum yedeği alınamadı.");
  process.exit(1);
}

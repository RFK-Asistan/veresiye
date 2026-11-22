import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { copyDatabaseFile, firmaDosyaParcasi, yedekIcindekiFirma } from "./backup.js";
import { programDataRoot, removeDatabaseSidecars, uninstallBackupDir } from "./paths.js";

const startedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

function stampName(now = new Date(), firma = "") {
  const pad = (value) => String(value).padStart(2, "0");
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const clock = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const parca = firmaDosyaParcasi(firma);
  const ek = parca ? `--${parca}` : "";
  return `veresiye-kaldirma-${day}-${clock}${ek}.db`;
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

function sonucYaz(env, satirlar) {
  const klasor = uninstallBackupDir(env);
  if (!klasor) return "";
  fs.mkdirSync(klasor, { recursive: true });
  const dosya = path.join(klasor, "son-kaldirma.txt");
  fs.writeFileSync(dosya, `${satirlar.join("\n")}\n`, "utf8");
  return dosya;
}

async function yedegiKopyala(kaynak, hedef) {
  let sonHata;
  for (let deneme = 0; deneme < 3; deneme += 1) {
    try {
      await copyDatabaseFile(kaynak, hedef);
      return;
    } catch (error) {
      sonHata = error;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  throw sonHata;
}

async function varsayilanBildir(bildirim, secenek) {
  const modul = await import("./lisans.js");
  return modul.lisansKaldirmayiBildir(bildirim, secenek);
}

function lisansBildirimi(dataRoot) {
  const dosya = path.join(dataRoot, "lisans", "belge.lic.json");
  if (!fs.existsSync(dosya)) return null;
  try {
    const zarf = JSON.parse(fs.readFileSync(dosya, "utf8"));
    const numara = String(zarf?.icerik?.lisans_no || "").trim();
    const imza = String(zarf?.imza || "").trim();
    if (!numara || !imza) return null;
    return { numara, imza };
  } catch {
    return null;
  }
}

export async function backupAndClearLiveData({ env = process.env, now = new Date(), bildir = varsayilanBildir } = {}) {
  const dataRoot = programDataRoot(env);
  const dataFile = path.join(dataRoot, "veresiye.db");
  const bildirim = lisansBildirimi(dataRoot);
  const result = { backedUp: false, backupFile: null, cleared: false, dataRoot, lisansBildirildi: false };
  const notlar = [];
  if (fs.existsSync(dataFile)) {
    const destDir = uninstallBackupDir(env);
    if (!destDir) throw new Error("Kaldırma yedeği için Belgeler klasörü bulunamadı.");
    fs.mkdirSync(destDir, { recursive: true });
    const dest = uniqueName(destDir, stampName(now, yedekIcindekiFirma(dataFile)));
    await yedegiKopyala(dataFile, dest);
    result.backedUp = true;
    result.backupFile = dest;
    notlar.push(`Kaldırma yedeği: ${dest}`);
  } else {
    notlar.push(`Canlı veritabanı yoktu: ${dataFile}`);
    notlar.push("Yedek dosyası oluşturulmadı.");
  }
  if (fs.existsSync(dataRoot)) {
    removeDatabaseSidecars(dataFile);
    fs.rmSync(dataRoot, { recursive: true, force: true });
    result.cleared = true;
  }
  const local = path.join(env.LOCALAPPDATA || "", "Veresiye");
  if (local && fs.existsSync(local)) fs.rmSync(local, { recursive: true, force: true });
  if (bildirim) {
    try {
      const sonuc = await bildir(bildirim, { env });
      result.lisansBildirildi = Boolean(sonuc?.bildirildi);
      if (!sonuc?.bildirildi && !sonuc?.yok) {
        const modul = await import("./lisans.js");
        result.lisansMarkeri = modul.kaldirmaMarkeriYaz(bildirim, env);
      }
    } catch {
      notlar.push("Lisans kaldırma bildirimi gönderilemedi. Veritabanı yedeği bundan etkilenmedi.");
    }
  }
  result.sonucDosyasi = sonucYaz(env, notlar);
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

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { guncellemeGunlugu, paketUygula, sonucYaz } from "./guncelleme.js";
import { portIsBusy } from "./service-control.js";

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] || "" : "";
}

async function portBekle(port) {
  for (let deneme = 0; deneme < 40; deneme += 1) {
    if (!(await portIsBusy(port))) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Program dosyaları kapanmadı.");
}

async function acilisDogrula(port, surum) {
  for (let deneme = 0; deneme < 40; deneme += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        const body = await response.json();
        if (body.appVersion === surum && Number(body.schemaVersion) > 0) return;
      }
    } catch { /* açılıyor */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Yeni sürüm açılmadı.");
}

function hizmetKomutu(komut) {
  spawnSync("sc.exe", [komut, "Veresiye"], { stdio: "ignore" });
}

async function main() {
  const kurulu = path.resolve(arg("--kurulu"));
  const paket = path.resolve(arg("--paket"));
  const veri = arg("--veri") ? path.resolve(arg("--veri")) : "";
  const yedek = arg("--yedek") ? path.resolve(arg("--yedek")) : "";
  const port = Number(arg("--port") || 8733);
  const gunluk = arg("--gunluk") ? path.resolve(arg("--gunluk")) : path.join(path.dirname(veri || paket), "Loglar");
  const ortam = arg("--ortam") ? path.resolve(arg("--ortam")) : "";
  const hizmet = process.argv.includes("--hizmet");
  const log = (message) => guncellemeGunlugu(gunluk, message);
  if (!kurulu || !paket || !fs.existsSync(paket)) {
    console.error("Güncelleme paketi bulunamadı.");
    process.exit(1);
  }
  try {
    log("uygulama başladı");
    const sonuc = await paketUygula({
      installedDir: kurulu,
      paketZip: paket,
      dataFile: veri,
      backupDir: yedek,
      log,
      durdur: async () => {
        if (hizmet) hizmetKomutu("stop");
        await portBekle(port);
      },
      baslat: async () => {
        if (hizmet) hizmetKomutu("start");
      },
      dogrula: async () => {
        if (hizmet) await acilisDogrula(port, fs.readFileSync(path.join(kurulu, "surum.txt"), "utf8").trim());
      },
    });
    const yayin = path.join(path.dirname(gunluk), "Guncelleme", "yayin");
    fs.mkdirSync(yayin, { recursive: true });
    fs.copyFileSync(paket, path.join(yayin, path.basename(paket)));
    const manifest = path.join(path.dirname(paket), "manifest.json");
    if (fs.existsSync(manifest)) fs.copyFileSync(manifest, path.join(yayin, "manifest.json"));
    if (ortam) sonucYaz({ ProgramData: ortam }, { durum: "tamam", surum: sonuc.version });
    log(`tamam ${sonuc.version}`);
  } catch (error) {
    log(`hata ${error.message}`);
    if (ortam) sonucYaz({ ProgramData: ortam }, { durum: "geri", surum: error.geriDondu || "" });
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

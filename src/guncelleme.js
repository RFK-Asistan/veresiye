import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { programDataRoot } from "./paths.js";
import { compareVersions, finishHeldUpgrade, readAppVersion, revertHeldUpgrade, upgradeProgram } from "./upgrade.js";

export const GITHUB_REPO = "RFK-Asistan/veresiye";
export const GITHUB_LATEST = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

const YASAK_UZANTI = new Set([".db", ".dpapi"]);
const YASAK_AD = /(?:^|\\|\/)(?:.*\.(?:db|db-wal|db-shm|lic\.json|dpapi)|ozel\.dpapi|entropy\.bin|yayin\.dpapi|yayin-entropy\.bin)$/i;

export function guncellemeAcik({ env = process.env, kok = "" } = {}) {
  if (env.VERESIYE_GUNCELLEME === "1") return true;
  if (env.VERESIYE_GUNCELLEME === "0") return false;
  const resolved = path.resolve(kok || "").toLowerCase();
  if (!resolved) return false;
  return ["C:\\Program Files", "C:\\Program Files (x86)"].some((dir) => {
    const root = path.resolve(dir).toLowerCase();
    return resolved === root || resolved.startsWith(`${root}${path.sep}`);
  });
}

export function paketAdi(surum) {
  return `veresiye-guncelleme-${surum}.zip`;
}

export function yerelAgIstegi(address) {
  const ip = String(address || "").replace(/^::ffff:/, "").toLowerCase();
  if (ip === "127.0.0.1" || ip === "::1") return true;
  if (ip.startsWith("169.254.")) return true;
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function guncellemeBaslangicPlani({ aktifIslem = 0 } = {}) {
  if (Number(aktifIslem) > 0) return { eylem: "bekle", neden: "Aktif işlem var." };
  return { eylem: "uygula", neden: "" };
}

export function terminalGuncellemeKarari(yerel, sunucu) {
  const fark = compareVersions(String(sunucu || ""), String(yerel || ""));
  if (fark > 0) return { eylem: "guncelle", neden: "" };
  if (fark < 0) return { eylem: "dur", neden: "Terminal ana makineden yeni. Eski sürüme dönülmez." };
  return { eylem: "ayni", neden: "" };
}

function surumCoz(value) {
  const match = String(value || "").match(/(\d+\.\d+\.\d+)/);
  return match ? match[1] : "";
}

function izinliAdres(value) {
  let host = "";
  try { host = new URL(value).hostname.toLowerCase(); } catch { return false; }
  return host === "github.com"
    || host === "api.github.com"
    || host.endsWith(".githubusercontent.com");
}

export function surumKarari(mevcut, release) {
  const govde = release || {};
  if (govde.draft || govde.prerelease) return { durum: "yok", neden: "kararli-degil", surum: mevcut };
  const etiket = surumCoz(govde.tag_name || govde.name || "");
  const assets = Array.isArray(govde.assets) ? govde.assets : [];
  const paket = assets.find((item) => item && item.name === paketAdi(etiket));
  if (!etiket || !paket) return { durum: "yok", neden: "paket-yok", surum: mevcut };
  if (compareVersions(etiket, mevcut) <= 0) return { durum: "yok", neden: "guncel", surum: mevcut };
  const ozetVarlik = assets.find((item) => item && item.name === `${paketAdi(etiket)}.sha256`);
  const parmak = String(paket.digest || "").toLowerCase().replace(/^sha256:/, "");
  const ozet = String(govde.sha256 || ozetVarlik?.sha256 || parmak).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(ozet)) return { durum: "butunluk-yok", neden: "ozet-yok", surum: mevcut };
  if (parmak && parmak !== ozet) return { durum: "butunluk-yok", neden: "ozet-uyusmadi", surum: mevcut };
  const adres = String(paket.browser_download_url || "");
  if (!izinliAdres(adres)) return { durum: "erisim-hatasi", neden: "adres", surum: mevcut };
  return { durum: "yeni", surum: etiket, adres, sha256: ozet, paket: paket.name };
}

export async function kararliSurumuOku({ mevcut, fetchImpl = fetch, timeoutMs = 2500, adres = GITHUB_LATEST } = {}) {
  try {
    const response = await fetchImpl(adres, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": `Veresiye/${mevcut || "0"}`,
      },
    });
    if (!response.ok) return { durum: "erisim-hatasi", kod: response.status, surum: mevcut };
    const body = await response.json();
    return surumKarari(mevcut, body);
  } catch (error) {
    const ad = String(error?.name || "");
    const mesaj = String(error?.message || "");
    const zaman = ad === "TimeoutError" || ad === "AbortError" || /timeout|aborted/i.test(mesaj);
    return { durum: zaman ? "zaman-asimi" : "cevrimdisi", surum: mevcut };
  }
}

export function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function ozetDosyasiOku(text, beklenenAd) {
  const line = String(text || "").trim().split(/\r?\n/).find(Boolean) || "";
  const match = /^([a-fA-F0-9]{64})\s+\*?(\S+)\s*$/.exec(line);
  if (!match) return "";
  if (beklenenAd && match[2] !== beklenenAd) return "";
  return match[1].toLowerCase();
}

export function yasakDosyalar(root) {
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relative = path.relative(root, full);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        found.push(relative || entry.name);
        continue;
      }
      if (entry.isDirectory()) walk(full);
      else if (YASAK_UZANTI.has(path.extname(entry.name).toLowerCase()) || YASAK_AD.test(relative)) found.push(relative);
    }
  };
  if (fs.existsSync(root)) walk(root);
  return found;
}

export function zipAc(zipFile, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  try {
    execFileSync("tar", ["-xf", zipFile, "-C", dest], { stdio: "pipe" });
  } catch (error) {
    const failure = new Error("Güncelleme paketi açılamadı.");
    failure.cause = error;
    throw failure;
  }
  const resolved = path.resolve(dest);
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.resolve(dir, entry.name);
      if (full !== resolved && !full.startsWith(`${resolved}${path.sep}`)) {
        throw new Error("Güncelleme paketi hedef klasörün dışına çıkıyor.");
      }
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(dest);
  return dest;
}

export function veritabaniButunlugu(file) {
  if (!file || !fs.existsSync(file)) return { ok: true, neden: "" };
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = db.prepare("PRAGMA integrity_check").get();
    const sonuc = String(row?.integrity_check || "");
    return { ok: sonuc === "ok", neden: sonuc === "ok" ? "" : "Veritabanı bütünlüğü bozuk." };
  } finally {
    db.close();
  }
}

export function manifestOku(dosya) {
  if (!dosya || !fs.existsSync(dosya)) return null;
  try {
    const body = JSON.parse(fs.readFileSync(dosya, "utf8"));
    const surum = surumCoz(body.surum);
    const sha256 = String(body.sha256 || "").toLowerCase();
    const paket = path.basename(String(body.paket || ""));
    if (!surum || !/^[a-f0-9]{64}$/.test(sha256) || paket !== paketAdi(surum)) return null;
    return { surum, sha256, paket };
  } catch {
    return null;
  }
}

export function yayinManifesti(kok, env = process.env) {
  const veri = path.join(programDataRoot(env), "Guncelleme", "yayin", "manifest.json");
  const kurulu = path.join(kok, "guncelleme", "manifest.json");
  return manifestOku(veri) || manifestOku(kurulu);
}

export function yayinPaketi(kok, manifest, env = process.env) {
  if (!manifest) return "";
  const adaylar = [
    path.join(programDataRoot(env), "Guncelleme", "yayin", manifest.paket),
    path.join(kok, "guncelleme", manifest.paket),
  ];
  return adaylar.find((file) => fs.existsSync(file)) || "";
}

export function kilitDosyasi(env = process.env) {
  return path.join(programDataRoot(env), "Guncelleme", "kilit.json");
}

export function kilitYaz(env = process.env, surum = "") {
  const file = kilitDosyasi(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ surum, basladi: new Date().toISOString() }), "utf8");
}

export function kilitVar(env = process.env) {
  return fs.existsSync(kilitDosyasi(env));
}

export function kilitSil(env = process.env) {
  fs.rmSync(kilitDosyasi(env), { force: true });
}

export function sonucYaz(env, sonuc) {
  const file = path.join(programDataRoot(env), "Guncelleme", "sonuc.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...sonuc, zaman: new Date().toISOString() }), "utf8");
}

export function sonucOku(env = process.env) {
  const file = path.join(programDataRoot(env), "Guncelleme", "sonuc.json");
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

export function guncellemeGunlugu(dir, message) {
  const text = String(message || "").replace(/password|token|secret|api[_-]?key/ig, "[gizli]");
  const line = `${new Date().toISOString()} ${text}\n`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "guncelleme.log"), line, "utf8");
  } catch { /* günlük yazılamadı */ }
}

export async function paketUygula({
  installedDir,
  paketZip,
  dataFile,
  backupDir,
  durdur,
  baslat,
  dogrula,
  failAt,
  log = () => {},
}) {
  const butun = veritabaniButunlugu(dataFile);
  if (!butun.ok) throw new Error(butun.neden);
  const onceBoy = dataFile && fs.existsSync(dataFile) ? fs.statSync(dataFile).size : 0;
  const paketDir = zipAc(paketZip, path.join(path.dirname(paketZip), "acilan"));
  const yasak = yasakDosyalar(paketDir);
  if (yasak.length) throw new Error("Güncelleme paketi kullanıcı verisi içeriyor.");
  if (readAppVersion(paketDir) === "") throw new Error("Güncelleme paketinde sürüm yok.");
  log(`paket ${readAppVersion(paketDir)}`);
  const sonuc = await upgradeProgram({
    installedDir,
    packageDir: paketDir,
    dataFile,
    backupDir,
    stop: durdur,
    failAt,
    holdPrevious: true,
  });
  try {
    if (baslat) await baslat();
    if (dogrula) await dogrula();
    const sonra = veritabaniButunlugu(dataFile);
    if (!sonra.ok) throw new Error(sonra.neden);
    if (onceBoy > 0 && (!fs.existsSync(dataFile) || fs.statSync(dataFile).size === 0)) {
      throw new Error("Veritabanı boşaldı.");
    }
    finishHeldUpgrade(installedDir);
    return sonuc;
  } catch (error) {
    log("geri dönüş");
    try { if (durdur) await durdur(); } catch { /* durdurma */ }
    revertHeldUpgrade(installedDir);
    try { if (baslat) await baslat(); } catch { /* eski sürüm başlatılamadı */ }
    error.geriDondu = readAppVersion(installedDir);
    throw error;
  }
}

export async function anaMakineyiKontrolEt({
  mevcut,
  kok,
  veriDosyasi,
  yedekKlasoru,
  gunluk,
  port = 8733,
  hizmet = false,
  aktifIslem = () => 0,
  fetchImpl = fetch,
  log = () => {},
  env = process.env,
} = {}) {
  const karar = await kararliSurumuOku({ mevcut, fetchImpl });
  log(`kontrol ${mevcut} ${karar.durum} ${karar.surum || ""}`);
  if (karar.durum !== "yeni") return karar;
  const klasor = path.join(programDataRoot(env), "Guncelleme", "indirilen");
  fs.mkdirSync(klasor, { recursive: true });
  const zip = path.join(klasor, karar.paket);
  let bytes = fs.existsSync(zip) ? fs.readFileSync(zip) : null;
  if (!bytes || sha256Hex(bytes) !== karar.sha256) {
    let response;
    try {
      response = await fetchImpl(karar.adres, {
        signal: AbortSignal.timeout(60000),
        headers: { "user-agent": `Veresiye/${mevcut}` },
      });
    } catch {
      return { durum: "cevrimdisi", surum: mevcut };
    }
    if (!response.ok) return { durum: "erisim-hatasi", kod: response.status, surum: mevcut };
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (bytes.length > 250 * 1024 * 1024 || sha256Hex(bytes) !== karar.sha256) {
    log("bütünlük tutmadı");
    return { durum: "butunluk-yok", surum: karar.surum };
  }
  fs.writeFileSync(zip, bytes);
  fs.writeFileSync(path.join(klasor, "manifest.json"), JSON.stringify({
    surum: karar.surum,
    paket: karar.paket,
    sha256: karar.sha256,
  }), "utf8");
  const plan = guncellemeBaslangicPlani({ aktifIslem: aktifIslem() });
  if (plan.eylem === "bekle") {
    log(plan.neden);
    return { ...karar, durum: "bekle" };
  }
  kilitYaz(env, karar.surum);
  const arac = path.join(programDataRoot(env), "Guncelleme", "arac");
  const nodeExe = aracHazirla(kok, arac);
  const child = spawn(nodeExe, [
    "--disable-warning=ExperimentalWarning",
    path.join(arac, "src", "guncelleme-uygula.js"),
    "--kurulu", kok,
    "--paket", zip,
    "--veri", veriDosyasi || "",
    "--yedek", yedekKlasoru || "",
    "--port", String(port),
    "--gunluk", gunluk || path.join(programDataRoot(env), "Loglar"),
    "--ortam", env.ProgramData || "C:\\ProgramData",
    ...(hizmet ? ["--hizmet"] : []),
  ], { detached: true, stdio: "ignore", windowsHide: true, cwd: arac });
  child.unref();
  log(`uygulama devredildi ${karar.surum}`);
  return { ...karar, devredildi: true };
}

export function aracHazirla(kok, hedef) {
  fs.rmSync(hedef, { recursive: true, force: true });
  fs.mkdirSync(hedef, { recursive: true });
  fs.cpSync(path.join(kok, "src"), path.join(hedef, "src"), { recursive: true });
  fs.cpSync(path.join(kok, "public"), path.join(hedef, "public"), { recursive: true });
  const bundled = path.join(kok, "runtime", "node.exe");
  fs.copyFileSync(fs.existsSync(bundled) ? bundled : process.execPath, path.join(hedef, "node.exe"));
  return path.join(hedef, "node.exe");
}

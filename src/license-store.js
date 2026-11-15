import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { programDataRoot } from "./paths.js";
import { acceptDocument, auditHistory, canonicalBytes, emptyLicenseState, LicenseError, verifyDetached } from "./license.js";

export const LICENSE_REGISTRY_KEY = "HKLM\\SOFTWARE\\Veresiye";
export const LICENSE_REGISTRY_VALUE = "Sira";
export const LOCAL_SYSTEM_SID = "S-1-5-18";
const REPLACEFILE_WRITE_THROUGH = 1;

export function productionLicenseTarget(env = process.env) {
  return {
    file: path.join(programDataRoot(env), "lisans.durum"),
    registryKey: LICENSE_REGISTRY_KEY,
    registryValue: LICENSE_REGISTRY_VALUE,
  };
}

export function querySiraArgs() {
  return ["query", LICENSE_REGISTRY_KEY, "/v", LICENSE_REGISTRY_VALUE];
}

export function writeSiraArgs(sira) {
  return ["add", LICENSE_REGISTRY_KEY, "/v", LICENSE_REGISTRY_VALUE, "/t", "REG_DWORD", "/d", String(sira), "/f"];
}

export function registryAclSddl() {
  return "O:SYG:SYD:P(A;OICI;KA;;;SY)(A;OICI;KR;;;BA)";
}

export function assertServiceWriter(identity) {
  if (identity !== LOCAL_SYSTEM_SID) {
    throw new LicenseError("yetki", "Lisans sırasını yalnız LocalSystem yazar.");
  }
}

export function createHklmAnchor({ production = false, run, identity } = {}) {
  if (!production) throw new LicenseError("kayit", "Canlı kayıt defteri kapalı.");
  if (typeof run !== "function") throw new LicenseError("kayit", "Kayıt defteri çalıştırıcısı yok.");
  return {
    read() {
      assertServiceWriter(identity);
      return parseSiraOutput(run(querySiraArgs()));
    },
    write(sira) {
      assertServiceWriter(identity);
      run(writeSiraArgs(sira));
    },
  };
}

export function licenseFileAclArgs(dir) {
  return [dir, "/inheritance:r", "/grant:r", "SYSTEM:(OI)(CI)F", "/grant:r", "*S-1-5-32-544:(OI)(CI)RX"];
}

export function applyLicenseFileAcl(dir, run = defaultIcacls) {
  refuseLiveLicensePath(dir);
  run(licenseFileAclArgs(dir));
}

export function memoryAnchor(initial = null) {
  let value = initial;
  return {
    read() {
      return value;
    },
    write(sira) {
      value = sira;
    },
  };
}

export function fileAnchor(file) {
  return {
    read() {
      if (!fs.existsSync(file)) return null;
      const text = fs.readFileSync(file, "utf8").trim();
      if (!text) return null;
      const sira = Number(text);
      if (!Number.isInteger(sira) || sira < 1) throw new LicenseError("kayit", "Sıra kaydı okunamadı.");
      return sira;
    },
    write(sira) {
      writeAtomic(file, `${sira}\n`, null);
    },
  };
}

export function historyHash(envelopes) {
  const hash = createHash("sha256");
  for (const item of envelopes) {
    hash.update(canonicalBytes(item.belge));
    hash.update("\n");
    hash.update(String(item.imza));
    hash.update("\n");
  }
  return hash.digest("hex");
}

export function recoveryBytes({ numara, sira, gecmisHash, iptaller = "" }) {
  return Buffer.from(`veresiye-lisans-dokum-v1\nnumara=${numara}\nsira=${sira}\ngecmis=${gecmisHash}\niptaller=${iptaller}\n`, "utf8");
}

export function revocationText(state) {
  return revokedDevices(state).slice().sort().join(",");
}

export function openLicenseStore({ file, anchor, publicKey, writeFile, replaceFile, production = false } = {}) {
  if (!file || !anchor) throw new LicenseError("alan", "Lisans durumu için dosya ve sıra kaydı gerekli.");
  if (!production) refuseLiveLicensePath(file);
  const store = {
    locked: false,
    trusted: null,
    view: null,
    accept(envelope) {
      if (store.locked || store.view.mode === "salt-okunur") {
        throw new LicenseError("kilit", "Lisans durumu salt okunur.");
      }
      const base = store.view.mode === "yok" ? emptyLicenseState() : store.trusted;
      const next = acceptDocument(base, envelope, publicKey);
      if (store.view.etkinSira > 0 && next.sira <= store.view.etkinSira) {
        throw new LicenseError("sira", "Belge sıra numarası eski.");
      }
      commit(next);
      return publicView(store);
    },
    preview(envelope) {
      if (store.locked || store.view.mode === "salt-okunur") {
        throw new LicenseError("kilit", "Lisans durumu salt okunur.");
      }
      const base = store.view.mode === "yok" ? emptyLicenseState() : store.trusted;
      const next = acceptDocument(base, envelope, publicKey);
      if (store.view.etkinSira > 0 && next.sira <= store.view.etkinSira) {
        throw new LicenseError("sira", "Belge sıra numarası eski.");
      }
      return next;
    },
    events() {
      if (store.locked || !store.trusted) return [];
      return store.trusted.gecmis
        .filter((item) => item?.belge && (item.belge.tur === "iptal" || item.belge.tur === "devir"))
        .map((item) => ({ ...item.belge }));
    },
    recover(paket) {
      if (store.locked) throw new LicenseError("kilit", "Lisans durumu salt okunur.");
      let next;
      try {
        next = replayRecovery(paket, publicKey, store.view.etkinSira);
      } catch (error) {
        store.locked = true;
        store.view = lockedView(store.view, "kurtarma");
        throw error;
      }
      commit(next);
      return publicView(store);
    },
    reload() {
      if (store.locked) return publicView(store);
      const read = readStores(file, anchor, publicKey);
      store.trusted = read.trusted;
      store.view = read.view;
      return publicView(store);
    },
  };

  function commit(next) {
    const text = `${JSON.stringify(next)}\n`;
    try {
      if (writeFile) writeFile(file, text);
      else writeAtomic(file, text, replaceFile);
    } catch {
      store.locked = true;
      store.view = lockedView(store.view, "yazma");
      throw new LicenseError("yazma", "Lisans durumu yazılamadı.");
    }
    try {
      anchor.write(next.sira);
    } catch {
      store.locked = true;
      const read = readStores(file, anchor, publicKey);
      store.trusted = null;
      store.view = lockedView(read.view, "yazma");
      throw new LicenseError("yazma", "Lisans sıra kaydı yazılamadı.");
    }
    store.trusted = next;
    store.view = trustedView(next);
  }

  const first = readStores(file, anchor, publicKey);
  store.trusted = first.trusted;
  store.view = first.view;
  return store;
}

export function revokedDevices(state) {
  const list = [];
  for (const item of state?.gecmis || []) {
    const tur = item.belge?.tur;
    if ((tur === "cihaz" || tur === "iptal" || tur === "devir") && item.belge.eskiCihaz && !list.includes(item.belge.eskiCihaz)) {
      list.push(item.belge.eskiCihaz);
    }
  }
  return list;
}

export function deviceAllowed(view, deviceId) {
  return Boolean(view?.cihazGuveni) && !view.iptaller.includes(deviceId);
}

function publicView(store) {
  return { ...store.view };
}

function readStores(file, anchor, publicKey) {
  const disk = readStateFile(file, publicKey);
  let registry = null;
  let registryBroken = false;
  try {
    registry = anchor.read();
  } catch {
    registryBroken = true;
  }
  if (registry != null && (!Number.isInteger(registry) || registry < 1)) registryBroken = true;
  const fileSira = disk.ok ? disk.state.sira : 0;
  const registrySira = !registryBroken && Number.isInteger(registry) ? registry : 0;
  const etkinSira = Math.max(fileSira, registrySira);
  if (disk.missing && registry == null && !registryBroken) {
    return { trusted: null, view: emptyView() };
  }
  if (disk.ok && !registryBroken && registry === disk.state.sira) {
    return { trusted: disk.state, view: trustedView(disk.state) };
  }
  return {
    trusted: null,
    view: {
      mode: "salt-okunur",
      neden: "tutarsiz",
      etkinSira,
      cihazGuveni: false,
      iptaller: null,
      numara: disk.ok ? disk.state.numara : null,
      sira: disk.ok ? disk.state.sira : 0,
      sure: null,
      bitis: null,
      koltuk: null,
      ozet: null,
    },
  };
}

function readStateFile(file, publicKey) {
  if (!fs.existsSync(file)) return { missing: true, ok: false, state: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const state = auditHistory(parsed, publicKey);
    return { missing: false, ok: true, state };
  } catch {
    return { missing: false, ok: false, state: null };
  }
}

function replayRecovery(paket, publicKey, etkinSira) {
  if (!paket || !Array.isArray(paket.belgeler) || !paket.dokum) {
    throw new LicenseError("kurtarma", "Kurtarma paketi okunamadı.");
  }
  const gecmisHash = historyHash(paket.belgeler);
  const dokum = paket.dokum;
  if (dokum.gecmisHash !== gecmisHash) throw new LicenseError("kurtarma", "Kurtarma dökümü bu geçmişe ait değil.");
  verifyDetached(recoveryBytes(dokum), dokum.imza, publicKey);
  let state = emptyLicenseState();
  for (const envelope of paket.belgeler) state = acceptDocument(state, envelope, publicKey);
  if (state.numara !== dokum.numara || state.sira !== dokum.sira || revocationText(state) !== String(dokum.iptaller ?? "")) {
    throw new LicenseError("kurtarma", "Kurtarma dökümü bu geçmişe ait değil.");
  }
  if (etkinSira > 0 && state.sira < etkinSira) throw new LicenseError("sira", "Kurtarma paketinin sırası eski.");
  return state;
}

function trustedView(state) {
  return {
    mode: "gecerli",
    neden: "",
    etkinSira: state.sira,
    cihazGuveni: true,
    iptaller: revokedDevices(state),
    numara: state.numara,
    sira: state.sira,
    sure: state.sure,
    bitis: state.bitis,
    koltuk: state.koltuk,
    ozet: state.ozet,
  };
}

function emptyView() {
  return {
    mode: "yok",
    neden: "",
    etkinSira: 0,
    cihazGuveni: false,
    iptaller: null,
    numara: null,
    sira: 0,
    sure: null,
    bitis: null,
    koltuk: null,
    ozet: null,
  };
}

function lockedView(view, neden) {
  return {
    ...view,
    mode: "salt-okunur",
    neden,
    cihazGuveni: false,
    iptaller: null,
  };
}

export function writeDurableFile(file, text, replaceFile) {
  refuseLiveLicensePath(file);
  writeAtomic(file, text, replaceFile);
}

function writeAtomic(file, text, replaceFile) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.yeni`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    if (!fs.existsSync(file)) {
      fs.renameSync(tmp, file);
      return;
    }
    (replaceFile || replaceFileInPlace)(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function replaceFileInPlace(tmp, file) {
  if (process.platform !== "win32") {
    fs.rmSync(file, { force: true });
    fs.renameSync(tmp, file);
    return;
  }
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -MemberDefinition '[DllImport(\"kernel32.dll\", SetLastError=true, CharSet=CharSet.Unicode)] public static extern bool ReplaceFile(string replaced, string replacement, string backup, uint flags, IntPtr exclude, IntPtr reserved);' -Name VeresiyeReplaceFile -Namespace VeresiyeNative",
    `if (-not [VeresiyeNative.VeresiyeReplaceFile]::ReplaceFile($env:VERESIYE_LISANS_HEDEF, $env:VERESIYE_LISANS_YENI, [NullString]::Value, ${REPLACEFILE_WRITE_THROUGH}, [IntPtr]::Zero, [IntPtr]::Zero)) { throw \"ReplaceFile $([Runtime.InteropServices.Marshal]::GetLastWin32Error())\" }`,
  ].join("; ");
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
    env: {
      ...process.env,
      VERESIYE_LISANS_HEDEF: file,
      VERESIYE_LISANS_YENI: tmp,
    },
  });
}

function refuseLiveLicensePath(file) {
  const resolved = path.resolve(file);
  const liveRoot = path.resolve(programDataRoot());
  const liveFile = path.resolve(productionLicenseTarget().file);
  const same = process.platform === "win32"
    ? (left, right) => left.toLowerCase() === right.toLowerCase() || left.toLowerCase().startsWith(`${right.toLowerCase()}${path.sep}`)
    : (left, right) => left === right || left.startsWith(right + path.sep);
  if (same(resolved, liveRoot) || same(resolved, liveFile)) {
    throw new LicenseError("yol", "Canlı lisans klasörüne yazılamaz.");
  }
}

function defaultIcacls(args) {
  execFileSync("icacls", args, { windowsHide: true });
}

function parseSiraOutput(output) {
  const text = String(output || "");
  if (!text.trim()) return null;
  const match = /REG_DWORD\s+(0x[0-9a-fA-F]+|\d+)/.exec(text);
  if (!match) return null;
  const sira = match[1].startsWith("0x") ? Number.parseInt(match[1], 16) : Number(match[1]);
  if (!Number.isInteger(sira) || sira < 1) return null;
  return sira;
}

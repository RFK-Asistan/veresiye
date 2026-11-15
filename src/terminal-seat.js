import { createHash } from "node:crypto";
import fs from "node:fs";
import { LicenseError } from "./license.js";
import { writeDurableFile } from "./license-store.js";

export class SeatError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SeatError";
    this.code = code;
  }
}

export function deviceIdFromKey(anahtar) {
  const raw = Buffer.from(String(anahtar || ""), "base64");
  if (raw.length !== 32 || raw.toString("base64") !== anahtar) {
    throw new SeatError("anahtar", "Cihaz anahtarı geçersiz.");
  }
  return createHash("sha256").update(raw).digest("hex");
}

export function openSeatStore({ license, file, nesil } = {}) {
  if (!license) {
    return {
      policy() {
        return "serbest";
      },
      view() {
        return { mode: "yok", numara: "", koltuk: 0, cihazGuveni: false, iptaller: [] };
      },
      claim() {
        throw new SeatError("lisans", "Terminal koltuğu için geçerli lisans yok.");
      },
    };
  }
  let tail = Promise.resolve();

  function exclusive(work) {
    const run = tail.then(work, work);
    tail = run.then(() => {}, () => {});
    return run;
  }

  function snapshot() {
    return license.reload();
  }

  function claimSync(anahtar, lisansNo) {
    const view = snapshot();
    if (view.mode !== "gecerli" || !view.cihazGuveni) {
      throw new SeatError("lisans", "Terminal kaydı güvenilir değil.");
    }
    if (String(lisansNo || "") !== view.numara) {
      throw new SeatError("lisans", "Bilet bu lisansa ait değil.");
    }
    const cihaz = deviceIdFromKey(anahtar);
    if ((view.iptaller || []).includes(cihaz)) {
      throw new SeatError("iptal", "Bu cihazın koltuğu kapatılmış.");
    }
    const loaded = readSeats(file, nesil, view);
    if (!loaded.ok) throw new SeatError("kayit", "Terminal kaydı güvenilir değil.");
    if (loaded.repair) writeNesil(nesil, loaded.nesil);
    const current = loaded.koltuklar.find((item) => item.cihaz === cihaz);
    if (current) {
      if (current.anahtar !== anahtar) throw new SeatError("kayit", "Terminal kaydı güvenilir değil.");
      return { no: current.no, cihaz, anahtar };
    }
    if (loaded.koltuklar.length >= view.koltuk) {
      throw new SeatError("koltuk", "Boş terminal koltuğu yok.");
    }
    const used = new Set(loaded.koltuklar.map((item) => item.no));
    let no = 1;
    while (used.has(no)) no += 1;
    const koltuklar = [...loaded.koltuklar, { no, cihaz, anahtar }];
    const nextNesil = loaded.nesil + 1;
    writeSeats(file, {
      numara: view.numara,
      sira: view.sira,
      nesil: nextNesil,
      koltuklar,
    });
    writeNesil(nesil, nextNesil);
    return { no, cihaz, anahtar };
  }

  return {
    policy() {
      const view = snapshot();
      if (view.mode === "yok") return "serbest";
      if (view.mode === "gecerli" && view.cihazGuveni) return "zorunlu";
      return "red";
    },
    view() {
      return snapshot();
    },
    claim(anahtar, lisansNo) {
      return exclusive(() => claimSync(anahtar, lisansNo));
    },
  };
}

function readSeats(file, nesilFile, view) {
  const anchor = readNesil(nesilFile);
  if (anchor == null) return { ok: false };
  if (!fs.existsSync(file)) {
    return anchor === 0 ? { ok: true, nesil: 0, koltuklar: [], repair: false } : { ok: false };
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return { ok: false };
  }
  if (!parsed || parsed.numara !== view.numara || !Number.isInteger(parsed.sira) || parsed.sira > view.etkinSira) {
    return { ok: false };
  }
  if (!Number.isInteger(parsed.nesil) || parsed.nesil < 0 || !Array.isArray(parsed.koltuklar)) return { ok: false };
  if (parsed.nesil < anchor) return { ok: false };
  if (parsed.koltuklar.length > view.koltuk) return { ok: false };
  const koltuklar = [];
  const devices = new Set();
  const numbers = new Set();
  for (const item of parsed.koltuklar) {
    if (!item || !Number.isInteger(item.no) || item.no < 1 || item.no > view.koltuk || numbers.has(item.no)) {
      return { ok: false };
    }
    let cihaz;
    try {
      cihaz = deviceIdFromKey(item.anahtar);
    } catch {
      return { ok: false };
    }
    if (cihaz !== item.cihaz || devices.has(cihaz)) return { ok: false };
    devices.add(cihaz);
    numbers.add(item.no);
    koltuklar.push({ no: item.no, cihaz, anahtar: item.anahtar });
  }
  return { ok: true, nesil: parsed.nesil, koltuklar, repair: parsed.nesil > anchor };
}

function writeSeats(file, state) {
  try {
    writeDurableFile(file, `${JSON.stringify(state)}\n`);
  } catch (error) {
    if (error instanceof LicenseError && error.code === "yol") throw error;
    throw new SeatError("yazma", "Terminal kaydı yazılamadı.");
  }
}

function readNesil(file) {
  if (!fs.existsSync(file)) return 0;
  const text = fs.readFileSync(file, "utf8").trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0) return null;
  return value;
}

function writeNesil(file, value) {
  try {
    writeDurableFile(file, `${value}\n`);
  } catch (error) {
    if (error instanceof LicenseError && error.code === "yol") throw error;
    throw new SeatError("yazma", "Terminal sıra demiri yazılamadı.");
  }
}

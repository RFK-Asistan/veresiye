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
      applyDocument() {
        throw new SeatError("lisans", "Terminal koltuğu için geçerli lisans yok.");
      },
      reconcile() {
        return null;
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
    let view = snapshot();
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
    if (!reconcileSync()) throw new SeatError("kayit", "Terminal kaydı güvenilir değil.");
    view = snapshot();
    const loaded = readSeats(file, nesil, view);
    if (!loaded.ok) throw new SeatError("kayit", "Terminal kaydı güvenilir değil.");
    if (loaded.repair) writeNesil(nesil, loaded.nesil);
    const current = loaded.koltuklar.find((item) => item.cihaz === cihaz);
    if (current) {
      if (current.durum === "iptal") throw new SeatError("iptal", "Bu cihazın koltuğu kapatılmış.");
      if (current.durum === "bekleyen") {
        const koltuklar = loaded.koltuklar.map((item) => (
          item.no === current.no ? { ...item, anahtar, durum: "acik" } : item
        ));
        const nextNesil = loaded.nesil + 1;
        writeSeats(file, {
          numara: view.numara,
          sira: view.sira,
          nesil: nextNesil,
          koltuklar,
          gecmis: loaded.gecmis,
        });
        writeNesil(nesil, nextNesil);
        return { no: current.no, cihaz, anahtar };
      }
      if (current.anahtar !== anahtar) throw new SeatError("kayit", "Terminal kaydı güvenilir değil.");
      return { no: current.no, cihaz, anahtar };
    }
    if (loaded.koltuklar.length >= view.koltuk) {
      throw new SeatError("koltuk", "Boş terminal koltuğu yok.");
    }
    const used = new Set(loaded.koltuklar.map((item) => item.no));
    let no = 1;
    while (used.has(no)) no += 1;
    const koltuklar = [...loaded.koltuklar, { no, cihaz, anahtar, durum: "acik" }];
    const nextNesil = loaded.nesil + 1;
    writeSeats(file, {
      numara: view.numara,
      sira: view.sira,
      nesil: nextNesil,
      koltuklar,
      gecmis: loaded.gecmis,
    });
    writeNesil(nesil, nextNesil);
    return { no, cihaz, anahtar };
  }

  function applyDocumentSync(envelope) {
    const ready = reconcileSync();
    const next = license.preview(envelope);
    const belge = next.gecmis[next.gecmis.length - 1].belge;
    if (belge.tur !== "yenileme" && belge.tur !== "iptal" && belge.tur !== "devir") {
      throw new SeatError("lisans", "Bu belge türü bu uçtan işlenemez.");
    }
    if (belge.tur !== "yenileme") {
      if (!ready) throw new SeatError("kayit", "Terminal kaydı güvenilir değil.");
      const view = snapshot();
      const loaded = inspectSeats(file, nesil, view);
      if (!loaded.ok || loaded.behind) throw new SeatError("kayit", "Terminal kaydı güvenilir değil.");
      assertHeld(loaded.koltuklar, belge);
    }
    const published = license.accept(envelope);
    if (belge.tur !== "yenileme" && !reconcileSync()) {
      throw new SeatError("yazma", "Terminal kaydı yazılamadı.");
    }
    return published;
  }

  function reconcileSync() {
    const view = snapshot();
    if (view.mode !== "gecerli" || !view.cihazGuveni) return true;
    const loaded = inspectSeats(file, nesil, view);
    if (!loaded.ok) return false;
    const events = license.events().slice().sort((left, right) => left.sira - right.sira);
    if (events.length === 0) return !loaded.behind;
    const projected = projectSeats(loaded.koltuklar, events);
    if (!projected || projected.length > view.koltuk) return false;
    const gecmis = events.map((event) => ({
      no: event.koltukNo,
      cihaz: event.eskiCihaz,
      durum: event.tur === "iptal" ? "iptal" : "devir",
      sira: event.sira,
    }));
    const sameRows = sameSeatRows(projected, loaded.koltuklar);
    if (sameRows && sameHistory(gecmis, loaded.gecmis) && loaded.sira === view.sira) {
      return !loaded.behind;
    }
    if (!sameRows) {
      const nextNesil = Math.max(loaded.nesil, loaded.anchor) + 1;
      writeSeats(file, {
        numara: view.numara,
        sira: view.sira,
        nesil: nextNesil,
        koltuklar: projected,
        gecmis,
      });
      writeNesil(nesil, nextNesil);
      return true;
    }
    writeSeats(file, {
      numara: view.numara,
      sira: view.sira,
      nesil: loaded.nesil,
      koltuklar: projected,
      gecmis,
    });
    return !loaded.behind;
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
    applyDocument(envelope) {
      return exclusive(() => applyDocumentSync(envelope));
    },
    reconcile() {
      return exclusive(() => reconcileSync());
    },
  };
}

function assertHeld(koltuklar, belge) {
  const row = koltuklar.find((item) => item.cihaz === belge.eskiCihaz && item.no === belge.koltukNo);
  if (!row) throw new SeatError("koltuk", "Bu cihaz bu koltuğu tutmuyor.");
  const open = row.durum === "acik";
  const pending = belge.tur === "devir" && row.durum === "bekleyen" && !row.anahtar;
  if (!open && !pending) throw new SeatError("koltuk", "Bu cihaz bu koltuğu tutmuyor.");
  if (belge.tur === "devir" && koltuklar.some((item) => item.cihaz === belge.yeniCihaz)) {
    throw new SeatError("kayit", "Yeni cihaz zaten kayıtlı.");
  }
}

function projectSeats(rows, events) {
  const byNo = new Map();
  for (const event of events) {
    if (!byNo.has(event.koltukNo)) byNo.set(event.koltukNo, []);
    byNo.get(event.koltukNo).push(event);
  }
  const koltuklar = rows.filter((row) => !byNo.has(row.no)).map((row) => ({ ...row }));
  for (const [no, list] of byNo) {
    const projected = projectSeat(no, list, rows.find((row) => row.no === no));
    if (!projected) return null;
    koltuklar.push(projected);
  }
  koltuklar.sort((left, right) => left.no - right.no);
  const devices = new Set();
  for (const row of koltuklar) {
    if (devices.has(row.cihaz)) return null;
    devices.add(row.cihaz);
  }
  return koltuklar;
}

function projectSeat(no, events, existing) {
  let cihaz = events[0].eskiCihaz;
  let durum = "acik";
  let anahtar = existing && existing.cihaz === cihaz && existing.anahtar ? existing.anahtar : "";
  for (const event of events) {
    if (event.tur === "iptal") {
      if (cihaz !== event.eskiCihaz || (durum !== "acik" && durum !== "iptal")) return null;
      durum = "iptal";
      continue;
    }
    if (event.tur !== "devir" || cihaz !== event.eskiCihaz) return null;
    if (durum !== "acik" && !(durum === "bekleyen" && !anahtar)) return null;
    cihaz = event.yeniCihaz;
    durum = "bekleyen";
    anahtar = "";
  }
  if (durum === "bekleyen" && existing?.cihaz === cihaz && existing.durum === "acik" && existing.anahtar) {
    return { no, cihaz, anahtar: existing.anahtar, durum: "acik" };
  }
  if (durum === "iptal" && existing?.cihaz === cihaz && existing.anahtar) anahtar = existing.anahtar;
  return { no, cihaz, anahtar: durum === "bekleyen" ? "" : anahtar, durum };
}

function sameSeatRows(left, right) {
  const ordered = (rows) => [...rows].sort((leftRow, rightRow) => leftRow.no - rightRow.no);
  left = ordered(left);
  right = ordered(right);
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const item = left[index];
    const other = right[index];
    if (item.no !== other.no || item.cihaz !== other.cihaz || item.anahtar !== other.anahtar || item.durum !== other.durum) {
      return false;
    }
  }
  return true;
}

function sameHistory(left, right) {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const item = left[index];
    const other = right[index];
    if (item.no !== other.no || item.cihaz !== other.cihaz || item.durum !== other.durum || item.sira !== other.sira) {
      return false;
    }
  }
  return true;
}

function readSeats(file, nesilFile, view) {
  const inspected = inspectSeats(file, nesilFile, view);
  if (!inspected.ok || inspected.behind) return { ok: false };
  return inspected;
}

function inspectSeats(file, nesilFile, view) {
  const anchor = readNesil(nesilFile);
  if (anchor == null) return { ok: false };
  if (!fs.existsSync(file)) {
    return anchor === 0
      ? { ok: true, nesil: 0, sira: 0, koltuklar: [], gecmis: [], anchor, behind: false, repair: false }
      : { ok: false };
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
  if (parsed.gecmis != null && !Array.isArray(parsed.gecmis)) return { ok: false };
  const koltuklar = parseRows(parsed.koltuklar, view.koltuk);
  if (!koltuklar) return { ok: false };
  return {
    ok: true,
    nesil: parsed.nesil,
    sira: parsed.sira,
    koltuklar,
    gecmis: parsed.gecmis || [],
    anchor,
    behind: parsed.nesil < anchor,
    repair: parsed.nesil > anchor,
  };
}

function parseRows(items, quota) {
  if (!Array.isArray(items) || items.length > quota) return null;
  const koltuklar = [];
  const devices = new Set();
  const numbers = new Set();
  for (const item of items) {
    if (!item || !Number.isInteger(item.no) || item.no < 1 || item.no > quota || numbers.has(item.no)) return null;
    const durum = item.durum || "acik";
    if (durum !== "acik" && durum !== "bekleyen" && durum !== "iptal") return null;
    let cihaz = item.cihaz;
    let anahtar = "";
    if (durum === "bekleyen" || (durum === "iptal" && !item.anahtar)) {
      if (typeof cihaz !== "string" || !/^[a-f0-9]{64}$/.test(cihaz) || item.anahtar) return null;
    } else {
      try {
        cihaz = deviceIdFromKey(item.anahtar);
      } catch {
        return null;
      }
      if (cihaz !== item.cihaz) return null;
      anahtar = item.anahtar;
    }
    if (devices.has(cihaz)) return null;
    devices.add(cihaz);
    numbers.add(item.no);
    koltuklar.push({ no: item.no, cihaz, anahtar, durum });
  }
  return koltuklar;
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

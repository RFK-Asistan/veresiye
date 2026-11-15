import { createPublicKey, verify } from "node:crypto";
import { SELLER_PUBLIC_KEY } from "./license-public.js";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const FIELD_ORDER = ["tur", "numara", "sira", "sure", "bitis", "koltuk", "ozet", "eskiCihaz", "yeniAnahtar", "koltukNo", "yeniCihaz"];
const TYPES = new Set(["ana", "kota", "yenileme", "aktarim", "cihaz", "iptal", "devir"]);

export class LicenseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "LicenseError";
    this.code = code;
  }
}

export function ledgerWriteAllowed(view, today) {
  if (view?.mode === "yok") return { yazma: true, neden: "" };
  if (!view || view.mode !== "gecerli" || view.cihazGuveni !== true) {
    return { yazma: false, neden: "guven" };
  }
  if (view.sure === "suresiz") return { yazma: true, neden: "" };
  if (view.sure !== "sureli") return { yazma: false, neden: "guven" };
  const bitis = calendarDay(view.bitis);
  const gun = calendarDay(today);
  if (!bitis || !gun || gun > bitis) return { yazma: false, neden: "sure" };
  return { yazma: true, neden: "" };
}

function calendarDay(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return value;
}

export function emptyLicenseState() {
  return {
    numara: null,
    sira: 0,
    sure: null,
    bitis: null,
    koltuk: null,
    ozet: null,
    gecmis: [],
  };
}

export function canonicalBytes(belge) {
  const lines = ["veresiye-lisans-v1"];
  for (const key of FIELD_ORDER) {
    if (!Object.hasOwn(belge, key)) continue;
    lines.push(`${key}=${canonicalValue(belge[key])}`);
  }
  return Buffer.from(`${lines.join("\n")}\n`, "utf8");
}

export function verifyEnvelope(envelope, publicKey = SELLER_PUBLIC_KEY) {
  const belge = normalizeBelge(envelope);
  verifyDetached(canonicalBytes(belge), envelope.imza, publicKey);
  return belge;
}

export function verifyDetached(bytes, imza, publicKey = SELLER_PUBLIC_KEY) {
  const signature = signatureBytes(imza);
  const key = publicKeyFrom(publicKey);
  if (!verify(null, bytes, key, signature)) throw new LicenseError("imza", "Lisans belgesinin imzası geçersiz.");
}

export function acceptDocument(state, envelope, publicKey = SELLER_PUBLIC_KEY) {
  const belge = verifyEnvelope(envelope, publicKey);
  const current = checkedState(state);
  const next = applyRules(current, belge);
  return {
    ...next,
    gecmis: [...current.gecmis, { belge, imza: envelope.imza }],
  };
}

export function auditHistory(state, publicKey = SELLER_PUBLIC_KEY) {
  const current = checkedState(state);
  let cursor = emptyLicenseState();
  for (const item of current.gecmis) cursor = acceptDocument(cursor, item, publicKey);
  if (cursor.numara !== current.numara || cursor.sira !== current.sira || cursor.sure !== current.sure || cursor.bitis !== current.bitis || cursor.koltuk !== current.koltuk || cursor.ozet !== current.ozet) {
    throw new LicenseError("gecmis", "Lisans geçmişi belge zinciriyle uyuşmuyor.");
  }
  return cursor;
}

function checkedState(state) {
  if (!state || !Array.isArray(state.gecmis)) throw new LicenseError("gecmis", "Lisans geçmişi okunamadı.");
  return {
    numara: state.numara ?? null,
    sira: state.sira ?? 0,
    sure: state.sure ?? null,
    bitis: state.bitis ?? null,
    koltuk: state.koltuk ?? null,
    ozet: state.ozet ?? null,
    gecmis: state.gecmis,
  };
}

function applyRules(state, belge) {
  if (state.numara == null) {
    if (belge.tur !== "ana") throw new LicenseError("tur", "İlk belge ana lisans olmalı.");
    return viewOf(state, belge);
  }
  if (belge.tur === "ana") throw new LicenseError("tur", "Ana lisans yeniden kurulamaz.");
  if (belge.numara !== state.numara) throw new LicenseError("numara", "Belge bu lisans numarasına ait değil.");
  if (belge.sira <= state.sira) throw new LicenseError("sira", "Belge sıra numarası eski.");
  if (belge.tur === "kota") {
    sameTerm(state, belge);
    sameFingerprint(state, belge);
    if (belge.koltuk <= state.koltuk) throw new LicenseError("koltuk", "Terminal kotası artmalı.");
  } else if (belge.tur === "yenileme") {
    sameSeats(state, belge);
    sameFingerprint(state, belge);
  } else if (belge.tur === "aktarim") {
    sameTerm(state, belge);
    sameSeats(state, belge);
    if (belge.ozet === state.ozet) throw new LicenseError("ozet", "Ana makine özeti değişmeli.");
  } else if (belge.tur === "cihaz") {
    sameTerm(state, belge);
    sameSeats(state, belge);
    sameFingerprint(state, belge);
  } else if (belge.tur === "iptal" || belge.tur === "devir") {
    sameTerm(state, belge);
    sameSeats(state, belge);
    sameFingerprint(state, belge);
    const closed = revokedIds(state);
    if (closed.includes(belge.eskiCihaz)) throw new LicenseError("cihaz", "Bu cihazın koltuğu kapatılmış.");
    if (belge.tur === "devir" && closed.includes(belge.yeniCihaz)) throw new LicenseError("cihaz", "Yeni cihazın kaydı kapalı.");
  }
  return viewOf(state, belge);
}

function revokedIds(state) {
  const list = [];
  for (const item of state.gecmis) {
    const belge = item?.belge;
    if (!belge?.eskiCihaz) continue;
    if (belge.tur !== "cihaz" && belge.tur !== "iptal" && belge.tur !== "devir") continue;
    if (!list.includes(belge.eskiCihaz)) list.push(belge.eskiCihaz);
  }
  return list;
}

function viewOf(state, belge) {
  return {
    numara: belge.numara,
    sira: belge.sira,
    sure: belge.sure,
    bitis: belge.sure === "suresiz" ? null : belge.bitis,
    koltuk: belge.koltuk,
    ozet: belge.ozet,
    gecmis: state.gecmis,
  };
}

function sameTerm(state, belge) {
  if (belge.sure !== state.sure || (belge.bitis ?? null) !== state.bitis) {
    throw new LicenseError("sure", "Bu belge lisans süresini değiştirmez.");
  }
}

function sameSeats(state, belge) {
  if (belge.koltuk !== state.koltuk) throw new LicenseError("koltuk", "Bu belge terminal kotasını değiştirmez.");
}

function sameFingerprint(state, belge) {
  if (belge.ozet !== state.ozet) throw new LicenseError("ozet", "Bu belge ana makine özetini değiştirmez.");
}

function normalizeBelge(envelope) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new LicenseError("alan", "Lisans belgesi okunamadı.");
  }
  const keys = Object.keys(envelope);
  if (keys.length !== 2 || !Object.hasOwn(envelope, "belge") || !Object.hasOwn(envelope, "imza")) {
    throw new LicenseError("alan", "Lisans belgesi okunamadı.");
  }
  const belge = envelope.belge;
  if (!belge || typeof belge !== "object" || Array.isArray(belge)) {
    throw new LicenseError("alan", "Lisans belgesi okunamadı.");
  }
  const tur = exactString(belge.tur, "tur");
  if (!TYPES.has(tur)) throw new LicenseError("tur", "Belge türü tanınmıyor.");
  const allowed = allowedFields(tur, belge);
  for (const key of Object.keys(belge)) {
    if (!allowed.has(key)) throw new LicenseError("alan", "Lisans belgesinde tanınmayan alan var.");
  }
  for (const key of allowed) {
    if (!Object.hasOwn(belge, key)) throw new LicenseError("alan", "Lisans belgesinde zorunlu alan eksik.");
  }
  const normalized = {
    tur,
    numara: licenseNumber(belge.numara),
    sira: wholeNumber(belge.sira, 1, 2147483647, "sira"),
    sure: termKind(belge.sure),
    koltuk: wholeNumber(belge.koltuk, 0, 999, "koltuk"),
    ozet: fingerprint(belge.ozet),
  };
  if (normalized.sure === "sureli") normalized.bitis = calendarDate(belge.bitis);
  if (tur === "cihaz") {
    normalized.eskiCihaz = fingerprint(belge.eskiCihaz);
    normalized.yeniAnahtar = deviceKey(belge.yeniAnahtar);
    if (normalized.eskiCihaz === normalized.ozet) throw new LicenseError("cihaz", "Cihaz kimliği ana makine özeti olamaz.");
  }
  if (tur === "iptal" || tur === "devir") {
    normalized.eskiCihaz = fingerprint(belge.eskiCihaz);
    normalized.koltukNo = wholeNumber(belge.koltukNo, 1, 999, "koltuk");
    if (normalized.eskiCihaz === normalized.ozet) throw new LicenseError("cihaz", "Cihaz kimliği ana makine özeti olamaz.");
    if (normalized.koltukNo > normalized.koltuk) throw new LicenseError("koltuk", "Koltuk numarası kotanın dışında.");
  }
  if (tur === "devir") {
    normalized.yeniCihaz = fingerprint(belge.yeniCihaz);
    if (normalized.yeniCihaz === normalized.eskiCihaz || normalized.yeniCihaz === normalized.ozet) {
      throw new LicenseError("cihaz", "Yeni cihaz kimliği geçersiz.");
    }
  }
  return normalized;
}

function allowedFields(tur, belge) {
  const fields = new Set(["tur", "numara", "sira", "sure", "koltuk", "ozet"]);
  if (belge.sure === "sureli") fields.add("bitis");
  if (tur === "cihaz") {
    fields.add("eskiCihaz");
    fields.add("yeniAnahtar");
  }
  if (tur === "iptal" || tur === "devir") {
    fields.add("eskiCihaz");
    fields.add("koltukNo");
  }
  if (tur === "devir") fields.add("yeniCihaz");
  return fields;
}

function signatureBytes(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new LicenseError("imza", "Lisans belgesinin imzası geçersiz.");
  }
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== 64 || bytes.toString("base64") !== value) {
    throw new LicenseError("imza", "Lisans belgesinin imzası geçersiz.");
  }
  return bytes;
}

function publicKeyFrom(value) {
  if (typeof value !== "string") throw new LicenseError("anahtar", "Açık anahtar geçersiz.");
  const raw = Buffer.from(value, "base64");
  if (raw.length !== 32 || raw.toString("base64") !== value) {
    throw new LicenseError("anahtar", "Açık anahtar geçersiz.");
  }
  return createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, raw]),
    format: "der",
    type: "spki",
  });
}

function canonicalValue(value) {
  if (typeof value === "number") return String(value);
  return value;
}

function exactString(value) {
  if (typeof value !== "string" || value !== value.trim() || /[\r\n]/.test(value)) {
    throw new LicenseError("alan", "Lisans belgesinde zorunlu alan eksik.");
  }
  return value;
}

function licenseNumber(value) {
  const numara = exactString(value);
  if (!/^[A-Z0-9]{8,16}$/.test(numara)) throw new LicenseError("numara", "Lisans numarası geçersiz.");
  return numara;
}

function termKind(value) {
  const sure = exactString(value);
  if (sure !== "sureli" && sure !== "suresiz") throw new LicenseError("sure", "Lisans süresi tanımlı değil.");
  return sure;
}

function wholeNumber(value, min, max, code) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new LicenseError(code === "sira" ? "sira" : code === "koltuk" ? "koltuk" : "alan", "Lisans belgesinde alan tipi hatalı.");
  }
  return value;
}

function calendarDate(value) {
  const bitis = exactString(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bitis);
  if (!match) throw new LicenseError("sure", "Lisans bitiş tarihi geçersiz.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100) throw new LicenseError("sure", "Lisans bitiş tarihi geçersiz.");
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new LicenseError("sure", "Lisans bitiş tarihi geçersiz.");
  }
  return bitis;
}

function fingerprint(value) {
  const ozet = exactString(value);
  if (!/^[a-f0-9]{64}$/.test(ozet)) throw new LicenseError("ozet", "Makine özeti geçersiz.");
  return ozet;
}

function deviceKey(value) {
  const key = exactString(value);
  const raw = Buffer.from(key, "base64");
  if (raw.length !== 32 || raw.toString("base64") !== key) throw new LicenseError("cihaz", "Cihaz anahtarı geçersiz.");
  return key;
}

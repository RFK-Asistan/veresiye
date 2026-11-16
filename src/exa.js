import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { fold, phoneDigits } from "../public/format.js";
import { insertCustomer, insertMovement } from "./db.js";

const WIN1254 = new TextDecoder("windows-1254");

export function decodeExaText(value) {
  if (value == null) return "";
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return WIN1254.decode(value).replace(/\0+$/g, "").trim();
  }
  const text = String(value);
  if (!text.includes("\uFFFD")) return text.trim();
  return WIN1254.decode(Buffer.from(text, "latin1")).replace(/\0+$/g, "").trim();
}

function inflateConsume(buf, start) {
  let lo = 8;
  let hi = Math.min(buf.length - start, 400_000);
  let bestLen = null;
  let bestData = null;
  for (let len = 32; len <= hi; len = Math.min(hi, Math.floor(len * 1.5) + 1)) {
    try {
      bestData = zlib.inflateSync(buf.subarray(start, start + len));
      bestLen = len;
      break;
    } catch (error) {
      const msg = String(error.message || error);
      if (!msg.includes("unexpected end") && !msg.includes("buffer error") && len > 256) break;
    }
  }
  if (bestLen == null) return null;
  let left = 8;
  let right = bestLen;
  let minimal = bestLen;
  while (left <= right) {
    const mid = (left + right) >> 1;
    try {
      bestData = zlib.inflateSync(buf.subarray(start, start + mid));
      minimal = mid;
      right = mid - 1;
    } catch {
      left = mid + 1;
    }
  }
  const data = zlib.inflateSync(buf.subarray(start, start + minimal));
  return { data, next: start + minimal };
}

function nextZlib(buf, from) {
  for (let i = from; i < buf.length - 1; i++) {
    if (buf[i] === 0x78 && (buf[i + 1] === 0x01 || buf[i + 1] === 0x9c || buf[i + 1] === 0xda)) {
      return i;
    }
  }
  return -1;
}

export function extractExa(file, outDir) {
  const buf = fs.readFileSync(file);
  const listAt = buf.indexOf(Buffer.from("FILE:LIST"));
  if (listAt < 0) throw new Error("EXA yedek listesi bulunamadı.");
  const listZ = nextZlib(buf, listAt);
  if (listZ < 0) throw new Error("EXA dosya listesi açılamadı.");
  const listBlock = inflateConsume(buf, listZ);
  if (!listBlock) throw new Error("EXA dosya listesi çözülemedi.");

  const files = [];
  for (const line of listBlock.data.toString("latin1").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split("\t");
    if (parts.length < 2) continue;
    const stampSize = parts[1].match(/(\d+)=(\d+)/);
    if (!stampSize) continue;
    const fullPath = parts[0];
    files.push({
      path: fullPath,
      name: path.basename(fullPath).toLowerCase(),
      stamp: Number(stampSize[1]),
      size: Number(stampSize[2]),
    });
  }
  if (!files.length) throw new Error("EXA içinde veri dosyası yok.");

  fs.mkdirSync(outDir, { recursive: true });
  let pos = listBlock.next;
  const extracted = {};
  for (const fileInfo of files) {
    pos = nextZlib(buf, pos);
    if (pos < 0) throw new Error(`EXA içinde ${fileInfo.name} bulunamadı.`);
    const pages = [];
    let total = 0;
    let guard = 0;
    while (total < fileInfo.size && guard < 10_000) {
      const at = nextZlib(buf, pos);
      if (at < 0) break;
      const block = inflateConsume(buf, at);
      if (!block) throw new Error(`${fileInfo.name} sayfası açılamadı (${at}).`);
      pages.push(block.data);
      total += block.data.length;
      pos = block.next;
      guard += 1;
      if (total >= fileInfo.size) break;
    }
    const data = Buffer.concat(pages).subarray(0, fileInfo.size);
    if (data.length !== fileInfo.size) {
      throw new Error(`${fileInfo.name} eksik çıktı: ${data.length}/${fileInfo.size}`);
    }
    if (data.subarray(0, 15).toString("ascii") !== "SQLite format 3") {
      throw new Error(`${fileInfo.name} SQLite değil.`);
    }
    const outPath = path.join(outDir, fileInfo.name);
    fs.writeFileSync(outPath, data);
    extracted[fileInfo.name] = outPath;
  }

  const header = buf.subarray(0, Math.min(buf.length, 220)).toString("latin1");
  return {
    header,
    files,
    dataPath: extracted["data.edb"] || null,
    frm1Path: extracted["frm1.edb"] || null,
    extracted,
  };
}

function moneyToKurus(value) {
  if (value == null || value === "") return 0;
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function toCreatedAt(tarih, saat) {
  const day = String(tarih || "").slice(0, 10);
  let time = String(saat || "00:00:00").trim();
  if (/^\d{2}:\d{2}$/.test(time)) time += ":00";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return new Date().toISOString();
  if (!/^\d{2}:\d{2}:\d{2}$/.test(time)) time = "00:00:00";
  const dt = new Date(`${day}T${time}+03:00`);
  return Number.isNaN(dt.getTime()) ? `${day}T00:00:00.000Z` : dt.toISOString();
}

function mapTur(tur) {
  const text = fold(decodeExaText(tur));
  if (text.includes("tahsilat") || text.includes("alacak")) return "tahsilat";
  if (text.includes("borc")) return "veresiye";
  return null;
}

export function readExaLedger(frm1Path) {
  const db = new DatabaseSync(frm1Path, { readOnly: true });
  try {
    const customers = db.prepare(`
      SELECT
        ID AS id,
        CAST(Unvan AS BLOB) AS unvan,
        CAST(Gsm AS BLOB) AS gsm,
        CAST(Tel AS BLOB) AS tel,
        CAST(CNot AS BLOB) AS cnot,
        CAST(Hesap AS BLOB) AS hesap,
        Tarih AS tarih,
        Borc AS borc,
        Alacak AS alacak,
        Bakiye AS bakiye
      FROM CariKart
      ORDER BY ID
    `).all();

    const movements = db.prepare(`
      SELECT
        ID AS id,
        CariKartID AS cariId,
        Tarih AS tarih,
        Saat AS saat,
        CAST(Tur AS BLOB) AS tur,
        CAST(Aciklama AS BLOB) AS aciklama,
        Borc AS borc,
        Alacak AS alacak
      FROM Data
      ORDER BY ID
    `).all();

    const mappedCustomers = customers.map((row) => {
      const name = decodeExaText(row.unvan);
      const phone = phoneDigits(decodeExaText(row.gsm) || decodeExaText(row.tel)) || "";
      return {
        exaId: Number(row.id),
        name,
        phone,
        note: decodeExaText(row.cnot),
        hesap: decodeExaText(row.hesap) || "Aktif",
        createdAt: toCreatedAt(row.tarih, "00:00:00"),
        exaBakiyeKurus: moneyToKurus(row.bakiye),
        exaBorcKurus: moneyToKurus(row.borc),
        exaAlacakKurus: moneyToKurus(row.alacak),
      };
    }).filter((row) => row.name);

    const mappedMovements = [];
    const skipped = { unknownTur: 0, zeroAmount: 0, missingCustomer: 0 };
    const customerIds = new Set(mappedCustomers.map((row) => row.exaId));

    for (const row of movements) {
      const type = mapTur(row.tur);
      if (!type) {
        skipped.unknownTur += 1;
        continue;
      }
      const amountKurus = type === "veresiye" ? moneyToKurus(row.borc) : moneyToKurus(row.alacak);
      if (amountKurus <= 0) {
        skipped.zeroAmount += 1;
        continue;
      }
      const cariId = Number(row.cariId);
      if (!customerIds.has(cariId)) {
        skipped.missingCustomer += 1;
        continue;
      }
      mappedMovements.push({
        exaId: Number(row.id),
        exaCustomerId: cariId,
        type,
        content: decodeExaText(row.aciklama),
        amountKurus,
        createdAt: toCreatedAt(row.tarih, row.saat),
      });
    }

    return {
      customers: mappedCustomers,
      movements: mappedMovements,
      skipped,
      stats: {
        customerCount: mappedCustomers.length,
        movementCount: mappedMovements.length,
        veresiyeCount: mappedMovements.filter((row) => row.type === "veresiye").length,
        tahsilatCount: mappedMovements.filter((row) => row.type === "tahsilat").length,
        openBalanceCustomers: mappedCustomers.filter((row) => row.exaBakiyeKurus > 0).length,
        openBalanceTotalKurus: mappedCustomers.reduce((sum, row) => sum + Math.max(0, row.exaBakiyeKurus), 0),
      },
    };
  } finally {
    db.close();
  }
}

export function importExaLedger(db, ledger, options = {}) {
  const machine = options.machine || "exa-aktarim";
  const userName = options.userName || "EXA Aktarım";
  const userId = options.userId ?? null;
  const idMap = new Map();

  const nameByExaId = new Map(ledger.customers.map((row) => [row.exaId, row.name]));
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const customer of ledger.customers) {
      const newId = insertCustomer(db, {
        name: customer.name,
        phone: customer.phone,
        note: customer.note,
        createdAt: customer.createdAt,
        userId,
        userName,
        machine,
      });
      idMap.set(customer.exaId, newId);
    }
    for (const movement of ledger.movements) {
      const customerId = idMap.get(movement.exaCustomerId);
      if (!customerId) continue;
      insertMovement(db, {
        customerId,
        memberId: null,
        memberName: nameByExaId.get(movement.exaCustomerId) || "",
        type: movement.type,
        content: movement.content,
        amountKurus: movement.amountKurus,
        roundedKurus: movement.type === "veresiye" ? movement.amountKurus : null,
        roundingKurus: movement.type === "veresiye" ? 0 : null,
        remindOn: null,
        createdAt: movement.createdAt,
        userId,
        userName,
        machine,
      });
    }
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* işlem zaten kapandı */ }
    throw error;
  }

  const mismatches = [];
  for (const customer of ledger.customers) {
    const newId = idMap.get(customer.exaId);
    if (!newId) continue;
    const row = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN type = 'veresiye' AND deleted_at IS NULL THEN rounded_kurus ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN type IN ('tahsilat','yuvarlama','iskonto') AND deleted_at IS NULL THEN amount_kurus ELSE 0 END), 0)
        AS balance
      FROM movements
      WHERE customer_id = ?
    `).get(newId);
    const balance = Number(row?.balance || 0);
    if (balance !== customer.exaBakiyeKurus) {
      mismatches.push({
        name: customer.name,
        exaId: customer.exaId,
        expected: customer.exaBakiyeKurus,
        actual: balance,
      });
    }
  }

  return {
    importedCustomers: idMap.size,
    importedMovements: ledger.movements.length,
    balanceMismatches: mismatches,
  };
}

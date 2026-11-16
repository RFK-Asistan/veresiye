import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openDatabase } from "../src/db.js";
import { decodeExaText, extractExa, importExaLedger, readExaLedger } from "../src/exa.js";

const SAMPLE = "C:/Users/ANABILGISAYAR/Desktop/16.11.2026.exa";

test("exa metin cozumu windows-1254", () => {
  const raw = Buffer.from([0x56, 0x41, 0x48, 0xdd, 0x54]);
  assert.equal(decodeExaText(raw), "VAHİT");
});

test("exa yedek cikarilip aktarilabilir", { skip: !fs.existsSync(SAMPLE) }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-exa-test-"));
  const extracted = extractExa(SAMPLE, tmp);
  assert.ok(extracted.frm1Path);
  const ledger = readExaLedger(extracted.frm1Path);
  assert.ok(ledger.stats.customerCount > 100);
  assert.ok(ledger.stats.movementCount > 1000);

  const dbFile = path.join(tmp, "target.db");
  const db = openDatabase(dbFile, { backupDir: path.join(tmp, "yedek") });
  try {
    const result = importExaLedger(db, ledger);
    assert.equal(result.importedCustomers, ledger.stats.customerCount);
    assert.equal(result.importedMovements, ledger.stats.movementCount);
    assert.equal(result.balanceMismatches.length, 0);
    const customers = db.prepare("SELECT COUNT(*) AS c FROM customers").get();
    const movements = db.prepare("SELECT COUNT(*) AS c FROM movements").get();
    assert.equal(Number(customers.c), ledger.stats.customerCount);
    assert.equal(Number(movements.c), ledger.stats.movementCount);
  } finally {
    db.close();
  }
});

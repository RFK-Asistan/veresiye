import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatMoney } from "../public/format.js";
import { openDatabase, checkpointDatabase } from "./db.js";
import { extractExa, importExaLedger, readExaLedger } from "./exa.js";
import { resolveLocations } from "./paths.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function usage() {
  console.log(`EXA Veresiye 5 yedeğini bu programa aktarır.

Kullanım:
  node src/exa-aktar.js <yedek.exa>           Önizleme (yazmaz)
  node src/exa-aktar.js <yedek.exa> --yaz     Aktarımı uygular

Seçenekler:
  --yaz                 Veritabanına yazar
  --hedef <dosya.db>    Hedef veritabanı (varsayılan: kurulu ise ProgramData)
  --tmp <klasör>        Geçici açma klasörü
`);
}

function parseArgs(argv) {
  const args = { file: null, write: false, target: null, tmp: null };
  const rest = [...argv];
  while (rest.length) {
    const item = rest.shift();
    if (item === "--yaz" || item === "--write") args.write = true;
    else if (item === "--hedef" || item === "--target") args.target = rest.shift();
    else if (item === "--tmp") args.tmp = rest.shift();
    else if (item === "--help" || item === "-h") args.help = true;
    else if (item.startsWith("-")) throw new Error(`Bilinmeyen seçenek: ${item}`);
    else if (!args.file) args.file = item;
    else throw new Error(`Fazla argüman: ${item}`);
  }
  return args;
}

function defaultTarget() {
  const locations = resolveLocations({ root: ROOT });
  const programDataDb = path.join(process.env.ProgramData || "C:\\ProgramData", "Veresiye", "veresiye.db");
  // Kurulu kopya varsa aktarımı canlı veriye yaz.
  if (fs.existsSync(programDataDb)) return programDataDb;
  return locations.dataFile;
}

function backupTarget(file, backupDir) {
  if (!fs.existsSync(file)) return null;
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(":", "").replaceAll(".", "").slice(0, 15);
  const dest = path.join(backupDir, `veresiye-exa-aktarim-oncesi-${stamp}.db`);
  fs.copyFileSync(file, dest);
  return dest;
}

function printPreview(exaFile, ledger) {
  console.log(`Yedek      : ${exaFile}`);
  console.log(`Cari       : ${ledger.stats.customerCount}`);
  console.log(`Hareket    : ${ledger.stats.movementCount} (veresiye ${ledger.stats.veresiyeCount}, tahsilat ${ledger.stats.tahsilatCount})`);
  console.log(`Açık borç  : ${ledger.stats.openBalanceCustomers} cari / ${formatMoney(ledger.stats.openBalanceTotalKurus)} TL`);
  if (ledger.skipped.unknownTur || ledger.skipped.zeroAmount || ledger.skipped.missingCustomer) {
    console.log(
      `Atlanan    : tür=${ledger.skipped.unknownTur}, sıfır=${ledger.skipped.zeroAmount}, cari yok=${ledger.skipped.missingCustomer}`,
    );
  }
  console.log("\nÖrnek cariler:");
  for (const row of ledger.customers.filter((item) => item.exaBakiyeKurus > 0).slice(0, 8)) {
    console.log(`  - ${row.name} | ${formatMoney(row.exaBakiyeKurus)} TL | tel:${row.phone || "-"}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.file) {
    usage();
    process.exit(args.help ? 0 : 1);
  }

  const exaFile = path.resolve(args.file);
  if (!fs.existsSync(exaFile)) throw new Error(`Yedek bulunamadı: ${exaFile}`);

  const tmp = args.tmp
    ? path.resolve(args.tmp)
    : fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-exa-"));
  const extracted = extractExa(exaFile, tmp);
  if (!extracted.frm1Path) throw new Error("frm1.edb çıkarılamadı.");

  const ledger = readExaLedger(extracted.frm1Path);
  printPreview(exaFile, ledger);

  const target = path.resolve(args.target || defaultTarget());
  console.log(`\nHedef DB   : ${target}`);

  if (!args.write) {
    console.log("\nÖnizleme tamam. Yazmak için aynı komuta --yaz ekleyin.");
    return;
  }

  const locations = resolveLocations({ root: ROOT });
  const safety = backupTarget(target, locations.backupDir);
  if (safety) console.log(`Güvenlik yedeği: ${safety}`);

  const db = openDatabase(target, { backupDir: locations.backupDir });
  try {
    const result = importExaLedger(db, ledger, {
      machine: "exa-aktarim",
      userName: "EXA Aktarım",
    });
    checkpointDatabase(db);
    console.log(`\nAktarıldı  : ${result.importedCustomers} cari, ${result.importedMovements} hareket`);
    if (result.balanceMismatches.length) {
      console.log(`Bakiye farkı: ${result.balanceMismatches.length} cari`);
      for (const row of result.balanceMismatches.slice(0, 10)) {
        console.log(
          `  - ${row.name}: EXA ${formatMoney(row.expected)} / program ${formatMoney(row.actual)}`,
        );
      }
    } else {
      console.log("Bakiye kontrolü: tüm cariler EXA bakiyesiyle uyumlu.");
    }
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error("Aktarım başarısız:", error.message || error);
  process.exit(1);
});

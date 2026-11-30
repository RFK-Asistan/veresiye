import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dayBounds, fold, istanbulToday } from "../public/format.js";
import { uniqueBackupFile, vacuumInto } from "./backup.js";
import { SCHEMA_VERSION } from "./version.js";

const TEMPLATES = [
  "Reçete katılımı",
  "Muayene ücreti",
  "İtriyat",
  "Gıda takviyesi",
  "OTC",
  "Dermokozmetik",
];

function ensureHastaTc(db) {
  const tablo = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'customers'").get();
  if (!tablo) return;
  ensureColumn(db, "customers", "tc", "ALTER TABLE customers ADD COLUMN tc TEXT NOT NULL DEFAULT ''");
}

function ensureYakinTc(db) {
  const tablo = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'family_members'").get();
  if (!tablo) return;
  ensureColumn(db, "family_members", "tc", "ALTER TABLE family_members ADD COLUMN tc TEXT NOT NULL DEFAULT ''");
}

function ensureColumn(db, table, name, statement) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((column) => column.name === name)) db.exec(statement);
}

function plain(row) {
  if (!row) return null;
  return { ...row };
}

export function schemaVersion(db) {
  const row = db.prepare("PRAGMA user_version").get();
  return Number(row.user_version ?? 0);
}

export class SchemaError extends Error {
  constructor(message) {
    super(message);
    this.code = "SCHEMA_TOO_NEW";
  }
}

export class IntegrityError extends Error {
  constructor(message) {
    super(message);
    this.code = "DB_INTEGRITY";
  }
}

export function assertDatabaseHealthy(db) {
  const checks = db.prepare("PRAGMA integrity_check").all().map((row) => row.integrity_check);
  if (checks.length !== 1 || checks[0] !== "ok") {
    throw new IntegrityError(`Veritabanı bütünlük kontrolünden geçmedi: ${checks.join("; ")}`);
  }
  return "ok";
}

function backupSchema(db, dir) {
  let firma = "";
  try {
    firma = db.prepare("SELECT value FROM settings WHERE key = 'firma_adi'").get()?.value || "";
  } catch { /* eski dosyada ayar tablosu yok */ }
  const dest = uniqueBackupFile(path.join(dir, "Guncelleme"), "güncelleme", new Date(), firma);
  checkpointDatabase(db);
  vacuumInto(db, dest.file);
  return dest.file;
}

export function applyMigrations(db, steps, target = SCHEMA_VERSION) {
  let current = schemaVersion(db);
  if (current > target) {
    throw new SchemaError(`Bu veritabanı daha yeni bir programla yazılmış. Veritabanı sürümü ${current}, bu program ${target}.`);
  }
  const ordered = [...steps].sort((left, right) => left.version - right.version);
  for (const step of ordered) {
    if (!Number.isInteger(step.version)) throw new Error("Geçersiz şema sürümü.");
    if (step.version <= current || step.version > target) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      step.up(db);
      db.exec(`PRAGMA user_version = ${step.version}`);
      db.exec("COMMIT");
      current = step.version;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* işlem zaten kapandı */ }
      throw error;
    }
  }
  const reached = schemaVersion(db);
  if (reached < target) throw new Error(`Eksik şema adımı. Ulaşılan ${reached}, gereken ${target}.`);
  return reached;
}

export function openDatabase(file, options = {}) {
  const existed = file !== ":memory:" && fs.existsSync(file);
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    // FULL: elektrik kesilmesinde bile commit diske yazılmış kabul edilir.
    db.exec("PRAGMA synchronous = FULL");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA wal_autocheckpoint = 100");
    const current = schemaVersion(db);
    if (current > SCHEMA_VERSION) {
      throw new SchemaError(`Bu veritabanı daha yeni bir programla yazılmış. Veritabanı sürümü ${current}, bu program ${SCHEMA_VERSION}.`);
    }
    if (existed && current < SCHEMA_VERSION) {
      if (!options.backupDir) throw new Error("Şema yedeği için klasör gerekli.");
      backupSchema(db, options.backupDir);
    }
    applyMigrations(db, [
      { version: 1, up: baseline },
      { version: 2, up: addPatientDetails },
      { version: 3, up: addIsletmeAlanlari },
      { version: 4, up: addPasifGoruldu },
    ]);
    ensureDefaultTemplates(db);
    ensureAktarimTablosu(db);
    ensureAktifTablosu(db);
    ensurePasifGecmisi(db);
    ensureHastaTc(db);
    ensureYakinTc(db);
    ensureVadeGizle(db);
    if (existed && options.skipIntegrityCheck !== true) assertDatabaseHealthy(db);
    return db;
  } catch (error) {
    try { db.close(); } catch { /* kapalı */ }
    throw error;
  }
}

export function checkpointDatabase(db) {
  return db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
}

function allowIade(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'movements'").get();
  if (!row || String(row.sql).includes("'iade'")) return;
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec(`
    CREATE TABLE movements_new (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      member_id INTEGER,
      member_name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('veresiye','tahsilat','yuvarlama','iskonto','iade')),
      content TEXT NOT NULL DEFAULT '',
      amount_kurus INTEGER NOT NULL,
      rounded_kurus INTEGER,
      rounding_kurus INTEGER,
      remind_on TEXT,
      created_at TEXT NOT NULL,
      created_by INTEGER,
      created_by_name TEXT,
      machine TEXT,
      deleted_at TEXT,
      deleted_by_name TEXT
    );
    INSERT INTO movements_new SELECT * FROM movements;
    DROP TABLE movements;
    ALTER TABLE movements_new RENAME TO movements;
    CREATE INDEX IF NOT EXISTS idx_mov_customer ON movements(customer_id, created_at);
  `);
  db.exec("PRAGMA foreign_keys = ON");
}

function kolonVar(db, table, name) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((column) => column.name === name);
}

function addIsletmeAlanlari(db) {
  ensureColumn(db, "movements", "olay_tarihi", "ALTER TABLE movements ADD COLUMN olay_tarihi TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "movements", "icerik_notu", "ALTER TABLE movements ADD COLUMN icerik_notu TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "movements", "geriye_goruldu", "ALTER TABLE movements ADD COLUMN geriye_goruldu INTEGER NOT NULL DEFAULT 0");
  if (kolonVar(db, "movements", "created_at")) {
    const boslar = db.prepare("SELECT id, created_at FROM movements WHERE olay_tarihi = ''").all();
    const yaz = db.prepare("UPDATE movements SET olay_tarihi = ? WHERE id = ?");
    for (const row of boslar) {
      const gun = istanbulToday(new Date(row.created_at));
      yaz.run(gun && gun !== "Invalid Date" ? gun : String(row.created_at || "").slice(0, 10), row.id);
    }
  }
  ensureColumn(db, "customers", "pasif", "ALTER TABLE customers ADD COLUMN pasif INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "customers", "pasif_sebep", "ALTER TABLE customers ADD COLUMN pasif_sebep TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "customers", "pasif_not", "ALTER TABLE customers ADD COLUMN pasif_not TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "customers", "pasif_at", "ALTER TABLE customers ADD COLUMN pasif_at TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "customers", "pasif_by_name", "ALTER TABLE customers ADD COLUMN pasif_by_name TEXT NOT NULL DEFAULT ''");
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_reminder_hedef (
      reminder_id INTEGER NOT NULL,
      machine TEXT NOT NULL,
      PRIMARY KEY (reminder_id, machine)
    );
    CREATE TABLE IF NOT EXISTS task_reminder_olay (
      id INTEGER PRIMARY KEY,
      reminder_id INTEGER NOT NULL,
      machine TEXT NOT NULL,
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      at TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT ''
    );
  `);
}

function addPasifGoruldu(db) {
  ensureColumn(db, "customers", "pasif_goruldu", "ALTER TABLE customers ADD COLUMN pasif_goruldu INTEGER NOT NULL DEFAULT 0");
}

function addPatientDetails(db) {
  ensureColumn(db, "customers", "given_name", "ALTER TABLE customers ADD COLUMN given_name TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "customers", "surname", "ALTER TABLE customers ADD COLUMN surname TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "customers", "address", "ALTER TABLE customers ADD COLUMN address TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "customers", "address_fold", "ALTER TABLE customers ADD COLUMN address_fold TEXT NOT NULL DEFAULT ''");
}

function baseline(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner','staff')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      machine TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      name_fold TEXT NOT NULL,
      phone TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      note_fold TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      created_by INTEGER,
      created_by_name TEXT,
      machine TEXT,
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS family_members (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      name TEXT NOT NULL,
      name_fold TEXT NOT NULL,
      relation TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS templates (
      id INTEGER PRIMARY KEY,
      label TEXT NOT NULL,
      label_fold TEXT NOT NULL UNIQUE,
      sort_order INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS movements (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      member_id INTEGER,
      member_name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('veresiye','tahsilat','yuvarlama','iskonto','iade')),
      content TEXT NOT NULL DEFAULT '',
      amount_kurus INTEGER NOT NULL,
      rounded_kurus INTEGER,
      rounding_kurus INTEGER,
      remind_on TEXT,
      created_at TEXT NOT NULL,
      created_by INTEGER,
      created_by_name TEXT,
      machine TEXT,
      deleted_at TEXT,
      deleted_by_name TEXT
    );
    CREATE TABLE IF NOT EXISTS change_requests (
      id INTEGER PRIMARY KEY,
      movement_id INTEGER NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('edit','delete')),
      payload TEXT,
      reason_code TEXT NOT NULL,
      reason_note TEXT NOT NULL DEFAULT '',
      requested_by INTEGER,
      requested_by_name TEXT,
      machine TEXT,
      requested_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      resolved_by_name TEXT,
      resolved_at TEXT
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      user_id INTEGER,
      user_name TEXT,
      machine TEXT,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id INTEGER,
      reason_code TEXT,
      reason_note TEXT,
      summary TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT
    );
    CREATE TABLE IF NOT EXISTS task_reminders (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL,
      note TEXT NOT NULL,
      remind_at TEXT NOT NULL,
      alarm INTEGER NOT NULL DEFAULT 0,
      silenced_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminder_hides (
      machine TEXT NOT NULL,
      day TEXT NOT NULL,
      PRIMARY KEY (machine, day)
    );
    CREATE TABLE IF NOT EXISTS request_keys (
      key TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      customer_id INTEGER NOT NULL,
      movement_id INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mov_customer ON movements(customer_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_customer_name ON customers(name_fold);
    CREATE INDEX IF NOT EXISTS idx_family_customer ON family_members(customer_id);
    CREATE INDEX IF NOT EXISTS idx_mov_remind ON movements(remind_on) WHERE remind_on IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
    CREATE INDEX IF NOT EXISTS idx_req_status ON change_requests(status);
  `);
  allowIade(db);
  ensureColumn(db, "movements", "version", "ALTER TABLE movements ADD COLUMN version INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "change_requests", "movement_version", "ALTER TABLE change_requests ADD COLUMN movement_version INTEGER");
  db.exec("UPDATE task_reminders SET remind_at = remind_at || ':00' WHERE length(remind_at) = 13");
  const count = Number(db.prepare("SELECT COUNT(*) AS n FROM templates").get().n);
  if (count === 0) {
    const insert = db.prepare(
      "INSERT INTO templates (label, label_fold, sort_order, active, created_at) VALUES (?, ?, ?, 1, ?)"
    );
    const now = new Date().toISOString();
    TEMPLATES.forEach((label, index) => insert.run(label, fold(label), index + 1, now));
  }
}

function ensureDefaultTemplates(db) {
  const tablo = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'templates'").get();
  if (!tablo) return;
  const existing = new Set(db.prepare("SELECT label_fold FROM templates").all().map((row) => row.label_fold));
  const insert = db.prepare(
    "INSERT INTO templates (label, label_fold, sort_order, active, created_at) VALUES (?, ?, ?, 1, ?)"
  );
  const now = new Date().toISOString();
  let order = Number(db.prepare("SELECT COALESCE(MAX(sort_order), 0) AS n FROM templates").get().n);
  for (const label of TEMPLATES) {
    const folded = fold(label);
    if (existing.has(folded)) continue;
    order += 1;
    insert.run(label, folded, order, now);
  }
}

export function renameMachineUsage(db, from, to) {
  db.prepare("UPDATE sessions SET machine = ? WHERE machine = ?").run(to, from);
  const rows = db.prepare("SELECT day FROM reminder_hides WHERE machine = ?").all(from);
  for (const row of rows) {
    const exists = db.prepare("SELECT day FROM reminder_hides WHERE machine = ? AND day = ?").get(to, row.day);
    if (!exists) db.prepare("UPDATE reminder_hides SET machine = ? WHERE machine = ? AND day = ?").run(to, from, row.day);
  }
  db.prepare("DELETE FROM reminder_hides WHERE machine = ?").run(from);
}

export function getSetting(db, key) {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row ? row.value : null;
}

export function setSetting(db, key, value) {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(key, String(value));
}

export function countUsers(db) {
  return Number(db.prepare("SELECT COUNT(*) AS n FROM users").get().n);
}

export function createUser(db, user) {
  const info = db.prepare(`
    INSERT INTO users (username, display_name, password_hash, password_salt, role, active, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `).run(user.username, user.displayName, user.passwordHash, user.passwordSalt, user.role, user.createdAt);
  return Number(info.lastInsertRowid);
}

export function ownerGirisiniYenile(db, row) {
  const owner = db.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
  if (!owner) return { tamam: false, neden: "Ana makina hesabı yok." };
  const cakisma = db.prepare("SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id <> ?").get(row.username, owner.id);
  if (cakisma) return { tamam: false, neden: "Bu kullanıcı adı başka hesapta var." };
  db.prepare("UPDATE users SET username = ?, password_hash = ?, password_salt = ? WHERE id = ?")
    .run(row.username, row.passwordHash, row.passwordSalt, owner.id);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(owner.id);
  return { tamam: true };
}

export function findUserByUsername(db, username) {
  return plain(db.prepare("SELECT * FROM users WHERE username = ?").get(username));
}

export function findUser(db, id) {
  return plain(db.prepare("SELECT * FROM users WHERE id = ?").get(id));
}

export function listUsers(db) {
  return db.prepare(
    "SELECT id, username, display_name, role, active, created_at FROM users ORDER BY role DESC, display_name"
  ).all().map(plain);
}

export function setUserPassword(db, id, hash, salt) {
  db.prepare("UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?").run(hash, salt, id);
}

export function ownerKaliciGiris(db, id, row) {
  const ad = String(row.username || "").trim();
  if (ad.length < 3 || ad.length > 40) return { tamam: false, neden: "Kullanıcı adı en az 3 karakter olmalı." };
  const cakisma = db.prepare("SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id <> ?").get(ad, id);
  if (cakisma) return { tamam: false, neden: "Bu kullanıcı adı başka hesapta var." };
  db.prepare("UPDATE users SET username = ?, password_hash = ?, password_salt = ? WHERE id = ?")
    .run(ad, row.passwordHash, row.passwordSalt, id);
  return { tamam: true };
}

export function setUserActive(db, id, active) {
  db.prepare("UPDATE users SET active = ? WHERE id = ?").run(active ? 1 : 0, id);
}

export function deleteStaffUser(db, id) {
  const user = findUser(db, id);
  if (!user || user.role !== "staff") return { tamam: false, neden: "Personel seçin." };
  const hatirlatmalar = db.prepare("SELECT id FROM task_reminders WHERE user_id = ?").all(id);
  for (const row of hatirlatmalar) {
    db.prepare("DELETE FROM task_reminder_hedef WHERE reminder_id = ?").run(row.id);
    db.prepare("DELETE FROM task_reminder_olay WHERE reminder_id = ?").run(row.id);
  }
  db.prepare("DELETE FROM task_reminders WHERE user_id = ?").run(id);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
  try {
    db.prepare("DELETE FROM vade_gizle WHERE user_id = ?").run(id);
  } catch {
    /* tablo yoksa geç */
  }
  db.prepare("DELETE FROM users WHERE id = ? AND role = 'staff'").run(id);
  return { tamam: true, ad: user.display_name };
}

export function createSession(db, session) {
  db.prepare(
    "INSERT INTO sessions (token, user_id, machine, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
  ).run(session.token, session.userId, session.machine, session.createdAt, session.expiresAt);
}

export function deleteSession(db, token) {
  db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
}

export function getSession(db, token) {
  const row = plain(db.prepare(`
    SELECT s.token, s.machine, s.expires_at, u.id, u.username, u.display_name, u.role, u.active
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token));
  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now() || !row.active) {
    deleteSession(db, token);
    return null;
  }
  return row;
}

export function insertCustomer(db, customer) {
  const info = db.prepare(`
    INSERT INTO customers (
      name, name_fold, phone, note, note_fold, given_name, surname, address, address_fold, tc,
      created_at, created_by, created_by_name, machine, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    customer.name,
    fold(customer.name),
    customer.phone,
    customer.note,
    fold(customer.note),
    customer.givenName || "",
    customer.surname || "",
    customer.address || "",
    fold(customer.address || ""),
    customer.tc || "",
    customer.createdAt,
    customer.userId,
    customer.userName,
    customer.machine,
    customer.createdAt
  );
  return Number(info.lastInsertRowid);
}

export function updateCustomer(db, id, fields) {
  const current = getCustomerRow(db, id);
  if (!current) return;
  const name = fields.name ?? current.name;
  const phone = fields.phone ?? current.phone;
  const note = fields.note ?? current.note;
  const givenName = fields.givenName ?? current.given_name ?? "";
  const surname = fields.surname ?? current.surname ?? "";
  const address = fields.address ?? current.address ?? "";
  const tc = fields.tc ?? current.tc ?? "";
  db.prepare(`
    UPDATE customers
    SET name = ?, name_fold = ?, phone = ?, note = ?, note_fold = ?,
        given_name = ?, surname = ?, address = ?, address_fold = ?, tc = ?, updated_at = ?
    WHERE id = ?
  `).run(
    name,
    fold(name),
    phone,
    note,
    fold(note),
    givenName,
    surname,
    address,
    fold(address),
    tc,
    new Date().toISOString(),
    id
  );
}

export function getCustomerRow(db, id) {
  return plain(db.prepare("SELECT * FROM customers WHERE id = ?").get(id));
}

export function searchCustomers(db, query, limit = 200) {
  const text = String(query || "").trim();
  const folded = `%${fold(text).replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
  const digits = text.replace(/\D/g, "");
  const phoneLike = digits ? `%${digits}%` : folded;
  const tcLike = digits ? `%${digits}%` : "";
  const rows = text
    ? db.prepare(`
        SELECT * FROM customers c
        WHERE name_fold LIKE ? ESCAPE '\\'
           OR note_fold LIKE ? ESCAPE '\\'
           OR address_fold LIKE ? ESCAPE '\\'
           OR phone LIKE ?
           OR (? <> '' AND tc LIKE ?)
         OR EXISTS (
           SELECT 1 FROM family_members f
           WHERE f.customer_id = c.id
             AND (f.name_fold LIKE ? ESCAPE '\\' OR (? <> '' AND f.tc LIKE ?))
         )
      ORDER BY name_fold
      LIMIT ?
    `).all(folded, folded, folded, phoneLike, digits, tcLike, folded, digits, tcLike, limit)
    : db.prepare("SELECT * FROM customers ORDER BY name_fold LIMIT ?").all(limit);
  const ids = rows.map((row) => row.id);
  const balances = balancesFor(db, ids);
  const members = membersFor(db, ids);
  return rows.map((row) => decorateCustomer(plain(row), balances, members));
}

export function customerDetail(db, id) {
  const row = getCustomerRow(db, id);
  if (!row) return null;
  const balances = balancesFor(db, [id]);
  const members = membersFor(db, [id]);
  const detail = decorateCustomer(row, balances, members);
  detail.byPerson = personTotals(db, id);
  return detail;
}

function decorateCustomer(row, balances, members) {
  return {
    id: row.id,
    name: row.name,
    givenName: row.given_name || "",
    surname: row.surname || "",
    phone: row.phone,
    tc: row.tc || "",
    note: row.note,
    address: row.address || "",
    createdAt: row.created_at,
    pasif: Number(row.pasif || 0) === 1,
    pasifSebep: row.pasif_sebep || "",
    pasifNot: row.pasif_not || "",
    pasifAt: row.pasif_at || "",
    pasifByName: row.pasif_by_name || "",
    balance: Number(balances.get(row.id) || 0),
    family: members.get(row.id) || [],
  };
}

const BALANCE_EXPR = `
  COALESCE(SUM(CASE WHEN type = 'veresiye' AND deleted_at IS NULL THEN rounded_kurus ELSE 0 END), 0)
  + COALESCE(SUM(CASE WHEN type = 'iade' AND deleted_at IS NULL THEN amount_kurus ELSE 0 END), 0)
  - COALESCE(SUM(CASE WHEN type IN ('tahsilat','yuvarlama','iskonto') AND deleted_at IS NULL THEN amount_kurus ELSE 0 END), 0)
`;

function balanceQuery(db, customerId, fromIso, toIso) {
  const clauses = ["customer_id = ?"];
  const params = [customerId];
  if (fromIso) {
    clauses.push("created_at >= ?");
    params.push(fromIso);
  }
  if (toIso) {
    clauses.push("created_at < ?");
    params.push(toIso);
  }
  const row = db.prepare(`SELECT ${BALANCE_EXPR} AS balance FROM movements WHERE ${clauses.join(" AND ")}`).get(...params);
  return Number(row?.balance || 0);
}

function balancesFor(db, ids) {
  const map = new Map();
  for (let index = 0; index < ids.length; index += 200) {
    const slice = ids.slice(index, index + 200);
    const marks = slice.map(() => "?").join(",");
    const rows = db.prepare(`
      SELECT customer_id, ${BALANCE_EXPR} AS balance
      FROM movements
      WHERE customer_id IN (${marks})
      GROUP BY customer_id
    `).all(...slice);
    for (const row of rows) map.set(row.customer_id, Number(row.balance));
  }
  return map;
}

export function customerBalance(db, customerId) {
  return balanceQuery(db, customerId, null, null);
}

export function statementRange(db, customerId, fromYmd, toYmd) {
  const [start, end] = dayBounds(fromYmd, toYmd);
  if (!start || !end) throw new Error("Tarih aralığı seçin.");
  const opening = balanceQuery(db, customerId, null, start);
  const rangeEffect = balanceQuery(db, customerId, start, end);
  const movements = listMovements(db, customerId, start, end);
  const totals = { veresiye: 0, tahsilat: 0, iade: 0, iskonto: 0, yuvarlama: 0 };
  for (const row of movements) {
    if (row.type === "veresiye") totals.veresiye += Number(row.rounded_kurus || 0);
    else totals[row.type] += Number(row.amount_kurus || 0);
  }
  return {
    from: fromYmd,
    to: toYmd,
    opening,
    closing: opening + rangeEffect,
    movements,
    totals,
  };
}

function membersFor(db, ids) {
  const map = new Map();
  for (let index = 0; index < ids.length; index += 200) {
    const slice = ids.slice(index, index + 200);
    const marks = slice.map(() => "?").join(",");
    for (const row of db.prepare(`
      SELECT id, customer_id, name, relation, tc
      FROM family_members
      WHERE customer_id IN (${marks})
      ORDER BY id
    `).all(...slice)) {
      const list = map.get(row.customer_id) || [];
      list.push({ id: row.id, name: row.name, relation: row.relation, tc: row.tc || "" });
      map.set(row.customer_id, list);
    }
  }
  return map;
}

export function addMember(db, member) {
  const info = db.prepare(`
    INSERT INTO family_members (customer_id, name, name_fold, relation, tc, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(member.customerId, member.name, fold(member.name), member.relation, member.tc || "", member.createdAt);
  return Number(info.lastInsertRowid);
}

export function setMemberTc(db, id, tc) {
  const row = findMember(db, id);
  if (!row) return null;
  db.prepare("UPDATE family_members SET tc = ? WHERE id = ?").run(tc || "", id);
  return findMember(db, id);
}

export function findMember(db, id) {
  return plain(db.prepare("SELECT * FROM family_members WHERE id = ?").get(id));
}

export function deleteMember(db, id) {
  const row = findMember(db, id);
  if (!row) return null;
  db.prepare("DELETE FROM family_members WHERE id = ?").run(id);
  return row;
}

export function listTemplates(db) {
  return db.prepare(
    "SELECT id, label FROM templates WHERE active = 1 ORDER BY sort_order, id"
  ).all().map(plain);
}

export function addTemplate(db, label, createdAt) {
  const existing = plain(db.prepare("SELECT id FROM templates WHERE label_fold = ?").get(fold(label)));
  if (existing) {
    db.prepare("UPDATE templates SET active = 1, label = ? WHERE id = ?").run(label, existing.id);
    return Number(existing.id);
  }
  const max = Number(db.prepare("SELECT COALESCE(MAX(sort_order), 0) AS n FROM templates").get().n);
  const info = db.prepare(
    "INSERT INTO templates (label, label_fold, sort_order, active, created_at) VALUES (?, ?, ?, 1, ?)"
  ).run(label, fold(label), max + 1, createdAt);
  return Number(info.lastInsertRowid);
}

export function hideTemplate(db, id) {
  db.prepare("UPDATE templates SET active = 0 WHERE id = ?").run(id);
}

export function insertMovement(db, movement) {
  const olayTarihi = movement.olayTarihi || istanbulToday(new Date(movement.createdAt));
  const info = db.prepare(`
    INSERT INTO movements (
      customer_id, member_id, member_name, type, content, icerik_notu, olay_tarihi,
      amount_kurus, rounded_kurus, rounding_kurus, remind_on,
      created_at, created_by, created_by_name, machine
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    movement.customerId,
    movement.memberId,
    movement.memberName,
    movement.type,
    movement.content || "",
    movement.icerikNotu || "",
    olayTarihi,
    movement.amountKurus,
    movement.roundedKurus,
    movement.roundingKurus,
    movement.remindOn,
    movement.createdAt,
    movement.userId,
    movement.userName,
    movement.machine
  );
  return Number(info.lastInsertRowid);
}

export function getMovement(db, id) {
  return plain(db.prepare(`
    SELECT m.*, c.name AS customer_name, c.phone AS customer_phone
    FROM movements m JOIN customers c ON c.id = m.customer_id
    WHERE m.id = ?
  `).get(id));
}

export function updateMovement(db, id, fields, expectedVersion) {
  const current = getMovement(db, id);
  if (!current || current.deleted_at) return false;
  const olayTarihi = fields.olayTarihi === undefined ? current.olay_tarihi : fields.olayTarihi;
  const tarihDegisti = fields.olayTarihi !== undefined && fields.olayTarihi !== (current.olay_tarihi || "");
  const info = db.prepare(`
    UPDATE movements SET
      member_id = ?, member_name = ?, content = ?,
      amount_kurus = ?, rounded_kurus = ?, rounding_kurus = ?, remind_on = ?,
      olay_tarihi = ?,
      geriye_goruldu = CASE
        WHEN ? = 1 AND ? <> '' AND ? < substr(datetime(created_at, '+3 hours'), 1, 10) THEN 0
        ELSE geriye_goruldu
      END,
      version = version + 1
    WHERE id = ? AND version = ? AND deleted_at IS NULL
  `).run(
    fields.memberId === undefined ? current.member_id : fields.memberId,
    fields.memberName ?? current.member_name,
    fields.content ?? current.content,
    fields.amountKurus ?? current.amount_kurus,
    fields.roundedKurus === undefined ? current.rounded_kurus : fields.roundedKurus,
    fields.roundingKurus === undefined ? current.rounding_kurus : fields.roundingKurus,
    fields.remindOn === undefined ? current.remind_on : fields.remindOn,
    olayTarihi,
    tarihDegisti ? 1 : 0,
    olayTarihi || "",
    olayTarihi || "",
    id,
    expectedVersion
  );
  return Number(info.changes) === 1;
}

export function markDeleted(db, id, when, userName, expectedVersion) {
  const info = db.prepare(
    "UPDATE movements SET deleted_at = ?, deleted_by_name = ?, version = version + 1 WHERE id = ? AND version = ? AND deleted_at IS NULL"
  ).run(when, userName, id, expectedVersion);
  return Number(info.changes) === 1;
}

export function listAnalizHareketleri(db, fromYmd, toYmd) {
  const gun = "CASE WHEN olay_tarihi <> '' THEN olay_tarihi ELSE substr(created_at, 1, 10) END";
  return db.prepare(`
    SELECT customer_id, type, amount_kurus, rounded_kurus, ${gun} AS olay_tarihi
    FROM movements
    WHERE deleted_at IS NULL
      AND type IN ('veresiye', 'tahsilat', 'iskonto')
      AND ${gun} >= ?
      AND ${gun} <= ?
  `).all(fromYmd, toYmd).map(plain);
}

export function listMovements(db, customerId, fromIso, toIso) {
  const clauses = ["customer_id = ?", "deleted_at IS NULL"];
  const params = [customerId];
  if (fromIso) {
    clauses.push("created_at >= ?");
    params.push(fromIso);
  }
  if (toIso) {
    clauses.push("created_at < ?");
    params.push(toIso);
  }
  return db.prepare(`
    SELECT * FROM movements
    WHERE ${clauses.join(" AND ")}
    ORDER BY created_at, id
  `).all(...params).map(plain);
}

export function pendingForMovement(db, movementId) {
  return plain(db.prepare(
    "SELECT * FROM change_requests WHERE movement_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1"
  ).get(movementId));
}

export function insertRequest(db, request) {
  const info = db.prepare(`
    INSERT INTO change_requests (
      movement_id, action, payload, reason_code, reason_note,
      requested_by, requested_by_name, machine, requested_at, status, movement_version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    request.movementId,
    request.action,
    request.payload,
    request.reasonCode,
    request.reasonNote,
    request.userId,
    request.userName,
    request.machine,
    request.requestedAt,
    request.movementVersion
  );
  return Number(info.lastInsertRowid);
}

export function listRequests(db, status = "pending") {
  return db.prepare(`
    SELECT r.*, m.type, m.content, m.amount_kurus, m.rounded_kurus, m.member_name,
           m.created_at AS movement_created_at, c.name AS customer_name
    FROM change_requests r
    JOIN movements m ON m.id = r.movement_id
    JOIN customers c ON c.id = m.customer_id
    WHERE r.status = ?
    ORDER BY r.requested_at
  `).all(status).map(plain);
}

export function getRequest(db, id) {
  return plain(db.prepare("SELECT * FROM change_requests WHERE id = ?").get(id));
}

export function resolveRequest(db, id, status, userName, when) {
  db.prepare(
    "UPDATE change_requests SET status = ?, resolved_by_name = ?, resolved_at = ? WHERE id = ?"
  ).run(status, userName, when, id);
}

export function countPending(db) {
  return Number(db.prepare("SELECT COUNT(*) AS n FROM change_requests WHERE status = 'pending'").get().n);
}

export function findRequestKey(db, key) {
  return plain(db.prepare(
    "SELECT key, user_id, customer_id, movement_id, created_at FROM request_keys WHERE key = ?"
  ).get(key));
}

export function saveRequestKey(db, row) {
  db.prepare(
    "INSERT INTO request_keys (key, user_id, customer_id, movement_id, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(row.key, row.userId, row.customerId, row.movementId, row.createdAt);
}

export function insertAudit(db, entry) {
  db.prepare(`
    INSERT INTO audit_log (
      at, user_id, user_name, machine, action, entity, entity_id,
      reason_code, reason_note, summary, before_json, after_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.at,
    entry.userId,
    entry.userName,
    entry.machine,
    entry.action,
    entry.entity,
    entry.entityId,
    entry.reasonCode || null,
    entry.reasonNote || "",
    entry.summary,
    entry.beforeJson || null,
    entry.afterJson || null
  );
}

export function listAudit(db, fromIso, toIso, actions) {
  const clauses = [];
  const params = [];
  if (fromIso) {
    clauses.push("a.at >= ?");
    params.push(fromIso);
  }
  if (toIso) {
    clauses.push("a.at < ?");
    params.push(toIso);
  }
  if (actions?.length) {
    clauses.push(`a.action IN (${actions.map(() => "?").join(",")})`);
    params.push(...actions);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  return db.prepare(`
    SELECT a.*,
      CASE
        WHEN m.type IN ('veresiye','tahsilat')
         AND m.deleted_at IS NULL
         AND m.olay_tarihi <> ''
         AND m.olay_tarihi < substr(datetime(m.created_at, '+3 hours'), 1, 10)
        THEN 1 ELSE 0
      END AS geriye
    FROM audit_log a
    LEFT JOIN movements m ON a.entity = 'movement' AND a.entity_id = m.id
    ${where}
    ORDER BY a.at DESC, a.id DESC
    LIMIT 5000
  `).all(...params).map(plain);
}

export function totals(db, fromIso, toIso) {
  const range = [];
  const params = [];
  if (fromIso) {
    range.push("created_at >= ?");
    params.push(fromIso);
  }
  if (toIso) {
    range.push("created_at < ?");
    params.push(toIso);
  }
  const where = range.length ? `AND ${range.join(" AND ")}` : "";
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'veresiye' THEN rounded_kurus ELSE 0 END), 0) AS veresiye,
      COALESCE(SUM(CASE WHEN type = 'tahsilat' THEN amount_kurus ELSE 0 END), 0) AS tahsilat,
      COALESCE(SUM(CASE WHEN type = 'iade' THEN amount_kurus ELSE 0 END), 0) AS iade,
      COALESCE(SUM(CASE WHEN type = 'iskonto' THEN amount_kurus ELSE 0 END), 0) AS iskonto,
      COALESCE(SUM(CASE WHEN type = 'veresiye' THEN rounding_kurus ELSE 0 END), 0)
        + COALESCE(SUM(CASE WHEN type = 'yuvarlama' THEN amount_kurus ELSE 0 END), 0) AS yuvarlama
    FROM movements
    WHERE deleted_at IS NULL ${where}
  `).get(...params);
  return {
    veresiye: Number(row.veresiye),
    tahsilat: Number(row.tahsilat),
    iade: Number(row.iade),
    iskonto: Number(row.iskonto),
    yuvarlama: Number(row.yuvarlama),
  };
}

export function customersInRange(db, fromIso, toIso) {
  const range = ["m.deleted_at IS NULL"];
  const params = [];
  if (fromIso) {
    range.push("m.created_at >= ?");
    params.push(fromIso);
  }
  if (toIso) {
    range.push("m.created_at < ?");
    params.push(toIso);
  }
  return db.prepare(`
    SELECT c.id, c.name, c.phone,
      COALESCE(SUM(CASE WHEN m.type = 'veresiye' THEN m.rounded_kurus ELSE 0 END), 0) AS veresiye,
      COALESCE(SUM(CASE WHEN m.type = 'tahsilat' THEN m.amount_kurus ELSE 0 END), 0) AS tahsilat,
      COALESCE(SUM(CASE WHEN m.type = 'iade' THEN m.amount_kurus ELSE 0 END), 0) AS iade,
      COALESCE(SUM(CASE WHEN m.type = 'iskonto' THEN m.amount_kurus ELSE 0 END), 0) AS iskonto,
      COALESCE(SUM(CASE WHEN m.type = 'veresiye' THEN m.rounding_kurus ELSE 0 END), 0)
        + COALESCE(SUM(CASE WHEN m.type = 'yuvarlama' THEN m.amount_kurus ELSE 0 END), 0) AS yuvarlama
    FROM movements m
    JOIN customers c ON c.id = m.customer_id
    WHERE ${range.join(" AND ")}
    GROUP BY c.id
    ORDER BY c.name_fold
  `).all(...params).map((row) => ({
    id: row.id,
    name: row.name,
    phone: row.phone,
    veresiye: Number(row.veresiye),
    tahsilat: Number(row.tahsilat),
    iade: Number(row.iade),
    iskonto: Number(row.iskonto),
    yuvarlama: Number(row.yuvarlama),
  }));
}

export function listRangeMovements(db, fromIso, toIso) {
  const range = ["m.deleted_at IS NULL"];
  const params = [];
  if (fromIso) {
    range.push("m.created_at >= ?");
    params.push(fromIso);
  }
  if (toIso) {
    range.push("m.created_at < ?");
    params.push(toIso);
  }
  return db.prepare(`
    SELECT m.id, m.type, m.content, m.icerik_notu, m.olay_tarihi, m.amount_kurus, m.rounded_kurus, m.rounding_kurus, m.created_at,
           c.name AS customer_name
    FROM movements m
    JOIN customers c ON c.id = m.customer_id
    WHERE ${range.join(" AND ")}
    ORDER BY m.created_at, m.id
  `).all(...params).map((row) => {
    const veresiye = row.type === "veresiye";
    return {
      id: row.id,
      customerName: row.customer_name,
      type: row.type,
      createdAt: row.created_at,
      olayTarihi: row.olay_tarihi || "",
      icerikNotu: row.icerik_notu || "",
      content: row.content,
      amountKurus: veresiye ? Number(row.rounded_kurus || 0) : Number(row.amount_kurus || 0),
      enteredKurus: veresiye ? Number(row.amount_kurus || 0) : null,
      entryRoundingKurus: veresiye ? Number(row.rounding_kurus || 0) : null,
    };
  });
}

export function listLedgerMovements(db, fromIso, toIso) {
  const range = ["m.deleted_at IS NULL"];
  const params = [];
  if (fromIso) {
    range.push("m.created_at >= ?");
    params.push(fromIso);
  }
  if (toIso) {
    range.push("m.created_at < ?");
    params.push(toIso);
  }
  return db.prepare(`
    SELECT m.id, m.type, m.content, m.icerik_notu, m.olay_tarihi, m.amount_kurus, m.rounded_kurus, m.rounding_kurus, m.created_at,
           m.created_by_name, c.name AS customer_name
    FROM movements m
    JOIN customers c ON c.id = m.customer_id
    WHERE ${range.join(" AND ")}
    ORDER BY m.created_at, m.id
  `).all(...params).map((row) => {
    const veresiye = row.type === "veresiye";
    return {
      id: row.id,
      customerName: row.customer_name,
      type: row.type,
      createdAt: row.created_at,
      olayTarihi: row.olay_tarihi || "",
      icerikNotu: row.icerik_notu || "",
      content: row.content,
      amountKurus: veresiye ? Number(row.rounded_kurus || 0) : Number(row.amount_kurus || 0),
      enteredKurus: veresiye ? Number(row.amount_kurus || 0) : null,
      entryRoundingKurus: veresiye ? Number(row.rounding_kurus || 0) : null,
      userName: row.created_by_name || "",
    };
  });
}

function personTotals(db, customerId) {
  return db.prepare(`
    SELECT member_name AS name,
      COALESCE(SUM(rounded_kurus), 0) AS veresiye
    FROM movements
    WHERE customer_id = ? AND type = 'veresiye' AND deleted_at IS NULL
    GROUP BY member_name
    ORDER BY MIN(id)
  `).all(customerId).map((row) => ({ name: row.name, veresiye: Number(row.veresiye) }));
}

export function dueReminders(db, today) {
  const rows = db.prepare(`
    SELECT m.*, c.name AS customer_name, c.phone
    FROM movements m
    JOIN customers c ON c.id = m.customer_id
    WHERE m.type = 'veresiye' AND m.deleted_at IS NULL
      AND m.remind_on IS NOT NULL AND m.remind_on <= ?
    ORDER BY m.remind_on, c.name_fold, m.id
  `).all(today).map(plain);
  const balances = balancesFor(db, [...new Set(rows.map((row) => row.customer_id))]);
  return rows.filter((row) => Number(balances.get(row.customer_id) || 0) > 0);
}

function ensureVadeGizle(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vade_gizle (
      user_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      PRIMARY KEY (user_id, day)
    );
  `);
}

export function reminderHidden(db, userId, day) {
  return Boolean(db.prepare("SELECT 1 AS n FROM vade_gizle WHERE user_id = ? AND day = ?").get(userId, day));
}

export function hideReminder(db, userId, day) {
  db.prepare("INSERT OR REPLACE INTO vade_gizle (user_id, day) VALUES (?, ?)").run(userId, day);
}

export function listTaskReminders(db, userId) {
  return db.prepare("SELECT * FROM task_reminders WHERE user_id = ? ORDER BY remind_at, id").all(userId).map(plain);
}

export function getTaskReminder(db, id, userId) {
  return plain(db.prepare("SELECT * FROM task_reminders WHERE id = ? AND user_id = ?").get(id, userId));
}

export function insertTaskReminder(db, row) {
  const info = db.prepare(`
    INSERT INTO task_reminders (user_id, note, remind_at, alarm, silenced_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?)
  `).run(row.userId, row.note, row.remindAt, row.alarm ? 1 : 0, row.now, row.now);
  return Number(info.lastInsertRowid);
}

export function updateTaskReminder(db, id, userId, fields) {
  db.prepare(`
    UPDATE task_reminders
    SET note = ?, remind_at = ?, alarm = ?, silenced_at = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(fields.note, fields.remindAt, fields.alarm ? 1 : 0, fields.silencedAt, fields.now, id, userId);
}

export function deleteTaskReminder(db, id, userId) {
  db.prepare("DELETE FROM task_reminders WHERE id = ? AND user_id = ?").run(id, userId);
}

export function setPasif(db, id, fields) {
  db.prepare(`
    UPDATE customers
    SET pasif = 1, pasif_sebep = ?, pasif_not = ?, pasif_at = ?, pasif_by_name = ?, pasif_goruldu = 0
    WHERE id = ?
  `).run(fields.sebep, fields.not || "", fields.at, fields.byName, id);
}

export function setAktif(db, id) {
  db.prepare(`
    UPDATE customers
    SET pasif = 0, pasif_sebep = '', pasif_not = '', pasif_at = '', pasif_by_name = '', pasif_goruldu = 0
    WHERE id = ?
  `).run(id);
}

export function listPasifOzet(db) {
  const rows = db.prepare(`
    SELECT id, name, phone, pasif_sebep, pasif_not, pasif_at, pasif_by_name
    FROM customers WHERE pasif = 1 ORDER BY name_fold
  `).all();
  const balances = balancesFor(db, rows.map((row) => row.id));
  return rows.map((row) => ({
    ...plain(row),
    balance: Number(balances.get(row.id) || 0),
  }));
}

function geriyeKosul() {
  return `deleted_at IS NULL AND type IN ('veresiye','tahsilat') AND olay_tarihi <> '' AND olay_tarihi < substr(datetime(created_at, '+3 hours'), 1, 10)`;
}

export function countPasifGorulmemis(db) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM customers WHERE pasif = 1 AND pasif_goruldu = 0").get();
  return Number(row.n || 0);
}

export function listPasifGorulmemis(db) {
  return db.prepare(`
    SELECT id, name, pasif_sebep, pasif_not, pasif_at, pasif_by_name
    FROM customers WHERE pasif = 1 AND pasif_goruldu = 0
    ORDER BY pasif_at, name_fold
  `).all().map(plain);
}

export function markPasifGoruldu(db, id) {
  db.prepare("UPDATE customers SET pasif_goruldu = 1 WHERE id = ? AND pasif = 1").run(id);
}

export function movementCount(db, customerId) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM movements WHERE customer_id = ? AND deleted_at IS NULL").get(customerId);
  return Number(row.n || 0);
}

export function deleteCustomer(db, id) {
  const hareketler = db.prepare("SELECT id FROM movements WHERE customer_id = ?").all(id).map((row) => row.id);
  if (hareketler.length) {
    const marks = hareketler.map(() => "?").join(",");
    db.prepare(`DELETE FROM change_requests WHERE movement_id IN (${marks})`).run(...hareketler);
  }
  db.prepare("DELETE FROM request_keys WHERE customer_id = ?").run(id);
  db.prepare("DELETE FROM movements WHERE customer_id = ?").run(id);
  db.prepare("DELETE FROM family_members WHERE customer_id = ?").run(id);
  db.prepare("DELETE FROM customers WHERE id = ?").run(id);
}

export function countGeriye(db) {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM movements WHERE geriye_goruldu = 0 AND ${geriyeKosul()}`).get();
  return Number(row.n || 0);
}

export function listGeriye(db) {
  return db.prepare(`
    SELECT m.id, m.type, m.content, m.icerik_notu, m.member_name, m.olay_tarihi, m.created_at, m.created_by_name, m.machine, m.amount_kurus, m.rounded_kurus,
           c.name AS customer_name
    FROM movements m
    JOIN customers c ON c.id = m.customer_id
    WHERE m.geriye_goruldu = 0
      AND m.deleted_at IS NULL
      AND m.type IN ('veresiye','tahsilat')
      AND m.olay_tarihi <> ''
      AND m.olay_tarihi < substr(datetime(m.created_at, '+3 hours'), 1, 10)
    ORDER BY m.created_at DESC, m.id DESC
  `).all().map(plain);
}

export function markGeriye(db, id) {
  db.prepare("UPDATE movements SET geriye_goruldu = 1 WHERE id = ?").run(id);
}

function ensureAktifTablosu(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS aktif_uyari (
      id INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      user_name TEXT NOT NULL,
      machine TEXT NOT NULL,
      customer_id INTEGER NOT NULL,
      customer_name TEXT NOT NULL,
      ozet TEXT NOT NULL,
      goruldu INTEGER NOT NULL DEFAULT 0
    );
  `);
}

export function addAktifUyari(db, row) {
  db.prepare(`
    INSERT INTO aktif_uyari (at, user_name, machine, customer_id, customer_name, ozet, goruldu)
    VALUES (?, ?, ?, ?, ?, ?, 0)
  `).run(row.at, row.userName, row.machine, row.customerId, row.customerName, row.ozet);
}

export function countAktifUyari(db) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM aktif_uyari WHERE goruldu = 0").get();
  return Number(row?.n || 0);
}

export function listAktifUyari(db) {
  return db.prepare(`
    SELECT id, at, user_name, machine, customer_name, ozet
    FROM aktif_uyari WHERE goruldu = 0
    ORDER BY at, id
  `).all().map(plain);
}

export function markAktifGoruldu(db, id) {
  db.prepare("UPDATE aktif_uyari SET goruldu = 1 WHERE id = ?").run(id);
}

export function ensurePasifGecmisi(db) {
  const tablo = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'").get();
  if (!tablo) return;
  const rows = db.prepare(`
    SELECT id, name, pasif_sebep, pasif_not, pasif_at, pasif_by_name
    FROM customers WHERE pasif = 1 AND pasif_at <> ''
  `).all();
  const varMi = db.prepare("SELECT 1 AS n FROM audit_log WHERE action = 'pasif' AND entity = 'customer' AND entity_id = ?");
  const yaz = db.prepare(`
    INSERT INTO audit_log (
      at, user_id, user_name, machine, action, entity, entity_id,
      reason_code, reason_note, summary, before_json, after_json
    ) VALUES (?, NULL, ?, '', 'pasif', 'customer', ?, NULL, '', ?, NULL, NULL)
  `);
  for (const row of rows) {
    if (varMi.get(row.id)) continue;
    const not = row.pasif_not ? ` · ${row.pasif_not}` : "";
    yaz.run(row.pasif_at, row.pasif_by_name || "", row.id, `${row.name} pasife alındı. ${row.pasif_sebep || ""}${not}`);
  }
}

function ensureAktarimTablosu(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS aktarim_uyari (
      id INTEGER PRIMARY KEY,
      at TEXT NOT NULL,
      user_name TEXT NOT NULL,
      machine TEXT NOT NULL,
      kaynak_id INTEGER NOT NULL,
      kaynak_ad TEXT NOT NULL,
      hedef_id INTEGER NOT NULL,
      hedef_ad TEXT NOT NULL,
      adet INTEGER NOT NULL,
      ozet TEXT NOT NULL,
      goruldu INTEGER NOT NULL DEFAULT 0,
      hareket_ids TEXT NOT NULL DEFAULT ''
    );
  `);
  ensureColumn(db, "aktarim_uyari", "hareket_ids", "ALTER TABLE aktarim_uyari ADD COLUMN hareket_ids TEXT NOT NULL DEFAULT ''");
}

export function addAktarimUyari(db, row) {
  db.prepare(`
    INSERT INTO aktarim_uyari (at, user_name, machine, kaynak_id, kaynak_ad, hedef_id, hedef_ad, adet, ozet, goruldu, hareket_ids)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(row.at, row.userName, row.machine, row.kaynakId, row.kaynakAd, row.hedefId, row.hedefAd, row.adet, row.ozet, row.hareketIds || "");
}

export function countAktarimUyari(db) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM aktarim_uyari WHERE goruldu = 0").get();
  return Number(row?.n || 0);
}

export function listAktarimUyari(db) {
  return db.prepare(`
    SELECT id, at, user_name, machine, kaynak_ad, hedef_ad, adet, ozet
    FROM aktarim_uyari WHERE goruldu = 0
    ORDER BY at, id
  `).all().map(plain);
}

export function markAktarimGoruldu(db, id) {
  db.prepare("UPDATE aktarim_uyari SET goruldu = 1 WHERE id = ?").run(id);
}

export function aktarimDetay(db, id) {
  const uyari = plain(db.prepare("SELECT * FROM aktarim_uyari WHERE id = ?").get(id));
  if (!uyari) return null;
  const ids = String(uyari.hareket_ids || "").split(",").map((parca) => Number(parca)).filter((n) => n > 0);
  if (!ids.length) return { ...uyari, satirlar: [] };
  const rows = db.prepare(`
    SELECT m.id, m.customer_id, m.member_name, m.type, m.content, m.icerik_notu, m.olay_tarihi,
           m.amount_kurus, m.rounded_kurus, m.created_at, m.deleted_at, c.name AS customer_name
    FROM movements m
    JOIN customers c ON c.id = m.customer_id
    WHERE m.id IN (${ids.map(() => "?").join(",")})
  `).all(...ids);
  const byId = new Map(rows.map((row) => [Number(row.id), plain(row)]));
  return {
    ...uyari,
    satirlar: ids.map((hareketId) => byId.get(hareketId) || { id: hareketId, yok: 1 }),
  };
}

export function aktarHareketler(db, kaynakId, hedefId, ids) {
  const secili = Array.isArray(ids) ? ids.map(Number).filter((id) => id > 0) : [];
  const rows = secili.length
    ? db.prepare(`
        SELECT id, customer_id, created_at FROM movements
        WHERE deleted_at IS NULL AND id IN (${secili.map(() => "?").join(",")})
      `).all(...secili)
    : db.prepare("SELECT id, customer_id, created_at FROM movements WHERE deleted_at IS NULL AND customer_id = ?").all(kaynakId);
  if (secili.length && (rows.length !== secili.length || rows.some((row) => Number(row.customer_id) !== Number(kaynakId)))) {
    return { adet: 0, ids: [] };
  }
  const tasinacak = new Set(rows.map((row) => row.id));
  const ek = db.prepare(`
    SELECT id FROM movements
    WHERE customer_id = ? AND deleted_at IS NULL AND type = 'iskonto' AND created_at = ?
  `);
  for (const row of rows) {
    for (const bagli of ek.all(kaynakId, row.created_at)) tasinacak.add(bagli.id);
  }
  const guncelle = db.prepare("UPDATE movements SET customer_id = ?, member_id = NULL WHERE id = ?");
  const anahtar = db.prepare("UPDATE request_keys SET customer_id = ? WHERE movement_id = ?");
  for (const id of tasinacak) {
    guncelle.run(hedefId, id);
    anahtar.run(hedefId, id);
  }
  return { adet: tasinacak.size, ids: [...tasinacak] };
}

export function replaceTaskHedef(db, reminderId, machines) {
  db.prepare("DELETE FROM task_reminder_hedef WHERE reminder_id = ?").run(reminderId);
  const yaz = db.prepare("INSERT INTO task_reminder_hedef (reminder_id, machine) VALUES (?, ?)");
  for (const machine of machines) yaz.run(reminderId, machine);
}

export function taskHedefleri(db, reminderId) {
  return db.prepare("SELECT machine FROM task_reminder_hedef WHERE reminder_id = ? ORDER BY machine").all(reminderId).map((row) => row.machine);
}

export function logTaskOlay(db, row) {
  db.prepare(`
    INSERT INTO task_reminder_olay (reminder_id, machine, user_name, action, at, detail)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(row.reminderId, row.machine, row.userName, row.action, row.at, row.detail || "");
}

export function listHatirlatmaYazismalari(db) {
  return db.prepare(`
    SELECT t.id, t.user_id, t.note, t.remind_at, t.created_at, u.display_name AS author
    FROM task_reminders t
    LEFT JOIN users u ON u.id = t.user_id
    ORDER BY t.remind_at DESC, t.id DESC
  `).all().map(plain);
}

export function listSilinenHatirlatmalar(db) {
  return db.prepare(`
    SELECT id, reminder_id, machine, user_name, at, detail
    FROM task_reminder_olay
    WHERE action = 'sil'
    ORDER BY id DESC
  `).all().map(plain);
}

export function listTaskOlayFor(db, reminderId) {
  return db.prepare(`
    SELECT id, machine, user_name, action, at, detail
    FROM task_reminder_olay
    WHERE reminder_id = ?
    ORDER BY id
  `).all(reminderId).map(plain);
}

export function listTaskOlay(db, limit = 80) {
  return db.prepare(`
    SELECT o.id, o.reminder_id, o.machine, o.user_name, o.action, o.at, o.detail, t.note, t.remind_at
    FROM task_reminder_olay o
    LEFT JOIN task_reminders t ON t.id = o.reminder_id
    ORDER BY o.id DESC
    LIMIT ?
  `).all(limit).map(plain);
}

export function dueTasksForMachine(db, machine, userId, stamp) {
  return db.prepare(`
    SELECT t.*
    FROM task_reminders t
    WHERE t.silenced_at IS NULL AND t.remind_at <= ? AND (
      EXISTS (SELECT 1 FROM task_reminder_hedef h WHERE h.reminder_id = t.id AND h.machine = ?)
      OR (
        NOT EXISTS (SELECT 1 FROM task_reminder_hedef h WHERE h.reminder_id = t.id)
        AND t.user_id = ?
      )
    )
    ORDER BY t.remind_at, t.id
  `).all(stamp, machine, userId).map(plain);
}

export function touchDueOnMachine(db, ids, fields) {
  if (!ids.length) return;
  const marks = ids.map(() => "?").join(",");
  if (fields.action === "ertele") {
    db.prepare(`UPDATE task_reminders SET remind_at = ?, silenced_at = NULL, updated_at = ? WHERE id IN (${marks})`)
      .run(fields.next, fields.when, ...ids);
    return;
  }
  db.prepare(`UPDATE task_reminders SET silenced_at = ?, updated_at = ? WHERE id IN (${marks})`)
    .run(fields.when, fields.when, ...ids);
}

export function silenceDueTasks(db, userId, stamp, when) {
  db.prepare(`
    UPDATE task_reminders
    SET silenced_at = ?, updated_at = ?
    WHERE user_id = ? AND silenced_at IS NULL AND remind_at <= ?
  `).run(when, when, userId, stamp);
}

export function snoozeDueTasks(db, userId, stamp, nextStamp, when) {
  db.prepare(`
    UPDATE task_reminders
    SET remind_at = ?, silenced_at = NULL, updated_at = ?
    WHERE user_id = ? AND silenced_at IS NULL AND remind_at <= ?
  `).run(nextStamp, when, userId, stamp);
}

export function withTransaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* already closed */ }
    throw error;
  }
}

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { dueReminders, hideReminder, insertCustomer, insertMovement, openDatabase, reminderHidden, schemaVersion } from "../src/db.js";
import { enterAction } from "../public/format.js";

test("vade listesi kullanıcıya ve güne göre kapanır", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-vade-"));
  const db = openDatabase(path.join(dir, "veresiye.db"));
  assert.equal(schemaVersion(db), 4);
  const createdAt = "2026-11-20T09:00:00.000Z";
  const hasta = insertCustomer(db, {
    name: "Vade Hasta",
    phone: "5550001122",
    note: "",
    createdAt,
    userId: 1,
    userName: "Test",
    machine: "Ana makina",
  });
  insertMovement(db, {
    customerId: hasta,
    memberId: null,
    memberName: "Vade Hasta",
    type: "veresiye",
    content: "İtriyat",
    amountKurus: 15000,
    roundedKurus: 15000,
    roundingKurus: 0,
    remindOn: "2026-11-30",
    createdAt,
    userId: 1,
    userName: "Test",
    machine: "Ana makina",
  });
  insertMovement(db, {
    customerId: hasta,
    memberId: null,
    memberName: "Vade Hasta",
    type: "veresiye",
    content: "OTC",
    amountKurus: 5000,
    roundedKurus: 5000,
    roundingKurus: 0,
    remindOn: "2026-12-02",
    createdAt,
    userId: 1,
    userName: "Test",
    machine: "Ana makina",
  });
  const bugun = dueReminders(db, "2026-11-30").map((row) => row.content);
  assert.deepEqual(bugun, ["İtriyat"]);
  assert.equal(reminderHidden(db, 1, "2026-11-30"), false);
  hideReminder(db, 1, "2026-11-30");
  assert.equal(reminderHidden(db, 1, "2026-11-30"), true);
  assert.equal(reminderHidden(db, 2, "2026-11-30"), false);
  assert.equal(reminderHidden(db, 1, "2026-12-01"), false);
  assert.equal(enterAction({ modal: "reminders", tag: "BUTTON" }), "vade-goruldu");
  assert.equal(enterAction({ modal: "reminders", tag: "INPUT", searchId: "vade-gizle" }), "none");
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../src/db.js";
import * as dbx from "../src/db.js";

test("vadesi gelen hatirlatma ertelenir ve kapatilir", () => {
  const db = openDatabase(":memory:");
  const now = "2026-11-16T17:50:00.000Z";
  const due = "2026-11-16T17:40";
  const next = "2026-11-16T17:45";
  db.prepare(`
    INSERT INTO users (username, display_name, password_hash, password_salt, role, active, created_at)
    VALUES ('a', 'A', 'h', 's', 'owner', 1, ?)
  `).run(now);
  const userId = 1;
  dbx.insertTaskReminder(db, {
    userId,
    note: "Test alarm",
    remindAt: due,
    alarm: true,
    now,
  });
  dbx.snoozeDueTasks(db, userId, due, next, now);
  const snoozed = dbx.listTaskReminders(db, userId)[0];
  assert.equal(snoozed.remind_at, next);
  assert.equal(snoozed.silenced_at, null);

  dbx.updateTaskReminder(db, snoozed.id, userId, {
    note: snoozed.note,
    remindAt: due,
    alarm: true,
    silencedAt: null,
    now,
  });
  dbx.silenceDueTasks(db, userId, due, now);
  const closed = dbx.listTaskReminders(db, userId)[0];
  assert.ok(closed.silenced_at);
  db.close();
});

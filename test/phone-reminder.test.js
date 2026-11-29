import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { enterAction } from "../public/format.js";

test("hasta duzelt modalinda enter kaydetmeye gider", () => {
  assert.equal(enterAction({ modal: "edit-patient", tag: "INPUT" }), "save-edit-patient");
  const page = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(page, /id="edit-note"/);
  assert.match(page, /id="edit-address"/);
  assert.match(page, /Hasta Hatırlama Notu/);
  assert.match(page, /const body = \{ note, address, tc:/);
});

test("yeni hasta modalinda enter kart acmaya gider", () => {
  assert.equal(enterAction({ modal: "patient", tag: "INPUT" }), "save-patient");
});

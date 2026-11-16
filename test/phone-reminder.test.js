import assert from "node:assert/strict";
import test from "node:test";
import { enterAction } from "../public/format.js";

test("hasta duzelt modalinda enter kaydetmeye gider", () => {
  assert.equal(enterAction({ modal: "edit-patient", tag: "INPUT" }), "save-edit-patient");
});

test("yeni hasta modalinda enter kart acmaya gider", () => {
  assert.equal(enterAction({ modal: "patient", tag: "INPUT" }), "save-patient");
});

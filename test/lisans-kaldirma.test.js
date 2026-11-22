import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  KALDIRILDI_MESAJI,
  LisansKaldirildi,
  aktivasyonGetir,
  bekleyenKaldirmayiGonder,
  kaldirmaMarkeriYaz,
} from "../src/lisans.js";

const numara = "LY-2026-000002-K7MNPQRSTUVW";

test("kaldırılmış numara yeniden aktive edilmez", async () => {
  await assert.rejects(
    () => aktivasyonGetir(numara, {
      fetch: async () => ({ status: 410, ok: false, json: async () => ({ hata: KALDIRILDI_MESAJI }) }),
    }),
    (error) => error instanceof LisansKaldirildi && error.message === KALDIRILDI_MESAJI,
  );
});

test("bekleyen kaldırma bildirimi başarılı olunca marker silinir", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-marker-"));
  const env = { USERPROFILE: home };
  const dosya = kaldirmaMarkeriYaz({ numara, imza: "imza" }, env);
  const sonuc = await bekleyenKaldirmayiGonder({
    env,
    fetch: async () => ({ status: 200, ok: true }),
  });
  assert.equal(sonuc.bildirildi, true);
  assert.equal(fs.existsSync(dosya), false);
  assert.equal(fs.existsSync(path.dirname(dosya)), true);
});

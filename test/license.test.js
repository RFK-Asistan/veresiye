import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { acceptDocument, auditHistory, emptyLicenseState, ledgerWriteAllowed, LicenseError, verifyEnvelope } from "../src/license.js";
import { SELLER_PUBLIC_KEY } from "../src/license-public.js";
import { signDocument, testKeyPair } from "./license-sign.js";

const OZET = "a".repeat(64);
const YENI_OZET = "b".repeat(64);
const ESKI = "c".repeat(64);
const YENI_ANAHTAR = Buffer.from("d".repeat(32)).toString("base64");
const pair = testKeyPair();

function ana(extra = {}) {
  const belge = {
    tur: "ana",
    numara: "ECZANE0001",
    sira: 1,
    sure: "sureli",
    bitis: "2027-11-15",
    koltuk: 1,
    ozet: OZET,
    ...extra,
  };
  if (belge.sure === "suresiz") delete belge.bitis;
  return belge;
}

function signed(belge) {
  return signDocument(belge, pair.privateKey);
}

function accepted(state, belge) {
  return acceptDocument(state, signed(belge), pair.publicKey);
}

test("geçerli imzalı ana lisans kabul edilir", () => {
  const state = accepted(emptyLicenseState(), ana());
  assert.equal(state.numara, "ECZANE0001");
  assert.equal(state.sira, 1);
  assert.equal(state.sure, "sureli");
  assert.equal(state.bitis, "2027-11-15");
  assert.equal(state.koltuk, 1);
  assert.equal(auditHistory(state, pair.publicKey).sira, 1);
});

test("imza veya belge içeriği değişince reddedilir", () => {
  const envelope = signed(ana());
  const brokenSign = { ...envelope, imza: `${envelope.imza.slice(0, -2)}AA` };
  assert.equal(fails(() => verifyEnvelope(brokenSign, pair.publicKey)).code, "imza");
  const moved = signed(ana());
  moved.belge = { ...moved.belge, koltuk: 2 };
  assert.equal(fails(() => verifyEnvelope(moved, pair.publicKey)).code, "imza");
});

test("alan sırası imzayı bozmaz", () => {
  const belge = ana();
  const reversed = {};
  for (const key of Object.keys(belge).reverse()) reversed[key] = belge[key];
  const envelope = signed(belge);
  assert.deepEqual(verifyEnvelope({ belge: reversed, imza: envelope.imza }, pair.publicKey).koltuk, 1);
});

test("başka lisans numarası ve eski sıra reddedilir", () => {
  let state = accepted(emptyLicenseState(), ana({ sira: 2, koltuk: 2 }));
  const other = fails(() => accepted(state, ana({
    tur: "kota",
    numara: "ECZANE0002",
    sira: 3,
    koltuk: 4,
  })));
  assert.equal(other.code, "numara");
  state = accepted(state, {
    tur: "kota",
    numara: "ECZANE0001",
    sira: 4,
    sure: "sureli",
    bitis: "2027-11-15",
    koltuk: 4,
    ozet: OZET,
  });
  const old = fails(() => accepted(state, {
    tur: "kota",
    numara: "ECZANE0001",
    sira: 3,
    sure: "sureli",
    bitis: "2027-11-15",
    koltuk: 6,
    ozet: OZET,
  }));
  assert.equal(old.code, "sira");
  const same = fails(() => accepted(state, {
    tur: "kota",
    numara: "ECZANE0001",
    sira: 4,
    sure: "sureli",
    bitis: "2027-11-15",
    koltuk: 6,
    ozet: OZET,
  }));
  assert.equal(same.code, "sira");
  assert.equal(state.koltuk, 4);
});

test("süresiz ve süreli lisans ayrı doğrulanır", () => {
  const open = accepted(emptyLicenseState(), ana({ sure: "suresiz", bitis: undefined }));
  assert.equal(open.sure, "suresiz");
  assert.equal(open.bitis, null);
  const renewed = accepted(open, {
    tur: "yenileme",
    numara: "ECZANE0001",
    sira: 2,
    sure: "sureli",
    bitis: "2028-01-31",
    koltuk: 1,
    ozet: OZET,
  });
  assert.equal(renewed.bitis, "2028-01-31");
  assert.equal(fails(() => verifyEnvelope(signed(ana({ bitis: "2027-02-31" })), pair.publicKey)).code, "sure");
  const datedForever = ana({ sure: "suresiz" });
  datedForever.bitis = "2027-11-15";
  assert.equal(fails(() => verifyEnvelope(signed(datedForever), pair.publicKey)).code, "alan");
});

test("bilinmeyen tür ve hatalı alan reddedilir", () => {
  assert.equal(fails(() => verifyEnvelope(signed(ana({ tur: "deneme" })), pair.publicKey)).code, "tur");
  assert.equal(fails(() => verifyEnvelope(signed(ana({ koltuk: "1" })), pair.publicKey)).code, "koltuk");
  assert.equal(fails(() => verifyEnvelope(signed(ana({ sira: 1.5 })), pair.publicKey)).code, "sira");
  const missing = ana();
  delete missing.ozet;
  assert.equal(fails(() => verifyEnvelope(signed(missing), pair.publicKey)).code, "alan");
});

test("beş belge türü aynı numarada zincirlenir", () => {
  let state = accepted(emptyLicenseState(), ana({ sure: "suresiz", bitis: undefined, koltuk: 1 }));
  state = accepted(state, {
    tur: "kota",
    numara: "ECZANE0001",
    sira: 2,
    sure: "suresiz",
    koltuk: 4,
    ozet: OZET,
  });
  state = accepted(state, {
    tur: "yenileme",
    numara: "ECZANE0001",
    sira: 3,
    sure: "sureli",
    bitis: "2027-11-15",
    koltuk: 4,
    ozet: OZET,
  });
  state = accepted(state, {
    tur: "aktarim",
    numara: "ECZANE0001",
    sira: 4,
    sure: "sureli",
    bitis: "2027-11-15",
    koltuk: 4,
    ozet: YENI_OZET,
  });
  state = accepted(state, {
    tur: "cihaz",
    numara: "ECZANE0001",
    sira: 5,
    sure: "sureli",
    bitis: "2027-11-15",
    koltuk: 4,
    ozet: YENI_OZET,
    eskiCihaz: ESKI,
    yeniAnahtar: YENI_ANAHTAR,
  });
  assert.equal(state.gecmis.length, 5);
  assert.equal(state.sira, 5);
  assert.equal(state.bitis, "2027-11-15");
  assert.equal(auditHistory(state, pair.publicKey).ozet, YENI_OZET);
  state.gecmis[1].belge.koltuk = 9;
  assert.equal(fails(() => auditHistory(state, pair.publicKey)).code, "imza");
});

test("kota koltuğu yalnız artırır, süre ve özet aynı kalır", () => {
  const state = accepted(emptyLicenseState(), ana({ koltuk: 4 }));
  assert.equal(fails(() => accepted(state, {
    tur: "kota", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2027-11-15", koltuk: 1, ozet: OZET,
  })).code, "koltuk");
  assert.equal(fails(() => accepted(state, {
    tur: "kota", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2027-11-15", koltuk: 4, ozet: OZET,
  })).code, "koltuk");
  const raised = accepted(state, {
    tur: "kota", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2027-11-15", koltuk: 6, ozet: OZET,
  });
  assert.equal(raised.koltuk, 6);
  assert.equal(raised.bitis, "2027-11-15");
  assert.equal(raised.ozet, OZET);
  assert.equal(fails(() => accepted(state, {
    tur: "kota", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2028-01-01", koltuk: 6, ozet: OZET,
  })).code, "sure");
  assert.equal(fails(() => accepted(state, {
    tur: "kota", numara: "ECZANE0001", sira: 2, sure: "suresiz", koltuk: 6, ozet: OZET,
  })).code, "sure");
  assert.equal(fails(() => accepted(state, {
    tur: "kota", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2027-11-15", koltuk: 6, ozet: YENI_OZET,
  })).code, "ozet");
});

test("belge zinciri tür kurallarına uyar", () => {
  assert.equal(fails(() => accepted(emptyLicenseState(), {
    tur: "kota", numara: "ECZANE0001", sira: 1, sure: "sureli", bitis: "2027-11-15", koltuk: 2, ozet: OZET,
  })).code, "tur");
  const state = accepted(emptyLicenseState(), ana({ koltuk: 4 }));
  assert.equal(fails(() => accepted(state, ana({ sira: 2, bitis: "2028-01-01" }))).code, "tur");
  assert.equal(fails(() => accepted(state, {
    tur: "yenileme", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2028-05-01", koltuk: 9, ozet: OZET,
  })).code, "koltuk");
  assert.equal(fails(() => accepted(state, {
    tur: "aktarim", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2028-01-01", koltuk: 4, ozet: YENI_OZET,
  })).code, "sure");
  assert.equal(fails(() => accepted(state, {
    tur: "aktarim", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2027-11-15", koltuk: 6, ozet: YENI_OZET,
  })).code, "koltuk");
  const moved = accepted(state, {
    tur: "aktarim", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2027-11-15", koltuk: 4, ozet: YENI_OZET,
  });
  assert.equal(moved.bitis, "2027-11-15");
  assert.equal(moved.koltuk, 4);
  assert.equal(moved.ozet, YENI_OZET);
  assert.equal(fails(() => accepted(moved, {
    tur: "cihaz", numara: "ECZANE0001", sira: 3, sure: "suresiz", koltuk: 4, ozet: YENI_OZET, eskiCihaz: ESKI, yeniAnahtar: YENI_ANAHTAR,
  })).code, "sure");
  assert.equal(fails(() => accepted(moved, {
    tur: "cihaz", numara: "ECZANE0001", sira: 3, sure: "sureli", bitis: "2027-11-15", koltuk: 5, ozet: YENI_OZET, eskiCihaz: ESKI, yeniAnahtar: YENI_ANAHTAR,
  })).code, "koltuk");
  assert.equal(fails(() => accepted(moved, {
    tur: "cihaz", numara: "ECZANE0001", sira: 3, sure: "sureli", bitis: "2027-11-15", koltuk: 4, ozet: OZET, eskiCihaz: ESKI, yeniAnahtar: YENI_ANAHTAR,
  })).code, "ozet");
  const device = accepted(moved, {
    tur: "cihaz", numara: "ECZANE0001", sira: 3, sure: "sureli", bitis: "2027-11-15", koltuk: 4, ozet: YENI_OZET, eskiCihaz: ESKI, yeniAnahtar: YENI_ANAHTAR,
  });
  assert.equal(device.bitis, "2027-11-15");
  assert.equal(device.koltuk, 4);
  assert.equal(device.ozet, YENI_OZET);
  assert.equal(device.sure, "sureli");
});

test("json boşluğu doğrulama sonucunu değiştirmez", () => {
  const envelope = signed(ana());
  const compact = JSON.stringify(envelope);
  const pretty = JSON.stringify(envelope, null, 2);
  assert.notEqual(pretty, compact);
  assert.deepEqual(
    verifyEnvelope(JSON.parse(pretty), pair.publicKey),
    verifyEnvelope(JSON.parse(compact), pair.publicKey),
  );
  const unknown = { belge: { ...envelope.belge, not: "fazla" }, imza: envelope.imza };
  assert.equal(fails(() => verifyEnvelope(unknown, pair.publicKey)).code, "alan");
});

function datedView(extra = {}) {
  return {
    mode: "gecerli",
    cihazGuveni: true,
    sure: "sureli",
    bitis: "2026-11-16",
    ...extra,
  };
}

test("bitiş günü yazma açık, ertesi gün kapalı", () => {
  assert.deepEqual(ledgerWriteAllowed(datedView(), "2026-11-16"), { yazma: true, neden: "" });
  assert.deepEqual(ledgerWriteAllowed(datedView(), "2026-11-17"), { yazma: false, neden: "sure" });
});

test("süresiz lisans ve lisanssız kullanım yazmaya açık", () => {
  assert.deepEqual(ledgerWriteAllowed(datedView({ sure: "suresiz", bitis: null }), "2026-11-17"), { yazma: true, neden: "" });
  assert.deepEqual(ledgerWriteAllowed({ mode: "yok", cihazGuveni: false }, "2026-11-17"), { yazma: true, neden: "" });
});

test("salt okunur lisans ve bozuk bitiş yazmayı kapatır", () => {
  assert.deepEqual(ledgerWriteAllowed({ mode: "salt-okunur", cihazGuveni: false, sure: "suresiz" }, "2026-11-16"), { yazma: false, neden: "guven" });
  assert.deepEqual(ledgerWriteAllowed(datedView({ cihazGuveni: false }), "2026-11-16"), { yazma: false, neden: "guven" });
  assert.deepEqual(ledgerWriteAllowed(datedView({ bitis: "2026-02-31" }), "2026-11-16"), { yazma: false, neden: "sure" });
  assert.deepEqual(ledgerWriteAllowed(datedView({ bitis: null }), "2026-11-16"), { yazma: false, neden: "sure" });
});

test("gömülü açık anahtar test imzasını kabul etmez", () => {
  assert.equal(Buffer.from(SELLER_PUBLIC_KEY, "base64").length, 32);
  assert.equal(fails(() => verifyEnvelope(signed(ana()), SELLER_PUBLIC_KEY)).code, "imza");
  const source = fs.readFileSync(new URL("../src/license.js", import.meta.url), "utf8");
  const listed = fs.readFileSync(new URL("../src/license-public.js", import.meta.url), "utf8");
  assert.equal(source.includes("PRIVATE"), false);
  assert.equal(listed.includes("PRIVATE"), false);
  assert.equal(source.includes("generateKeyPairSync"), false);
});

function fails(run) {
  try {
    run();
  } catch (error) {
    if (error instanceof LicenseError) return error;
    throw error;
  }
  assert.fail("belge kabul edildi");
}

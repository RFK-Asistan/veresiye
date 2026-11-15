import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { acceptDocument, emptyLicenseState, LicenseError } from "../src/license.js";
import {
  applyLicenseFileAcl,
  createHklmAnchor,
  deviceAllowed,
  fileAnchor,
  historyHash,
  licenseFileAclArgs,
  LOCAL_SYSTEM_SID,
  openLicenseStore,
  productionLicenseTarget,
  querySiraArgs,
  recoveryBytes,
  registryAclSddl,
  revocationText,
  writeSiraArgs,
} from "../src/license-store.js";
import { signDocument, testKeyPair } from "./license-sign.js";

const OZET = "a".repeat(64);
const ESKI = "c".repeat(64);
const YENI_ANAHTAR = Buffer.from("d".repeat(32)).toString("base64");
const pair = testKeyPair();

function ana(extra = {}) {
  return {
    tur: "ana",
    numara: "ECZANE0001",
    sira: 1,
    sure: "sureli",
    bitis: "2027-11-15",
    koltuk: 4,
    ozet: OZET,
    ...extra,
  };
}

function signed(belge) {
  return signDocument(belge, pair.privateKey);
}

function cihaz(sira, ozet = OZET) {
  return signed({
    tur: "cihaz",
    numara: "ECZANE0001",
    sira,
    sure: "sureli",
    bitis: "2027-11-15",
    koltuk: 4,
    ozet,
    eskiCihaz: ESKI,
    yeniAnahtar: YENI_ANAHTAR,
  });
}

function place() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-lisans-"));
  const file = path.join(root, "lisans.durum");
  const kayit = path.join(root, "sira.kayit");
  const store = openLicenseStore({ file, anchor: fileAnchor(kayit), publicKey: pair.publicKey });
  return { root, file, kayit, store };
}

function paket(envelopes) {
  let state = emptyLicenseState();
  for (const envelope of envelopes) state = acceptDocument(state, envelope, pair.publicKey);
  const dokum = {
    numara: state.numara,
    sira: state.sira,
    gecmisHash: historyHash(envelopes),
    iptaller: revocationText(state),
  };
  dokum.imza = sign(null, recoveryBytes(dokum), pair.privateKey).toString("base64");
  return { belgeler: envelopes, dokum };
}

function fails(run) {
  try {
    run();
  } catch (error) {
    if (error instanceof LicenseError) return error;
    throw error;
  }
  assert.fail("işlem kabul edildi");
}

test("ilk lisans dosyası ve sıra kaydı birlikte oluşur", () => {
  const { file, kayit, store } = place();
  assert.equal(store.view.mode, "yok");
  const view = store.accept(signed(ana()));
  assert.equal(view.mode, "gecerli");
  assert.equal(view.sira, 1);
  assert.equal(view.koltuk, 4);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).sira, 1);
  assert.equal(fs.readFileSync(kayit, "utf8").trim(), "1");
});

test("eski sıra reddedilir, kayıt yerinde kalır", () => {
  const { file, store } = place();
  store.accept(signed(ana()));
  const error = fails(() => store.accept(signed({
    tur: "kota", numara: "ECZANE0001", sira: 1, sure: "sureli", bitis: "2027-11-15", koltuk: 6, ozet: OZET,
  })));
  assert.equal(error.code, "sira");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).sira, 1);
  assert.equal(store.view.koltuk, 4);
});

test("dosya ve kayıt defteri sırası ayrılırsa yazma kapanır", () => {
  const { file, kayit, store } = place();
  const ilk = signed(ana());
  store.accept(ilk);
  store.accept(cihaz(2));
  fs.writeFileSync(kayit, "1\n");
  const again = openLicenseStore({ file, anchor: fileAnchor(kayit), publicKey: pair.publicKey });
  assert.equal(again.view.mode, "salt-okunur");
  assert.equal(again.view.etkinSira, 2);
  assert.equal(again.view.cihazGuveni, false);
  assert.equal(deviceAllowed(again.view, ESKI), false);
  assert.equal(fails(() => again.accept(signed({
    tur: "kota", numara: "ECZANE0001", sira: 3, sure: "sureli", bitis: "2027-11-15", koltuk: 6, ozet: OZET,
  }))).code, "kilit");
});

test("dosya yazma hatası yeni belgeyi işleme almaz", () => {
  const { file, kayit, store } = place();
  store.accept(signed(ana()));
  const broken = openLicenseStore({
    file,
    anchor: fileAnchor(kayit),
    publicKey: pair.publicKey,
    writeFile() {
      throw new Error("disk dolu");
    },
  });
  const error = fails(() => broken.accept(cihaz(2)));
  assert.equal(error.code, "yazma");
  assert.equal(broken.view.mode, "salt-okunur");
  assert.equal(fails(() => broken.accept(cihaz(3))).code, "kilit");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).sira, 1);
});

test("kayıt defteri yazma hatası durumu salt okunur bırakır", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-lisans-"));
  const file = path.join(root, "lisans.durum");
  const anchor = {
    value: null,
    read() {
      return this.value;
    },
    write() {
      throw new Error("kayıt defteri");
    },
  };
  const store = openLicenseStore({ file, anchor, publicKey: pair.publicKey });
  const error = fails(() => store.accept(signed(ana())));
  assert.equal(error.code, "yazma");
  assert.equal(store.view.mode, "salt-okunur");
  const again = openLicenseStore({ file, anchor: { read: () => null, write() {} }, publicKey: pair.publicKey });
  assert.equal(again.view.mode, "salt-okunur");
  assert.equal(again.view.cihazGuveni, false);
  assert.equal(deviceAllowed(again.view, ESKI), false);
});

test("veritabanı yedeği ve silinen durum iptali diriltmez", () => {
  const { root, file, kayit, store } = place();
  const db = path.join(root, "veresiye.db");
  fs.writeFileSync(db, "guncel");
  const ilk = signed(ana());
  const iptal = cihaz(2);
  store.accept(ilk);
  const eskiDosya = fs.readFileSync(file);
  store.accept(iptal);
  fs.writeFileSync(db, "eski-yedek");
  assert.equal(store.reload().sira, 2);
  assert.equal(store.view.iptaller.includes(ESKI), true);
  assert.equal(deviceAllowed(store.view, ESKI), false);
  fs.rmSync(file);
  assert.equal(store.reload().mode, "salt-okunur");
  assert.equal(store.view.etkinSira, 2);
  assert.equal(deviceAllowed(store.view, ESKI), false);
  fs.writeFileSync(file, eskiDosya);
  fs.rmSync(kayit);
  assert.equal(store.reload().mode, "salt-okunur");
  assert.equal(deviceAllowed(store.view, ESKI), false);
  fs.rmSync(file);
  const lost = store.reload();
  assert.equal(lost.mode, "yok");
  assert.equal(lost.iptaller, null);
  assert.equal(deviceAllowed(lost, ESKI), false);
  const restored = store.recover(paket([ilk, iptal]));
  assert.equal(restored.mode, "gecerli");
  assert.equal(restored.iptaller.includes(ESKI), true);
  assert.equal(deviceAllowed(restored, ESKI), false);
});

test("eski veya bozuk kurtarma paketi reddedilir", () => {
  const { file, kayit } = place();
  const ilk = signed(ana());
  const iptal = cihaz(2);
  const open = () => openLicenseStore({ file, anchor: fileAnchor(kayit), publicKey: pair.publicKey });
  const store = open();
  store.accept(ilk);
  store.accept(iptal);
  const eski = paket([ilk]);
  assert.equal(fails(() => store.recover(eski)).code, "sira");
  assert.equal(store.view.mode, "salt-okunur");
  assert.equal(fails(() => store.accept(signed({
    tur: "kota", numara: "ECZANE0001", sira: 3, sure: "sureli", bitis: "2027-11-15", koltuk: 6, ozet: OZET,
  }))).code, "kilit");
  const disk = open();
  assert.equal(disk.view.mode, "gecerli");
  assert.equal(disk.view.iptaller.includes(ESKI), true);
  const imza = paket([ilk, iptal]);
  imza.dokum.imza = `${imza.dokum.imza.slice(0, -2)}AA`;
  assert.equal(fails(() => disk.recover(imza)).code, "imza");
  assert.equal(disk.view.mode, "salt-okunur");
  const again = open();
  const bagimsiz = paket([ilk, iptal]);
  bagimsiz.belgeler = [ilk];
  assert.equal(fails(() => again.recover(bagimsiz)).code, "kurtarma");
  assert.equal(again.view.mode, "salt-okunur");
  assert.equal(open().view.iptaller.includes(ESKI), true);
});

test("değiştirme kesintisi eski dosyayı bırakır, kayıp dosya eski yedeği açmaz", () => {
  const { file, kayit, store } = place();
  const ilk = signed(ana());
  store.accept(ilk);
  const before = fs.readFileSync(file);
  const broken = openLicenseStore({
    file,
    anchor: fileAnchor(kayit),
    publicKey: pair.publicKey,
    replaceFile() {
      throw new Error("kesinti");
    },
  });
  assert.equal(fails(() => broken.accept(cihaz(2))).code, "yazma");
  assert.equal(fs.readFileSync(file).equals(before), true);
  assert.equal(broken.view.mode, "salt-okunur");
  const kept = openLicenseStore({ file, anchor: fileAnchor(kayit), publicKey: pair.publicKey });
  kept.accept(cihaz(2));
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).sira, 2);
  assert.equal(fs.existsSync(`${file}.onceki`), false);
  fs.copyFileSync(file, `${file}.onceki`);
  fs.writeFileSync(`${file}.999.yeni`, "{bozuk");
  fs.writeFileSync(file, "{");
  const corrupt = openLicenseStore({ file, anchor: fileAnchor(kayit), publicKey: pair.publicKey });
  assert.equal(corrupt.view.mode, "salt-okunur");
  assert.equal(corrupt.view.cihazGuveni, false);
  fs.rmSync(file);
  const missing = openLicenseStore({ file, anchor: fileAnchor(kayit), publicKey: pair.publicKey });
  assert.equal(missing.view.mode, "salt-okunur");
  assert.equal(missing.view.cihazGuveni, false);
  assert.equal(fails(() => missing.accept(signed({
    tur: "kota", numara: "ECZANE0001", sira: 3, sure: "sureli", bitis: "2027-11-15", koltuk: 6, ozet: OZET,
  }))).code, "kilit");
});

test("kurtarma eksik iptali ve yanlış numarayı reddeder", () => {
  const { file, kayit, store } = place();
  const ilk = signed(ana());
  const iptal = cihaz(2);
  store.accept(ilk);
  store.accept(iptal);
  const eksik = paket([ilk, signed({
    tur: "kota", numara: "ECZANE0001", sira: 2, sure: "sureli", bitis: "2027-11-15", koltuk: 6, ozet: OZET,
  })]);
  eksik.dokum.iptaller = ESKI;
  eksik.dokum.imza = sign(null, recoveryBytes(eksik.dokum), pair.privateKey).toString("base64");
  assert.equal(fails(() => store.recover(eksik)).code, "kurtarma");
  assert.equal(store.view.mode, "salt-okunur");
  const disk = openLicenseStore({ file, anchor: fileAnchor(kayit), publicKey: pair.publicKey });
  const yanlis = paket([ilk, iptal]);
  yanlis.dokum.numara = "BASKA000001";
  yanlis.dokum.imza = sign(null, recoveryBytes(yanlis.dokum), pair.privateKey).toString("base64");
  assert.equal(fails(() => disk.recover(yanlis)).code, "kurtarma");
  assert.equal(disk.view.mode, "salt-okunur");
  assert.equal(openLicenseStore({ file, anchor: fileAnchor(kayit), publicKey: pair.publicKey }).view.iptaller.includes(ESKI), true);
});

test("kayıt defteri adaptörü LocalSystem dışında ve canlı anahtarda susar", () => {
  assert.equal(fails(() => createHklmAnchor()).code, "kayit");
  const calls = [];
  const anchor = createHklmAnchor({
    production: true,
    identity: LOCAL_SYSTEM_SID,
    run(args) {
      calls.push(args);
      return "    Sira    REG_DWORD    0x2\r\n";
    },
  });
  assert.equal(anchor.read(), 2);
  anchor.write(3);
  assert.deepEqual(calls[0], querySiraArgs());
  assert.deepEqual(calls[1], writeSiraArgs(3));
  const staff = createHklmAnchor({
    production: true,
    identity: "S-1-5-21-1000",
    run() {
      throw new Error("reg çalıştı");
    },
  });
  assert.equal(fails(() => staff.write(1)).code, "yetki");
  assert.equal(registryAclSddl().includes("KA;;;SY"), true);
  assert.equal(registryAclSddl().includes("BU"), false);
});

test("lisans dosyası ACL planı standart kullanıcıya yazma vermez", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-acl-"));
  const args = licenseFileAclArgs(root);
  assert.equal(args.includes("SYSTEM:(OI)(CI)F"), true);
  assert.equal(args.some((item) => item.includes("S-1-5-32-544")), true);
  assert.equal(args.slice(1).some((item) => /Users|Kullanıcılar/i.test(item)), false);
  assert.equal(fails(() => applyLicenseFileAcl(productionLicenseTarget().file)).code, "yol");
  try {
    applyLicenseFileAcl(root);
    const listed = execFileSync("icacls", [root], { encoding: "utf8" });
    assert.equal(/SYSTEM:\(OI\)\(CI\)\(F\)/.test(listed), true);
    assert.equal(/Users:.*\((?:F|M|W)\)|Kullanıcılar:.*\((?:F|M|W)\)/.test(listed), false);
  } finally {
    try { execFileSync("icacls", [root, "/inheritance:e"], { windowsHide: true }); } catch { /* geçici klasör */ }
  }
});

test("üretim lisans yolu canlı klasör açmaz", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-yol-"));
  const target = productionLicenseTarget({ ProgramData: path.join(root, "ProgramData") });
  assert.equal(target.file, path.join(root, "ProgramData", "Veresiye", "lisans.durum"));
  assert.equal(target.registryKey, "HKLM\\SOFTWARE\\Veresiye");
  assert.equal(target.registryValue, "Sira");
  assert.equal(fs.existsSync(path.join(root, "ProgramData")), false);
  assert.deepEqual(querySiraArgs(), ["query", "HKLM\\SOFTWARE\\Veresiye", "/v", "Sira"]);
  assert.equal(writeSiraArgs(4)[1], "HKLM\\SOFTWARE\\Veresiye");
});

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createMailCode, hashMailCode, isValidEmail, mailCodeMatches, normalizeEmail, readMemoryMails, resolveSmtpTarget } from "../src/mail.js";
import { enterAction } from "../public/format.js";
import { acquireSetupLock } from "./setup-lock.js";

test("e-posta doğrulama yardımcıları", () => {
  assert.equal(normalizeEmail("  Ali@Gmail.COM "), "ali@gmail.com");
  assert.equal(isValidEmail("ali@gmail.com"), true);
  assert.equal(isValidEmail("yok"), false);
  assert.equal(resolveSmtpTarget("eczaci@gmail.com").host, "smtp.gmail.com");
  assert.equal(resolveSmtpTarget("eczaci@outlook.com").host, "smtp.office365.com");
  const code = createMailCode();
  assert.match(code, /^\d{6}$/);
  const salt = "tuz";
  const hash = hashMailCode(code, salt);
  assert.equal(mailCodeMatches(code, salt, hash), true);
  assert.equal(mailCodeMatches("000000", salt, hash), false);
  assert.equal(enterAction({ modal: "action-password", tag: "INPUT" }), "save-action-password");
});

test("kurulum e-postasiz tamamlanir, e-posta sonra ayarlardan girilir", async () => {
  const release = await acquireSetupLock();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "veresiye-mail-"));
  const dataRoot = path.join(root, "ProgramData");
  const appDir = path.join(root, "app");
  const mailFile = path.join(root, "mail.jsonl");
  fs.mkdirSync(path.join(appDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(appDir, "public"), { recursive: true });
  for (const name of fs.readdirSync("src")) {
    fs.copyFileSync(path.join("src", name), path.join(appDir, "src", name));
  }
  for (const name of fs.readdirSync("public")) {
    fs.cpSync(path.join("public", name), path.join(appDir, "public", name), { recursive: true });
  }
  const port = 8862;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.js"], {
    cwd: appDir,
    env: {
      ...process.env,
      ProgramData: dataRoot,
      ProgramFiles: path.join(root, "ProgramFiles"),
      "ProgramFiles(x86)": path.join(root, "ProgramFiles"),
      VERESIYE_PORT: String(port),
      VERESIYE_DISCOVER_PORT: String(port + 10000),
      VERESIYE_MAIL: "memory",
      VERESIYE_MAIL_FILE: mailFile,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (chunk) => { log += chunk; });
  child.stderr.on("data", (chunk) => { log += chunk; });
  const base = `http://127.0.0.1:${port}`;
  const call = async (urlPath, options = {}) => {
    const response = await fetch(base + urlPath, {
      method: options.method || "GET",
      headers: { "Content-Type": "application/json", ...(options.cookie ? { Cookie: options.cookie } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    return {
      status: response.status,
      data: await response.json(),
      cookie: setCookie[0]?.split(";")[0] || options.cookie,
    };
  };
  const waitReady = async () => {
    const started = Date.now();
    while (Date.now() - started < 8000) {
      if (child.exitCode !== null) throw new Error(log || "sunucu kapandi");
      try {
        const status = await call("/api/status");
        if (status.status === 200) return status.data;
      } catch { /* bekleniyor */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(log || "sunucu acilmadi");
  };
  try {
    await waitReady();

    const withoutMail = await call("/api/setup", {
      method: "POST",
      body: { displayName: "Doğan", username: "Doğan", password: "giris", actionPassword: "yetkili" },
    });
    assert.equal(withoutMail.status, 200);
    const cookie = withoutMail.cookie;

    const settingsEmpty = await call("/api/settings", { cookie });
    assert.equal(settingsEmpty.data.ownerEmail, "");
    assert.equal(settingsEmpty.data.mailConfigured, false);

    const blocked = await call("/api/action-password/request", { method: "POST", cookie, body: {} });
    assert.equal(blocked.status, 400);

    const mailOnlyPass = await call("/api/mail-password", {
      method: "POST",
      cookie,
      body: { mailPassword: "uygulama-sifresi", actionPassword: "yetkili" },
    });
    assert.equal(mailOnlyPass.status, 400);

    const emailSave = await call("/api/owner-email", {
      method: "POST",
      cookie,
      body: { email: "dogan@gmail.com", actionPassword: "yetkili" },
    });
    assert.equal(emailSave.status, 200);
    assert.equal(emailSave.data.email, "dogan@gmail.com");

    const passSave = await call("/api/mail-password", {
      method: "POST",
      cookie,
      body: { mailPassword: "uygulama-sifresi", actionPassword: "yetkili" },
    });
    assert.equal(passSave.status, 200);

    const settings = await call("/api/settings", { cookie });
    assert.equal(settings.data.ownerEmail, "dogan@gmail.com");
    assert.equal(settings.data.mailConfigured, true);

    const requested = await call("/api/action-password/request", { method: "POST", cookie, body: {} });
    assert.equal(requested.status, 200);
    assert.equal(requested.data.email, "dogan@gmail.com");
    const mails = readMemoryMails(mailFile);
    assert.equal(mails.length, 1);
    const code = mails[0].text.match(/\b(\d{6})\b/)[1];

    const badCode = await call("/api/action-password/confirm", {
      method: "POST",
      cookie,
      body: { code: "000000", newActionPassword: "yeniye" },
    });
    assert.equal(badCode.status, 403);

    const changed = await call("/api/action-password/confirm", {
      method: "POST",
      cookie,
      body: { code, newActionPassword: "yeniye" },
    });
    assert.equal(changed.status, 200);

    const staff = await call("/api/staff", {
      method: "POST",
      cookie,
      body: {
        displayName: "Ayşe",
        username: "ayse",
        password: "personel",
        actionPassword: "yeniye",
      },
    });
    assert.equal(staff.status, 200);

    const oldAction = await call("/api/staff", {
      method: "POST",
      cookie,
      body: {
        displayName: "Ali",
        username: "ali",
        password: "personel",
        actionPassword: "yetkili",
      },
    });
    assert.equal(oldAction.status, 403);

    const emailUpdate = await call("/api/owner-email", {
      method: "POST",
      cookie,
      body: { email: "yeni@outlook.com", actionPassword: "yeniye" },
    });
    assert.equal(emailUpdate.status, 200);
    assert.equal(emailUpdate.data.email, "yeni@outlook.com");
  } finally {
    try { child.stdin.write("kapat\n"); } catch { /* */ }
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 5000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    release();
  }
});

test("ilk kurulum e-posta ve telefonu ister, gönderim şifresi isteğe bağlı kalır", () => {
  const app = fs.readFileSync(path.join("public", "app.js"), "utf8");
  assert.match(app, /name="email"[^>]*required/);
  assert.match(app, /name="telefon"[^>]*required/);
  assert.match(app, /name="firmaAdi"[^>]*required/);
  assert.match(app, /name="mailPassword"/);
  assert.match(app, /isteğe bağlı/);
  assert.equal(/name="mailPassword"[^>]*required/.test(app), false);
  assert.match(app, /Yetkili güvenlik/);
  assert.match(app, /action-password\/request/);
  assert.match(app, /data-act="save-owner-email"/);
  assert.match(app, /data-act="save-mail-password"/);
});

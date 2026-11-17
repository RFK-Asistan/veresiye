import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";

const CODE_TTL_MS = 10 * 60 * 1000;

const SMTP_PRESETS = [
  { match: /@(gmail|googlemail)\./i, host: "smtp.gmail.com", port: 587, secure: false },
  { match: /@(outlook|hotmail|live|msn)\./i, host: "smtp.office365.com", port: 587, secure: false },
  { match: /@yandex\./i, host: "smtp.yandex.com", port: 465, secure: true },
  { match: /@yahoo\./i, host: "smtp.mail.yahoo.com", port: 465, secure: true },
  { match: /@icloud\.|@me\.|@mac\./i, host: "smtp.mail.me.com", port: 587, secure: false },
];

export function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

export function isValidEmail(value) {
  const email = normalizeEmail(value);
  if (email.length < 6 || email.length > 120) return false;
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);
}

export function resolveSmtpTarget(email, overrides = {}) {
  const address = normalizeEmail(email);
  const preset = SMTP_PRESETS.find((item) => item.match.test(address));
  return {
    host: String(overrides.host || preset?.host || "").trim(),
    port: Number(overrides.port || preset?.port || 587),
    secure: overrides.secure != null ? Boolean(overrides.secure) : Boolean(preset?.secure),
    user: String(overrides.user || address).trim(),
  };
}

export function createMailCode() {
  return String(randomInt(100000, 1000000));
}

export function hashMailCode(code, salt = "") {
  return createHash("sha256").update(`${salt}:${String(code)}`).digest("hex");
}

export function mailCodeMatches(code, salt, hash) {
  if (!hash) return false;
  const actual = Buffer.from(hashMailCode(code, salt), "hex");
  const expected = Buffer.from(String(hash), "hex");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function mailCodeExpiry(now = Date.now()) {
  return new Date(now + CODE_TTL_MS).toISOString();
}

function encodeAddress(value) {
  return `<${normalizeEmail(value)}>`;
}

function buildMime({ from, to, subject, text }) {
  const stamp = new Date().toUTCString();
  const body = String(text || "").replace(/\r?\n/g, "\r\n");
  return [
    `From: Veresiye ${encodeAddress(from)}`,
    `To: ${encodeAddress(to)}`,
    `Subject: =?UTF-8?B?${Buffer.from(String(subject || ""), "utf8").toString("base64")}?=`,
    `Date: ${stamp}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    body,
    "",
  ].join("\r\n");
}

function readLine(socket, state) {
  return new Promise((resolve, reject) => {
    const onData = (chunk) => {
      state.buffer += chunk.toString("utf8");
      const index = state.buffer.indexOf("\r\n");
      if (index < 0) return;
      const line = state.buffer.slice(0, index);
      state.buffer = state.buffer.slice(index + 2);
      cleanup();
      resolve(line);
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onEnd = () => {
      cleanup();
      reject(new Error("SMTP bağlantısı kapandı."));
    };
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("end", onEnd);
    };
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("end", onEnd);
    if (state.buffer.includes("\r\n")) onData(Buffer.alloc(0));
  });
}

async function readReply(socket, state) {
  const lines = [];
  for (;;) {
    const line = await readLine(socket, state);
    lines.push(line);
    if (/^\d{3} /.test(line)) break;
  }
  const last = lines[lines.length - 1];
  const code = Number(last.slice(0, 3));
  return { code, lines, text: lines.join("\n") };
}

async function expectReply(socket, state, okCodes, command) {
  if (command != null) socket.write(`${command}\r\n`);
  const reply = await readReply(socket, state);
  if (!okCodes.includes(reply.code)) {
    throw new Error(`SMTP ${reply.code}: ${reply.text}`);
  }
  return reply;
}

function connectSocket({ host, port, secure }) {
  return new Promise((resolve, reject) => {
    const socket = secure
      ? tls.connect({ host, port, servername: host }, () => resolve(socket))
      : net.connect({ host, port }, () => resolve(socket));
    socket.setEncoding("utf8");
    socket.once("error", reject);
  });
}

function upgradeToTls(socket, host) {
  return new Promise((resolve, reject) => {
    const secure = tls.connect({ socket, servername: host }, () => resolve(secure));
    secure.setEncoding("utf8");
    secure.once("error", reject);
  });
}

export async function sendSmtpMail(options) {
  const to = normalizeEmail(options.to);
  const from = normalizeEmail(options.from || options.user || to);
  const target = resolveSmtpTarget(from, options);
  if (!target.host) {
    throw new Error("Bu e-posta için posta sunucusu bilinmiyor. Gmail, Outlook veya Yandex kullanın.");
  }
  if (!options.pass) throw new Error("E-posta gönderim şifresi gerekli.");

  let socket = await connectSocket(target);
  const state = { buffer: "" };
  try {
    await expectReply(socket, state, [220]);
    await expectReply(socket, state, [250], `EHLO veresiye.local`);
    if (!target.secure) {
      await expectReply(socket, state, [220], "STARTTLS");
      socket.removeAllListeners();
      socket = await upgradeToTls(socket, target.host);
      state.buffer = "";
      await expectReply(socket, state, [250], `EHLO veresiye.local`);
    }
    await expectReply(socket, state, [334], "AUTH LOGIN");
    await expectReply(socket, state, [334], Buffer.from(target.user).toString("base64"));
    await expectReply(socket, state, [235], Buffer.from(String(options.pass)).toString("base64"));
    await expectReply(socket, state, [250], `MAIL FROM:${encodeAddress(from)}`);
    await expectReply(socket, state, [250], `RCPT TO:${encodeAddress(to)}`);
    await expectReply(socket, state, [354], "DATA");
    const mime = buildMime({
      from,
      to,
      subject: options.subject,
      text: options.text,
    });
    socket.write(`${mime}\r\n.\r\n`);
    await expectReply(socket, state, [250]);
    await expectReply(socket, state, [221], "QUIT").catch(() => {});
  } finally {
    try { socket.end(); } catch { /* kapalı */ }
    try { socket.destroy(); } catch { /* kapalı */ }
  }
}

export function createMemoryMailer(file) {
  const target = file || path.join(process.env.TEMP || process.env.TMPDIR || ".", "veresiye-mail.jsonl");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  return {
    mode: "memory",
    file: target,
    async send(message) {
      fs.appendFileSync(target, `${JSON.stringify({ ...message, at: new Date().toISOString() })}\n`, "utf8");
      return { ok: true, mode: "memory" };
    },
  };
}

export function createSmtpMailer() {
  return {
    mode: "smtp",
    async send(message) {
      await sendSmtpMail(message);
      return { ok: true, mode: "smtp" };
    },
  };
}

export function createMailer(options = {}) {
  if (options.mailer) return options.mailer;
  if (String(process.env.VERESIYE_MAIL || "").toLowerCase() === "memory") {
    return createMemoryMailer(process.env.VERESIYE_MAIL_FILE);
  }
  return createSmtpMailer();
}

export function readMemoryMails(file) {
  if (!file || !fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

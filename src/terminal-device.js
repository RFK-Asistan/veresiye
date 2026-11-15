import crypto from "node:crypto";

const CHALLENGE_MS = 60 * 1000;
const TICKET_MS = 60 * 1000;
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export class TerminalGateError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function verifyDeviceSignature(message, signatureBase64, publicKeyBase64) {
  const key = Buffer.from(String(publicKeyBase64 || ""), "base64");
  const signature = Buffer.from(String(signatureBase64 || ""), "base64");
  if (key.length !== 32 || signature.length !== 64) return false;
  const publicKey = crypto.createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, key]),
    format: "der",
    type: "spki",
  });
  return crypto.verify(null, Buffer.from(String(message)), publicKey, signature);
}

export function createTerminalGate({ now = () => Date.now(), lisans = "" } = {}) {
  const challenges = new Map();
  const tickets = new Map();
  const licenseOf = typeof lisans === "function" ? lisans : () => lisans;

  function purge(table, clock) {
    for (const [id, item] of table) {
      if (item.expires <= clock) table.delete(id);
    }
  }

  function issueChallenge() {
    const clock = now();
    purge(challenges, clock);
    const soruId = crypto.randomBytes(16).toString("base64url");
    const soru = crypto.randomBytes(32).toString("base64url");
    const bound = String(licenseOf() || "");
    challenges.set(soruId, { soru, lisans: bound, expires: clock + CHALLENGE_MS });
    return { soruId, soru };
  }

  function acceptSignature({ soruId, acikAnahtar, imza }) {
    const clock = now();
    const item = challenges.get(String(soruId || ""));
    if (!item) throw new TerminalGateError("soru");
    challenges.delete(String(soruId));
    if (item.expires <= clock) throw new TerminalGateError("sure");
    if (!verifyDeviceSignature(item.soru, imza, acikAnahtar)) throw new TerminalGateError("imza");
    purge(tickets, clock);
    const bilet = crypto.randomBytes(32).toString("base64url");
    const cihaz = String(acikAnahtar);
    tickets.set(bilet, { cihaz, lisans: item.lisans, expires: clock + TICKET_MS });
    return { bilet, cihaz, lisans: item.lisans };
  }

  function consume(bilet) {
    const clock = now();
    const token = String(bilet || "");
    const item = tickets.get(token);
    if (!item) throw new TerminalGateError("bilet");
    tickets.delete(token);
    if (item.expires <= clock) throw new TerminalGateError("sure");
    return { cihaz: item.cihaz, lisans: item.lisans };
  }

  return { issueChallenge, acceptSignature, consume };
}

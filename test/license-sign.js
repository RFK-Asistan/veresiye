import { generateKeyPairSync, sign } from "node:crypto";
import { canonicalBytes } from "../src/license.js";

export function testKeyPair() {
  const pair = generateKeyPairSync("ed25519");
  const der = pair.publicKey.export({ type: "spki", format: "der" });
  return {
    privateKey: pair.privateKey,
    publicKey: der.subarray(der.length - 32).toString("base64"),
  };
}

export function signDocument(belge, privateKey) {
  return {
    belge,
    imza: sign(null, canonicalBytes(belge), privateKey).toString("base64"),
  };
}

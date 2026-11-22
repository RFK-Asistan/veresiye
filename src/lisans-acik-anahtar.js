import { createHash } from "node:crypto";

export const ALGORITMA = "Ed25519";
export const PARMAK_IZI = "630a1a84b083c5499b1fcd876b2de841fb543e8b32cc341e64e01a2d9c294c7d";
export const ACIK_ANAHTAR = Buffer.from("SsUMhDdsl4lrHHfPFOIC5OqSc9ebsPM7xXO93FFGNwg=", "base64");

const hesap = createHash("sha256").update(ACIK_ANAHTAR).digest("hex");
if (ACIK_ANAHTAR.length !== 32 || hesap !== PARMAK_IZI) {
  throw new Error("Gömülü açık anahtar parmak izi uyuşmuyor.");
}

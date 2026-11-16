import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public", "sounds");
fs.mkdirSync(outDir, { recursive: true });

function wavBuffer({ samples, sampleRate = 22050 }) {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    const clipped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE((clipped * 32767) | 0, 44 + i * 2);
  }
  return buffer;
}

function tone(freq, seconds, { sampleRate = 22050, volume = 0.35, type = "sine", attack = 0.02, release = 0.08 } = {}) {
  const n = Math.floor(sampleRate * seconds);
  const samples = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t / attack) * Math.min(1, (seconds - t) / release);
    let wave = 0;
    if (type === "square") wave = Math.sign(Math.sin(2 * Math.PI * freq * t)) || 1;
    else if (type === "saw") wave = 2 * ((freq * t) % 1) - 1;
    else wave = Math.sin(2 * Math.PI * freq * t);
    samples[i] = wave * volume * Math.max(0, env);
  }
  return samples;
}

function mix(...parts) {
  const len = Math.max(...parts.map((part) => part.length));
  const out = new Float64Array(len);
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) out[i] += part[i];
  }
  let peak = 0;
  for (const value of out) peak = Math.max(peak, Math.abs(value));
  if (peak > 1) for (let i = 0; i < out.length; i++) out[i] /= peak;
  return out;
}

function concat(parts, gapSec = 0, sampleRate = 22050) {
  const gap = new Float64Array(Math.floor(sampleRate * gapSec));
  const chunks = [];
  for (let i = 0; i < parts.length; i++) {
    chunks.push(parts[i]);
    if (i < parts.length - 1) chunks.push(gap);
  }
  const len = chunks.reduce((sum, part) => sum + part.length, 0);
  const out = new Float64Array(len);
  let at = 0;
  for (const part of chunks) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function offset(samples, delaySec, sampleRate = 22050) {
  const pad = new Float64Array(Math.floor(sampleRate * delaySec));
  const out = new Float64Array(pad.length + samples.length);
  out.set(samples, pad.length);
  return out;
}

const sounds = {
  zil: tone(880, 0.35, { volume: 0.4 }),
  can: mix(tone(520, 0.9, { volume: 0.38 }), tone(1040, 0.5, { volume: 0.12 })),
  siren: (() => {
    const seconds = 0.95;
    const sampleRate = 22050;
    const n = Math.floor(sampleRate * seconds);
    const samples = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate;
      const freq = t < 0.45 ? 480 + (500 * t) / 0.45 : 980 - (500 * (t - 0.45)) / 0.5;
      const env = Math.min(1, t / 0.05) * Math.min(1, (seconds - t) / 0.08);
      samples[i] = (2 * ((freq * t) % 1) - 1) * 0.18 * Math.max(0, env);
    }
    return samples;
  })(),
  nobet: concat([
    tone(740, 0.16, { type: "square", volume: 0.16 }),
    tone(520, 0.16, { type: "square", volume: 0.16 }),
    tone(740, 0.16, { type: "square", volume: 0.16 }),
  ], 0.06),
  kapi: mix(
    tone(659, 0.28, { volume: 0.34 }),
    offset(tone(523, 0.45, { volume: 0.3 }), 0.32),
  ),
};

for (const [name, samples] of Object.entries(sounds)) {
  const file = path.join(outDir, `${name}.wav`);
  fs.writeFileSync(file, wavBuffer({ samples }));
  console.log("wrote", file, fs.statSync(file).size);
}

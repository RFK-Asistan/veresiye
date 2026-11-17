import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function ico(images) {
  const count = images.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  let offset = 6 + 16 * count;
  const entries = [];
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size;
    entry[1] = image.size >= 256 ? 0 : image.size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += image.png.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)]);
}

function sideDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  const along = ((px - ax) * dx + (py - ay) * dy) / len;
  const side = ((px - ax) * -dy + (py - ay) * dx) / len;
  if (along < -1.5 || along > len + 1.5) return Infinity;
  return Math.abs(side);
}

function plateAlpha(x, y, size, radius) {
  const half = size / 2;
  const qx = Math.abs(x - half) - (half - radius);
  const qy = Math.abs(y - half) - (half - radius);
  const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
  const edge = 1.15;
  if (dist <= -edge) return 1;
  if (dist >= edge) return 0;
  return (edge - dist) / (edge * 2);
}

function render(size) {
  const source = size >= 64 ? 1024 : 512;
  const scale = source / 256;
  const corner = source * 40 / 256;
  const left = { x: 46 * scale, y: 34 * scale };
  const apex = { x: 128 * scale, y: 218 * scale };
  const right = { x: 210 * scale, y: 34 * scale };
  const bands = size <= 16 ? [[0, 18 * scale]] : size <= 32 ? [[0, 9 * scale], [15 * scale, 23 * scale]] : [
    [0, 7.2 * scale],
    [12.4 * scale, 18.6 * scale],
    [23.8 * scale, 29.2 * scale],
    [35.2 * scale, 40.2 * scale],
  ];
  const pixels = Buffer.alloc(source * source * 4);
  for (let y = 0; y < source; y++) {
    for (let x = 0; x < source; x++) {
      const dist = Math.min(
        sideDistance(x + 0.5, y + 0.5, left.x, left.y, apex.x, apex.y),
        sideDistance(x + 0.5, y + 0.5, right.x, right.y, apex.x, apex.y),
      );
      let cover = 0;
      let inner = 0;
      for (const [start, end] of bands) {
        const edge = Math.min(dist - start, end - dist);
        const band = edge >= 1.1 ? 1 : edge <= 0 ? 0 : edge / 1.1;
        if (band > cover) {
          cover = band;
          inner = start;
        }
      }
      const plate = plateAlpha(x + 0.5, y + 0.5, source, corner);
      const i = (y * source + x) * 4;
      if (plate <= 0) continue;
      pixels[i + 3] = Math.round(255 * plate);
      if (cover <= 0) continue;
      const across = x / source * 0.74 + (1 - y / source) * 0.26;
      const rim = Math.max(0, 1 - (dist - inner) / (6 * scale));
      const light = Math.max(0, Math.min(1, 0.14 + across * 0.58 + rim * 0.30));
      const tone = Math.round(255 * light);
      pixels[i] = Math.round(tone * 0.90 * cover);
      pixels[i + 1] = Math.round(tone * 0.94 * cover);
      pixels[i + 2] = Math.min(255, Math.round(tone * 1.02 * cover));
    }
  }
  if (source === size) return pixels;
  const out = Buffer.alloc(size * size * 4);
  const step = source / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      const x0 = Math.floor(x * step);
      const y0 = Math.floor(y * step);
      const x1 = Math.floor((x + 1) * step);
      const y1 = Math.floor((y + 1) * step);
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * source + xx) * 4;
          r += pixels[i];
          g += pixels[i + 1];
          b += pixels[i + 2];
          a += pixels[i + 3];
          n++;
        }
      }
      const o = (y * size + x) * 4;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
      out[o + 3] = Math.round(a / n);
    }
  }
  return out;
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map((size) => ({ size, png: png(size, size, render(size)) }));
const pngFile = images.at(-1).png;
const icoFile = ico(images);
for (const dir of [root, path.resolve(root, "..", "public")]) {
  fs.writeFileSync(path.join(dir, "veresiye.png"), pngFile);
  fs.writeFileSync(path.join(dir, "veresiye.ico"), icoFile);
}
console.log(images.map((image) => image.size).join(" "));

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";

function readPng(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  let offset = 8;
  let width = 0;
  let height = 0;
  const parts = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
    } else if (type === "IDAT") parts.push(data);
    else if (type === "IEND") break;
    offset += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * 4;
  const pixels = Buffer.alloc(width * height * 4);
  let src = 0;
  for (let y = 0; y < height; y++) {
    assert.equal(raw[src], 0);
    src += 1;
    raw.copy(pixels, y * stride, src, src + stride);
    src += stride;
  }
  return { width, height, pixels };
}

function pixel(image, x, y) {
  const i = (y * image.width + x) * 4;
  return { r: image.pixels[i], g: image.pixels[i + 1], b: image.pixels[i + 2], a: image.pixels[i + 3] };
}

function icoSizes(file) {
  const buf = fs.readFileSync(file);
  const count = buf.readUInt16LE(4);
  const sizes = [];
  for (let i = 0; i < count; i++) sizes.push(buf[6 + i * 16] || 256);
  return sizes;
}

test("simge yuvarlatılmış köşeli ve gerekli çözünürlükleri taşır", () => {
  for (const dir of ["assets", "public"]) {
    const png = readPng(path.resolve(dir, "veresiye.png"));
    assert.equal(png.width, 256);
    assert.equal(png.height, 256);
    assert.equal(pixel(png, 0, 0).a, 0);
    assert.equal(pixel(png, 8, 0).a, 0);
    assert.ok(pixel(png, 128, 1).a > 200);
    let bright = 0;
    for (let i = 0; i < png.pixels.length; i += 4) bright = Math.max(bright, png.pixels[i + 2]);
    assert.ok(bright > 180);
    assert.deepEqual(icoSizes(path.resolve(dir, "veresiye.ico")), [16, 24, 32, 48, 64, 128, 256]);
  }
  const page = fs.readFileSync(path.resolve("public", "app.js"), "utf8");
  assert.equal(page.includes("Eczane veresiye defteri"), false);
  assert.equal(page.includes("Eczane Veresiye Defteri"), false);
  assert.equal(page.includes("Veresiye Defteri"), true);
  assert.equal(page.includes("© 2026 Veresiye. Tüm hakları saklıdır."), true);
});

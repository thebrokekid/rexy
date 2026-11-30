'use strict';
/**
 * Draws the EyePlus dino icon and writes real PNG/ICO files.
 * Hand-rolled so the project stays dependency-free -- no image library, no
 * build-time rasteriser, and teammates never hit a native-module wall.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

/* ---------- PNG encoding ---------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- signed distance shapes, in 0..1 space ---------- */
const sdCircle = (px, py, cx, cy, r) => Math.hypot(px - cx, py - cy) - r;

function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}

const INK = [43, 33, 24, 255];
const over = (dst, src) => {
  const a = src[3] / 255;
  if (a <= 0) return dst;
  return [
    Math.round(src[0] * a + dst[0] * (1 - a)),
    Math.round(src[1] * a + dst[1] * (1 - a)),
    Math.round(src[2] * a + dst[2] * (1 - a)),
    Math.round(Math.min(255, src[3] + dst[3] * (1 - a))),
  ];
};

/** Paints one shape with a dark sticker outline, softened by `aa`. */
function paint(dst, d, fill, stroke, aa) {
  const outer = 1 - Math.min(1, Math.max(0, d / aa + 0.5));
  if (outer <= 0) return dst;
  const inner = 1 - Math.min(1, Math.max(0, (d + stroke) / aa + 0.5));
  let out = over(dst, [INK[0], INK[1], INK[2], Math.round(255 * outer)]);
  if (inner > 0) out = over(out, [fill[0], fill[1], fill[2], Math.round(255 * inner)]);
  return out;
}

function sampleDino(x, y, palette) {
  const aa = 0.006;
  const stroke = 0.028;
  let c = [0, 0, 0, 0];

  // three back spikes
  for (const [sx, sy, sr] of [[0.30, 0.20, 0.075], [0.47, 0.145, 0.085], [0.645, 0.175, 0.072]]) {
    c = paint(c, sdCircle(x, y, sx, sy, sr), palette.spike, stroke, aa);
  }
  // head
  c = paint(c, sdRoundRect(x, y, 0.5, 0.58, 0.375, 0.28, 0.20), palette.body, stroke, aa);
  // snout
  c = paint(c, sdRoundRect(x, y, 0.735, 0.655, 0.185, 0.145, 0.105), palette.body, stroke, aa);
  // eye
  c = paint(c, sdCircle(x, y, 0.455, 0.50, 0.145), [255, 255, 255], stroke * 0.85, aa);
  c = over(c, [INK[0], INK[1], INK[2], sdCircle(x, y, 0.487, 0.515, 0.068) < 0 ? 255 : 0]);
  // nostril
  c = over(c, [INK[0], INK[1], INK[2], sdCircle(x, y, 0.855, 0.615, 0.033) < 0 ? 255 : 0]);
  return c;
}

const DINO = { body: [95, 211, 90], spike: [255, 138, 61] };
const DRAGON = { body: [255, 77, 61], spike: [255, 193, 61] };

function render(size, palette, samples = 4) {
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const [cr, cg, cb, ca] = sampleDino(
            (px + (sx + 0.5) / samples) / size,
            (py + (sy + 0.5) / samples) / size,
            palette,
          );
          r += cr * ca; g += cg * ca; b += cb * ca; a += ca;
        }
      }
      const i = (py * size + px) * 4;
      if (a > 0) {
        out[i] = Math.round(r / a);
        out[i + 1] = Math.round(g / a);
        out[i + 2] = Math.round(b / a);
      }
      out[i + 3] = Math.round(a / (samples * samples));
    }
  }
  return out;
}

/** An .ico is just a directory of embedded PNGs. */
function encodeIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = 6 + pngs.length * 16;
  const entries = [];
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

const dir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(dir, { recursive: true });

const write = (name, size, palette) => {
  const png = encodePng(size, size, render(size, palette));
  fs.writeFileSync(path.join(dir, name), png);
  return { size, data: png };
};

const sizes = [16, 24, 32, 48, 64, 128, 256];
const icoParts = sizes.map((s) => ({ size: s, data: encodePng(s, s, render(s, DINO)) }));
fs.writeFileSync(path.join(dir, 'icon.ico'), encodeIco(icoParts));
write('icon.png', 256, DINO);
write('tray.png', 32, DINO);
write('tray@2x.png', 64, DINO);
write('dragon.png', 256, DRAGON);
console.log('icons written to assets/:', fs.readdirSync(dir).join(', '));

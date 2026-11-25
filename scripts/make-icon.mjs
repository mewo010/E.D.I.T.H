#!/usr/bin/env node
/**
 * Generates the E.D.I.T.H. application icon (PNG) with zero dependencies.
 * Usage: node scripts/make-icon.mjs [size] [outfile]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZE = Number(process.argv[2] || 1024);
const OUT = process.argv[3] || path.join('src-tauri', 'icons', 'icon.png');

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([length, typeBuf, data, crc]);
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
const cx = SIZE / 2;
const cy = SIZE / 2;
const scale = SIZE / 1024;
const radius = 210 * scale;

for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE * 4 + 1);
  raw[rowStart] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const i = rowStart + 1 + x * 4;

    // rounded-square mask
    const qx = Math.abs(dx) - (SIZE / 2 - radius);
    const qy = Math.abs(dy) - (SIZE / 2 - radius);
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
    if (outside > 0) {
      raw[i] = 0;
      raw[i + 1] = 0;
      raw[i + 2] = 0;
      raw[i + 3] = 0;
      continue;
    }

    let r = 3;
    let g = 9;
    let b = 20;

    // ambient bloom
    const bloom = Math.exp(-Math.pow(dist / (330 * scale), 2));
    r += bloom * 6;
    g += bloom * 80;
    b += bloom * 110;

    // outer ring
    if (Math.abs(dist - 382 * scale) < 5 * scale) {
      r = 0; g = 200; b = 255;
    }
    // dashed mid ring
    if (Math.abs(dist - 300 * scale) < 4 * scale) {
      const segment = Math.floor(((angle + Math.PI) / (Math.PI * 2)) * 24) % 2;
      if (segment === 0) {
        r = 0; g = 200; b = 255;
      }
    }
    // inner ring
    if (Math.abs(dist - 214 * scale) < 3 * scale) {
      r = 40; g = 150; b = 255;
    }
    // core
    if (dist < 92 * scale) {
      const t = 1 - dist / (92 * scale);
      r = Math.min(255, 120 + t * 135);
      g = Math.min(255, 220 + t * 35);
      b = 255;
    } else if (dist < 104 * scale) {
      r = 0; g = 200; b = 255;
    }

    raw[i] = Math.round(r);
    raw[i + 1] = Math.round(g);
    raw[i + 2] = Math.round(b);
    raw[i + 3] = 255;
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, png);
console.log(`[icon] wrote ${OUT} (${SIZE}x${SIZE}, ${(png.length / 1024).toFixed(1)} KiB)`);

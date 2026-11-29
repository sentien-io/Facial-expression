// Draws the app icon (build/icon.png, 512x512): a smile on a rounded cobalt tile.
// No dependencies: shapes are sampled per pixel and written as a PNG with zlib.
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const N = 512;
const S = 4; // samples per pixel side (anti-aliasing)
const BG = [43, 76, 219];
const FG = [255, 255, 255];

const roundedSquare = (x, y) => {
  const r = 110;
  const m = 16;
  const cx = Math.min(Math.max(x, m + r), N - m - r);
  const cy = Math.min(Math.max(y, m + r), N - m - r);
  return Math.hypot(x - cx, y - cy) <= r;
};
const disc = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) <= r;
// the smile: a thick arc, the lower part of a circle
const smile = (x, y) => {
  const d = Math.hypot(x - 256, y - 236);
  const a = Math.atan2(y - 236, x - 256);
  const onArc = Math.abs(d - 140) <= 22 && a > 0.35 && a < Math.PI - 0.35;
  const ends = [0.35, Math.PI - 0.35].some((e) => disc(x, y, 256 + 140 * Math.cos(e), 236 + 140 * Math.sin(e), 22));
  return onArc || ends;
};
const face = (x, y) => disc(x, y, 186, 206, 34) || disc(x, y, 326, 206, 34) || smile(x, y);

const rows = [];
for (let y = 0; y < N; y++) {
  const row = Buffer.alloc(1 + N * 4); // filter byte + RGBA
  for (let x = 0; x < N; x++) {
    let tile = 0;
    let ink = 0;
    for (let i = 0; i < S; i++) {
      for (let j = 0; j < S; j++) {
        const px = x + (i + 0.5) / S;
        const py = y + (j + 0.5) / S;
        if (roundedSquare(px, py)) {
          tile += 1;
          if (face(px, py)) ink += 1;
        }
      }
    }
    const a = tile / (S * S);
    const k = tile ? ink / tile : 0;
    const o = 1 + x * 4;
    for (let c = 0; c < 3; c++) row[o + c] = Math.round(BG[c] * (1 - k) + FG[c] * k);
    row[o + 3] = Math.round(255 * a);
  }
  rows.push(row);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0);
ihdr.writeUInt32BE(N, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'build', 'icon.png');
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`Wrote ${out}`);

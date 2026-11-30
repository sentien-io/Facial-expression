// Downloads the emoji images the app shows into app/emoji/ (committed, so the app
// needs no emoji font: older systems such as Windows 10 lack the newer emoji).
// Images: Google's Noto Emoji, release v2.051, Apache License 2.0.
// Run again after adding a reaction: node scripts/fetch-emoji.mjs
import { mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REACTIONS } from '../src/catalog.js';
import { emojiFile } from '../app/emoji.js';

const NOTO = 'https://raw.githubusercontent.com/googlefonts/noto-emoji/v2.051/svg/';
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'emoji');

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const needed = new Set();
for (const { emoji } of Object.values(REACTIONS)) for (const { segment } of segmenter.segment(emoji)) needed.add(emojiFile(segment));

await mkdir(dir, { recursive: true });
for (const f of await readdir(dir)) if (f.endsWith('.svg') && !needed.has(f)) await rm(path.join(dir, f));
for (const file of needed) {
  const res = await fetch(NOTO + file);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  await writeFile(path.join(dir, file), Buffer.from(await res.arrayBuffer()));
}
console.log(`${needed.size} emoji images in ${dir}`);

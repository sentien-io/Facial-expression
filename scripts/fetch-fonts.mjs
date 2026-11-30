// Downloads the app's two typefaces into app/fonts/ (committed), so text looks the
// same on every system instead of falling back to each one's own fonts.
// IBM Plex Sans and Bricolage Grotesque, from Fontsource 5.3.0, SIL Open Font License 1.1.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CDN = 'https://cdn.jsdelivr.net/npm/';
const FONTS = {
  '@fontsource/ibm-plex-sans@5.3.0': { prefix: 'ibm-plex-sans', weights: [400, 500, 600], license: 'OFL-IBM-Plex-Sans.txt' },
  '@fontsource/bricolage-grotesque@5.3.0': { prefix: 'bricolage-grotesque', weights: [600, 700, 800], license: 'OFL-Bricolage-Grotesque.txt' },
};
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'fonts');

const get = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};

await mkdir(dir, { recursive: true });
for (const [pkg, { prefix, weights, license }] of Object.entries(FONTS)) {
  for (const w of weights) {
    const file = `${prefix}-latin-${w}-normal.woff2`;
    await writeFile(path.join(dir, file), await get(`${CDN}${pkg}/files/${file}`));
  }
  await writeFile(path.join(dir, license), await get(`${CDN}${pkg}/LICENSE`));
}
console.log(`Fonts in ${dir}`);

// Downloads MediaPipe's hand and face models (Apache-2.0) into models/, once.
// Runs after `npm install`; safe to run again (files already there are kept).
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'models');
// version 1 of each float16 model, as published by Google
const MODELS = {
  'hand_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  'face_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
};

await mkdir(dir, { recursive: true });
for (const [name, url] of Object.entries(MODELS)) {
  const file = path.join(dir, name);
  const have = await stat(file).then((s) => s.size > 0, () => false);
  if (have) continue;
  process.stdout.write(`Downloading ${name}... `);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
  console.log('done');
}

// Hand + face emoji recognition: one entry point for the whole system.
//
//   import { createEmojiEngine } from './emoji/index.js';
//   const engine = await createEmojiEngine();
//   const { output } = await engine.detectVideo(videoElement);
//   output.emojis  // [{ emoji: '👍', name: 'thumbs_up', source: 'hand', track: 'hand:Right' }]
export { default as EmojiRecognizer, DEFAULT_RECOGNIZER_OPTIONS } from './EmojiRecognizer.js';
export { default as Stabilizer } from './Stabilizer.js';
export { defaultHandCatalog, shushGesture } from './handCatalog.js';
export {
  createEmojiEngine,
  createVisionTasks,
  MEDIAPIPE_VERSION,
  MEDIAPIPE_BASE,
  HAND_MODEL_URL,
  FACE_MODEL_URL,
} from './engine.js';

export * as fingerpose from '../fingerpose/index.js';
export * as facepose from '../facepose/index.js';

// Facial expression capture by Sentien.io: camera reactions to emoji.
export { createReactionEngine } from './engine.js';
export { default as ReactionRecognizer, DEFAULT_OPTIONS } from './recognizer.js';
export { REACTIONS, GROUPS } from './catalog.js';
export { createVisionTasks, LOCAL_ASSETS, CDN_ASSETS, MEDIAPIPE_VERSION } from './vision.js';
export { default as FaceSelector } from './face/select.js';
export { default as GazeModel, DEFAULT_GAZE, LAPTOP } from './face/gaze.js';

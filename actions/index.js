// Conversation reactions: one entry point for the conversational system.
export { default as ActionRecognizer, DEFAULT_ACTION_OPTIONS } from './ActionRecognizer.js';
export { ACTIONS, HOLD_MS } from './catalog.js';
export { Baseline, Oscillation, Trail } from './signals.js';
export { createActionEngine } from './engine.js';
export { default as FaceSelector, DEFAULT_FACE_SELECT } from './faceSelect.js';
export { default as GazeModel, DEFAULT_GAZE, CALIBRATION_STEPS, gazeFeatures } from './gaze.js';

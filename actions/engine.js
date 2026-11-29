// Action engine for the browser: camera (hands + faces) feeding one ActionRecognizer.
//
//   const engine = await createActionEngine({ calibration: savedCalibration });
//   engine.onAction((ev) => show(ev.emoji)); // called once per detected action
//   // per camera frame:
//   engine.processFrame(videoElement);
//
// Gaze calibration (where the screen is): show targets and call
//   engine.gaze.beginCalibration(); engine.gaze.step('center'); ... step('bl');
//   const { ok, calibration } = engine.gaze.finishCalibration();
// while frames keep being processed. See GazeModel for the steps.
import { createVisionTasks } from '../emoji/engine.js';
import ActionRecognizer from './ActionRecognizer.js';

export async function createActionEngine({ recognizer: recognizerOptions = {}, calibration = null, ...visionOptions } = {}) {
  // temporal detectors want every face frame (blinks, nods); several faces are
  // tracked so the prominent live one can be picked (posters and photos ignored)
  const vision = await createVisionTasks({ faceStride: 1, numFaces: 3, ...visionOptions });
  const recognizer = new ActionRecognizer({ calibration, ...recognizerOptions });
  const listeners = new Set();

  return {
    recognizer,
    vision,
    gaze: recognizer.gaze,
    delegate: vision.delegate,

    onAction(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    // run once per new video frame; returns {events, state, analysis, frame}
    async processFrame(source, timestamp = performance.now()) {
      const frame = await vision.detect(source, { timestamp });
      const res = recognizer.update({
        hands: frame.handResult,
        face: frame.faceResult,
        width: frame.width,
        height: frame.height,
        timestamp,
      });
      for (const ev of res.events) for (const fn of listeners) fn(ev);
      return { ...res, frame };
    },

    get calibration() {
      return recognizer.calibration;
    },
    setCalibration: (cal) => recognizer.setCalibration(cal),

    reset: () => recognizer.reset(),
    close: () => vision.close(),
  };
}

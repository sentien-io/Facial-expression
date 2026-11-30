// The reaction engine for the browser: camera frames in, reactions out.
//
//   const engine = await createReactionEngine({ gaze: { env: { screenW: screen.width, screenH: screen.height } } });
//   engine.onReaction((ev) => show(ev.emoji)); // once per reaction
//   // per camera frame:
//   await engine.processFrame(videoElement);
//
// Looking at the screen is judged automatically (face/gaze.js). While a short text is
// shown at the start, let the gaze model find the person's own offset:
//   engine.gaze.beginFixation([xCm, yCm]); ...frames... engine.gaze.finishFixation();
import { createVisionTasks } from './vision.js';
import ReactionRecognizer from './recognizer.js';

// fps: frames analysed per second at most (more are skipped). 15 recognises the same
// reactions as 30 at half the work; below that, fast waves and quick poses suffer.
export async function createReactionEngine({ assets, delegate, fps = 15, ...recognizerOptions } = {}) {
  const vision = await createVisionTasks({ assets, delegate });
  const recognizer = new ReactionRecognizer(recognizerOptions);
  const listeners = new Set();
  let last = null; // the last analysed frame's result

  return {
    recognizer,
    vision,
    gaze: recognizer.gaze,
    get delegate() {
      return vision.delegate;
    },

    onReaction(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    // call once per new video frame; -> { events, state, analysis, frame, skipped }.
    // Frames closer together than 1/fps are skipped (skipped: true, the last state).
    async processFrame(source, timestamp = performance.now()) {
      if (last && timestamp - last.t < 1000 / fps - 4) return { ...last.res, events: [], skipped: true };
      const frame = vision.detect(source, { timestamp });
      const res = recognizer.update({ hands: frame.handResult, face: frame.faceResult, width: frame.width, height: frame.height, timestamp });
      for (const ev of res.events) for (const fn of listeners) fn(ev);
      last = { t: timestamp, res: { ...res, frame } };
      return { ...res, frame, skipped: false };
    },

    // settings (see ReactionRecognizer)
    setSensitivity: (nameOrValue, value) => recognizer.setSensitivity(nameOrValue, value),
    getSensitivity: (name) => recognizer.getSensitivity(name),
    setEnabled: (name, on) => recognizer.setEnabled(name, on),
    isEnabled: (name) => recognizer.isEnabled(name),

    reset: () => {
      last = null;
      recognizer.reset();
    },
    close: () => vision.close(),
  };
}

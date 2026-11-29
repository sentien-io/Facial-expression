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

export async function createReactionEngine({ assets, delegate, ...recognizerOptions } = {}) {
  const vision = await createVisionTasks({ assets, delegate });
  const recognizer = new ReactionRecognizer(recognizerOptions);
  const listeners = new Set();

  return {
    recognizer,
    vision,
    gaze: recognizer.gaze,
    delegate: vision.delegate,

    onReaction(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    // run once per new video frame; -> { events, state, analysis, frame }
    async processFrame(source, timestamp = performance.now()) {
      const frame = vision.detect(source, { timestamp });
      const res = recognizer.update({ hands: frame.handResult, face: frame.faceResult, width: frame.width, height: frame.height, timestamp });
      for (const ev of res.events) for (const fn of listeners) fn(ev);
      return { ...res, frame };
    },

    // settings (see ReactionRecognizer)
    setSensitivity: (nameOrValue, value) => recognizer.setSensitivity(nameOrValue, value),
    getSensitivity: (name) => recognizer.getSensitivity(name),
    setEnabled: (name, on) => recognizer.setEnabled(name, on),
    isEnabled: (name) => recognizer.isEnabled(name),

    reset: () => recognizer.reset(),
    close: () => vision.close(),
  };
}

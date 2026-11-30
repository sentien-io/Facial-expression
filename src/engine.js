// The reaction engine for the browser: camera frames in, reactions out.
//
//   const engine = await createReactionEngine();
//   engine.onReaction((ev) => show(ev.emoji)); // once per reaction
//   // per camera frame:
//   await engine.processFrame(videoElement);
//
// Looking at the app is judged automatically (face/gaze.js): in a browser the engine
// reads where the window is on the screen and follows it as it moves or resizes
// (gazeArea: an element to use instead of the whole window). While something is
// shown for the person to look at, let the gaze model find their own offset:
//   engine.gaze.beginFixation(engine.gaze.pointCm([screenX, screenY])); ...frames...
//   engine.gaze.finishFixation();
import { createVisionTasks } from './vision.js';
import { readBrowserEnv } from './face/gaze.js';
import ReactionRecognizer from './recognizer.js';

// fps: frames analysed per second at most (more are skipped). 15 recognises the same
// reactions as 30 at half the work; below that, fast waves and quick poses suffer.
export async function createReactionEngine({ assets, delegate, fps = 15, trackWindow = true, gazeArea = null, ...recognizerOptions } = {}) {
  const vision = await createVisionTasks({ assets, delegate });
  const recognizer = new ReactionRecognizer(recognizerOptions);
  const listeners = new Set();
  let last = null; // the last analysed frame's result
  let envT = -Infinity;

  // where the app is on the screen (browsers have no "window moved" event: checked
  // twice a second)
  const refreshEnv = (t, now = false) => {
    if (!trackWindow || recognizer.gaze.options.mode !== 'screen' || (!now && t - envT < 500)) return;
    envT = t;
    const env = readBrowserEnv(globalThis.window, gazeArea);
    if (env) recognizer.gaze.setEnvironment(env);
  };
  refreshEnv(-Infinity, true);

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
      refreshEnv(timestamp);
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
    setHistoryMs: (ms) => recognizer.setHistoryMs(ms),
    getHistoryMs: () => recognizer.getHistoryMs(),

    reset: () => {
      last = null;
      recognizer.reset();
    },
    close: () => vision.close(),
  };
}

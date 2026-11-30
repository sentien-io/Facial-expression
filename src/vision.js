// MediaPipe hand and face trackers in the browser, sharing one runtime.
//
// Assets: the MediaPipe Tasks Vision runtime (npm @mediapipe/tasks-vision, pinned in
// package.json) and two model files (models/, fetched by `npm install`). By default
// they're loaded from this repository's own copies; pass `assets` to load them from
// somewhere else (see CDN_ASSETS).
export const MEDIAPIPE_VERSION = '0.10.14';

const here = (path) => new URL(path, import.meta.url).href;
export const LOCAL_ASSETS = Object.freeze({
  runtime: here('../node_modules/@mediapipe/tasks-vision/'),
  handModel: here('../models/hand_landmarker.task'),
  faceModel: here('../models/face_landmarker.task'),
});
export const CDN_ASSETS = Object.freeze({
  runtime: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/`,
  handModel: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  faceModel: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
});

async function createTask(Task, fileset, modelAssetPath, delegate, options) {
  const make = (d) => Task.createFromOptions(fileset, { baseOptions: { modelAssetPath, delegate: d }, runningMode: 'VIDEO', ...options });
  if (delegate === 'GPU') {
    try {
      return { task: await make('GPU'), delegate: 'GPU' };
    } catch {
      // no WebGL2 / GPU: fall back to the CPU
    }
  }
  return { task: await make('CPU'), delegate: 'CPU' };
}

const HAND_OPTIONS = { minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5 };
const FACE_OPTIONS = {
  outputFaceBlendshapes: true,
  outputFacialTransformationMatrixes: true,
  minFaceDetectionConfidence: 0.6,
  minFacePresenceConfidence: 0.6,
  minTrackingConfidence: 0.5,
};

// -> { detect(source, {timestamp}) -> {handResult, faceResult, width, height, ms}, delegate, close() }
// A tracker that currently sees nothing re-scans only every `idleStride` frames.
//
// delegate (where MediaPipe runs):
//   'auto' (default): the CPU, moving to the GPU only if the CPU can't keep up
//                     (frames taking longer than `maxCpuMs` on average). The CPU needs
//                     about 130 MB less memory and gives the same numbers on every
//                     machine; the GPU's depend on the graphics driver.
//   'CPU', 'GPU', or one for each tracker: { hands: 'CPU', face: 'GPU' }.
export async function createVisionTasks({ assets = LOCAL_ASSETS, delegate = 'auto', numHands = 2, numFaces = 3, idleStride = 3, maxCpuMs = 60 } = {}) {
  const auto = delegate === 'auto';
  const start = auto ? 'CPU' : delegate;
  const use = typeof start === 'string' ? { hands: start, face: start } : { hands: 'GPU', face: 'GPU', ...start };
  const runtime = assets.runtime.endsWith('/') ? assets.runtime : `${assets.runtime}/`;
  const { HandLandmarker, FaceLandmarker, FilesetResolver } = await import(/* @vite-ignore */ `${runtime}vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${runtime}wasm`);
  const make = (d) =>
    Promise.all([
      createTask(HandLandmarker, fileset, assets.handModel, d.hands, { numHands, ...HAND_OPTIONS }),
      // several faces, so the prominent live one can be picked (posters ignored)
      createTask(FaceLandmarker, fileset, assets.faceModel, d.face, { numFaces, ...FACE_OPTIONS }),
    ]);
  let [hand, face] = await make(use);

  let lastTs = 0;
  let frameNo = 0;
  let avgMs = null; // recent time per analysed frame
  let moving = false;
  const cache = { hand: null, face: null };
  const found = (res, key) => (res?.[key]?.length ?? 0) > 0;

  // the CPU is too slow here: build GPU trackers in the background, then swap
  async function moveToGpu() {
    moving = true;
    try {
      const [h, f] = await make({ hands: 'GPU', face: 'GPU' });
      if (h.delegate !== 'GPU' && f.delegate !== 'GPU') return; // no GPU to use after all
      const old = [hand, face];
      [hand, face] = [h, f];
      cache.hand = cache.face = null;
      for (const t of old) t.task.close();
    } catch {
      // stay on the CPU
    }
  }

  return {
    get delegate() {
      return { hands: hand.delegate, face: face.delegate };
    },
    // one video frame (a <video>, <canvas> or image); timestamps must increase
    detect(source, { timestamp = performance.now() } = {}) {
      const width = source.videoWidth || source.naturalWidth || source.width;
      const height = source.videoHeight || source.naturalHeight || source.height;
      const t0 = performance.now();
      const ts = Math.max(timestamp, lastTs + 1);
      lastTs = ts;
      frameNo += 1;
      if (!cache.hand || found(cache.hand, 'landmarks') || frameNo % idleStride === 0) cache.hand = hand.task.detectForVideo(source, ts);
      if (!cache.face || found(cache.face, 'faceLandmarks') || frameNo % idleStride === 0) cache.face = face.task.detectForVideo(source, ts);
      const ms = performance.now() - t0;
      // (the first frames are slow while everything warms up: not counted)
      if (frameNo > 15) avgMs = avgMs === null ? ms : 0.95 * avgMs + 0.05 * ms;
      if (auto && !moving && frameNo > 45 && avgMs > maxCpuMs) moveToGpu();
      return { handResult: cache.hand, faceResult: cache.face, width, height, ms };
    },
    close() {
      hand.task.close();
      face.task.close();
    },
  };
}

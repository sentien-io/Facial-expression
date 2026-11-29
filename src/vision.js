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

// -> { detect(source, {timestamp}) -> {handResult, faceResult, width, height, ms}, close() }
// A tracker that currently sees nothing re-scans only every `idleStride` frames.
export async function createVisionTasks({ assets = LOCAL_ASSETS, delegate = 'GPU', numHands = 2, numFaces = 3, idleStride = 3 } = {}) {
  const runtime = assets.runtime.endsWith('/') ? assets.runtime : `${assets.runtime}/`;
  const { HandLandmarker, FaceLandmarker, FilesetResolver } = await import(/* @vite-ignore */ `${runtime}vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${runtime}wasm`);
  const [hand, face] = await Promise.all([
    createTask(HandLandmarker, fileset, assets.handModel, delegate, {
      numHands,
      minHandDetectionConfidence: 0.6,
      minHandPresenceConfidence: 0.6,
      minTrackingConfidence: 0.5,
    }),
    createTask(FaceLandmarker, fileset, assets.faceModel, delegate, {
      numFaces, // several, so the prominent live one can be picked (posters ignored)
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      minFaceDetectionConfidence: 0.6,
      minFacePresenceConfidence: 0.6,
      minTrackingConfidence: 0.5,
    }),
  ]);

  let lastTs = 0;
  let frameNo = 0;
  const cache = { hand: null, face: null };
  const found = (res, key) => (res?.[key]?.length ?? 0) > 0;

  return {
    delegate: { hands: hand.delegate, face: face.delegate },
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
      return { handResult: cache.hand, faceResult: cache.face, width, height, ms: performance.now() - t0 };
    },
    close() {
      hand.task.close();
      face.task.close();
    },
  };
}

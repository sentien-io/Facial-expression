// Browser engine: one MediaPipe runtime shared by the hand and face trackers.
// MediaPipe Tasks and its models are Apache-2.0 and loaded from public CDNs
// (override the URLs to self-host).
import EmojiRecognizer from './EmojiRecognizer.js';

export const MEDIAPIPE_VERSION = '0.10.14';
export const MEDIAPIPE_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;
export const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
export const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

async function createTask(Task, fileset, modelAssetPath, delegate, options) {
  const make = (d) =>
    Task.createFromOptions(fileset, { baseOptions: { modelAssetPath, delegate: d }, runningMode: 'VIDEO', ...options });
  if (delegate === 'GPU') {
    try {
      return { task: await make('GPU'), delegate: 'GPU' };
    } catch {
      /* no WebGL2 / GPU: fall back to CPU */
    }
  }
  return { task: await make('CPU'), delegate: 'CPU' };
}

// Hand + face trackers only (no interpretation).
//   detect(source, {timestamp, still, hands, face}) -> {handResult, faceResult, width, height, ms}
// Video-mode savings: the face can be refreshed every `faceStride` frames, and a
// tracker that currently sees nothing re-scans only every `idleStride` frames.
export async function createVisionTasks({
  base = MEDIAPIPE_BASE,
  handModel = HAND_MODEL_URL,
  faceModel = FACE_MODEL_URL,
  delegate = 'GPU',
  numHands = 2,
  numFaces = 1,
  faceStride = 2,
  idleStride = 3,
} = {}) {
  const { HandLandmarker, FaceLandmarker, FilesetResolver } = await import(`${base}/vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${base}/wasm`);

  const [hand, face] = await Promise.all([
    createTask(HandLandmarker, fileset, handModel, delegate, {
      numHands,
      minHandDetectionConfidence: 0.6,
      minHandPresenceConfidence: 0.6,
      minTrackingConfidence: 0.5,
    }),
    createTask(FaceLandmarker, fileset, faceModel, delegate, {
      numFaces,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
      minFaceDetectionConfidence: 0.6,
      minFacePresenceConfidence: 0.6,
      minTrackingConfidence: 0.5,
    }),
  ]);

  let mode = 'VIDEO';
  let lastTs = 0;
  let frameNo = 0;
  const cache = { hand: null, face: null };
  const found = (r, key) => (r?.[key]?.length ?? 0) > 0;

  async function setRunningMode(next) {
    if (next === mode) return;
    await Promise.all([hand.task.setOptions({ runningMode: next }), face.task.setOptions({ runningMode: next })]);
    mode = next;
    cache.hand = cache.face = null;
  }

  async function detect(source, { timestamp = performance.now(), still = false, hands = true, face: useFace = true } = {}) {
    await setRunningMode(still ? 'IMAGE' : 'VIDEO');
    const width = source.videoWidth || source.naturalWidth || source.width;
    const height = source.videoHeight || source.naturalHeight || source.height;
    const t0 = performance.now();
    let handResult = null;
    let faceResult = null;
    if (still) {
      if (hands) handResult = hand.task.detect(source);
      if (useFace) faceResult = face.task.detect(source);
    } else {
      const ts = Math.max(timestamp, lastTs + 1); // VIDEO mode needs strictly increasing timestamps
      lastTs = ts;
      frameNo += 1;
      if (hands) {
        const idle = cache.hand && !found(cache.hand, 'landmarks');
        if (!cache.hand || !idle || frameNo % idleStride === 0) cache.hand = hand.task.detectForVideo(source, ts);
        handResult = cache.hand;
      } else cache.hand = null;
      if (useFace) {
        const stride = cache.face && found(cache.face, 'faceLandmarks') ? faceStride : idleStride;
        if (!cache.face || frameNo % stride === 0) cache.face = face.task.detectForVideo(source, ts);
        faceResult = cache.face;
      } else cache.face = null;
    }
    return { handResult, faceResult, width, height, ms: performance.now() - t0 };
  }

  return {
    delegate: { hands: hand.delegate, face: face.delegate },
    get mode() {
      return mode;
    },
    setRunningMode,
    detect,
    close() {
      hand.task.close();
      face.task.close();
    },
  };
}

// Static emoji engine: vision trackers + EmojiRecognizer (per-pose emojis).
export async function createEmojiEngine({ recognizer: recognizerOptions = {}, ...visionOptions } = {}) {
  const vision = await createVisionTasks(visionOptions);
  const recognizer = new EmojiRecognizer(recognizerOptions);
  let lastMode = 'VIDEO';

  async function run(source, timestamp, still) {
    const o = recognizer.options;
    const frame = await vision.detect(source, { timestamp, still, hands: o.hands.enabled, face: o.face.enabled });
    if (vision.mode !== lastMode) {
      lastMode = vision.mode;
      recognizer.reset();
    }
    const output = recognizer.update({
      hands: frame.handResult,
      face: frame.faceResult,
      width: frame.width,
      height: frame.height,
      timestamp,
      still,
    });
    return { ...frame, output };
  }

  return {
    recognizer,
    vision,
    delegate: vision.delegate,
    get mode() {
      return vision.mode;
    },
    detectVideo: (video, timestamp = performance.now()) => run(video, timestamp, false),
    detectImage: (image) => run(image, performance.now(), true),
    close: () => vision.close(),
  };
}

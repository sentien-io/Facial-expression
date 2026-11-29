import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EmojiRecognizer, Stabilizer, facepose } from '../emoji/index.js';

const {
  FaceExpressionClassifier,
  ExpressionDescription,
  computeFeatures,
  headPose,
  applyBaseline,
  medianBaseline,
  BLENDSHAPES,
} = facepose;

// ---------------------------------------------------------------------------
// synthetic MediaPipe-like inputs
// ---------------------------------------------------------------------------
function chain(start, dirDeg, bendDeg, lengths) {
  const pts = [start];
  let angle = dirDeg;
  let [x, y] = start;
  for (const len of lengths) {
    const r = (angle * Math.PI) / 180;
    x += Math.sin(r) * len;
    y -= Math.cos(r) * len;
    pts.push([x, y, 0]);
    angle += bendDeg;
  }
  return pts;
}

// upright right-ish hand in abstract units (wrist at 0,0; y grows downwards)
function handPoints(over = {}) {
  const spec = {
    thumb: { base: [-0.35, -0.25], dir: -45, bend: 0 },
    index: { base: [-0.3, -1.0], dir: 0, bend: 0 },
    middle: { base: [0, -1.05], dir: 0, bend: 0 },
    ring: { base: [0.3, -1.0], dir: 0, bend: 0 },
    pinky: { base: [0.55, -0.85], dir: 0, bend: 0 },
  };
  for (const [k, v] of Object.entries(over)) spec[k] = { ...spec[k], ...v };
  const lm = new Array(21);
  lm[0] = [0, 0, 0];
  chain([...spec.thumb.base, 0], spec.thumb.dir, spec.thumb.bend, [0.35, 0.3, 0.25]).forEach((p, i) => (lm[1 + i] = p));
  ['index', 'middle', 'ring', 'pinky'].forEach((n, fi) => {
    const f = spec[n];
    chain([...f.base, 0], f.dir, f.bend, [0.4, 0.25, 0.2]).forEach((p, i) => (lm[5 + fi * 4 + i] = p));
  });
  return lm;
}

const VICTORY = { index: { dir: -12 }, middle: { dir: 12 }, ring: { bend: 110 }, pinky: { bend: 110 }, thumb: { dir: 20, bend: 70 } };
const POINTING = { middle: { bend: 110 }, ring: { bend: 110 }, pinky: { bend: 110 }, thumb: { dir: 20, bend: 70 } };

// place abstract hand points into a HandLandmarkerResult (wrist at `at`, normalized)
function handResult(points, { at = [0.5, 0.85], scale = 0.15, side = 'Left', score = 0.95 } = {}) {
  const img = points.map(([x, y, z]) => ({ x: at[0] + x * scale, y: at[1] + y * scale, z: z * scale }));
  const world = points.map(([x, y, z]) => ({ x: x * 0.04, y: y * 0.04, z: z * 0.04 }));
  return { landmarks: [img], worldLandmarks: [world], handedness: [[{ categoryName: side, score }]] };
}

function moveTipTo(points, tipIndex, target, scale = 0.15, at = [0.5, 0.85]) {
  // returns the `at` that puts landmark tipIndex at target (normalized)
  return [target[0] - points[tipIndex][0] * scale, target[1] - points[tipIndex][1] * scale];
}

function faceResult(scores = {}, { box = [0.35, 0.15, 0.65, 0.55], matrix = null } = {}) {
  const [x0, y0, x1, y1] = box;
  const lm = Array.from({ length: 478 }, (_, i) => ({
    x: x0 + ((i % 22) / 21) * (x1 - x0),
    y: y0 + (Math.floor(i / 22) / 21) * (y1 - y0),
    z: 0,
  }));
  const cx = (x0 + x1) / 2;
  lm[13] = { x: cx, y: y0 + 0.75 * (y1 - y0), z: 0 };
  lm[14] = { x: cx, y: y0 + 0.77 * (y1 - y0), z: 0 };
  lm[234] = { x: x0, y: (y0 + y1) / 2, z: 0 };
  lm[454] = { x: x1, y: (y0 + y1) / 2, z: 0 };
  const categories = BLENDSHAPES.map((categoryName) => ({ categoryName, score: scores[categoryName] ?? 0.02 }));
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -40, 1];
  return {
    faceLandmarks: [lm],
    faceBlendshapes: [{ categories }],
    facialTransformationMatrixes: [{ rows: 4, columns: 4, data: matrix ?? identity }],
  };
}

const SMILE = { mouthSmileLeft: 0.8, mouthSmileRight: 0.75 };
const W = 640;
const H = 480;

// run a sequence of identical frames, 33 ms apart; returns emojis per frame
function runFrames(r, frame, n, t0 = 0) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(r.update({ ...frame, width: W, height: H, timestamp: t0 + i * 33 }));
  return out;
}
const emojisOf = (o) => o.emojis.map((e) => e.emoji).join('');

// ---------------------------------------------------------------------------
// facepose
// ---------------------------------------------------------------------------
const classify = (scores, pose = null, calibrated = false) => {
  const c = new FaceExpressionClassifier();
  const map = { ...Object.fromEntries(BLENDSHAPES.map((b) => [b, 0.02])), ...scores };
  return c.classify(computeFeatures(map, pose), { calibrated });
};
const BIG_SMILE = { mouthSmileLeft: 0.92, mouthSmileRight: 0.9 };

test('neutral face gives no expression', () => {
  assert.equal(classify({}).candidate, null);
});

test('clear expressions are recognised', () => {
  assert.equal(classify(SMILE).candidate?.emoji, '😊');
  assert.equal(classify({ ...BIG_SMILE, jawOpen: 0.5 }).candidate?.emoji, '😃');
  assert.equal(classify({ jawOpen: 0.6 }).candidate?.emoji, '😮');
  assert.equal(classify({ jawOpen: 0.6, browInnerUp: 0.6 }).candidate?.emoji, '😲');
  assert.equal(classify({ eyeBlinkLeft: 0.8, eyeBlinkRight: 0.1 }).candidate?.emoji, '😉');
  assert.equal(classify({ mouthPucker: 0.8, eyeBlinkLeft: 0.8, eyeBlinkRight: 0.1 }).candidate?.emoji, '😘');
  assert.equal(classify({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }).candidate?.emoji, '😑');
});

test('brow- and frown-based expressions only work after calibration', () => {
  const brows = { browDownLeft: 0.6, browDownRight: 0.6 };
  assert.equal(classify(brows).candidate, null);
  assert.equal(classify(brows, null, true).candidate?.emoji, '😠');
});

test('lookalikes found in real faces give nothing (values from FER2013 photos)', () => {
  // "ooh" mouth / pout: pucker alone is not a kiss
  assert.equal(classify({ mouthPucker: 0.99, browInnerUp: 0.16, eyeWideLeft: 0.46, eyeWideRight: 0.46 }).candidate, null);
  // fearful grimace: strong-ish smile, mouth open, lower lip pulled down
  const scream = { mouthSmileLeft: 0.77, mouthSmileRight: 0.77, jawOpen: 0.6, mouthLowerDownLeft: 0.79, mouthLowerDownRight: 0.79 };
  assert.equal(classify(scream).candidate, null);
  // angry shout: big smile score but lowered brows and lower lip pulled down
  const shout = { mouthSmileLeft: 0.89, mouthSmileRight: 0.89, jawOpen: 0.22, browDownLeft: 0.38, browDownRight: 0.38, mouthLowerDownLeft: 0.63, mouthLowerDownRight: 0.63 };
  assert.equal(classify(shout).candidate, null);
  // open mouth with a frown (fear) is not 😮
  assert.equal(classify({ jawOpen: 0.63, mouthFrownLeft: 0.23, mouthFrownRight: 0.23 }).candidate, null);
});

test('dead zones between neighbouring expressions give nothing', () => {
  // smile with the mouth half open: between 😊 (<=0.12) and 😃 (>=0.22)
  assert.equal(classify({ ...SMILE, jawOpen: 0.17 }).candidate, null);
  // open mouth with brows half raised: between 😮 (<=0.3) and 😲 (>=0.45)
  assert.equal(classify({ jawOpen: 0.6, browInnerUp: 0.38 }).candidate, null);
  // a blink in progress (both eyes half closed) is not a wink
  assert.equal(classify({ eyeBlinkLeft: 0.55, eyeBlinkRight: 0.45 }).candidate, null);
});

test('head pose gates pose-sensitive expressions', () => {
  // wink with the head turned is rejected (one eye just looks smaller)
  assert.equal(classify({ eyeBlinkLeft: 0.8, eyeBlinkRight: 0.1 }, { yaw: 20, pitch: 0, roll: 0 }).candidate, null);
  // closed eyes while looking down is rejected
  assert.equal(classify({ eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 }, { yaw: 0, pitch: 20, roll: 0 }).candidate, null);
});

test('two matching expressions without an override are ambiguous', () => {
  const a = new ExpressionDescription('a', '🅰️').atLeast('smile', 0.5);
  const b = new ExpressionDescription('b', '🅱️').atLeast('smile', 0.5);
  const c = new FaceExpressionClassifier([a, b]);
  const res = c.classify({ smile: 0.9 });
  assert.equal(res.candidate, null);
  assert.equal(res.ambiguous, true);
});

test('headPose reads roll and yaw from the transformation matrix', () => {
  const rot = (axis, deg) => {
    const c = Math.cos((deg * Math.PI) / 180);
    const s = Math.sin((deg * Math.PI) / 180);
    // column-major 4x4
    if (axis === 'z') return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    if (axis === 'y') return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
    return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  };
  const z = headPose(rot('z', 20));
  assert.ok(Math.abs(z.roll - 20) < 1e-6 && Math.abs(z.yaw) < 1e-6 && Math.abs(z.pitch) < 1e-6);
  assert.ok(Math.abs(Math.abs(headPose(rot('y', 30)).yaw) - 30) < 1e-6);
  assert.ok(Math.abs(Math.abs(headPose(rot('x', 15)).pitch) - 15) < 1e-6);
});

test('neutral calibration removes a resting smile', () => {
  const resting = { mouthSmileLeft: 0.5, mouthSmileRight: 0.5 };
  const baseline = medianBaseline([resting, resting, { mouthSmileLeft: 0.45, mouthSmileRight: 0.55 }]);
  const adjusted = applyBaseline({ mouthSmileLeft: 0.6, mouthSmileRight: 0.6 }, baseline);
  assert.ok(adjusted.mouthSmileLeft < 0.25);
  assert.equal(new FaceExpressionClassifier().classify(computeFeatures(adjusted)).candidate, null);
});

// ---------------------------------------------------------------------------
// Stabilizer
// ---------------------------------------------------------------------------
test('stabilizer needs the hold time and minimum frames, then releases', () => {
  const s = new Stabilizer({ releaseMs: 100, minFrames: 3 });
  const item = { name: 'x', holdMs: 200 };
  const no = () => false;
  assert.equal(s.update('k', item, no, 0), null);
  assert.equal(s.update('k', item, no, 100), null);
  assert.equal(s.update('k', item, no, 199), null);
  assert.equal(s.update('k', item, no, 210)?.name, 'x');
  // brief dropout inside releaseMs keeps it
  assert.equal(s.update('k', null, no, 260)?.name, 'x');
  // longer dropout releases it
  assert.equal(s.update('k', null, no, 400), null);
});

test('stabilizer: a different winner ends the current emoji immediately', () => {
  const s = new Stabilizer({ minFrames: 1 });
  const a = { name: 'a', holdMs: 0 };
  const b = { name: 'b', holdMs: 300 };
  s.update('k', a, () => true, 0);
  assert.equal(s.update('k', a, () => true, 10)?.name, 'a');
  assert.equal(s.update('k', b, () => true, 20), null); // not a until b has held
});

test('stabilizer: an interrupted candidate restarts its hold', () => {
  const s = new Stabilizer({ minFrames: 1 });
  const a = { name: 'a', holdMs: 100 };
  s.update('k', a, () => false, 0);
  s.update('k', null, () => false, 50);
  assert.equal(s.update('k', a, () => false, 120), null);
  assert.equal(s.update('k', a, () => false, 230)?.name, 'a');
});

// ---------------------------------------------------------------------------
// EmojiRecognizer: end to end on synthetic frames
// ---------------------------------------------------------------------------
test('a held hand gesture appears only after its hold time', () => {
  const r = new EmojiRecognizer({ mirror: false });
  const frames = runFrames(r, { hands: handResult(handPoints(VICTORY)) }, 12);
  assert.equal(emojisOf(frames[0]), '');
  assert.equal(emojisOf(frames[5]), ''); // 165 ms
  assert.equal(emojisOf(frames[11]), '✌️'); // 363 ms
  assert.equal(frames[11].hands[0].track, 'hand:Right');
});

test('a still image is decided in one frame', () => {
  const r = new EmojiRecognizer({ mirror: false });
  const o = r.update({ hands: handResult(handPoints(POINTING)), width: W, height: H, still: true });
  assert.equal(emojisOf(o), '☝️');
});

test('a hand partly out of frame never produces an emoji', () => {
  const r = new EmojiRecognizer({ mirror: false });
  const frames = runFrames(r, { hands: handResult(handPoints(VICTORY), { at: [0.5, 1.05] }) }, 20);
  assert.equal(frames.map(emojisOf).join(''), '');
  assert.equal(frames.at(-1).hands[0].gate, 'Hand partly out of frame');
});

test('a tiny or low-confidence hand never produces an emoji', () => {
  const tiny = new EmojiRecognizer({ mirror: false });
  assert.equal(runFrames(tiny, { hands: handResult(handPoints(VICTORY), { scale: 0.01 }) }, 20).map(emojisOf).join(''), '');
  const unsure = new EmojiRecognizer({ mirror: false });
  assert.equal(runFrames(unsure, { hands: handResult(handPoints(VICTORY), { score: 0.5 }) }, 20).map(emojisOf).join(''), '');
});

test('a finger on the edge between two curl states blocks the gesture', () => {
  const r = new EmojiRecognizer({ mirror: false });
  // find a ring-finger bend that puts its curl angle just above the half-curl limit (60°)
  let bend = 110;
  for (let b = 60; b <= 130; b += 0.5) {
    const est = r.estimator.estimate(handPoints({ ...POINTING, ring: { bend: b } }));
    if (est.curlAngles[3] > 60.5 && est.curlAngles[3] < 63) { bend = b; break; }
  }
  // pointing_up accepts Half and Full curl for the ring finger: borderline there is fine
  const ok = r.update({ hands: handResult(handPoints({ ...POINTING, ring: { bend } })), width: W, height: H, still: true });
  assert.equal(emojisOf(ok), '☝️');

  // index must be NoCurl; put it just above the no-curl limit (130°): borderline -> rejected
  let ib = null;
  for (let b = 0; b <= 60; b += 0.25) {
    const est = r.estimator.estimate(handPoints({ ...POINTING, index: { bend: b } }));
    if (est.curlAngles[1] > 130.5 && est.curlAngles[1] < 134) { ib = b; break; }
  }
  assert.ok(ib !== null, 'found a borderline index bend');
  const o = r.update({ hands: handResult(handPoints({ ...POINTING, index: { bend: ib } })), width: W, height: H, still: true });
  assert.equal(emojisOf(o), '');
  assert.equal(o.hands[0].reason, 'Index is between two curl states');
});

test('a face expression shows after its hold; neutral face shows nothing', () => {
  const r = new EmojiRecognizer();
  assert.equal(runFrames(r, { face: faceResult() }, 30).map(emojisOf).join(''), '');
  const frames = runFrames(new EmojiRecognizer(), { face: faceResult(SMILE) }, 20);
  assert.equal(emojisOf(frames[3]), '');
  assert.equal(emojisOf(frames[19]), '😊');
});

test('turned head blocks face expressions', () => {
  const c = Math.cos(Math.PI / 6);
  const s = Math.sin(Math.PI / 6);
  const yaw30 = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, -40, 1];
  const o = runFrames(new EmojiRecognizer(), { face: faceResult(SMILE, { matrix: yaw30 }) }, 20).at(-1);
  assert.equal(emojisOf(o), '');
  assert.equal(o.face.gate, 'Head turned sideways');
});

test('a hand covering the face suppresses face expressions', () => {
  const pts = handPoints(VICTORY);
  const at = moveTipTo(pts, 12, [0.5, 0.35]); // middle fingertip over the face
  const o = runFrames(new EmojiRecognizer({ mirror: false }), { face: faceResult(SMILE), hands: handResult(pts, { at }) }, 20).at(-1);
  assert.equal(o.face.gate, 'Hand in front of face');
  assert.ok(!o.emojis.some((e) => e.source === 'face'));
});

test('index finger on the lips is 🤫, never ☝️', () => {
  const pts = handPoints(POINTING);
  const face = faceResult();
  const mouth = face.faceLandmarks[0][13];
  const at = moveTipTo(pts, 8, [mouth.x, mouth.y]);
  const frames = runFrames(new EmojiRecognizer({ mirror: false }), { face, hands: handResult(pts, { at }) }, 20);
  assert.ok(!frames.some((f) => f.emojis.some((e) => e.emoji === '☝️')));
  assert.equal(emojisOf(frames.at(-1)), '🤫');
  assert.equal(frames.at(-1).emojis[0].source, 'combo');

  // same pose far from the mouth is a plain ☝️
  const far = runFrames(new EmojiRecognizer({ mirror: false }), { face, hands: handResult(pts, { at: [0.85, 0.95] }) }, 20).at(-1);
  assert.equal(emojisOf(far), '☝️');
});

test('switching an emoji off hides it without letting a near-tie through', () => {
  const r = new EmojiRecognizer({ mirror: false });
  r.disabled.add('victory');
  const o = r.update({ hands: handResult(handPoints(VICTORY)), width: W, height: H, still: true });
  assert.equal(emojisOf(o), '');
  assert.match(o.hands[0].reason, /switched off/);
});

test('face and two hands combine into one ordered result', () => {
  const r = new EmojiRecognizer({ mirror: false });
  const left = handResult(handPoints(VICTORY), { at: [0.2, 0.95], side: 'Right' });
  const right = handResult(handPoints(POINTING), { at: [0.8, 0.95], side: 'Left' });
  const hands = {
    landmarks: [...left.landmarks, ...right.landmarks],
    worldLandmarks: [...left.worldLandmarks, ...right.worldLandmarks],
    handedness: [...left.handedness, ...right.handedness],
  };
  const o = runFrames(r, { face: faceResult(SMILE), hands }, 20).at(-1);
  assert.equal(emojisOf(o), '😊✌️☝️');
});

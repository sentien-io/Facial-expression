import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GestureEstimator,
  GestureDescription,
  FingerPoseEstimator,
  Finger,
  FingerCurl,
  FingerDirection,
  Gestures,
} from '../fingerpose/index.js';

// ---------------------------------------------------------------------------
// Synthetic hand builder. Image coordinates: x to the right, y downwards.
// Angles in degrees: 0 = pointing up, 90 = pointing right (+x), -90 = left.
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

// spec: { thumb: {base, dir, bend}, index: {...}, middle, ring, pinky }
function buildHand(spec) {
  const lm = new Array(21);
  lm[0] = [0, 0, 0];
  const thumb = chain([...spec.thumb.base, 0], spec.thumb.dir, spec.thumb.bend ?? 0, [0.35, 0.3, 0.25]);
  thumb.forEach((p, i) => (lm[1 + i] = p));
  ['index', 'middle', 'ring', 'pinky'].forEach((name, fi) => {
    const f = spec[name];
    const pts = chain([...f.base, 0], f.dir, f.bend ?? 0, [0.4, 0.25, 0.2]);
    pts.forEach((p, i) => (lm[5 + fi * 4 + i] = p));
  });
  return lm;
}

const UPRIGHT_BASES = {
  index: [-0.3, -1.0],
  middle: [0, -1.05],
  ring: [0.3, -1.0],
  pinky: [0.55, -0.85],
};

function upright(overrides) {
  const spec = {
    thumb: { base: [-0.35, -0.25], dir: -45, bend: 0 },
    index: { base: UPRIGHT_BASES.index, dir: 0, bend: 0 },
    middle: { base: UPRIGHT_BASES.middle, dir: 0, bend: 0 },
    ring: { base: UPRIGHT_BASES.ring, dir: 0, bend: 0 },
    pinky: { base: UPRIGHT_BASES.pinky, dir: 0, bend: 0 },
  };
  for (const [k, v] of Object.entries(overrides)) spec[k] = { ...spec[k], ...v };
  return buildHand(spec);
}

const allGestures = Object.values(Gestures);
const estimator = new GestureEstimator(allGestures);
const top = (lm) => estimator.estimate(lm, 0).gestures[0];

// ---------------------------------------------------------------------------

test('straight fingers are NoCurl, folded fingers are FullCurl', () => {
  const fpe = new FingerPoseEstimator();
  const open = fpe.estimate(upright({}));
  assert.deepEqual(open.curls.slice(1), [0, 0, 0, 0].map(() => FingerCurl.NoCurl));

  const fist = fpe.estimate(
    upright({ index: { bend: 110 }, middle: { bend: 110 }, ring: { bend: 110 }, pinky: { bend: 110 } }),
  );
  assert.deepEqual(fist.curls.slice(1), [1, 1, 1, 1].map(() => FingerCurl.FullCurl));
});

// rotate every landmark around the wrist (clockwise on screen for positive degrees)
function rotate(lm, deg) {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return lm.map(([x, y, z]) => [x * c - y * s, x * s + y * c, z]);
}

test('a perfectly straight finger is NoCurl (upstream % 180 wrap is fixed)', () => {
  const fpe = new FingerPoseEstimator();
  const angle = fpe.getCurlAngle([0, 0, 0], [0, -1, 0], [0, -2, 0]);
  assert.ok(Math.abs(angle - 180) < 1e-9, `angle ${angle}`);
  assert.equal(fpe.curlFromAngle(angle), FingerCurl.NoCurl);
});

test('direction of the middle finger follows hand rotation', () => {
  const fpe = new FingerPoseEstimator();
  const dir = (deg) => fpe.estimate(rotate(upright({}), deg)).directions[Finger.Middle];
  assert.equal(dir(0), FingerDirection.VerticalUp);
  assert.equal(dir(180), FingerDirection.VerticalDown);
  assert.equal(dir(45), FingerDirection.DiagonalUpRight);
  assert.equal(dir(-45), FingerDirection.DiagonalUpLeft);
  assert.equal(dir(90), FingerDirection.HorizontalRight);
  assert.equal(dir(-90), FingerDirection.HorizontalLeft);
  assert.equal(dir(135), FingerDirection.DiagonalDownRight);
  assert.equal(dir(-135), FingerDirection.DiagonalDownLeft);
});

test('accepts {x,y,z} keypoints as well as arrays', () => {
  const lm = upright({});
  const objs = lm.map(([x, y, z]) => ({ x, y, z }));
  assert.deepEqual(estimator.estimate(lm, 0), estimator.estimate(objs, 0));
});

test('victory ✌️', () => {
  const lm = upright({
    index: { dir: -12 },
    middle: { dir: 12 },
    ring: { bend: 110 },
    pinky: { bend: 110 },
    thumb: { dir: -20, bend: 40 },
  });
  const best = top(lm);
  assert.equal(best.name, 'victory');
  assert.ok(best.score >= 9, `score ${best.score}`);
});

test('open palm ✋', () => {
  const best = top(upright({ index: { dir: -10 }, ring: { dir: 8 }, pinky: { dir: 15 } }));
  assert.equal(best.name, 'open_palm');
  assert.ok(best.score >= 9, `score ${best.score}`);
});

test('pointing up ☝️', () => {
  const best = top(
    upright({ middle: { bend: 110 }, ring: { bend: 110 }, pinky: { bend: 110 }, thumb: { bend: 70 } }),
  );
  assert.equal(best.name, 'pointing_up');
});

test('thumbs up 👍 and thumbs down 👎 (sideways fist)', () => {
  const sideways = (thumbDir) =>
    buildHand({
      thumb: { base: [0.25, -0.35], dir: thumbDir, bend: 0 },
      index: { base: [0.9, -0.55], dir: 90, bend: 100 },
      middle: { base: [0.95, -0.25], dir: 90, bend: 100 },
      ring: { base: [0.9, 0.05], dir: 90, bend: 100 },
      pinky: { base: [0.8, 0.3], dir: 90, bend: 100 },
    });

  const up = estimator.estimate(sideways(0), 0);
  assert.equal(up.gestures[0].name, 'thumbs_up', JSON.stringify(up.poseData));
  assert.ok(up.gestures[0].score >= 9);

  const down = estimator.estimate(sideways(180), 0);
  assert.equal(down.gestures[0].name, 'thumbs_down', JSON.stringify(down.poseData));
});

test('minScore filters results and poseData has readable names', () => {
  const res = estimator.estimate(upright({}), 9.5);
  assert.ok(res.gestures.every((g) => g.score >= 9.5));
  assert.deepEqual(res.poseData[0].length, 3);
  assert.equal(res.poseData[1][0], 'Index');
  assert.equal(res.poseData[1][1], 'No Curl');
});

test('GestureDescription round-trips through JSON', () => {
  const g = Gestures.VictoryGesture;
  const copy = GestureDescription.fromJSON(JSON.parse(JSON.stringify(g)));
  const lm = upright({ ring: { bend: 110 }, pinky: { bend: 110 } });
  const fpe = new FingerPoseEstimator();
  const est = fpe.estimate(lm);
  assert.equal(copy.matchAgainst(est.curls, est.directions), g.matchAgainst(est.curls, est.directions));
});

test('getName helpers', () => {
  assert.equal(Finger.getName(Finger.Pinky), 'Pinky');
  assert.equal(FingerCurl.getName(FingerCurl.HalfCurl), 'Half Curl');
  assert.equal(FingerDirection.getName(FingerDirection.DiagonalDownLeft), 'Diagonal Down Left');
  assert.equal(Finger.getName(99), false);
});

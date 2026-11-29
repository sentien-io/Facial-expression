// Round 4: one live person only (posters ignored, the prominent face wins),
// and only while they look at the screen (gaze, with or without calibration).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ActionRecognizer, GazeModel, FaceSelector } from '../actions/index.js';
import { simulate, rng, ou, ramp, thumbHand, placeHand, names, facesResult } from './sim.js';

function calm(seed = 7) {
  const rand = rng(seed);
  const s = ou(rand, { mean: 0.06, sd: 0.015 });
  const p = ou(rand, { mean: 0, sd: 0.8, tauMs: 1500 });
  const y = ou(rand, { mean: 0, sd: 0.8, tauMs: 1500 });
  return (t, over = {}) => {
    const blink = t % 3700 < 120;
    const sm = s(t);
    return {
      bs: { mouthSmileLeft: sm, mouthSmileRight: sm, eyeBlinkLeft: blink ? 0.9 : 0.08, eyeBlinkRight: blink ? 0.9 : 0.08, ...(over.bs ?? {}) },
      pitch: p(t) + (over.pitch ?? 0),
      yaw: y(t) + (over.yaw ?? 0),
      roll: 0,
      ...(over.box ? { box: over.box } : {}),
    };
  };
}

const smileBS = (k) => ({ mouthSmileLeft: 0.06 + k, mouthSmileRight: 0.06 + k });
const smiling = (t) => ({ bs: smileBS(0.25 * ramp(t, 3000, 4800, 250)) });
const AT = [0.68, 0.85];
const thumb = (t) => (t >= 3000 && t <= 5000 ? [placeHand(thumbHand(true), { at: AT })] : []);
// a printed face: perfectly still, a fixed expression
const poster = (box, bs = {}) => ({ still: true, box, bs: { mouthSmileLeft: 0.3, mouthSmileRight: 0.3, ...bs }, pitch: 3, yaw: -5 });

function run({ ms = 8000, faces, hands, setup, still = false } = {}) {
  const rec = new ActionRecognizer();
  setup?.(rec);
  const { events, states } = simulate(rec, { durationMs: ms, still, frame: (t) => ({ faces: faces(t), hands: hands?.(t) ?? [] }) });
  return { events, states, rec };
}

// ---------------------------------------------------------------------------
// posters, photos, several people
// ---------------------------------------------------------------------------
test('a face that never moves (poster, photo) is ignored: no expressions, no gestures', () => {
  const big = [0.3, 0.1, 0.7, 0.75];
  assert.deepEqual(names(run({ faces: () => [poster(big)], hands: thumb }).events), []);
  // even its "smile" appearing (a slideshow changing pictures counts as a new still face)
  const slideshow = run({ faces: (t) => [poster(big, t > 3000 ? smileBS(0.4) : {})] });
  assert.deepEqual(names(slideshow.events), []);
});

test('the live person is followed even when a poster face is bigger', () => {
  const user = calm();
  const big = [0.05, 0.05, 0.45, 0.7];
  const ev = run({ faces: (t) => [poster(big), { ...user(t, smiling(t)), box: [0.6, 0.2, 0.8, 0.52] }] }).events;
  assert.deepEqual(names(ev), ['smile']);
  const thumbs = run({ faces: (t) => [poster(big), { ...user(t), box: [0.6, 0.2, 0.8, 0.52] }], hands: thumb }).events;
  assert.deepEqual(names(thumbs), ['thumbs_up']);
});

test('with two live people, only the most prominent (closest) one counts', () => {
  const near = calm(3);
  const far = calm(4);
  const nearBox = [0.36, 0.15, 0.64, 0.6];
  const farBox = [0.75, 0.3, 0.87, 0.5];
  // the person further back smiles: nothing
  const ev1 = run({ faces: (t) => [near(t), { ...far(t, smiling(t)), box: farBox }] }).events;
  assert.deepEqual(names(ev1), []);
  // the main person smiles: 🙂
  const ev2 = run({ faces: (t) => [{ ...near(t, smiling(t)), box: nearBox }, { ...far(t), box: farBox }] }).events;
  assert.deepEqual(names(ev2), ['smile']);
});

test('a still face starts counting once it moves', () => {
  const sel = new FaceSelector();
  const still = facesResult([{ box: [0.36, 0.15, 0.64, 0.6] }]);
  for (let t = 0; t <= 3000; t += 33) assert.equal(sel.select(facesResult([{ box: [0.36, 0.15, 0.64, 0.6] }]), t).live, false);
  let live = false;
  for (let t = 3033; t <= 4000; t += 33) live = sel.select(facesResult([{ box: [0.36 + 0.03 * Math.sin(t / 100), 0.15, 0.64 + 0.03 * Math.sin(t / 100), 0.6] }]), t).live;
  assert.equal(live, true);
  void still;
});

// ---------------------------------------------------------------------------
// gaze
// ---------------------------------------------------------------------------
const lookAside = (k) => ({ eyeLookOutLeft: 0.02 + 0.65 * k, eyeLookInRight: 0.02 + 0.65 * k });

test('looking away from the screen: no reactions (expressions or gestures)', () => {
  const user = calm();
  const away = (t) => (t >= 2500 && t <= 6000 ? 1 : 0);
  const ev = run({ faces: (t) => [user(t, { bs: { ...smiling(t).bs, ...lookAside(away(t)) } })] }).events;
  assert.deepEqual(names(ev), []);
  const g = run({ faces: (t) => [user(t, { bs: lookAside(away(t)) })], hands: thumb }).events;
  assert.deepEqual(names(g), []);
});

test('a brief glance aside does not block a reaction that follows', () => {
  const user = calm();
  const glance = (t) => (t >= 2000 && t <= 2200 ? 1 : 0);
  const ev = run({ faces: (t) => [user(t, { bs: { ...smiling(t).bs, ...lookAside(glance(t)) } })] }).events;
  assert.deepEqual(names(ev), ['smile']);
});

test('hands over the eyes (🙈) still count: the eyes were on the screen just before', () => {
  // covered in actions2.test.js; here: the state reports attention correctly
  const user = calm();
  const { states } = run({ faces: (t) => [user(t, { bs: lookAside(t > 4000 ? 1 : 0) })] });
  assert.equal(states[90].attending, true); // 3 s
  assert.equal(states[200].attending, false); // 6.7 s
});

// synthetic person: eye blendshape units -> degrees is `kEye`; the screen sits
// below the camera (gaze pitch -15° at its centre), 30° wide and 20° tall
function features({ gazeX, gazeY, headX, headY, kEye = 30 }) {
  // the eyes make up what the head doesn't: gaze = head + kEye * eye
  const h = (gazeX - headX) / kEye;
  const v = (gazeY - headY) / kEye;
  return { yaw: headX, pitch: headY, h, v, up: Math.max(0, v), blink: 0.05 };
}

function calibrated(kEye) {
  const g = new GazeModel();
  g.beginCalibration();
  let t = 0;
  const feed = (fn, ms) => {
    for (let e = 0; e < ms; e += 33, t += 33) g.update(t, fn(e));
  };
  g.step('center');
  feed(() => features({ gazeX: 0, gazeY: -15, headX: 2, headY: -6, kEye }), 1500);
  g.step('follow');
  feed((e) => {
    const hx = 2 + 10 * Math.sin(e / 300);
    const hy = -6 + 6 * Math.cos(e / 400);
    return features({ gazeX: 0, gazeY: -15, headX: hx, headY: hy, kEye });
  }, 4000);
  const corner = (gx, gy) => () => features({ gazeX: gx, gazeY: gy, headX: gx * 0.4, headY: -6 + (gy + 15) * 0.4, kEye });
  g.step('tl');
  feed(corner(-15, -5), 1200);
  g.step('tr');
  feed(corner(15, -5), 1200);
  g.step('br');
  feed(corner(15, -25), 1200);
  g.step('bl');
  feed(corner(-15, -25), 1200);
  return { g, res: g.finishCalibration() };
}

test('calibration learns the eye gain (and its sign) and where the screen is', () => {
  for (const kEye of [30, -30, 45]) {
    const { g, res } = calibrated(kEye);
    assert.ok(res.ok, res.reason);
    assert.ok(Math.abs(res.calibration.kx - kEye) < 3, `kx ${res.calibration.kx} vs ${kEye}`);
    assert.ok(Math.abs(res.calibration.ky - kEye) < 3, `ky ${res.calibration.ky} vs ${kEye}`);
    const on = (gx, gy, hx, hy) => g.judge(features({ gazeX: gx, gazeY: gy, headX: hx, headY: hy, kEye }));
    // looking at the screen, with the head or the eyes doing the work
    assert.equal(on(0, -15, 0, 0), true);
    assert.equal(on(10, -20, 10, -20), true);
    assert.equal(on(-12, -10, 0, -10), true);
    // looking well above the camera, far to the side, or down at the desk
    assert.equal(on(0, 20, 0, 5), false);
    assert.equal(on(45, -15, 20, -10), false);
    assert.equal(on(0, -55, 0, -25), false);
  }
});

test('calibration without enough data fails cleanly; the default model is used meanwhile', () => {
  const g = new GazeModel();
  g.beginCalibration();
  g.step('center');
  const res = g.finishCalibration();
  assert.equal(res.ok, false);
  assert.equal(g.calibration, null);
  assert.equal(g.judge({ yaw: 3, pitch: -4, h: 0.05, v: -0.1, up: 0, blink: 0.05 }), true);
  assert.equal(g.judge({ yaw: 3, pitch: -4, h: 0.7, v: 0, up: 0, blink: 0.05 }), false);
  assert.equal(g.judge({ yaw: 3, pitch: -4, h: 0.7, v: 0, up: 0, blink: 0.9 }), null); // blink: unknown
});

test('a calibration can be passed back in (saved between sessions)', () => {
  const { res } = calibrated(30);
  const rec = new ActionRecognizer({ calibration: JSON.parse(JSON.stringify(res.calibration)) });
  assert.ok(rec.calibration);
  assert.equal(rec.calibration.kx, res.calibration.kx);
  rec.reset();
  assert.ok(rec.calibration, 'reset keeps the calibration');
});

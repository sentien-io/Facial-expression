// Round 4: one live person only (posters ignored, the prominent face wins),
// and only while they look at the screen (gaze, with or without calibration).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReactionRecognizer, GazeModel, FaceSelector } from '../src/index.js';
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
      ...(over.gaze ? { gaze: over.gaze } : {}),
      ...(over.eyeBias ? { eyeBias: over.eyeBias } : {}),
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
  const rec = new ReactionRecognizer();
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
// gaze (automatic: laptop geometry, plus the personal offset found while reading)
// ---------------------------------------------------------------------------
// where the eyes rest: cm in the screen's plane (x right in the image, y down from the camera)
const SIDE = [55, 11]; // something beside the laptop
const DESK = [0, 55]; // notes on the desk
const lookAt = (target, from, to) => (t) => (t >= from && t <= to ? target : undefined);

test('looking away from the screen: no reactions (expressions or gestures)', () => {
  const user = calm();
  // the head turns part of the way, the eyes the rest
  for (const [target, yaw, pitch] of [[SIDE, 25, 0], [[-SIDE[0], SIDE[1]], -25, 0], [DESK, 0, 20], [[0, -40], 0, -15]]) {
    const away = lookAt(target, 2500, 6000);
    const head = (t) => (away(t) ? { yaw, pitch } : {});
    const ev = run({ faces: (t) => [user(t, { ...smiling(t), ...head(t), gaze: away(t) })] }).events;
    assert.deepEqual(names(ev), [], `smile looking at ${target}`);
    const g = run({ faces: (t) => [user(t, { ...head(t), gaze: away(t) })], hands: thumb }).events;
    assert.deepEqual(names(g), [], `thumb looking at ${target}`);
  }
});

test('looking anywhere on the screen counts, with the head or only the eyes turned', () => {
  const user = calm();
  for (const [target, yaw, pitch] of [[[-15, 3], 0, 0], [[15, 19], 0, 0], [[12, 15], 12, -6], [[-14, 4], -10, 5]]) {
    const ev = run({ faces: (t) => [user(t, { ...smiling(t), gaze: target, yaw, pitch })] }).events;
    assert.deepEqual(names(ev), ['smile'], `looking at ${target} with the head at ${yaw}/${pitch}`);
  }
});

test('a brief glance aside does not block a reaction that follows', () => {
  const user = calm();
  const glance = lookAt(SIDE, 2000, 2200);
  const ev = run({ faces: (t) => [user(t, { ...smiling(t), gaze: glance(t), yaw: glance(t) ? 25 : 0 })] }).events;
  assert.deepEqual(names(ev), ['smile']);
});

test('attention is reported per frame: on while looking at the screen, off while looking aside', () => {
  const user = calm();
  const { states } = run({ faces: (t) => [user(t, t > 4000 ? { gaze: SIDE, yaw: 25 } : {})] });
  const at = (ms) => states[Math.round((ms * (Number(process.env.SIM_FPS) || 30)) / 1000)];
  assert.equal(at(3000).attending, true);
  assert.equal(at(6700).attending, false);
});

test('the screen is sized from the browser: a small screen is narrower', () => {
  const g = new GazeModel({ env: { screenW: 1280, screenH: 800, mac: false } });
  const big = new GazeModel({ env: { screenW: 2560, screenH: 1440, mac: false } });
  assert.ok(g.screen.w >= 25 && g.screen.w <= 40, `laptop ${g.screen.w}`);
  assert.ok(big.screen.w > g.screen.w, `monitor ${big.screen.w}`);
  const mac = new GazeModel({ env: { screenW: 1440, screenH: 900, mac: true } });
  assert.ok(Math.abs(mac.screen.w - 29.3) < 1.5, `13" Mac ${mac.screen.w}`);
});

// A person whose irises sit a few degrees off the model's average: without the
// personal offset, looking at the bottom corner of the screen reads as below it.
function withFixation({ bias, textAt, readMs = 4000, glances = true }) {
  const rec = new ReactionRecognizer();
  const user = calm();
  let result = null;
  const frame = (t) => {
    if (t === 0) rec.gaze.beginFixation(textAt);
    if (t >= readMs && !result) result = rec.gaze.finishFixation();
    // reading: the eyes rest on the text, with a few glances elsewhere
    const glance = glances && ((t > 800 && t < 1100) || (t > 2500 && t < 2700));
    return { faces: [user(t, { gaze: glance ? [-10, 18] : textAt, eyeBias: bias })] };
  };
  simulate(rec, { durationMs: readMs + 100, frame });
  return { rec, result };
}

test('reading the text at the start finds the personal offset', () => {
  for (const bias of [[0, 0], [6, -5], [-4, 7]]) {
    const { result } = withFixation({ bias, textAt: [4, 9] });
    assert.ok(result.ok, result.reason);
    // the offset found undoes the iris's own offset
    assert.ok(Math.abs(result.bias[0] + bias[0]) < 1.5 && Math.abs(result.bias[1] + bias[1]) < 1.5, `found ${result.bias} for ${bias}`);
  }
});

test('with the personal offset, looks just off the screen are caught and edge-of-screen looks still count', () => {
  const bias = [12, 0]; // this person's irises sit 12 deg towards image-right
  const judge = (rec, target, yaw = 0, pitch = 0) => {
    const r = facesResult([{ gaze: target, eyeBias: bias, yaw, pitch }]);
    const fi = { present: true, landmarks: r.faceLandmarks[0], matrix: r.facialTransformationMatrixes[0], raw: {} };
    return rec.gaze.judge(rec.gaze.features(fi, 640, 480));
  };
  const plain = new ReactionRecognizer();
  // without it, looking at something just beside the laptop seems to be on the screen
  assert.equal(judge(plain, [-33, 11], -25), true);
  const { rec } = withFixation({ bias, textAt: [0, 11] });
  assert.equal(judge(rec, [-33, 11], -25), false);
  assert.equal(judge(rec, [-16, 3]), true);
  assert.equal(judge(rec, [16, 19], 10), true);
  assert.equal(judge(rec, [0, 50], 0, 25), false);
});

test('no clear rest while the text is shown: no offset is applied', () => {
  const rec = new ReactionRecognizer();
  const user = calm();
  const spots = [[-15, 3], [15, 3], [-15, 19], [15, 19]];
  const frame = (t) => {
    if (t === 0) rec.gaze.beginFixation([0, 11]);
    return { faces: [user(t, { gaze: spots[Math.floor(t / 250) % 4] })] };
  };
  simulate(rec, { durationMs: 4000, frame });
  const res = rec.gaze.finishFixation();
  assert.equal(res.ok, false);
  assert.deepEqual(rec.gaze.bias, [0, 0]);
});

test('recordings use the facing model (people look at an interviewer, not a screen)', () => {
  const g = new GazeModel({ mode: 'facing' });
  assert.equal(g.judge({ yaw: 3, pitch: -4, h: 0.05, up: 0, blink: 0.05 }), true);
  assert.equal(g.judge({ yaw: 3, pitch: -4, h: 0.7, up: 0, blink: 0.05 }), false);
  assert.equal(g.judge({ yaw: 3, pitch: -4, h: 0.7, up: 0, blink: 0.9 }), null); // blink: unknown
});

test('when the followed face is missed for a frame, the tracker does not jump to another person', () => {
  const main = calm(3);
  const other = calm(4);
  let n = 0;
  const { events, states } = run({
    faces: (t) => {
      n += 1;
      const beside = { ...other(t, { pitch: 12, yaw: -14 }), box: [0.7, 0.3, 0.86, 0.55] };
      // the main face drops out of detection for a few frames now and then (motion blur)
      return n % 20 >= 17 ? [beside] : [main(t), beside];
    },
  });
  assert.deepEqual(names(events), []);
  const followed = new Set(states.slice(60).map((s) => s.faceTrack));
  assert.equal(followed.size, 1, `followed faces: ${[...followed]}`);
});

test('a camera cut to another person (face gone for half a second) starts a new baseline', () => {
  const a = calm(3);
  const b = calm(4);
  const ev = run({
    ms: 9000,
    faces: (t) => {
      if (t < 4000) return [a(t)];
      if (t < 4500) return [];
      // the other person rests with a broader smile than the first
      return [{ ...b(t, { bs: smileBS(0.35) }), box: [0.56, 0.18, 0.8, 0.58] }];
    },
  }).events;
  assert.deepEqual(names(ev), []);
});

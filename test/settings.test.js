// Sensitivity and switching reactions on and off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReactionRecognizer, REACTIONS } from '../src/index.js';
import { simulate, rng, ou, ramp, names, thumbHand, placeHand } from './sim.js';

function calm(seed = 7) {
  const rand = rng(seed);
  const s = ou(rand, { mean: 0.06, sd: 0.015 });
  const p = ou(rand, { mean: 0, sd: 0.8, tauMs: 1500 });
  const y = ou(rand, { mean: 0, sd: 0.8, tauMs: 1500 });
  return (t, over = {}) => {
    const sm = s(t);
    return { bs: { mouthSmileLeft: sm, mouthSmileRight: sm, ...(over.bs ?? {}) }, pitch: p(t) + (over.pitch ?? 0), yaw: y(t), roll: 0 };
  };
}

function run(setup, { face, hands, ms = 8000 } = {}) {
  const rec = new ReactionRecognizer();
  setup?.(rec);
  const base = calm();
  return simulate(rec, { durationMs: ms, frame: (t) => ({ face: base(t, face?.(t) ?? {}), hands: hands?.(t) ?? [] }) }).events;
}

// a smile too faint for the default setting (its peak is under the 0.15 needed)
const faintSmile = (t) => ({ bs: { mouthSmileLeft: 0.06 + 0.13 * ramp(t, 3000, 4800, 250), mouthSmileRight: 0.06 + 0.13 * ramp(t, 3000, 4800, 250) } });
const smallNod = (t) => ({ pitch: t >= 3000 && t <= 4600 ? 1.4 * Math.sin((2 * Math.PI * 2.5 * (t - 3000)) / 1000) : 0 });

test('higher sensitivity catches fainter reactions; the default does not', () => {
  assert.deepEqual(names(run(null, { face: faintSmile })), []);
  assert.deepEqual(names(run((r) => r.setSensitivity('smile', 0.9), { face: faintSmile })), ['smile']);
  assert.deepEqual(names(run((r) => r.setSensitivity(0.9), { face: faintSmile })), ['smile']);
  assert.deepEqual(names(run(null, { face: smallNod })), []);
  assert.deepEqual(names(run((r) => r.setSensitivity('nod', 1), { face: smallNod })), ['nod']);
});

test('lower sensitivity needs more: a clear smile still counts at the strictest, a small one does not', () => {
  const smile = (k) => (t) => ({ bs: { mouthSmileLeft: 0.06 + k * ramp(t, 3000, 5200, 250), mouthSmileRight: 0.06 + k * ramp(t, 3000, 5200, 250) } });
  assert.deepEqual(names(run(null, { face: smile(0.22) })), ['smile']);
  assert.deepEqual(names(run((r) => r.setSensitivity('smile', 0), { face: smile(0.22) })), []);
  assert.deepEqual(names(run((r) => r.setSensitivity('smile', 0), { face: smile(0.5) })).length, 1);
});

test('one reaction\'s sensitivity leaves the others alone', () => {
  const rec = new ReactionRecognizer();
  rec.setSensitivity('smile', 1);
  assert.ok(rec.k('smile') < 1);
  assert.equal(rec.k('nod'), 1);
  rec.setSensitivity(0);
  assert.ok(rec.k('nod') > 1 && rec.k('smile') < rec.k('nod'));
});

test('a switched-off reaction is never shown; switching it back on works', () => {
  const thumb = (t) => (t >= 2500 && t <= 5000 ? [placeHand(thumbHand(true), { at: [0.68, 0.85] })] : []);
  assert.deepEqual(names(run((r) => r.setEnabled('thumbs_up', false), { hands: thumb })), []);
  assert.deepEqual(names(run((r) => (r.setEnabled('thumbs_up', false), r.setEnabled('thumbs_up', true)), { hands: thumb })), ['thumbs_up']);
});

test('settings reject unknown reaction names; every reaction can be set', () => {
  const rec = new ReactionRecognizer();
  assert.throws(() => rec.setEnabled('dance', false), /Unknown reaction/);
  for (const name of Object.keys(REACTIONS)) {
    rec.setSensitivity(name, 0.3);
    rec.setEnabled(name, false);
    assert.equal(rec.getSensitivity(name), 0.3);
    assert.equal(rec.isEnabled(name), false);
  }
});

test('the no-repeat window is adjustable: the same emoji shows again once it has passed', () => {
  const thumbAt = (t0) => (t) => (t >= t0 && t <= t0 + 1500 ? [placeHand(thumbHand(true), { at: [0.68, 0.85] })] : []);
  const twice = (t) => [...thumbAt(3000)(t), ...thumbAt(15000)(t)];
  assert.deepEqual(names(run(null, { hands: twice, ms: 20000 })), ['thumbs_up']); // default: 1 minute
  assert.deepEqual(names(run((r) => r.setHistoryMs(10000), { hands: twice, ms: 20000 })), ['thumbs_up', 'thumbs_up']);
  const rec = new ReactionRecognizer();
  rec.setHistoryMs(-5);
  assert.equal(rec.getHistoryMs(), 0);
});

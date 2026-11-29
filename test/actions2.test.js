// Round 2: granular smiles, negative expressions, sensitivity, new gestures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReactionRecognizer } from '../src/index.js';
import {
  simulate,
  rng,
  ou,
  ramp,
  handPoints,
  thumbHand,
  POSES,
  placeHand,
  wristFor,
  faceGeom,
  names,
  fingerHeartPoints,
  pinchedPoints,
  heartHalfPoints,
} from './sim.js';

function calm(seed = 7) {
  const rand = rng(seed);
  const s = ou(rand, { mean: 0.06, sd: 0.015 });
  const b = ou(rand, { mean: 0.05, sd: 0.012 });
  const p = ou(rand, { mean: 0, sd: 0.8, tauMs: 1500 });
  const y = ou(rand, { mean: 0, sd: 0.8, tauMs: 1500 });
  return (t, over = {}) => {
    const blink = t % 3700 < 120;
    const sm = s(t);
    return {
      bs: {
        mouthSmileLeft: sm,
        mouthSmileRight: sm,
        browInnerUp: b(t),
        eyeBlinkLeft: blink ? 0.9 : 0.08,
        eyeBlinkRight: blink ? 0.9 : 0.08,
        ...(over.bs ?? {}),
      },
      pitch: p(t) + (over.pitch ?? 0),
      yaw: y(t) + (over.yaw ?? 0),
      roll: 0,
    };
  };
}

function run({ ms = 8000, face, hands } = {}) {
  const rec = new ReactionRecognizer();
  const base = calm();
  const { events } = simulate(rec, {
    durationMs: ms,
    frame: (t) => ({ face: base(t, face?.(t) ?? {}), hands: hands?.(t) ?? [] }),
  });
  return events;
}

const AT = [0.68, 0.85];
const smileBS = (k) => ({ mouthSmileLeft: 0.06 + k, mouthSmileRight: 0.06 + k });
const sq = (k) => ({ eyeSquintLeft: 0.25 + k, eyeSquintRight: 0.25 + k });
const teeth = (k) => ({ mouthUpperUpLeft: k, mouthUpperUpRight: k, mouthLowerDownLeft: k, mouthLowerDownRight: k });
const sine = (t, t0, t1, amp, hz) => (t >= t0 && t <= t1 ? amp * Math.sin((2 * Math.PI * hz * (t - t0)) / 1000) : 0);
// the name each event ended up with (upgrades replace the earlier name)
const finalNames = (ev) => {
  const byId = new Map();
  for (const e of ev) byId.set(e.id, e.name);
  return [...byId.values()];
};

// ---------------------------------------------------------------------------
// smiles
// ---------------------------------------------------------------------------
test('smile categories: closed 🙂, warm 😊, teeth 😀, teeth + smiling eyes 😁', () => {
  const k = (t) => ramp(t, 3000, 4800, 200);
  assert.deepEqual(finalNames(run({ face: (t) => ({ bs: smileBS(0.2 * k(t)) }) })), ['smile']);
  assert.deepEqual(finalNames(run({ face: (t) => ({ bs: { ...smileBS(0.4 * k(t)), ...sq(0.25 * k(t)) } }) })), ['smile_eyes']);
  assert.deepEqual(finalNames(run({ face: (t) => ({ bs: { ...smileBS(0.35 * k(t)), ...teeth(0.5 * k(t)) } }) })), ['grin']);
  assert.deepEqual(
    finalNames(run({ face: (t) => ({ bs: { ...smileBS(0.4 * k(t)), ...teeth(0.5 * k(t)), ...sq(0.25 * k(t)) } }) })),
    ['beaming'],
  );
});

const laughFace = (t0, t1) => (t) => {
  const k = ramp(t, t0, t1, 200);
  return { bs: { ...smileBS(0.55 * k), ...sq(0.3 * k), jawOpen: 0.03 + k * (0.22 + 0.12 * Math.abs(Math.sin(t / 45))) } };
};

test('open-mouth laughter is 😄 (not mistaken for talking)', () => {
  assert.deepEqual(finalNames(run({ face: laughFace(3000, 5500) })), ['laugh_open']);
});

test('a smile that grows into open-mouth laughter is one event, upgraded 🙂 -> 😄', () => {
  const ev = run({
    face: (t) => {
      const k = ramp(t, 3000, 6500, 200);
      const open = ramp(t, 4200, 6500, 200);
      return {
        bs: {
          ...smileBS((0.2 + 0.35 * open) * k),
          ...sq(0.3 * open),
          jawOpen: 0.03 + open * (0.22 + 0.12 * Math.abs(Math.sin(t / 45))),
        },
      };
    },
  });
  assert.equal(new Set(ev.map((e) => e.id)).size, 1, ev.map((e) => e.emoji).join(' '));
  assert.equal(ev[0].name, 'smile');
  assert.equal(ev.at(-1).name, 'laugh_open');
});

// ---------------------------------------------------------------------------
// negative expressions and surprise
// ---------------------------------------------------------------------------
test('sad (inner brows up + frown, held) -> 😞, and it is not confusion', () => {
  const k = (t) => ramp(t, 3000, 5500, 300);
  const sad = (t) => ({ bs: { browInnerUp: 0.05 + 0.3 * k(t), mouthFrownLeft: 0.02 + 0.2 * k(t), mouthFrownRight: 0.02 + 0.2 * k(t) } });
  assert.deepEqual(names(run({ face: sad })), ['sad']);
  const b = (t) => ramp(t, 3000, 3900, 150);
  const brief = (t) => ({ bs: { browInnerUp: 0.05 + 0.3 * b(t), mouthFrownLeft: 0.02 + 0.2 * b(t), mouthFrownRight: 0.02 + 0.2 * b(t) } });
  assert.deepEqual(names(run({ face: brief })), []);
  const talkingSad = (t) => ({ bs: { ...sad(t).bs, jawOpen: 0.05 + 0.2 * Math.abs(Math.sin(t / 37)) } });
  assert.deepEqual(names(run({ face: talkingSad })), []);
});

test('angry (brows hard down + tension) -> 😠; brows down without tension -> 😕; in between -> nothing', () => {
  const k = (t) => ramp(t, 3000, 5000, 250);
  const down = (v) => ({ browDownLeft: 0.05 + v, browDownRight: 0.05 + v });
  assert.deepEqual(names(run({ face: (t) => ({ bs: { ...down(0.4 * k(t)), ...sq(0.25 * k(t)) } }) })), ['angry']);
  assert.deepEqual(names(run({ face: (t) => ({ bs: down(0.35 * k(t)) }) })), ['confused']);
  assert.deepEqual(names(run({ face: (t) => ({ bs: { ...down(0.35 * k(t)), ...sq(0.12 * k(t)) } }) })), []);
});

test('a large brow raise on its own is 😮; inner-brows-only is not', () => {
  const k = (t) => ramp(t, 3000, 4200, 120);
  const both = (t) => ({ bs: { browInnerUp: 0.05 + 0.35 * k(t), browOuterUpLeft: 0.03 + 0.3 * k(t), browOuterUpRight: 0.03 + 0.3 * k(t) } });
  assert.deepEqual(names(run({ face: both })), ['surprise']);
  assert.deepEqual(names(run({ face: (t) => ({ bs: { browInnerUp: 0.05 + 0.35 * k(t) } }) })), []);
});

// ---------------------------------------------------------------------------
// head
// ---------------------------------------------------------------------------
test('small nods count: 3.5° repeated, or one quick 5.5° nod; a slow head drop does not', () => {
  assert.deepEqual(names(run({ face: (t) => ({ pitch: sine(t, 3000, 4600, 3.5, 2.5) }) })), ['nod']);
  assert.deepEqual(names(run({ face: (t) => ({ pitch: sine(t, 3000, 3400, 5.5, 1.25) }) })), ['nod']);
  assert.deepEqual(names(run({ face: (t) => ({ pitch: 6 * ramp(t, 3000, 4600, 500) }) })), []);
});

// ---------------------------------------------------------------------------
// hands
// ---------------------------------------------------------------------------
test('hi: one full cycle of an open hand (right, then left) is 👋', () => {
  const ev = run({
    hands: (t) => {
      if (t < 2500 || t > 5000) return [];
      const k = t < 3000 ? 0 : t < 3700 ? Math.sin((2 * Math.PI * (t - 3000)) / 700) : 0;
      return [placeHand(handPoints(POSES.open), { at: [0.78 + 0.08 * k, 0.62] })];
    },
  });
  assert.deepEqual(names(ev), ['wave']);
});

test('raise hand: an open hand brought up above the forehead is 🙋, not ✋', () => {
  const ev = run({
    hands: (t) => {
      if (t < 2500 || t > 5500) return [];
      const k = Math.min(1, Math.max(0, (t - 2800) / 600));
      return [placeHand(handPoints(POSES.open), { at: [0.82, 0.95 - 0.67 * k] })];
    },
  });
  assert.deepEqual(names(ev), ['raise_hand']);
});

test('finger heart -> 🫰 (not 👍); pinched fingers -> 🤌 (not ✋)', () => {
  assert.deepEqual(names(run({ hands: (t) => (t >= 2500 && t <= 4500 ? [placeHand(fingerHeartPoints(), { at: AT })] : []) })), ['finger_heart']);
  assert.deepEqual(names(run({ hands: (t) => (t >= 2500 && t <= 4500 ? [placeHand(pinchedPoints(), { at: AT })] : []) })), ['pinched']);
});

test('gestures are recognised faster: 👍 within about 0.5 s of appearing', () => {
  const ev = run({ hands: (t) => (t >= 3000 && t <= 5000 ? [placeHand(thumbHand(true), { at: AT })] : []) });
  assert.deepEqual(names(ev), ['thumbs_up']);
  assert.ok(ev[0].t - 3000 <= 500, `took ${ev[0].t - 3000} ms`);
});

test('two-hand heart -> 🫶, even held up near the chin (not 🤔)', () => {
  const half = heartHalfPoints();
  const heart = (y) => (t) =>
    t >= 2500 && t <= 5000
      ? [placeHand(half, { at: [0.42, y], side: 'Left' }), placeHand(half, { at: [0.58, y], side: 'Right', mirrorX: true })]
      : [];
  assert.deepEqual(names(run({ hands: heart(0.92) })), ['heart_hands']);
  assert.deepEqual(names(run({ hands: heart(0.78) })), ['heart_hands']);
});

test('both hands over the eyes -> 🙈 (not 🤦)', () => {
  const g = faceGeom();
  const pts = handPoints(POSES.open);
  const L = wristFor(pts, 9, [g.eyes[0] - 0.07, g.eyes[1]], 0.13);
  const R = wristFor(pts, 9, [g.eyes[0] + 0.07, g.eyes[1]], 0.13);
  const ev = run({
    hands: (t) => (t >= 3000 && t <= 5000 ? [placeHand(pts, { at: L, side: 'Left' }), placeHand(pts, { at: R, side: 'Right', mirrorX: true })] : []),
  });
  assert.deepEqual(names(ev), ['see_no_evil']);
});

test('salute: flat hand at the temple, fingers sideways -> 🫡', () => {
  // a flat open hand rotated to point at the side of the forehead
  const pts = handPoints(POSES.open).map(([x, y, z]) => [y, -x, z]);
  const ev = run({ hands: (t) => (t >= 3000 && t <= 5000 ? [placeHand(pts, { at: [0.905, 0.254] })] : []) });
  assert.deepEqual(names(ev), ['salute']);
});

test('hand over the mouth with a shocked look -> 🫢; with laughter it is not 🫢', () => {
  const g = faceGeom();
  const pts = handPoints(POSES.open);
  const at = wristFor(pts, 9, g.mouth);
  const hands = (t) => (t >= 3000 && t <= 5000 ? [placeHand(pts, { at })] : []);
  const up = (t) => ramp(t, 2850, 5000, 100);
  const shockFace = (t) => ({ bs: { browInnerUp: 0.05 + 0.3 * up(t), browOuterUpLeft: 0.03 + 0.25 * up(t), browOuterUpRight: 0.03 + 0.25 * up(t) } });
  assert.deepEqual(names(run({ face: shockFace, hands })), ['shocked']);
  const laughing = run({ face: (t) => ({ bs: { ...smileBS(0.4 * ramp(t, 2600, 5000)), ...sq(0.25 * ramp(t, 2600, 5000)) } }), hands });
  assert.ok(!names(laughing).includes('shocked'), names(laughing).join(','));
});

// ===========================================================================
// round 3: symmetry, show-and-return, fast motion
// ===========================================================================

// the same hand scenario performed with the other hand (mirror image)
const mirrorPlaced = (p) => ({
  ...p,
  img: p.img.map((q) => ({ ...q, x: 1 - q.x })),
  world: p.world.map((q) => ({ ...q, x: -q.x })),
  side: p.side === 'Left' ? 'Right' : 'Left',
});
const mirrored = (hands) => (t) => (hands(t) ?? []).map(mirrorPlaced);

test('every hand gesture works the same with the left and the right hand', () => {
  const g = faceGeom();
  const flat = handPoints(POSES.open).map(([x, y, z]) => [y, -x, z]);
  const scenarios = {
    thumbs_up: (t) => (t >= 2500 && t <= 4500 ? [placeHand(thumbHand(true), { at: AT })] : []),
    victory: (t) => (t >= 2500 && t <= 4500 ? [placeHand(handPoints(POSES.victory), { at: AT })] : []),
    finger_heart: (t) => (t >= 2500 && t <= 4500 ? [placeHand(fingerHeartPoints(), { at: AT })] : []),
    pinched: (t) => (t >= 2500 && t <= 4500 ? [placeHand(pinchedPoints(), { at: AT })] : []),
    wave: (t) => {
      if (t < 2500 || t > 5000) return [];
      const k = t < 3000 ? 0 : t < 3700 ? Math.sin((2 * Math.PI * (t - 3000)) / 700) : 0;
      return [placeHand(handPoints(POSES.open), { at: [0.78 + 0.08 * k, 0.62] })];
    },
    raise_hand: (t) => {
      if (t < 2500 || t > 5500) return [];
      const k = Math.min(1, Math.max(0, (t - 2800) / 600));
      return [placeHand(handPoints(POSES.open), { at: [0.82, 0.95 - 0.67 * k] })];
    },
    salute: (t) => (t >= 3000 && t <= 5000 ? [placeHand(flat, { at: [0.905, 0.254] })] : []),
    shush: (t) => {
      const pts = handPoints(POSES.pointing);
      return t >= 2500 && t <= 5000 ? [placeHand(pts, { at: wristFor(pts, 8, g.mouth) })] : [];
    },
  };
  for (const [name, hands] of Object.entries(scenarios)) {
    assert.deepEqual(names(run({ hands })), [name], `${name} (one hand)`);
    assert.deepEqual(names(run({ hands: mirrored(hands) })), [name], `${name} (other hand)`);
  }
});

// a ✌️ that isn't quite perfect (fingers splayed, ring/pinky half folded, thumb
// half out): scores 8.86, under the strict 9.2 but clearly nothing else
const sloppyVictory = () =>
  handPoints({ index: { dir: -35 }, middle: { dir: 35 }, ring: { bend: 75 }, pinky: { bend: 75 }, thumb: { dir: 10, bend: 30 } });

test('show and return: a slightly imperfect pose counts when the hand is clearly shown', () => {
  const ev = run({
    hands: (t) => {
      if (t < 2600 || t > 3700) return [];
      const k = t < 2900 ? (t - 2600) / 300 : t > 3400 ? (3700 - t) / 300 : 1; // up, hold 0.5 s, back down
      return [placeHand(sloppyVictory(), { at: [0.72, 1.05 - 0.25 * k] })];
    },
  });
  assert.deepEqual(names(ev), ['victory']);
});

test('the same imperfect pose on a hand that is just resting in view is not reported', () => {
  const ev = run({
    ms: 9000,
    hands: (t) => {
      if (t < 1000) return [];
      const pose = t >= 7000 && t <= 7600 ? sloppyVictory() : handPoints(POSES.relaxed);
      return [placeHand(pose, { at: AT })];
    },
  });
  assert.deepEqual(names(ev), []);
});

test('a fast wave (5 Hz, blurry frames with lost finger shape) is still 👋', () => {
  const ev = run({
    hands: (t) => {
      if (t < 2500 || t > 4200) return [];
      const blur = Math.floor(t / 33) % 3 === 0; // every third frame the fingers smear
      const pose = blur ? handPoints(POSES.relaxed) : handPoints(POSES.open);
      return [placeHand(pose, { at: [0.8 + 0.07 * Math.sin((2 * Math.PI * 5 * t) / 1000), 0.62], score: blur ? 0.6 : 0.95 })];
    },
  });
  assert.deepEqual(names(ev), ['wave']);
});

// ---------------------------------------------------------------------------
// yawn vs smile vs surprise
// ---------------------------------------------------------------------------
test('a yawn (slow, wide, steady, eyes narrowing) is 🥱 — never 😀 or 😁, even with stretched corners', () => {
  const k = (t) => ramp(t, 3000, 5600, 700);
  const yawn = (stretch) => (t) => ({
    bs: {
      jawOpen: 0.03 + 0.65 * k(t),
      ...smileBS(stretch * k(t)),
      ...teeth(0.55 * k(t)),
      ...sq(0.2 * k(t)),
      eyeBlinkLeft: 0.08 + 0.4 * k(t),
      eyeBlinkRight: 0.08 + 0.4 * k(t),
    },
  });
  assert.deepEqual(names(run({ face: yawn(0) })), ['yawn']);
  assert.deepEqual(names(run({ face: yawn(0.2) })), ['yawn']);
});

test('surprise with a dropped jaw (fast, eyes widening) is 😮, not 🥱', () => {
  const k = (t) => ramp(t, 3000, 5000, 120);
  const ev = run({
    face: (t) => ({ bs: { jawOpen: 0.03 + 0.55 * k(t), browInnerUp: 0.05 + 0.4 * k(t), eyeWideLeft: 0.05 + 0.15 * k(t), eyeWideRight: 0.05 + 0.15 * k(t) } }),
  });
  assert.deepEqual(names(ev), ['surprise']);
});

test('a big smile with the mouth held wide open but not bouncing is not 😄 and not 🥱', () => {
  const k = (t) => ramp(t, 3000, 5500, 250);
  const ev = finalNames(run({ face: (t) => ({ bs: { ...smileBS(0.55 * k(t)), ...sq(0.25 * k(t)), jawOpen: 0.03 + 0.4 * k(t) } }) }));
  assert.ok(!ev.includes('laugh_open') && !ev.includes('yawn'), ev.join(','));
});

// ---------------------------------------------------------------------------
// one-minute history, heart symbols
// ---------------------------------------------------------------------------
const thumbAt = (t0) => (t) => (t >= t0 && t <= t0 + 1500 ? [placeHand(thumbHand(true), { at: AT })] : []);
const both = (...fns) => (t) => fns.flatMap((f) => f(t));

test('an emoji shown in the last minute is not shown again; after a minute it is', () => {
  assert.deepEqual(names(run({ ms: 20000, hands: both(thumbAt(3000), thumbAt(12000)) })), ['thumbs_up']);
  assert.deepEqual(names(run({ ms: 80000, hands: both(thumbAt(3000), thumbAt(70000)) })), ['thumbs_up', 'thumbs_up']);
});

test('a repeated smile is not shown again, but the same smile growing into a laugh still is', () => {
  const small = (t0) => (t) => ramp(t, t0, t0 + 1800, 200);
  const ev = run({
    ms: 20000,
    face: (t) => {
      const s1 = small(3000)(t);
      const s2 = small(9000)(t);
      const open = ramp(t, 9800, 12500, 200);
      return { bs: { ...smileBS(0.2 * s1 + (0.2 + 0.35 * open) * ramp(t, 9000, 12500, 200)), ...sq(0.3 * open), jawOpen: 0.03 + open * (0.22 + 0.12 * Math.abs(Math.sin(t / 45))) } };
      void s2;
    },
  });
  assert.deepEqual(finalNames(ev), ['smile', 'laugh_open']);
});

test('heart gestures come with a heart: 🫰❤️ and 🫶❤️', () => {
  const fh = run({ hands: (t) => (t >= 2500 && t <= 4500 ? [placeHand(fingerHeartPoints(), { at: AT })] : []) });
  assert.equal(fh[0]?.emoji, '🫰❤️');
  const half = heartHalfPoints();
  const hh = run({
    hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(half, { at: [0.42, 0.92], side: 'Left' }), placeHand(half, { at: [0.58, 0.92], side: 'Right', mirrorX: true })] : []),
  });
  assert.equal(hh[0]?.emoji, '🫶❤️');
});

// ---------------------------------------------------------------------------
// round 4
// ---------------------------------------------------------------------------
test('a quick head bob right as speech ends (signing, end of a sentence) is not a nod; a nod a moment later is', () => {
  const jaw = (t) => (t >= 2000 && t <= 3000 ? 0.05 + 0.2 * Math.abs(Math.sin(t / 37)) : 0.03);
  const bob = run({ face: (t) => ({ bs: { jawOpen: jaw(t) }, pitch: sine(t, 3050, 3450, 5.5, 1.25) }) });
  assert.deepEqual(names(bob), []);
  const later = run({ face: (t) => ({ bs: { jawOpen: jaw(t) }, pitch: sine(t, 5000, 5400, 5.5, 1.25) }) });
  assert.deepEqual(names(later), ['nod']);
});

test('talking with the lips (jaw nearly still) is talking: smiles and nods made while speaking are not reactions', () => {
  // articulation shows in the lips switching between shapes, each held briefly
  // (as measured on a real interview: lips 0.5 -> 0.1 -> 0.4 with the jaw at 0.00-0.03)
  const lipsTalk = (t) => (t >= 2500 && t <= 6000 ? (Math.floor(t / 350) % 2 ? 0.5 : 0.1) : 0.02);
  const face = (t) => ({ bs: { ...smileBS(0.3 * ramp(t, 3000, 5800)), ...teeth(lipsTalk(t)), jawOpen: 0.03 } });
  assert.deepEqual(names(run({ face })), []);
  const nodding = (t) => ({ bs: teeth(lipsTalk(t)), pitch: sine(t, 3500, 3900, 5.5, 1.25) });
  assert.deepEqual(names(run({ face: nodding })), []);
  // the same smile after the sentence is a reaction
  const after = (t) => ({ bs: { ...smileBS(0.3 * ramp(t, 6400, 7900)), ...teeth(lipsTalk(t)), jawOpen: 0.03 } });
  assert.deepEqual(names(run({ ms: 9000, face: after })), ['smile']);
});

// ---------------------------------------------------------------------------
// round 5: waves, palm vs back, salute, Vulcan salute
// ---------------------------------------------------------------------------
function runAt(fps, { ms = 8000, face, hands } = {}) {
  const rec = new ReactionRecognizer();
  const base = calm();
  const { events } = simulate(rec, { durationMs: ms, fps, frame: (t) => ({ face: base(t, face?.(t) ?? {}), hands: hands?.(t) ?? [] }) });
  return events;
}

test('a fast wave (4 Hz) seen at 15 fps, with blurred and dropped frames and the hand label flipping, is 👋', () => {
  let n = 0;
  const ev = runAt(15, {
    hands: (t) => {
      if (t < 2500 || t > 4500) return [];
      n += 1;
      if (n % 4 === 0) return []; // the tracker loses the blurred hand now and then
      const blur = n % 3 === 0;
      const side = n % 5 === 0 ? 'Right' : 'Left'; // and sometimes calls it the other hand
      return [placeHand(handPoints(blur ? POSES.relaxed : POSES.open), { at: [0.8 + 0.07 * Math.sin((2 * Math.PI * 4 * t) / 1000), 0.62], side, score: blur ? 0.6 : 0.95, mirrorX: side === 'Right' })];
    },
  });
  assert.deepEqual(names(ev), ['wave']);
});

test('a big hand close to the camera waving at face height is 👋 (its palm centre is low)', () => {
  const ev = run({
    hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(handPoints(POSES.open), { at: [0.78 + 0.1 * Math.sin((2 * Math.PI * 1.5 * t) / 1000), 0.86], scale: 0.2 })] : []),
  });
  assert.deepEqual(names(ev), ['wave']);
});

test('✋ held, then waving: the ✋ is replaced in place by 👋 (one event)', () => {
  const ev = run({
    hands: (t) => {
      if (t < 2500 || t > 6000) return [];
      const k = t < 4000 ? 0 : Math.sin((2 * Math.PI * 2.5 * (t - 4000)) / 1000);
      return [placeHand(handPoints(POSES.open), { at: [0.8 + 0.06 * k, 0.62] })];
    },
  });
  assert.deepEqual(names(ev), ['open_palm', 'wave']);
  assert.equal(ev[1].id, ev[0].id);
  assert.equal(ev[1].upgraded, true);
});

test('the back of the hand is not ✋ (palm towards the camera is)', () => {
  const show = (side, mirrorX) => (t) => (t >= 2500 && t <= 5000 ? [placeHand(handPoints(POSES.open), { at: AT, side, mirrorX })] : []);
  assert.deepEqual(names(run({ hands: show('Left', false) })), ['open_palm']);
  assert.deepEqual(names(run({ hands: show('Right', true) })), ['open_palm']);
  // the same layouts with the other label: the back of the hand
  assert.deepEqual(names(run({ hands: show('Right', false) })), []);
  assert.deepEqual(names(run({ hands: show('Left', true) })), []);
});

const vulcanPoints = () =>
  handPoints({ index: { dir: 8 }, middle: { dir: -6 }, ring: { dir: 6 }, pinky: { dir: 0 } });

test('Vulcan salute -> 🖖 (not ✋); a plain open hand stays ✋', () => {
  assert.deepEqual(names(run({ hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(vulcanPoints(), { at: AT })] : []) })), ['vulcan']);
  assert.deepEqual(names(run({ hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(handPoints(POSES.open), { at: AT })] : []) })), ['open_palm']);
  // with the other hand
  assert.deepEqual(names(run({ hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(vulcanPoints(), { at: AT, side: 'Right', mirrorX: true })] : []) })), ['vulcan']);
});

test('salute needs a flat hand, fingers together, level and pointing at the temple; other hands near the face are not 🫡', () => {
  const flatSideways = handPoints(POSES.open).map(([x, y, z]) => [y, -x, z]);
  assert.deepEqual(names(run({ hands: (t) => (t >= 3000 && t <= 5000 ? [placeHand(flatSideways, { at: [0.905, 0.254] })] : []) })), ['salute']);
  const near = (pts, at) => names(run({ hands: (t) => (t >= 3000 && t <= 5000 ? [placeHand(pts, { at })] : []) }));
  // an open hand raised beside the face, fingers up
  assert.ok(!near(handPoints(POSES.open), [0.78, 0.45]).includes('salute'));
  // fingers up with the fingertips at the temple
  assert.ok(!near(handPoints(POSES.open), [0.7, 0.42]).includes('salute'));
  // fingers spread wide, sideways at the temple
  const spread = handPoints({ index: { dir: -25 }, middle: { dir: -8 }, ring: { dir: 10 }, pinky: { dir: 30 } }).map(([x, y, z]) => [y, -x, z]);
  assert.ok(!near(spread, [0.905, 0.254]).includes('salute'));
  // pointing down from above the head
  const down = handPoints(POSES.open).map(([x, y, z]) => [-x, -y, z]);
  assert.ok(!near(down, [0.72, 0.02]).includes('salute'));
});

test('laughing vs yawning: laughter grows out of a smile with the eyes open; a yawn is tall, eyes closing, no smile first', () => {
  // smile first, then the jaw drops and bounces, eyes open: laughter
  const laugh = (t) => {
    const k = ramp(t, 3000, 6000, 200);
    const open = ramp(t, 3600, 6000, 200);
    return { bs: { ...smileBS(0.45 * k), ...sq(0.15 * k), jawOpen: 0.03 + open * (0.25 + 0.12 * Math.abs(Math.sin(t / 45))) } };
  };
  assert.ok(finalNames(run({ face: laugh })).at(-1)?.startsWith('laugh'));
  // the same bouncing open mouth with the eyes shut: not laughter
  const shut = (t) => ({ bs: { ...laugh(t).bs, eyeBlinkLeft: 0.08 + 0.6 * ramp(t, 3600, 6000, 200), eyeBlinkRight: 0.08 + 0.6 * ramp(t, 3600, 6000, 200) } });
  assert.ok(!finalNames(run({ face: shut })).some((n) => n.startsWith('laugh')));
  // a yawn: slow, tall, eyes closing
  const k = (t) => ramp(t, 3000, 5600, 700);
  const yawn = (t) => ({ bs: { jawOpen: 0.03 + 0.65 * k(t), eyeBlinkLeft: 0.08 + 0.4 * k(t), eyeBlinkRight: 0.08 + 0.4 * k(t) } });
  assert.deepEqual(names(run({ face: yawn })), ['yawn']);
  // the same yawn right after a smile: not a yawn
  const afterSmile = (t) => ({ bs: { ...yawn(t).bs, ...smileBS(0.3 * ramp(t, 1800, 2900, 150)) } });
  assert.ok(!names(run({ face: afterSmile })).includes('yawn'));
  // a wide smile with the jaw held open and the eyes closing: not a yawn
  const wide = (t) => ({ bs: { ...yawn(t).bs, ...smileBS(0.4 * k(t)) } });
  assert.ok(!names(run({ face: wide })).includes('yawn'));
});

test('head bobbing while a hand waves beside the face is not a nod (the wave still counts)', () => {
  const ev = run({
    face: (t) => ({ pitch: sine(t, 3000, 4600, 4, 2.5) }),
    hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(handPoints(POSES.open), { at: [0.72 + 0.06 * Math.sin((2 * Math.PI * 2.5 * t) / 1000), 0.55] })] : []),
  });
  assert.deepEqual(names(ev), ['wave']);
});

test('a single quick chin lift (head up, then back down) is not a nod; the same movement downwards is', () => {
  assert.deepEqual(names(run({ face: (t) => ({ pitch: -sine(t, 3000, 3400, 5.5, 1.25) }) })), []);
  assert.deepEqual(names(run({ face: (t) => ({ pitch: sine(t, 3000, 3400, 5.5, 1.25) }) })), ['nod']);
});

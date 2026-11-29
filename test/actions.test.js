import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReactionRecognizer } from '../src/index.js';
import { Oscillation, Baseline } from '../src/signals.js';
import {
  simulate,
  conversation,
  rng,
  ou,
  ramp,
  clamp01,
  NEUTRAL,
  handPoints,
  thumbHand,
  POSES,
  placeHand,
  wristFor,
  faceGeom,
  names,
} from './sim.js';

// A calm listener: small noise, blinks, slight head motion. Overlays add the action.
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
      roll: over.roll ?? 0,
      drop: over.drop ?? 0,
      ...(over.gaze ? { gaze: over.gaze } : {}),
    };
  };
}

// run a scenario; action window starts at 3 s
function run({ ms = 8000, face, hands, setup } = {}) {
  const rec = new ReactionRecognizer();
  setup?.(rec);
  const base = calm();
  const { events } = simulate(rec, {
    durationMs: ms,
    frame: (t) => ({ face: face === null ? null : base(t, face?.(t) ?? {}), hands: hands?.(t) ?? [] }),
  });
  return events;
}

const smileBS = (k) => ({ mouthSmileLeft: 0.06 + k, mouthSmileRight: 0.06 + k });
const sq = (k) => ({ eyeSquintLeft: 0.25 + k, eyeSquintRight: 0.25 + k });
// talking: the jaw moving up and down
const talkJaw = (t0, t1) => (t) => (t >= t0 && t <= t1 ? 0.05 + 0.2 * Math.abs(Math.sin(t / 37)) : 0.03);
// the name each event ended up with (upgrades replace the earlier name)
const finalNames = (ev) => {
  const byId = new Map();
  for (const e of ev) byId.set(e.id, e.name);
  return [...byId.values()];
};

// ---------------------------------------------------------------------------
// false positives
// ---------------------------------------------------------------------------
test('natural conversation (talking, blinks, glances, gesturing) produces no actions', () => {
  for (const seed of [11, 12, 13, 14]) {
    const rec = new ReactionRecognizer();
    const c = conversation(seed);
    const { events } = simulate(rec, { durationMs: 120000, frame: c.frame });
    assert.deepEqual(names(events), [], `seed ${seed}: ${events.map((e) => e.t + e.emoji).join(' ')}`);
  }
});

test('a calm listener with no hands produces nothing', () => {
  assert.deepEqual(names(run({ ms: 20000 })), []);
});

// ---------------------------------------------------------------------------
// face
// ---------------------------------------------------------------------------
test('a small deliberate smile while listening is one 🙂', () => {
  const ev = run({ face: (t) => ({ bs: smileBS(0.22 * ramp(t, 3000, 4600, 250)) }) });
  assert.deepEqual(names(ev), ['smile']);
  assert.ok(ev[0].t >= 3500 && ev[0].t <= 4700, `at ${ev[0].t}`);
});

test('a resting smile is not an action (it becomes the baseline)', () => {
  assert.deepEqual(names(run({ ms: 15000, face: () => ({ bs: smileBS(0.3) }) })), []);
});

test('smile then hearty laughter is ONE event: 🙂 upgraded to 😂', () => {
  const ev = run({
    face: (t) => {
      const open = ramp(t, 3800, 6500, 200);
      return { bs: { ...smileBS((0.25 + 0.35 * open) * ramp(t, 3000, 6500, 200)), ...sq(0.2 * open), jawOpen: 0.03 + open * (0.36 + 0.15 * Math.abs(Math.sin(t / 45))) } };
    },
  });
  const ids = new Set(ev.map((e) => e.id));
  assert.equal(ids.size, 1, `events: ${ev.map((e) => e.emoji).join(' ')}`);
  assert.equal(ev[0].name, 'smile');
  assert.equal(ev.at(-1).name, 'laugh');
});

test('laughing behind a hand is 🤭 (a smile going in, smiling eyes above the hand)', () => {
  const g = faceGeom();
  const pts = handPoints(POSES.open);
  const at = wristFor(pts, 9, g.mouth);
  const ev = run({
    face: (t) => ({ bs: { ...smileBS(0.4 * ramp(t, 2600, 6000)), ...sq(0.25 * ramp(t, 2600, 6000)) } }),
    hands: (t) => (t >= 3000 && t <= 6000 ? [placeHand(pts, { at })] : []),
  });
  assert.deepEqual(finalNames(ev).filter((n) => n !== 'smile_eyes'), ['laugh_covered']);
});

test('smiling while talking is part of talking, not a reaction; a smile held after stopping is', () => {
  const jaw = talkJaw(2500, 6000);
  assert.deepEqual(names(run({ face: (t) => ({ bs: { ...smileBS(0.6 * ramp(t, 3000, 5900)), jawOpen: jaw(t) } }) })), []);
  // keeps smiling after finishing the sentence
  const after = run({ ms: 9000, face: (t) => ({ bs: { ...smileBS(0.35 * ramp(t, 4500, 7500)), jawOpen: jaw(t) } }) });
  assert.deepEqual(names(after), ['smile']);
  assert.ok(after[0].t > 6000, `at ${after[0].t}`);
});

test('a face change (camera cut, another person) restarts the baseline instead of firing', () => {
  // first person rests with a neutral face, second person's resting smile is higher
  const ev = run({
    ms: 9000,
    face: (t) => (t < 4000 ? {} : { bs: smileBS(0.3) }),
    setup: (r) => {
      const orig = r.update.bind(r);
      r.update = (args) => {
        if (args.timestamp >= 4000 && args.face) {
          const lm = args.face.faceLandmarks[0];
          for (const p of lm) p.x = p.x * 0.7 + 0.25; // the new face is smaller and elsewhere
        }
        return orig(args);
      };
    },
  });
  assert.deepEqual(names(ev), []);
});

test('hands clasped together never produce a held-pose emoji', () => {
  const ev = run({
    hands: (t) =>
      t >= 2500 && t <= 5500
        ? [placeHand(thumbHand(true), { at: [0.45, 0.85], side: 'Left' }), placeHand(handPoints(POSES.fist), { at: [0.6, 0.85], side: 'Right', mirrorX: true })]
        : [],
  });
  assert.deepEqual(names(ev), []);
});

test('surprise: brows shoot up and eyes widen -> 😮', () => {
  const k = (t) => ramp(t, 3000, 4000, 120);
  const ev = run({ face: (t) => ({ bs: { browInnerUp: 0.05 + 0.45 * k(t), eyeWideLeft: 0.05 + 0.3 * k(t), eyeWideRight: 0.05 + 0.3 * k(t) } }) });
  assert.deepEqual(names(ev), ['surprise']);
});

test('brow raises for emphasis while talking are not surprise', () => {
  const k = (t) => ramp(t, 3000, 3700, 100);
  const jaw = talkJaw(2500, 6000);
  const face = (t) => ({ bs: { browInnerUp: 0.05 + 0.4 * k(t), eyeWideLeft: 0.05 + 0.2 * k(t), eyeWideRight: 0.05 + 0.2 * k(t), jawOpen: jaw(t) } });
  assert.deepEqual(names(run({ face })), []);
});

test('confusion: brows pulled down and held -> 😕; looking down at notes is not', () => {
  const k = (t) => ramp(t, 3000, 4800, 200);
  assert.deepEqual(names(run({ face: (t) => ({ bs: { browDownLeft: 0.05 + 0.3 * k(t), browDownRight: 0.05 + 0.3 * k(t) } }) })), ['confused']);
  const reading = run({
    face: (t) => ({
      bs: { browDownLeft: 0.05 + 0.3 * k(t), browDownRight: 0.05 + 0.3 * k(t), eyeLookDownLeft: 0.05 + 0.4 * k(t), eyeLookDownRight: 0.05 + 0.4 * k(t) },
      pitch: 14 * k(t),
    }),
  });
  assert.deepEqual(names(reading), []);
});

test('brief brow dips (under 0.8 s) are not confusion', () => {
  const k = (t) => ramp(t, 3000, 3600, 100);
  assert.deepEqual(names(run({ face: (t) => ({ bs: { browDownLeft: 0.05 + 0.3 * k(t), browDownRight: 0.05 + 0.3 * k(t) } }) })), []);
});

test('wink -> 😉; blinks and half blinks are not', () => {
  const wink = run({ face: (t) => (t >= 3000 && t <= 3400 ? { bs: { eyeBlinkLeft: 0.85, eyeBlinkRight: 0.12 } } : {}) });
  assert.deepEqual(names(wink), ['wink']);
  const quick = run({ face: (t) => (t >= 3000 && t <= 3120 ? { bs: { eyeBlinkLeft: 0.85, eyeBlinkRight: 0.12 } } : {}) });
  assert.deepEqual(names(quick), []);
  const turned = run({ face: (t) => (t >= 3000 && t <= 3500 ? { bs: { eyeBlinkLeft: 0.85, eyeBlinkRight: 0.12 }, yaw: 22 } : {}) });
  assert.deepEqual(names(turned), []);
});

test('smirk (one corner up) -> 😏', () => {
  const ev = run({ face: (t) => ({ bs: { mouthSmileLeft: 0.06 + 0.3 * ramp(t, 3000, 4500), mouthSmileRight: 0.06 } }) });
  assert.deepEqual(names(ev), ['smirk']);
});

test('yawn -> 🥱; a held open mouth while talking is not', () => {
  const k = (t) => ramp(t, 3000, 5200, 600); // a yawn opens over about half a second or more
  const yawn = run({ face: (t) => ({ bs: { jawOpen: 0.03 + 0.65 * k(t), eyeBlinkLeft: 0.08 + 0.4 * k(t), eyeBlinkRight: 0.08 + 0.4 * k(t) } }) });
  assert.deepEqual(names(yawn), ['yawn']);
  // talking (jaw moving) around a wide-open mouth
  const talkOpen = run({
    face: (t) => ({ bs: { jawOpen: t < 3000 || t > 5200 ? talkJaw(2000, 6000)(t) : 0.03 + 0.65 * k(t) + 0.15 * Math.abs(Math.sin(t / 37)), eyeBlinkLeft: 0.08 + 0.4 * k(t), eyeBlinkRight: 0.08 + 0.4 * k(t) } }),
  });
  assert.deepEqual(names(talkOpen), []);
});

test('an open mouth: eyes relatively closed is 🥱, eyes wide open is 😮, eyes open and smiling is laughter', () => {
  const k = (t) => ramp(t, 3000, 5200, 600);
  const mouth = (t) => 0.03 + 0.6 * k(t);
  // eyes stay open: not a yawn
  assert.ok(!names(run({ face: (t) => ({ bs: { jawOpen: mouth(t) } }) })).includes('yawn'));
  // eyes wider than usual: not a yawn
  const wide = run({ face: (t) => ({ bs: { jawOpen: mouth(t), eyeBlinkLeft: 0.08 + 0.4 * k(t), eyeBlinkRight: 0.08 + 0.4 * k(t), eyeWideLeft: 0.05 + 0.2 * k(t), eyeWideRight: 0.05 + 0.2 * k(t) } }) });
  assert.ok(!names(wide).includes('yawn'), names(wide).join(','));
  // a fast jaw drop with brows up but the eyes closing is not surprise
  const f = (t) => ramp(t, 3000, 5000, 120);
  const closing = run({ face: (t) => ({ bs: { jawOpen: 0.03 + 0.55 * f(t), browInnerUp: 0.05 + 0.4 * f(t), eyeBlinkLeft: 0.08 + 0.4 * f(t), eyeBlinkRight: 0.08 + 0.4 * f(t) } }) });
  assert.ok(!names(closing).includes('surprise'), names(closing).join(','));
  // bouncing laughter with the eyes shut tight is not laughter
  const shut = run({ face: (t) => { const o = ramp(t, 3000, 5500, 200); return { bs: { ...smileBS(0.55 * o), eyeBlinkLeft: 0.08 + 0.6 * o, eyeBlinkRight: 0.08 + 0.6 * o, jawOpen: 0.03 + o * (0.22 + 0.12 * Math.abs(Math.sin(t / 45))) } }; } });
  assert.ok(!names(shut).some((n) => n.startsWith('laugh')), names(shut).join(','));
});

test('expressions too close together: only the first is reported', () => {
  const ev = run({
    face: (t) => ({
      // smile is reported at ~3.6 s; the surprise right after it (~4.4 s) is inside the 1.2 s gap
      bs: { ...smileBS(0.25 * ramp(t, 3000, 3900)), browInnerUp: 0.05 + 0.45 * ramp(t, 4100, 5000, 100), eyeWideLeft: 0.05 + 0.3 * ramp(t, 4100, 5000, 100), eyeWideRight: 0.05 + 0.3 * ramp(t, 4100, 5000, 100) },
    }),
  });
  assert.deepEqual(names(ev), ['smile']);
});

test('no face expressions in the first moments (baseline still warming up)', () => {
  const ev = run({ face: (t) => ({ bs: smileBS(0.3 * ramp(t, 0, 900, 50)) }) });
  assert.deepEqual(names(ev), []);
});

// ---------------------------------------------------------------------------
// head
// ---------------------------------------------------------------------------
const sine = (t, t0, t1, amp, hz) => (t >= t0 && t <= t1 ? amp * Math.sin((2 * Math.PI * hz * (t - t0)) / 1000) : 0);

test('nodding -> ✅ once, even if the nodding goes on', () => {
  assert.deepEqual(names(run({ face: (t) => ({ pitch: sine(t, 3000, 6000, 6, 2.2) }) })), ['nod']);
});

test('a single quick nod while listening -> ✅', () => {
  assert.deepEqual(names(run({ face: (t) => ({ pitch: sine(t, 3000, 3455, 9, 1.1) }) })), ['nod']);
});

test('head shake -> ❌; a glance to the side and back is not', () => {
  assert.deepEqual(names(run({ face: (t) => ({ yaw: sine(t, 3000, 5000, 8, 2) }) })), ['head_shake']);
  // as sensitive as a nod: the same small 3.5° movement counts for both
  assert.deepEqual(names(run({ face: (t) => ({ yaw: sine(t, 3000, 4600, 3.5, 2.5) }) })), ['head_shake']);
  assert.deepEqual(names(run({ face: (t) => ({ pitch: sine(t, 3000, 4600, 3.5, 2.5) }) })), ['nod']);
  assert.deepEqual(names(run({ face: (t) => ({ yaw: 18 * ramp(t, 3000, 3600, 200) }) })), []);
});

test('nodding along while laughing is not reported as a nod', () => {
  const ev = run({
    face: (t) => {
      const o = ramp(t, 3000, 6000, 200);
      return { bs: { ...smileBS(0.55 * o), ...sq(0.3 * o), jawOpen: 0.03 + o * (0.22 + 0.12 * Math.abs(Math.sin(t / 45))) }, pitch: sine(t, 3600, 5600, 5, 3) };
    },
  });
  assert.ok(!names(ev).includes('nod'), names(ev).join(','));
  assert.ok(names(ev).some((n) => n.startsWith('laugh')), names(ev).join(','));
});

// ---------------------------------------------------------------------------
// hands
// ---------------------------------------------------------------------------
const AT = [0.68, 0.85];

test('thumbs up -> one 👍; the fist passed through on the way is not ✊', () => {
  const ev = run({
    hands: (t) => {
      if (t < 2500 || t > 7000) return [];
      if (t < 2900) return [placeHand(handPoints(POSES.fist), { at: AT })];
      return [placeHand(thumbHand(true), { at: AT })];
    },
  });
  assert.deepEqual(names(ev), ['thumbs_up']);
});

test('every held hand pose maps to its emoji', () => {
  const poses = { victory: POSES.victory, pointing_up: POSES.pointing, open_palm: POSES.open, fist: POSES.fist };
  for (const [name, pose] of Object.entries(poses)) {
    const ev = run({ hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(handPoints(pose), { at: AT })] : []) });
    assert.deepEqual(names(ev), [name], name);
  }
  const down = run({ hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(thumbHand(false), { at: [0.8, 0.5] })] : []) });
  assert.deepEqual(names(down), ['thumbs_down']);
});

test('a pose flashed too briefly, or while the hand is moving, is not reported', () => {
  assert.deepEqual(names(run({ hands: (t) => (t >= 3000 && t <= 3200 ? [placeHand(handPoints(POSES.victory), { at: AT })] : []) })), []);
  const moving = run({
    hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(handPoints(POSES.victory), { at: [0.6 + 0.15 * Math.sin(t / 150), AT[1]] })] : []),
  });
  assert.deepEqual(names(moving), []);
});

test('hand gestures made while turned away from the camera are not reactions', () => {
  // turned to someone beside the laptop, looking at them
  const ev = run({ face: () => ({ yaw: 50, gaze: [90, 5] }), hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(thumbHand(true), { at: AT })] : []) });
  assert.deepEqual(names(ev), []);
  assert.deepEqual(names(run({ face: null, hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(thumbHand(true), { at: AT })] : []) })), []);
});

test('real-video lookalikes: a cupped gesturing hand with the thumb up, or a 👍 resting in the lap, is not 👍', () => {
  // fingers only half curled (a cupped hand seen from the side while explaining)
  const cupped = run({ hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(thumbHand(true, 55), { at: AT })] : []) });
  assert.deepEqual(names(cupped), []);
  // a proper thumbs up, but down in the lap (far below the chin)
  const lap = run({ face: () => ({}), hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(thumbHand(true), { at: [0.6, 1.0], scale: 0.07 })] : []) });
  assert.deepEqual(names(lap), []);
});

test('head bobbing while talking is not a head shake or a nod', () => {
  const jaw = talkJaw(2500, 7000);
  const ev = run({ face: (t) => ({ bs: { jawOpen: jaw(t) }, yaw: sine(t, 3000, 4600, 3.5, 2.5), pitch: sine(t, 4800, 6400, 3.5, 2.5) }) });
  assert.deepEqual(names(ev), []);
});

test('waving -> 👋 once, and the open hand is not also ✋', () => {
  const ev = run({
    hands: (t) => (t >= 2500 && t <= 6500 ? [placeHand(handPoints(POSES.open), { at: [0.8 + 0.06 * Math.sin((2 * Math.PI * 2.5 * t) / 1000), 0.62] })] : []),
  });
  assert.deepEqual(names(ev), ['wave']);
});

test('a side-to-side open hand at chest height (signing, gesturing) is not 👋', () => {
  const ev = run({
    hands: (t) => (t >= 2500 && t <= 6500 ? [placeHand(handPoints(POSES.open), { at: [0.72 + 0.06 * Math.sin((2 * Math.PI * 2.5 * t) / 1000), 0.97] })] : []),
  });
  assert.ok(!names(ev).includes('wave'), names(ev).join(','));
});

test('an open hand drifting while it swings (signing across the body, mouthing) is not 👋', () => {
  const ev = run({
    face: (t) => ({ bs: { jawOpen: t > 2400 && t < 5100 ? 0.05 + 0.2 * Math.abs(Math.sin(t / 37)) : 0.03 } }),
    hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(handPoints(POSES.open), { at: [0.68 + (t - 2500) / 10000 + 0.05 * Math.sin((2 * Math.PI * 3 * t) / 1000), 0.62] })] : []),
  });
  assert.ok(!names(ev).includes('wave'), names(ev).join(','));
});

test('clapping -> 👏 once', () => {
  const clapHands = (t) => {
    if (t < 2500 || t > 6000) return [];
    const gap = 0.07 + 0.06 * Math.cos((2 * Math.PI * 2.5 * t) / 1000);
    return [
      placeHand(handPoints(POSES.open), { at: [0.5 - gap, 0.85], side: 'Left' }),
      placeHand(handPoints(POSES.open), { at: [0.5 + gap, 0.85], side: 'Right', mirrorX: true }),
    ];
  };
  assert.deepEqual(names(run({ hands: clapHands })), ['clap']);
});

test('two raised open hands -> 🙌 (not ✋ ✋)', () => {
  const ev = run({
    hands: (t) =>
      t >= 2500 && t <= 5000
        ? [
            placeHand(handPoints(POSES.open), { at: [0.25, 0.42], side: 'Left' }),
            placeHand(handPoints(POSES.open), { at: [0.75, 0.42], side: 'Right', mirrorX: true }),
          ]
        : [],
  });
  assert.deepEqual(names(ev), ['celebrate']);
});

test('palms together -> 🙏', () => {
  const ev = run({
    hands: (t) =>
      t >= 2500 && t <= 5000
        ? [
            placeHand(handPoints(POSES.open), { at: [0.49, 0.95], side: 'Left' }),
            placeHand(handPoints(POSES.open), { at: [0.51, 0.95], side: 'Right', mirrorX: true }),
          ]
        : [],
  });
  assert.deepEqual(names(ev), ['pray']);
});

test('finger on the lips -> 🤫', () => {
  const g = faceGeom();
  const pts = handPoints(POSES.pointing);
  const at = wristFor(pts, 8, g.mouth);
  assert.deepEqual(names(run({ hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(pts, { at })] : []) })), ['shush']);
});

test('hand on chin, still -> 🤔; a hand passing the chin is not', () => {
  const g = faceGeom();
  const pts = handPoints(POSES.chin);
  const at = wristFor(pts, 8, [g.chin[0] + 0.02, g.chin[1]]);
  assert.deepEqual(names(run({ hands: (t) => (t >= 2500 && t <= 5000 ? [placeHand(pts, { at })] : []) })), ['thinking']);
  const passing = run({ hands: (t) => (t >= 2500 && t <= 4000 ? [placeHand(pts, { at: [at[0] + 0.25 * Math.sin(t / 300), at[1]] })] : []) });
  assert.deepEqual(names(passing), []);
});

test('facepalm: a flat hand laid over the eyes, held -> 🤦', () => {
  const g = faceGeom();
  const pts = handPoints(POSES.open);
  const at = wristFor(pts, 9, g.eyes, 0.2);
  const ev = run({ hands: (t) => (t >= 3000 && t <= 5500 ? [placeHand(pts, { at, scale: 0.2 })] : []) });
  assert.deepEqual(names(ev), ['facepalm']);
});

test('other gestures in front of the face are not 🤦', () => {
  const g = faceGeom();
  const hold = (pts, idx, scale) => {
    const at = wristFor(pts, idx, g.eyes, scale);
    return names(run({ hands: (t) => (t >= 3000 && t <= 5500 ? [placeHand(pts, { at, scale })] : []) }));
  };
  // a pose held up in front of the face (✌️ 👍 ✊)
  for (const pts of [handPoints(POSES.victory), thumbHand(true), handPoints(POSES.fist)]) {
    assert.ok(!hold(pts, 9, 0.2).includes('facepalm'), 'pose');
  }
  // an open hand held out towards the camera (much bigger than the face)
  assert.ok(!hold(handPoints(POSES.open), 9, 0.36).includes('facepalm'), 'held out');
  // fingers pointing sideways across the face (not laid over the forehead)
  const sideways = handPoints(POSES.open).map(([x, y, z]) => [y, -x, z]);
  assert.ok(!hold(sideways, 9, 0.2).includes('facepalm'), 'sideways');
});

test('blow a kiss: fingertips to puckered lips, then away -> 😘', () => {
  const g = faceGeom();
  const pts = handPoints(POSES.open);
  const atLips = wristFor(pts, 12, g.mouth);
  const ev = run({
    face: (t) => (t >= 2800 && t <= 3700 ? { bs: { mouthPucker: 0.7 } } : {}),
    hands: (t) => {
      if (t < 3000 || t > 4200) return [];
      if (t < 3300) return [placeHand(pts, { at: atLips })];
      const k = Math.min(1, (t - 3300) / 400);
      return [placeHand(pts, { at: [atLips[0] + 0.3 * k, atLips[1] + 0.1 * k] })];
    },
  });
  assert.deepEqual(names(ev), ['blow_kiss']);
});

// ---------------------------------------------------------------------------
// plumbing
// ---------------------------------------------------------------------------
test('disabled actions are never emitted', () => {
  const ev = run({ setup: (r) => r.disabled.add('smile'), face: (t) => ({ bs: smileBS(0.25 * ramp(t, 3000, 4600)) }) });
  assert.deepEqual(names(ev), []);
});

test('Oscillation counts consistent swings and ignores a one-off glance', () => {
  const o = new Oscillation({ hysteresis: 2 });
  for (let t = 0; t <= 2000; t += 33) o.push(t, 6 * Math.sin((2 * Math.PI * 2 * t) / 1000));
  assert.ok(o.swings({ minAmp: 4, maxDur: 600 }).count >= 3);
  const g = new Oscillation({ hysteresis: 2 });
  for (let t = 0; t <= 2000; t += 33) g.push(t, t > 500 && t < 1000 ? 16 : Math.sin(t) * 2.5);
  assert.ok(g.swings({ minAmp: 4, maxDur: 600 }).count < 3);
});

test('Baseline is a median and can be frozen', () => {
  const b = new Baseline({ sampleEveryMs: 0, minSamples: 3 });
  [1, 2, 3, 100].forEach((v, i) => b.push(i, { x: v }));
  b.push(10, { x: 999 }, true);
  assert.equal(b.values().x, 3);
  assert.ok(b.ready);
});

void clamp01;
void NEUTRAL;

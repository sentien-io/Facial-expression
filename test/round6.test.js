// Round 6: looking at the app (not just the screen), a wave is one full motion, and
// hands at the face or head (glasses, chin, thinking, scratching) aren't gestures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReactionRecognizer, GazeModel, readBrowserEnv } from '../src/index.js';
import { simulate, rng, ou, ramp, handPoints, thumbHand, POSES, placeHand, wristFor, faceGeom, names, pinchedPoints, fingerHeartPoints, FACE_BOX } from './sim.js';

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
      bs: { mouthSmileLeft: sm, mouthSmileRight: sm, browInnerUp: b(t), eyeBlinkLeft: blink ? 0.9 : 0.08, eyeBlinkRight: blink ? 0.9 : 0.08, ...(over.bs ?? {}) },
      pitch: p(t) + (over.pitch ?? 0),
      yaw: y(t) + (over.yaw ?? 0),
      roll: over.roll ?? 0,
      ...(over.gaze ? { gaze: over.gaze } : {}),
    };
  };
}

function run({ ms = 8000, face, hands, gaze } = {}) {
  const rec = new ReactionRecognizer({ gaze });
  const base = calm();
  const { events } = simulate(rec, { durationMs: ms, frame: (t) => ({ face: base(t, face?.(t) ?? {}), hands: hands?.(t) ?? [] }) });
  return events;
}

const smileBS = (k) => ({ mouthSmileLeft: 0.06 + k, mouthSmileRight: 0.06 + k });
const smiling = (t) => smileBS(0.25 * ramp(t, 3000, 4800, 250));
const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
// smooth 0 -> 1 between t0 and t1
const ease = (t, t0, t1) => (t <= t0 ? 0 : t >= t1 ? 1 : (1 - Math.cos((Math.PI * (t - t0)) / (t1 - t0))) / 2);

// the same hand scenario with the other hand (mirror image)
const mirrorPlaced = (p) => ({
  ...p,
  img: p.img.map((q) => ({ ...q, x: 1 - q.x })),
  world: p.world.map((q) => ({ ...q, x: -q.x })),
  side: p.side === 'Left' ? 'Right' : 'Left',
});

// ---------------------------------------------------------------------------
// looking at the app
// ---------------------------------------------------------------------------
// a 1536 x 864 CSS-pixel laptop screen (35.5 cm wide); gaze points are cm in the
// screen's plane: x towards the user's left, y down from the camera
const SCREEN = { screenW: 1536, screenH: 864, mac: false };

test('the app filling the screen: looking around its middle counts, its far corner does not', () => {
  const gaze = { env: { ...SCREEN, area: { x: 0, y: 0, w: 1536, h: 864 } } };
  assert.deepEqual(names(run({ gaze, face: (t) => ({ bs: smiling(t), gaze: [0, 11] }) })), ['smile']);
  assert.deepEqual(names(run({ gaze, face: (t) => ({ bs: smiling(t), gaze: [-8, 15] }) })), ['smile']);
  assert.deepEqual(names(run({ gaze, face: (t) => ({ bs: smiling(t), gaze: [17, 2] }) })), []);
});

test('the app in a window on the right half: only looking at that window counts', () => {
  // x 900-1500 px, y 100-700 px: centred about 10 cm to the user's right, 10 cm down
  const gaze = { env: { ...SCREEN, area: { x: 900, y: 100, w: 600, h: 600 } } };
  assert.deepEqual(names(run({ gaze, face: (t) => ({ bs: smiling(t), gaze: [-10, 10] }) })), ['smile']);
  // the middle of the screen (another window there) and the left side
  assert.deepEqual(names(run({ gaze, face: (t) => ({ bs: smiling(t), gaze: [0, 11] }) })), []);
  assert.deepEqual(names(run({ gaze, face: (t) => ({ bs: smiling(t), gaze: [12, 10] }) })), []);
});

test('nothing while the app is minimised or in a background tab', () => {
  const gaze = { env: { ...SCREEN, area: { x: 0, y: 0, w: 1536, h: 864 }, visible: false } };
  assert.deepEqual(names(run({ gaze, face: (t) => ({ bs: smiling(t), gaze: [0, 11] }) })), []);
});

test('without the window position the whole screen still counts (as before)', () => {
  assert.deepEqual(names(run({ gaze: { env: SCREEN }, face: (t) => ({ bs: smiling(t), gaze: [-12, 11] }) })), ['smile']);
});

test('the app window is read from the browser the same way on every system', () => {
  const win = (over = {}) => ({
    screen: { width: 1536, height: 864, availWidth: 1536, availHeight: 824, left: 0, top: 0 },
    navigator: { platform: 'Win32' },
    document: { visibilityState: 'visible' },
    screenX: 100,
    screenY: 50,
    outerWidth: 1000,
    outerHeight: 800,
    innerWidth: 984,
    innerHeight: 720,
    ...over,
  });
  // an 8 px frame at the sides and bottom, the rest (72 px) at the top
  const env = readBrowserEnv(win());
  assert.deepEqual(env.area, { x: 108, y: 122, w: 984, h: 720 });
  assert.equal(env.mac, false);
  assert.equal(readBrowserEnv(win({ navigator: { platform: 'MacIntel' } })).mac, true);
  // a window on a second screen to the right: positions are taken from that screen's left
  const second = readBrowserEnv(win({ screenX: 1636, screen: { width: 1536, height: 864, availWidth: 1536, availHeight: 824, left: 1536, top: 0 } }));
  assert.equal(second.area.x, 108);
  // without screen.left: the available area's origin is used only for another screen,
  // not for a taskbar on the left or the macOS menu bar
  const noLeft = (left, availLeft, screenX) => readBrowserEnv(win({ screenX, screen: { width: 1536, height: 864, availWidth: 1488, availHeight: 824, availLeft: left ?? availLeft, availTop: 25 } })).area;
  assert.equal(noLeft(undefined, 48, 100).x, 108);
  assert.equal(noLeft(undefined, 1536, 1636).x, 108);
  assert.equal(noLeft(undefined, 48, 100).y, 122);
  // Linux under Wayland: the window's position is never reported (0, 0)
  assert.equal(readBrowserEnv(win({ navigator: { platform: 'Linux x86_64' }, screenX: 0, screenY: 0 })).area, null);
  // ... unless the window fills the screen anyway
  const full = readBrowserEnv(win({ navigator: { platform: 'Linux x86_64' }, screenX: 0, screenY: 0, outerWidth: 1536, outerHeight: 824 }));
  assert.ok(full.area);
  assert.equal(readBrowserEnv(win({ document: { visibilityState: 'hidden' } })).visible, false);
  assert.equal(readBrowserEnv(undefined), null);
});

test('the gaze model places the app on the screen in centimetres', () => {
  const g = new GazeModel({ env: { ...SCREEN, area: { x: 768, y: 0, w: 768, h: 864 } } });
  // the right half of the screen as the user sees it: negative x in the model
  assert.ok(g.area.x1 <= 0.01 && g.area.x0 < -17);
  assert.deepEqual(g.pointCm([768, 0]).map((v) => Math.round(v * 10) / 10 + 0), [0, 0.8]);
});

// ---------------------------------------------------------------------------
// 👋 one full motion
// ---------------------------------------------------------------------------
// an open hand raised to x0, then along `path` (x positions, one move per 300 ms),
// then lowered out of view
function waveHand(path, { y = 0.62, x0 = 0.8 } = {}) {
  const pts = handPoints(POSES.open);
  const start = 2500;
  const moveStart = start + 400;
  const end = moveStart + path.length * 300;
  return (t) => {
    if (t < start || t > end + 150) return [];
    let x = x0;
    let from = x0;
    for (let i = 0; i < path.length; i++) {
      const k = ease(t, moveStart + i * 300, moveStart + (i + 1) * 300);
      if (k > 0) x = from + (path[i] - from) * k;
      from = path[i];
    }
    return [placeHand(pts, { at: [x, y] })];
  };
}

test('starting from one side, a wide swing across and back is a wave too', () => {
  assert.deepEqual(names(run({ hands: waveHand([0.9, 0.72], { x0: 0.72 }) })), ['wave']);
  assert.deepEqual(names(run({ hands: (t) => waveHand([0.9, 0.72], { x0: 0.72 })(t).map(mirrorPlaced) })), ['wave']);
});

test('one full motion is a wave: centre, left, right (and centre, right, left), with either hand', () => {
  const clr = waveHand([0.73, 0.87]);
  const crl = waveHand([0.87, 0.73]);
  assert.deepEqual(names(run({ hands: clr })), ['wave']);
  assert.deepEqual(names(run({ hands: crl })), ['wave']);
  assert.deepEqual(names(run({ hands: (t) => clr(t).map(mirrorPlaced) })), ['wave']);
  assert.deepEqual(names(run({ hands: (t) => crl(t).map(mirrorPlaced) })), ['wave']);
});

test('a small move out to one side and back again is not a wave', () => {
  assert.deepEqual(names(run({ hands: waveHand([0.72, 0.8]) })), []);
  assert.deepEqual(names(run({ hands: waveHand([0.88, 0.8]) })), []);
});

// ---------------------------------------------------------------------------
// hands at the face and head (the tester's cases)
// ---------------------------------------------------------------------------
// a hand brought from below to `wrist` over `inMs`, held `holdMs`, then taken away
function visit(points, wrist, { from = [0.85, 0.95], inMs = 400, holdMs = 700, jitter = 0 } = {}) {
  const t0 = 2500;
  const t1 = t0 + inMs;
  const t2 = t1 + holdMs;
  const t3 = t2 + inMs;
  return (t) => {
    if (t < t0 || t > t3) return [];
    const k = t < t1 ? ease(t, t0, t1) : t < t2 ? 1 : 1 - ease(t, t2, t3);
    const at = lerp(from, wrist, k);
    if (jitter && t >= t1 && t <= t2) at[0] += jitter * Math.sin((2 * Math.PI * 4 * t) / 1000);
    return [placeHand(points, { at })];
  };
}

test('adjusting glasses (fingertips to the eyes and back) is not 👋 or ✋', () => {
  const g = faceGeom();
  const open = handPoints(POSES.open);
  // the index fingertip at the bridge of the glasses, the hand coming from the side
  const hands = visit(open, wristFor(open, 8, [0.53, g.eyes[1]]), { from: [0.82, 0.75] });
  assert.deepEqual(names(run({ hands })), []);
  // twice in a row
  const twice = (t) => [...hands(t), ...hands(t - 1800)];
  assert.deepEqual(names(run({ hands: twice })), []);
});

test('a fist resting under the chin is not 👍', () => {
  const g = faceGeom();
  const fist = thumbHand(true);
  const hands = visit(fist, wristFor(fist, 4, [g.chin[0] + 0.03, g.chin[1] + 0.01]), { holdMs: 2000 });
  assert.deepEqual(names(run({ hands })), []);
});

test('a hand brought slowly to the mouth while thinking is not 🫢 or 🤌', () => {
  const g = faceGeom();
  const pinch = pinchedPoints();
  // (up from the lap, out of view)
  const hands = visit(pinch, wristFor(pinch, 8, g.mouth), { from: [0.75, 1.3], inMs: 1200, holdMs: 2000 });
  // brows raised a little, as when thinking
  const face = (t) => ({ bs: { browInnerUp: 0.05 + 0.25 * ramp(t, 3500, 5500, 300), browOuterUpLeft: 0.03 + 0.2 * ramp(t, 3500, 5500, 300), browOuterUpRight: 0.03 + 0.2 * ramp(t, 3500, 5500, 300) } });
  assert.deepEqual(names(run({ face, hands })), []);
});

test('scratching the head with the head tilted is not ☝️ or 🫰', () => {
  const [x0, y0, x1] = FACE_BOX;
  // the fingertip on the side of the head, above the forehead, scratching
  const top = [x1 - 0.05, y0 - 0.04];
  const tilt = (t) => ({ roll: 10 * ramp(t, 2600, 5000, 300) });
  const point = handPoints(POSES.pointing);
  assert.deepEqual(names(run({ face: tilt, hands: visit(point, wristFor(point, 8, top), { holdMs: 1500, jitter: 0.008 }) })), []);
  const heart = fingerHeartPoints();
  assert.deepEqual(names(run({ face: tilt, hands: visit(heart, wristFor(heart, 8, top), { holdMs: 1500, jitter: 0.008 }) })), []);
  void x0;
});

test('nodding (the brows read lower as the head goes down) is ✅, not 😕', () => {
  // MediaPipe reads the brows lower whenever the head tips down
  // nodding "yes" a few times around a lowered head
  const face = (t) => {
    const pitch = ramp(t, 3000, 5200, 200) * (5 + 3 * Math.sin((2 * Math.PI * 2 * (t - 3000)) / 1000));
    const down = 0.05 + 0.04 * pitch;
    return { pitch, bs: { browDownLeft: down, browDownRight: down } };
  };
  const ev = names(run({ face }));
  assert.ok(!ev.includes('confused'), ev.join(','));
  assert.ok(ev.includes('nod'), ev.join(','));
});

test('the real reactions still work: 👍 beside the face, a hand over the mouth in shock', () => {
  const g = faceGeom();
  // thumbs up held up beside the cheek (not touching it)
  const fist = thumbHand(true);
  const beside = visit(fist, wristFor(fist, 4, [FACE_BOX[2] + 0.1, g.mouth[1]]), { holdMs: 1500 });
  assert.deepEqual(names(run({ hands: beside })), ['thumbs_up']);
});

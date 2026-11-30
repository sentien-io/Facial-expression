// Simulator for the action recognizer: MediaPipe-shaped face/hand results on a
// timeline, plus a conversation-noise generator.
import { BLENDSHAPES } from '../src/face/pose.js';
import { headAxes, eyeRay, irisFor } from '../src/face/gaze.js';

export const W = 640;
export const H = 480;

// ---- random ------------------------------------------------------------------
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// smooth random walk pulled back to a mean (Ornstein-Uhlenbeck)
export function ou(rand, { mean = 0, sd = 0.05, tauMs = 800 }) {
  let v = mean;
  let last = 0;
  return (t) => {
    const dt = Math.max(1, t - last);
    last = t;
    const k = Math.min(1, dt / tauMs);
    v += (mean - v) * k + sd * Math.sqrt(2 * k) * (rand() * 2 - 1) * 1.7;
    return v;
  };
}

export const ramp = (t, t0, t1, rise = 150) => {
  if (t < t0 || t > t1) return 0;
  return Math.min(1, (t - t0) / rise, (t1 - t) / rise);
};
export const clamp01 = (v) => Math.max(0, Math.min(1, v));

// ---- face ----------------------------------------------------------------------
export const NEUTRAL = {
  mouthSmileLeft: 0.05,
  mouthSmileRight: 0.05,
  jawOpen: 0.03,
  browDownLeft: 0.05,
  browDownRight: 0.05,
  browInnerUp: 0.05,
  browOuterUpLeft: 0.03,
  browOuterUpRight: 0.03,
  eyeBlinkLeft: 0.08,
  eyeBlinkRight: 0.08,
  eyeSquintLeft: 0.25,
  eyeSquintRight: 0.25,
  eyeWideLeft: 0.05,
  eyeWideRight: 0.05,
  mouthPucker: 0.05,
  mouthFunnel: 0.02,
  eyeLookDownLeft: 0.05,
  eyeLookDownRight: 0.05,
};

function matrix(pitch = 0, yaw = 0, roll = 0) {
  const r = (d) => (d * Math.PI) / 180;
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(r(pitch)), Math.sin(r(pitch)), Math.cos(r(yaw)), Math.sin(r(yaw)), Math.cos(r(roll)), Math.sin(r(roll))];
  const R = [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
  const d = new Array(16).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) d[j * 4 + i] = R[i][j];
  d[14] = -40;
  d[15] = 1;
  return { rows: 4, columns: 4, data: d };
}

export const FACE_BOX = [0.36, 0.15, 0.64, 0.6];

// Where a simulated person looks by default: the middle of a laptop screen
// (cm in the screen's plane: x right in the camera image, y down from the camera).
export const SCREEN_MIDDLE = [0, 11];

// face box in normalized coords; `drop` moves the face down (head lowering);
// `gaze` is the point the eyes look at (the eyes turn to it, up to 35 deg);
// `eyeBias` (deg) is a personal offset of where the iris sits
export function faceResult({ bs = {}, pitch = 0, yaw = 0, roll = 0, box = FACE_BOX, drop = 0, gaze = SCREEN_MIDDLE, eyeBias = [0, 0] } = {}) {
  const [x0, y00, x1, y10] = box;
  const y0 = y00 + drop;
  const y1 = y10 + drop;
  const lm = Array.from({ length: 478 }, (_, i) => ({
    x: x0 + ((i % 22) / 21) * (x1 - x0),
    y: y0 + (Math.floor(i / 22) / 21) * (y1 - y0),
    z: 0,
  }));
  const cx = (x0 + x1) / 2;
  const at = (fx, fy) => ({ x: x0 + fx * (x1 - x0), y: y0 + fy * (y1 - y0), z: 0 });
  lm[13] = at(0.5, 0.74);
  lm[14] = at(0.5, 0.77);
  lm[152] = at(0.5, 0.97);
  lm[159] = at(0.32, 0.4);
  lm[386] = at(0.68, 0.4);
  lm[234] = { x: x0, y: (y0 + y1) / 2, z: 0 };
  lm[454] = { x: x1, y: (y0 + y1) / 2, z: 0 };
  void cx;
  const m = matrix(pitch, yaw, roll);
  placeEyes(lm, m, box, gaze, eyeBias);
  const scores = { ...NEUTRAL, ...bs };
  return {
    faceLandmarks: [lm],
    faceBlendshapes: [{ categories: BLENDSHAPES.map((n) => ({ categoryName: n, score: clamp01(scores[n] ?? 0.02) })) }],
    facialTransformationMatrixes: [m],
  };
}

// eye corners (33/133, 362/263) around the eye centres, irises (468, 473) turned
// towards the gaze point
function placeEyes(lm, m, box, gaze, eyeBias) {
  const axes = headAxes(m);
  const n2 = (v) => {
    const l = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / l, v[1] / l];
  };
  const r2 = n2(axes.right);
  const d2 = n2(axes.down);
  const ew = 0.2 * (box[2] - box[0]) * W; // eye width, px
  const eyes = [
    [lm[159], 33, 133, 468],
    [lm[386], 362, 263, 473],
  ];
  const at = (px) => ({ x: px[0] / W, y: px[1] / H, z: 0 });
  for (const [c, a, b] of eyes) {
    const mid = [c.x * W, c.y * H];
    lm[a] = at([mid[0] - (ew / 2) * r2[0], mid[1] - (ew / 2) * r2[1]]);
    lm[b] = at([mid[0] + (ew / 2) * r2[0], mid[1] + (ew / 2) * r2[1]]);
  }
  for (const [, , , i] of eyes) delete lm[i];
  const ray = eyeRay(lm, m, W, H);
  const want = [gaze[0] - ray.eye[0], gaze[1] - ray.eye[1], -ray.eye[2]];
  const off = irisFor(axes, want.map((v) => v / Math.hypot(...want)));
  // a personal offset: the iris sits a little turned
  const s = 2.5;
  const turn = (o, deg) => Math.sin(Math.asin(Math.max(-0.95, Math.min(0.95, o * s))) + (deg * Math.PI) / 180) / s;
  const ox = turn(off.x, eyeBias[0]);
  const oy = turn(off.y, eyeBias[1]);
  for (const [c, , , i] of eyes) {
    const mid = [c.x * W, c.y * H];
    lm[i] = at([mid[0] + ox * ew * r2[0] + oy * ew * d2[0], mid[1] + ox * ew * r2[1] + oy * ew * d2[1]]);
  }
}

// several faces in one FaceLandmarker result
export function facesResult(specs) {
  const all = specs.map((sp) => faceResult(sp));
  return {
    faceLandmarks: all.flatMap((r) => r.faceLandmarks),
    faceBlendshapes: all.flatMap((r) => r.faceBlendshapes),
    facialTransformationMatrixes: all.flatMap((r) => r.facialTransformationMatrixes),
  };
}

// mouth / chin positions in normalized coords for a face box
export const faceGeom = (box = [0.36, 0.15, 0.64, 0.6], drop = 0) => {
  const [x0, y0, x1, y1] = box;
  const at = (fx, fy) => [x0 + fx * (x1 - x0), y0 + drop + fy * (y1 - y0)];
  return { mouth: at(0.5, 0.755), chin: at(0.5, 0.97), eyes: at(0.5, 0.4), width: x1 - x0 };
};

// ---- hands ------------------------------------------------------------------------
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

const BASE_SPEC = {
  thumb: { base: [-0.35, -0.25], dir: -45, bend: 0 },
  index: { base: [-0.3, -1.0], dir: 0, bend: 0 },
  middle: { base: [0, -1.05], dir: 0, bend: 0 },
  ring: { base: [0.3, -1.0], dir: 0, bend: 0 },
  pinky: { base: [0.55, -0.85], dir: 0, bend: 0 },
};

export function handPoints(over = {}) {
  const spec = {};
  for (const k of Object.keys(BASE_SPEC)) spec[k] = { ...BASE_SPEC[k], ...(over[k] ?? {}) };
  const lm = new Array(21);
  lm[0] = [0, 0, 0];
  chain([...spec.thumb.base, 0], spec.thumb.dir, spec.thumb.bend, [0.35, 0.3, 0.25]).forEach((p, i) => (lm[1 + i] = p));
  ['index', 'middle', 'ring', 'pinky'].forEach((n, fi) => {
    const f = spec[n];
    chain([...f.base, 0], f.dir, f.bend, [0.4, 0.25, 0.2]).forEach((p, i) => (lm[5 + fi * 4 + i] = p));
  });
  return lm;
}

export const POSES = {
  open: {},
  victory: { index: { dir: -12 }, middle: { dir: 12 }, ring: { bend: 110 }, pinky: { bend: 110 }, thumb: { dir: 20, bend: 70 } },
  pointing: { middle: { bend: 110 }, ring: { bend: 110 }, pinky: { bend: 110 }, thumb: { dir: 20, bend: 70 } },
  fist: { index: { bend: 110 }, middle: { bend: 110 }, ring: { bend: 110 }, pinky: { bend: 110 }, thumb: { dir: 20, bend: 70 } },
  chin: { index: { bend: 30 }, middle: { bend: 110 }, ring: { bend: 110 }, pinky: { bend: 110 }, thumb: { dir: -80, bend: 0 } },
  relaxed: { index: { bend: 45 }, middle: { bend: 50 }, ring: { bend: 55 }, pinky: { bend: 60 }, thumb: { dir: -30, bend: 20 } },
  heartHalf: { index: { dir: 60, bend: 50 }, middle: { bend: 80 }, ring: { bend: 90 }, pinky: { bend: 90 }, thumb: { dir: 80, bend: 10 } },
};

// sideways fist with thumb up / down
export function thumbHand(up = true, bend = 100) {
  const lm = new Array(21);
  lm[0] = [0, 0, 0];
  chain([0.25, -0.35, 0], up ? 0 : 180, 0, [0.35, 0.3, 0.25]).forEach((p, i) => (lm[1 + i] = p));
  [[0.9, -0.55], [0.95, -0.25], [0.9, 0.05], [0.8, 0.3]].forEach((b, fi) => {
    chain([...b, 0], 90, bend, [0.4, 0.25, 0.2]).forEach((p, i) => (lm[5 + fi * 4 + i] = p));
  });
  return lm;
}

// one hand in a HandLandmarkerResult-like object
// at: wrist position (normalized); scale: normalized size of one abstract unit
export function placeHand(points, { at = [0.5, 0.85], scale = 0.13, side = 'Left', score = 0.95, mirrorX = false } = {}) {
  const sx = mirrorX ? -1 : 1;
  return {
    img: points.map(([x, y, z]) => ({ x: at[0] + sx * x * scale, y: at[1] + y * scale * (W / H), z: z * scale })),
    world: points.map(([x, y, z]) => ({ x: sx * x * 0.04, y: y * 0.04, z: z * 0.04 })),
    side,
    score,
  };
}

export function handsResult(hands) {
  if (!hands?.length) return null;
  return {
    landmarks: hands.map((h) => h.img),
    worldLandmarks: hands.map((h) => h.world),
    handedness: hands.map((h) => [{ categoryName: h.side, score: h.score }]),
  };
}

// wrist position that puts landmark `idx` of `points` at target (normalized)
export function wristFor(points, idx, target, scale = 0.13) {
  return [target[0] - points[idx][0] * scale, target[1] - points[idx][1] * scale * (W / H)];
}

// ---- runner ---------------------------------------------------------------------
// frame(t) -> { face?: faceSpec | null, faces?: [faceSpec], hands?: [placedHand] }
// A live person is never perfectly still: unless `still` is set (for the run, or
// on one face spec, e.g. a poster), each face sways slightly from side to side.
export function simulate(rec, { durationMs, fps = Number(process.env.SIM_FPS) || 30, frame, start = 0, still = false }) {
  const events = [];
  const states = [];
  for (let t = start; t <= start + durationMs; t += 1000 / fps) {
    const f = frame(t) ?? {};
    const specs = f.faces ?? (f.face ? [f.face] : []);
    const dx = 0.01 * Math.sin((2 * Math.PI * t) / 2000);
    const sway = (sp) => (still || sp.still ? sp : { ...sp, box: (sp.box ?? FACE_BOX).map((v, i) => (i % 2 === 0 ? v + dx : v)) });
    const res = rec.update({
      face: specs.length ? facesResult(specs.map(sway)) : null,
      hands: handsResult(f.hands),
      width: W,
      height: H,
      timestamp: t,
    });
    for (const e of res.events) events.push({ ...e, t: Math.round(t) });
    states.push(res.state);
  }
  return { events, states };
}

export const names = (events) => events.map((e) => e.name);

// ---- conversation noise -------------------------------------------------------------
// Natural, non-deliberate behaviour: talking with jaw movement, small smiles and
// brow emphasis while speaking, blinks, small head motion, glances down/aside,
// a gesturing hand. Should produce no actions.
export function conversation(seed, { withHand = true } = {}) {
  const rand = rng(seed);
  const segs = [];
  let t = 0;
  let talking = rand() < 0.5;
  while (t < 600000) {
    const len = talking ? 2000 + rand() * 6000 : 1500 + rand() * 5000;
    segs.push({ t0: t, t1: t + len, talking });
    t += len;
    talking = !talking;
  }
  const segAt = (tt) => segs.find((s) => tt >= s.t0 && tt < s.t1);
  const smile = ou(rand, { mean: 0.07, sd: 0.03, tauMs: 900 });
  const browUp = ou(rand, { mean: 0.06, sd: 0.03, tauMs: 600 });
  const browDn = ou(rand, { mean: 0.06, sd: 0.025, tauMs: 900 });
  const pitch = ou(rand, { mean: 0, sd: 1.6, tauMs: 1200 });
  const yaw = ou(rand, { mean: 0, sd: 2.2, tauMs: 1500 });
  const roll = ou(rand, { mean: 0, sd: 1.0, tauMs: 1500 });
  const hx = ou(rand, { mean: 0.72, sd: 0.06, tauMs: 700 });
  const hy = ou(rand, { mean: 0.8, sd: 0.04, tauMs: 700 });
  const blinks = [];
  for (let b = 500; b < 600000; b += 1800 + rand() * 3500) blinks.push(b);
  const emphasis = []; // brow raises while talking
  const glances = []; // look down at notes / aside
  for (let g = 3000; g < 600000; g += 4000 + rand() * 9000) {
    if (rand() < 0.5) emphasis.push({ t0: g, t1: g + 250 + rand() * 500, a: 0.1 + rand() * 0.2 });
    else glances.push({ t0: g, t1: g + 700 + rand() * 1500, down: rand() < 0.6 });
  }
  const phase = rand() * 10;

  const frame = (tt) => {
    const s = segAt(tt);
    const blink = blinks.some((b) => tt >= b && tt < b + 120);
    const emph = s.talking ? emphasis.find((e) => tt >= e.t0 && tt < e.t1) : null;
    const gl = glances.find((g) => tt >= g.t0 && tt < g.t1);
    const sm = clamp01(smile(tt));
    const jaw = s.talking ? 0.04 + 0.22 * Math.abs(Math.sin((2 * Math.PI * 4.3 * tt) / 1000 + phase)) * (0.6 + 0.4 * Math.sin(tt / 700)) : 0.03;
    const lookDown = gl?.down ? 0.45 : 0.05;
    const aside = gl && !gl.down ? 0.55 * ramp(tt, gl.t0, gl.t1, 250) : 0; // the eyes lead the head
    // where the eyes rest: the screen, or (glancing) the desk or something beside it
    const k = gl ? ramp(tt, gl.t0, gl.t1, 150) : 0;
    const gaze = gl ? (gl.down ? [0, 11 + 40 * k] : [60 * k, 11]) : [0, 11];
    const bs = {
      mouthSmileLeft: sm + (s.talking ? 0.04 * Math.sin(tt / 230) : 0),
      mouthSmileRight: sm + (s.talking ? 0.04 * Math.cos(tt / 270) : 0),
      jawOpen: jaw,
      browInnerUp: clamp01(browUp(tt) + (emph ? emph.a * ramp(tt, emph.t0, emph.t1, 80) : 0)),
      browOuterUpLeft: clamp01(0.03 + (emph ? emph.a * 0.8 * ramp(tt, emph.t0, emph.t1, 80) : 0)),
      browOuterUpRight: clamp01(0.03 + (emph ? emph.a * 0.8 * ramp(tt, emph.t0, emph.t1, 80) : 0)),
      browDownLeft: clamp01(browDn(tt) + (gl?.down ? 0.12 : 0)),
      browDownRight: clamp01(browDn(tt) + (gl?.down ? 0.12 : 0)),
      eyeBlinkLeft: blink ? 0.92 : gl?.down ? 0.35 : 0.08,
      eyeBlinkRight: blink ? 0.9 : gl?.down ? 0.35 : 0.08,
      eyeLookDownLeft: lookDown,
      eyeLookDownRight: lookDown,
      eyeLookOutLeft: 0.02 + aside,
      eyeLookInRight: 0.02 + aside,
    };
    const face = {
      bs,
      gaze,
      pitch: pitch(tt) + (gl?.down ? 14 * ramp(tt, gl.t0, gl.t1, 250) : 0),
      yaw: yaw(tt) + (gl && !gl.down ? 16 * ramp(tt, gl.t0, gl.t1, 250) : 0),
      roll: roll(tt),
    };
    const hands = [];
    if (withHand && s.talking) {
      // a loosely open hand drifting around while talking
      hands.push(placeHand(handPoints(POSES.relaxed), { at: [hx(tt), hy(tt)], side: 'Left' }));
    }
    return { face, hands };
  };
  return { frame, segs };
}

// ---- extra hand shapes ----------------------------------------------------------
const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, 0];

// 🫰 index half bent, thumb tip tucked against the index's upper joint, rest curled
export function fingerHeartPoints() {
  const lm = handPoints({ index: { dir: 10, bend: 45 }, middle: { bend: 110 }, ring: { bend: 110 }, pinky: { bend: 110 } });
  const target = [lm[7][0] - 0.04, lm[7][1] + 0.02, 0];
  lm[1] = [-0.35, -0.25, 0];
  lm[2] = lerp(lm[1], target, 0.4);
  lm[3] = lerp(lm[1], target, 0.72);
  lm[4] = target;
  return lm;
}

// 🤌 all fingertips meeting at one point above the palm
export function pinchedPoints() {
  const lm = handPoints({});
  const T = [0.1, -1.75, 0];
  for (const [mcp, a, b, tip] of [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]) {
    lm[a] = lerp(lm[mcp], T, 0.45);
    lm[b] = lerp(lm[mcp], T, 0.75);
    lm[tip] = [T[0] + (mcp - 12) * 0.006, T[1], 0];
  }
  lm[1] = [-0.35, -0.25, 0];
  lm[2] = lerp(lm[1], T, 0.35);
  lm[3] = lerp(lm[1], T, 0.7);
  lm[4] = [T[0] - 0.03, T[1] + 0.03, 0];
  return lm;
}

// one half of a two-hand heart (the right half; mirror it for the left)
export function heartHalfPoints() {
  return handPoints({
    index: { dir: 35, bend: 55 },
    middle: { dir: 40, bend: 60 },
    ring: { dir: 45, bend: 70 },
    pinky: { dir: 50, bend: 80 },
    thumb: { base: [-0.35, -0.25], dir: 95, bend: 15 },
  });
}

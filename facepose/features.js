// Turns MediaPipe Face Landmarker output (52 blendshape scores + transformation
// matrix) into a small set of named features that expression rules refer to.

export const BLENDSHAPES = [
  '_neutral',
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'eyeBlinkLeft', 'eyeBlinkRight',
  'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
  'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight',
  'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight',
  'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthLeft',
  'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight',
  'mouthPucker', 'mouthRight', 'mouthRollLower', 'mouthRollUpper',
  'mouthShrugLower', 'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight',
  'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'noseSneerLeft', 'noseSneerRight',
];

// Accepts MediaPipe `faceBlendshapes[i]` ({categories:[{categoryName, score}]}),
// a bare categories array, or an already-built {name: score} map.
export function toScoreMap(blendshapes) {
  if (!blendshapes) return {};
  const cats = Array.isArray(blendshapes) ? blendshapes : blendshapes.categories;
  if (!cats) return { ...blendshapes };
  const map = {};
  for (const c of cats) map[c.categoryName] = c.score;
  return map;
}

// Remove a person's resting activation: (v - b) / (1 - b), clamped to 0..1.
export function applyBaseline(map, baseline) {
  if (!baseline) return map;
  const out = {};
  for (const [k, v] of Object.entries(map)) {
    const b = Math.min(0.9, Math.max(0, baseline[k] ?? 0));
    out[k] = Math.min(1, Math.max(0, (v - b) / (1 - b)));
  }
  return out;
}

// Median of each blendshape over several frames: a robust neutral baseline.
export function medianBaseline(maps) {
  const out = {};
  if (!maps.length) return out;
  for (const k of Object.keys(maps[0])) {
    const vals = maps.map((m) => m[k] ?? 0).sort((a, b) => a - b);
    out[k] = vals[Math.floor(vals.length / 2)];
  }
  return out;
}

const RAD = 180 / Math.PI;
const wrap90 = (a) => (a > 90 ? a - 180 : a < -90 ? a + 180 : a);

// Head pose (degrees) from MediaPipe's 4x4 facial transformation matrix
// (column-major `data`). Yaw = turn left/right, pitch = nod, roll = tilt.
export function headPose(matrix) {
  const d = matrix?.data ?? matrix;
  if (!d || d.length < 16) return null;
  const r = (i, j) => d[j * 4 + i];
  const yaw = Math.atan2(-r(2, 0), Math.hypot(r(0, 0), r(1, 0))) * RAD;
  const pitch = wrap90(Math.atan2(r(2, 1), r(2, 2)) * RAD);
  const roll = wrap90(Math.atan2(r(1, 0), r(0, 0)) * RAD);
  return { yaw, pitch, roll };
}

const pair = (m, base) => [m[`${base}Left`] ?? 0, m[`${base}Right`] ?? 0];

// The feature vocabulary used by expression rules. Paired blendshapes are
// reduced with min (both sides must agree) unless the name says otherwise.
export function computeFeatures(map, pose = null) {
  const v = (k) => map[k] ?? 0;
  const [smileL, smileR] = pair(map, 'mouthSmile');
  const [blinkL, blinkR] = pair(map, 'eyeBlink');
  const [browDL, browDR] = pair(map, 'browDown');
  const [browOL, browOR] = pair(map, 'browOuterUp');
  const [wideL, wideR] = pair(map, 'eyeWide');
  const [frownL, frownR] = pair(map, 'mouthFrown');
  const [sneerL, sneerR] = pair(map, 'noseSneer');
  const [squintL, squintR] = pair(map, 'eyeSquint');
  const [lookDL, lookDR] = pair(map, 'eyeLookDown');
  const [lowL, lowR] = pair(map, 'mouthLowerDown');

  return {
    smile: Math.min(smileL, smileR),
    smileMax: Math.max(smileL, smileR),
    jawOpen: v('jawOpen'),
    pucker: v('mouthPucker'),
    funnel: v('mouthFunnel'),
    blinkMin: Math.min(blinkL, blinkR),
    blinkMax: Math.max(blinkL, blinkR),
    blinkDiff: Math.abs(blinkL - blinkR),
    browDown: Math.min(browDL, browDR),
    browInnerUp: v('browInnerUp'),
    browOuterUp: Math.min(browOL, browOR),
    eyeWide: Math.min(wideL, wideR),
    frown: Math.min(frownL, frownR),
    lowerLipDown: Math.min(lowL, lowR),
    sneer: Math.min(sneerL, sneerR),
    squint: Math.min(squintL, squintR),
    lookDown: Math.min(lookDL, lookDR),
    cheekPuff: v('cheekPuff'),
    yawAbs: pose ? Math.abs(pose.yaw) : 0,
    pitchAbs: pose ? Math.abs(pose.pitch) : 0,
    rollAbs: pose ? Math.abs(pose.roll) : 0,
  };
}

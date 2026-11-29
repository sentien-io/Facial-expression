// MediaPipe Face Landmarker helpers: blendshape scores by name, and the head's
// rotation from the facial transformation matrix.

// The 52 blendshapes MediaPipe reports, in its order.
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

// MediaPipe's `faceBlendshapes[i]` ({categories: [{categoryName, score}]}) -> {name: score}
export function scoreMap(blendshapes) {
  const map = {};
  for (const c of blendshapes?.categories ?? []) map[c.categoryName] = c.score;
  return map;
}

const DEG = 180 / Math.PI;
const wrap90 = (a) => (a > 90 ? a - 180 : a < -90 ? a + 180 : a);

// Head rotation in degrees from the 4x4 facial transformation matrix (column-major
// `data`): yaw = turning left/right, pitch = nodding (positive = down), roll = tilting.
export function headPose(matrix) {
  const d = matrix?.data ?? matrix;
  if (!d || d.length < 16) return null;
  const r = (i, j) => d[j * 4 + i];
  return {
    yaw: Math.atan2(-r(2, 0), Math.hypot(r(0, 0), r(1, 0))) * DEG,
    pitch: wrap90(Math.atan2(r(2, 1), r(2, 2)) * DEG),
    roll: wrap90(Math.atan2(r(1, 0), r(0, 0)) * DEG),
  };
}

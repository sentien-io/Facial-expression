// Hand shape from MediaPipe's 21 hand landmarks: how bent each finger is, which
// way it points, and how well the hand matches a described pose (0..10).
//
// Landmarks: 0 wrist; thumb 1-4, index 5-8, middle 9-12, ring 13-16, little 17-20
// (each finger from its base to its tip). Points are [x, y, z] with y growing
// downwards, as in images.

export const THUMB = 0;
export const INDEX = 1;
export const MIDDLE = 2;
export const RING = 3;
export const PINKY = 4;
export const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'little finger'];

export const Bend = Object.freeze({ STRAIGHT: 'straight', HALF: 'half', CURLED: 'curled' });

// Which way a finger points in the image (as the hand is given; mirror x first
// for a selfie view). Diagonals sit between the four main directions.
export const Dir = Object.freeze({
  UP: 'up',
  DOWN: 'down',
  LEFT: 'left',
  RIGHT: 'right',
  UP_LEFT: 'up-left',
  UP_RIGHT: 'up-right',
  DOWN_LEFT: 'down-left',
  DOWN_RIGHT: 'down-right',
});
export const UPWARDS = Object.freeze([Dir.UP, Dir.UP_LEFT, Dir.UP_RIGHT]);
export const DOWNWARDS = Object.freeze([Dir.DOWN, Dir.DOWN_LEFT, Dir.DOWN_RIGHT]);

// A finger's bend is the angle at its middle joint between "base -> joint" and
// "joint -> tip": 180 deg is straight. Above `straight` it counts as straight,
// above `half` as half bent, otherwise curled.
export const BEND_LIMITS = Object.freeze({ half: 60, straight: 130 });

// the three points each finger's bend and direction are measured on
const MEASURE = [
  [1, 3, 4], // thumb: from its base joint (the wrist end moves too much)
  [0, 6, 8],
  [0, 10, 12],
  [0, 14, 16],
  [0, 18, 20],
];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0)];
const len = (v) => Math.hypot(v[0], v[1], v[2]);

// angle (degrees) at b between the segments to a and to c
function angleAt(a, b, c) {
  const u = sub(a, b);
  const v = sub(c, b);
  const d = len(u) * len(v);
  if (!d) return 180; // a zero-length bone: call it straight
  const cos = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / d;
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

export function bendFromAngle(angle, limits = BEND_LIMITS) {
  if (angle > limits.straight) return Bend.STRAIGHT;
  if (angle > limits.half) return Bend.HALF;
  return Bend.CURLED;
}

// pointing direction of the 2D vector from a to b, in 8 sectors: within 25 deg of
// vertical or horizontal it's that direction, otherwise a diagonal
function directionOf(a, b) {
  const deg = (Math.atan2(-(b[1] - a[1]), b[0] - a[0]) * 180) / Math.PI; // 0 = right, 90 = up
  const abs = Math.abs(deg);
  if (abs <= 25) return Dir.RIGHT;
  if (abs >= 155) return Dir.LEFT;
  if (abs >= 65 && abs <= 115) return deg > 0 ? Dir.UP : Dir.DOWN;
  if (deg > 0) return abs < 90 ? Dir.UP_RIGHT : Dir.UP_LEFT;
  return abs < 90 ? Dir.DOWN_RIGHT : Dir.DOWN_LEFT;
}

// -> { bends: Bend[5], dirs: Dir[5], angles: number[5] }, indexed by finger
export function readFingers(points, limits = BEND_LIMITS) {
  const angles = MEASURE.map(([a, b, c]) => angleAt(points[a], points[b], points[c]));
  return {
    angles,
    bends: angles.map((a) => bendFromAngle(a, limits)),
    dirs: MEASURE.map(([a, , c]) => directionOf(points[a], points[c])),
  };
}

// A described hand pose: for some fingers, the accepted bends and directions,
// each with a weight (1 = exactly right, less = acceptable). The score is the
// average weight over all described properties, times 10.
export class HandShape {
  constructor(name) {
    this.name = name;
    this.bends = {}; // finger -> { bend: weight }
    this.dirs = {}; // finger -> { dir: weight }
  }

  bend(fingers, weights) {
    for (const f of [fingers].flat()) this.bends[f] = { ...this.bends[f], ...weights };
    return this;
  }

  point(fingers, weights) {
    for (const f of [fingers].flat()) this.dirs[f] = { ...this.dirs[f], ...weights };
    return this;
  }

  score({ bends, dirs }) {
    let sum = 0;
    let n = 0;
    for (const [f, w] of Object.entries(this.bends)) {
      sum += w[bends[f]] ?? 0;
      n += 1;
    }
    for (const [f, w] of Object.entries(this.dirs)) {
      sum += w[dirs[f]] ?? 0;
      n += 1;
    }
    return n ? (sum / n) * 10 : 0;
  }

  // The first described finger whose bend isn't clearly in an accepted state in
  // any of the given readings: its angle sits within `margin` deg of a limit,
  // and the other side of that limit wouldn't be accepted. Null if none.
  borderline(readings, margin, limits = BEND_LIMITS) {
    const clear = (r, f, ok) => {
      const a = r.angles[f];
      if (!ok[r.bends[f]]) return false;
      for (const limit of [limits.half, limits.straight]) {
        if (Math.abs(a - limit) < margin && !ok[bendFromAngle(a > limit ? limit - 0.01 : limit + 0.01, limits)]) return false;
      }
      return true;
    };
    for (const [f, ok] of Object.entries(this.bends)) {
      if (!readings.some((r) => clear(r, Number(f), ok))) return FINGER_NAMES[f];
    }
    return null;
  }
}

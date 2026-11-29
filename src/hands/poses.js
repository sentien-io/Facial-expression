// The held hand poses. Each finger that changes the meaning is constrained (✌️
// needs the thumb tucked, or it's a "three"), so a sloppy pose scores below the
// entry threshold. `check(points)` adds geometry bends and directions can't
// express; `palm` means the palm must face the camera.
import { HandShape, Bend, Dir, THUMB, INDEX, MIDDLE, RING, PINKY } from './shape.js';

const FOUR = [INDEX, MIDDLE, RING, PINKY];
const STRAIGHT = { [Bend.STRAIGHT]: 1 };
const CURLED = { [Bend.CURLED]: 1, [Bend.HALF]: 0.9 };
const UP = { [Dir.UP]: 1, [Dir.UP_LEFT]: 0.9, [Dir.UP_RIGHT]: 0.9 };
// a half-tucked thumb is normal for ✌️ ☝️ 🤘; a straight one changes the meaning
const THUMB_IN = { [Bend.CURLED]: 1, [Bend.HALF]: 1, [Bend.STRAIGHT]: 0.6 };

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0));
const palmSize = (p) => dist(p[0], p[9]); // wrist -> middle knuckle
const TIPS = [4, 8, 12, 16, 20];
const spread = (p) => Math.max(...TIPS.flatMap((a) => TIPS.map((b) => dist(p[a], p[b]))));

// the thumb isn't sticking straight out (angle at its last joint at most 150 deg)
function thumbNotOut(p) {
  const a = [p[1][0] - p[3][0], p[1][1] - p[3][1], (p[1][2] ?? 0) - (p[3][2] ?? 0)];
  const b = [p[4][0] - p[3][0], p[4][1] - p[3][1], (p[4][2] ?? 0) - (p[3][2] ?? 0)];
  const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI <= 150;
}
// the thumb stands clear of the index finger (a finger heart tucks it against it)
const thumbClear = (p) => Math.min(dist(p[4], p[6]), dist(p[4], p[7]), dist(p[4], p[8])) >= 0.5 * palmSize(p);
// index and middle together, ring and little finger together, a clear gap between the pairs
function vulcanSplit(p) {
  const gap = dist(p[12], p[16]);
  return gap >= 0.4 * palmSize(p) && gap >= 2 * Math.max(dist(p[8], p[12]), dist(p[16], p[20]));
}

const shape = (name) => new HandShape(name);

export const POSES = [
  {
    name: 'thumbs_up',
    emoji: '👍',
    shape: shape('thumbs_up')
      .bend(THUMB, STRAIGHT)
      .point(THUMB, UP)
      .bend(FOUR, CURLED)
      .point(INDEX, { [Dir.LEFT]: 1, [Dir.RIGHT]: 1, [Dir.UP_LEFT]: 1, [Dir.UP_RIGHT]: 1 }),
    check: thumbClear,
  },
  {
    name: 'thumbs_down',
    emoji: '👎',
    shape: shape('thumbs_down')
      .bend(THUMB, STRAIGHT)
      .point(THUMB, { [Dir.DOWN]: 1, [Dir.DOWN_LEFT]: 0.9, [Dir.DOWN_RIGHT]: 0.9 })
      .bend(FOUR, CURLED)
      .point(INDEX, { [Dir.LEFT]: 1, [Dir.RIGHT]: 1, [Dir.DOWN_LEFT]: 1, [Dir.DOWN_RIGHT]: 1 }),
    check: thumbClear,
  },
  {
    name: 'victory',
    emoji: '✌️',
    shape: shape('victory').bend([INDEX, MIDDLE], STRAIGHT).point([INDEX, MIDDLE], UP).bend([RING, PINKY], CURLED).bend(THUMB, THUMB_IN),
    check: thumbNotOut,
  },
  {
    name: 'pointing_up',
    emoji: '☝️',
    shape: shape('pointing_up').bend(INDEX, STRAIGHT).point(INDEX, UP).bend([MIDDLE, RING, PINKY], CURLED).bend(THUMB, THUMB_IN),
    check: thumbNotOut,
  },
  {
    name: 'open_palm',
    emoji: '✋',
    shape: shape('open_palm').bend(FOUR, STRAIGHT).point(FOUR, UP).bend(THUMB, { [Bend.STRAIGHT]: 1, [Bend.HALF]: 0.5 }),
    palm: true, // the back of the hand isn't ✋
    // fingertips spread (bunched straight fingers are 🤌), not split in two pairs (🖖)
    check: (p) => spread(p) >= 0.6 * palmSize(p) && !vulcanSplit(p),
  },
  {
    name: 'vulcan',
    emoji: '🖖',
    shape: shape('vulcan').bend(FOUR, STRAIGHT).point(FOUR, UP).bend(THUMB, { [Bend.STRAIGHT]: 1, [Bend.HALF]: 0.5 }),
    palm: true,
    check: vulcanSplit,
  },
  {
    name: 'fist',
    emoji: '✊',
    shape: shape('fist').bend(FOUR, { [Bend.CURLED]: 1 }).bend(THUMB, { [Bend.HALF]: 1, [Bend.CURLED]: 1 }),
  },
  {
    name: 'rock_on',
    emoji: '🤘',
    shape: shape('rock_on').bend([INDEX, PINKY], STRAIGHT).point([INDEX, PINKY], UP).bend([MIDDLE, RING], CURLED).bend(THUMB, THUMB_IN),
    check: thumbNotOut,
  },
  {
    name: 'love_you',
    emoji: '🤟',
    shape: shape('love_you').bend([INDEX, PINKY], STRAIGHT).point([INDEX, PINKY], UP).bend([MIDDLE, RING], CURLED).bend(THUMB, STRAIGHT),
  },
  {
    name: 'call_me',
    emoji: '🤙',
    shape: shape('call_me').bend([THUMB, PINKY], STRAIGHT).bend([INDEX, MIDDLE, RING], { [Bend.CURLED]: 1, [Bend.HALF]: 0.5 }),
  },
  {
    name: 'ok',
    emoji: '👌',
    shape: shape('ok').bend([MIDDLE, RING, PINKY], STRAIGHT).bend(INDEX, { [Bend.HALF]: 1, [Bend.CURLED]: 1 }),
    check: (p) => dist(p[4], p[8]) < 0.3 * palmSize(p), // thumb tip touches index tip
  },
  {
    name: 'finger_heart',
    emoji: '🫰',
    shape: shape('finger_heart')
      .bend(THUMB, { [Bend.STRAIGHT]: 1, [Bend.HALF]: 1 })
      .bend(INDEX, { [Bend.HALF]: 1, [Bend.STRAIGHT]: 0.6 })
      .bend([MIDDLE, RING, PINKY], { [Bend.CURLED]: 1, [Bend.HALF]: 0.8 }),
    // thumb tip against the index finger's upper joints; index tip raised
    check: (p) => Math.min(dist(p[4], p[6]), dist(p[4], p[7]), dist(p[4], p[8])) <= 0.45 * palmSize(p) && p[8][1] < p[5][1],
  },
  {
    name: 'pinched',
    emoji: '🤌',
    shape: shape('pinched').bend(FOUR, { [Bend.HALF]: 1, [Bend.STRAIGHT]: 1 }).bend(THUMB, { [Bend.STRAIGHT]: 1, [Bend.HALF]: 1 }),
    // all five tips together, held away from the palm (a fist also bunches the tips, but low)
    check: (p) => {
      const s = palmSize(p);
      const reach = TIPS.reduce((m, i) => m + dist(p[i], p[0]), 0) / TIPS.length;
      return spread(p) <= 0.5 * s && reach >= 1.3 * s;
    },
  },
];

// a finger in front of the lips; only valid together with a face
export const SHUSH = {
  name: 'shush',
  emoji: '🤫',
  shape: shape('shush').bend(INDEX, STRAIGHT).point(INDEX, UP).bend([MIDDLE, RING, PINKY], CURLED),
};

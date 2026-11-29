// Strict hand gestures used by the emoji recognizer. These are stricter than
// the upstream fingerpose examples: every finger that changes the meaning of
// the emoji is constrained (e.g. ✌️ requires the thumb tucked, otherwise the
// hand could be a "three"), so a sloppy pose scores below the entry threshold.
import { Finger, FingerCurl, FingerDirection, GestureDescription } from '../fingerpose/index.js';

const { Thumb, Index, Middle, Ring, Pinky } = Finger;
const { NoCurl, HalfCurl, FullCurl } = FingerCurl;
const D = FingerDirection;
const UP = [D.VerticalUp, D.DiagonalUpLeft, D.DiagonalUpRight];

const tucked = (g, fingers, half = 0.9) => {
  for (const f of fingers) {
    g.addCurl(f, FullCurl, 1.0);
    if (half) g.addCurl(f, HalfCurl, half);
  }
};
const straight = (g, fingers, dirs = null) => {
  for (const f of fingers) {
    g.addCurl(f, NoCurl, 1.0);
    if (dirs) dirs.forEach((d, i) => g.addDirection(f, d, i === 0 ? 1.0 : 0.9));
  }
};

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0));

// Thumb kept in (not sticking straight out). A half-tucked thumb is normal for
// ✌️ ☝️ 🤘, and its bend often sits right on the half/straight boundary; what
// must be excluded is a fully extended thumb (✌️ + thumb is a "three").
const tuckThumb = (g) => {
  g.addCurl(Thumb, FullCurl, 1.0);
  g.addCurl(Thumb, HalfCurl, 1.0);
  g.addCurl(Thumb, NoCurl, 0.6);
};
const thumbNotOut = (lm) => {
  const a = [lm[1][0] - lm[3][0], lm[1][1] - lm[3][1], (lm[1][2] ?? 0) - (lm[3][2] ?? 0)];
  const b = [lm[4][0] - lm[3][0], lm[4][1] - lm[3][1], (lm[4][2] ?? 0) - (lm[3][2] ?? 0)];
  const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI <= 150;
};
// palm size: wrist -> middle finger knuckle
const palm = (lm) => dist3(lm[0], lm[9]);

// --- gestures ---------------------------------------------------------------

const thumbsUp = new GestureDescription('thumbs_up');
thumbsUp.addCurl(Thumb, NoCurl, 1.0);
thumbsUp.addDirection(Thumb, D.VerticalUp, 1.0);
thumbsUp.addDirection(Thumb, D.DiagonalUpLeft, 0.9);
thumbsUp.addDirection(Thumb, D.DiagonalUpRight, 0.9);
tucked(thumbsUp, [Index, Middle, Ring, Pinky]);
for (const d of [D.HorizontalLeft, D.HorizontalRight, D.DiagonalUpLeft, D.DiagonalUpRight]) {
  thumbsUp.addDirection(Index, d, 1.0);
}

const thumbsDown = new GestureDescription('thumbs_down');
thumbsDown.addCurl(Thumb, NoCurl, 1.0);
thumbsDown.addDirection(Thumb, D.VerticalDown, 1.0);
thumbsDown.addDirection(Thumb, D.DiagonalDownLeft, 0.9);
thumbsDown.addDirection(Thumb, D.DiagonalDownRight, 0.9);
tucked(thumbsDown, [Index, Middle, Ring, Pinky]);
for (const d of [D.HorizontalLeft, D.HorizontalRight, D.DiagonalDownLeft, D.DiagonalDownRight]) {
  thumbsDown.addDirection(Index, d, 1.0);
}

const victory = new GestureDescription('victory');
straight(victory, [Index, Middle], UP);
tucked(victory, [Ring, Pinky]);
tuckThumb(victory);

const pointingUp = new GestureDescription('pointing_up');
straight(pointingUp, [Index], UP);
tucked(pointingUp, [Middle, Ring, Pinky]);
tuckThumb(pointingUp);

const openPalm = new GestureDescription('open_palm');
straight(openPalm, [Index, Middle, Ring, Pinky], UP);
openPalm.addCurl(Thumb, NoCurl, 1.0);
openPalm.addCurl(Thumb, HalfCurl, 0.5);

// 🖖 Vulcan salute: the same straight fingers as ✋, told apart by where they part
const vulcan = new GestureDescription('vulcan');
straight(vulcan, [Index, Middle, Ring, Pinky], UP);
vulcan.addCurl(Thumb, NoCurl, 1.0);
vulcan.addCurl(Thumb, HalfCurl, 0.5);

const fist = new GestureDescription('fist');
for (const f of [Index, Middle, Ring, Pinky]) fist.addCurl(f, FullCurl, 1.0);
fist.addCurl(Thumb, HalfCurl, 1.0);
fist.addCurl(Thumb, FullCurl, 1.0);

const rockOn = new GestureDescription('rock_on');
straight(rockOn, [Index, Pinky], UP);
tucked(rockOn, [Middle, Ring]);
tuckThumb(rockOn);

const loveYou = new GestureDescription('love_you');
straight(loveYou, [Index, Pinky], UP);
tucked(loveYou, [Middle, Ring]);
loveYou.addCurl(Thumb, NoCurl, 1.0);

const callMe = new GestureDescription('call_me');
callMe.addCurl(Thumb, NoCurl, 1.0);
callMe.addCurl(Pinky, NoCurl, 1.0);
tucked(callMe, [Index, Middle, Ring], 0.5);

const okSign = new GestureDescription('ok');
straight(okSign, [Middle, Ring, Pinky]);
okSign.addCurl(Index, HalfCurl, 1.0);
okSign.addCurl(Index, FullCurl, 1.0);

// 🫰 finger heart: thumb tucked against a half-bent index finger, the rest curled
const fingerHeart = new GestureDescription('finger_heart');
fingerHeart.addCurl(Thumb, NoCurl, 1.0);
fingerHeart.addCurl(Thumb, HalfCurl, 1.0);
fingerHeart.addCurl(Index, HalfCurl, 1.0);
fingerHeart.addCurl(Index, NoCurl, 0.6);
tucked(fingerHeart, [Middle, Ring, Pinky], 0.8);

// 🤌 pinched fingers: all fingertips brought together, pointing up
const pinched = new GestureDescription('pinched');
for (const f of [Index, Middle, Ring, Pinky]) {
  pinched.addCurl(f, HalfCurl, 1.0);
  pinched.addCurl(f, NoCurl, 1.0);
}
pinched.addCurl(Thumb, NoCurl, 1.0);
pinched.addCurl(Thumb, HalfCurl, 1.0);

// Finger in front of the lips; only valid together with a face (see combos).
export const shushGesture = new GestureDescription('shush');
straight(shushGesture, [Index], UP);
tucked(shushGesture, [Middle, Ring, Pinky]);

// --- catalog ------------------------------------------------------------------
// predicate(worldLandmarks) -> bool adds geometry fingerpose can't express.

// the thumb stands clear of the index finger (a finger heart tucks it against it)
const thumbClear = (lm) => Math.min(dist3(lm[4], lm[6]), dist3(lm[4], lm[7]), dist3(lm[4], lm[8])) >= 0.5 * palm(lm);
const TIPS = [4, 8, 12, 16, 20];
// index and middle together, ring and little finger together, a clear gap between the pairs
const vulcanSplit = (lm) => {
  const p = palm(lm);
  const pairA = dist3(lm[8], lm[12]);
  const gap = dist3(lm[12], lm[16]);
  const pairB = dist3(lm[16], lm[20]);
  return gap >= 0.4 * p && gap >= 2 * Math.max(pairA, pairB);
};

export const defaultHandCatalog = [
  { name: 'thumbs_up', emoji: '👍', gesture: thumbsUp, predicate: thumbClear },
  { name: 'thumbs_down', emoji: '👎', gesture: thumbsDown, predicate: thumbClear },
  { name: 'victory', emoji: '✌️', gesture: victory, predicate: thumbNotOut },
  { name: 'pointing_up', emoji: '☝️', gesture: pointingUp, predicate: thumbNotOut },
  {
    name: 'open_palm',
    emoji: '✋',
    gesture: openPalm,
    palm: true, // the back of the hand isn't ✋
    // fingertips spread out (bunched-up straight fingers are 🤌), and not split in two pairs (🖖)
    predicate: (lm) => {
      let spread = 0;
      for (const a of TIPS) for (const b of TIPS) spread = Math.max(spread, dist3(lm[a], lm[b]));
      return spread >= 0.6 * palm(lm) && !vulcanSplit(lm);
    },
  },
  { name: 'vulcan', emoji: '🖖', gesture: vulcan, palm: true, predicate: vulcanSplit },
  { name: 'fist', emoji: '✊', gesture: fist },
  { name: 'rock_on', emoji: '🤘', gesture: rockOn, predicate: thumbNotOut },
  { name: 'love_you', emoji: '🤟', gesture: loveYou },
  { name: 'call_me', emoji: '🤙', gesture: callMe },
  {
    name: 'ok',
    emoji: '👌',
    gesture: okSign,
    // thumb tip touches index tip
    predicate: (lm) => dist3(lm[4], lm[8]) < 0.3 * palm(lm),
  },
  {
    name: 'finger_heart',
    emoji: '🫰',
    gesture: fingerHeart,
    // thumb tip against the index finger's upper joints; index tip raised
    predicate: (lm) =>
      Math.min(dist3(lm[4], lm[6]), dist3(lm[4], lm[7]), dist3(lm[4], lm[8])) <= 0.45 * palm(lm) && lm[8][1] < lm[5][1],
  },
  {
    name: 'pinched',
    emoji: '🤌',
    gesture: pinched,
    // all five tips together, and held away from the palm (a fist also bunches the tips, but low)
    predicate: (lm) => {
      const p = palm(lm);
      let spread = 0;
      for (const a of TIPS) for (const b of TIPS) spread = Math.max(spread, dist3(lm[a], lm[b]));
      const reach = TIPS.reduce((m, i) => m + dist3(lm[i], lm[0]), 0) / TIPS.length;
      return spread <= 0.5 * p && reach >= 1.3 * p;
    },
  },
].map((item) => ({ holdMs: 250, ...item }));

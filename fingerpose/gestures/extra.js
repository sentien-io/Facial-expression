// Additional gestures (not part of upstream fingerpose).
import { Finger, FingerCurl, FingerDirection } from '../FingerDescription.js';
import GestureDescription from '../GestureDescription.js';

const { Thumb, Index, Middle, Ring, Pinky } = Finger;
const { NoCurl, HalfCurl, FullCurl } = FingerCurl;
const D = FingerDirection;
const UPWARD = [D.VerticalUp, D.DiagonalUpLeft, D.DiagonalUpRight];

function curled(g, fingers) {
  for (const f of fingers) {
    g.addCurl(f, FullCurl, 1.0);
    g.addCurl(f, HalfCurl, 0.9);
  }
}

function extended(g, fingers, directions = UPWARD) {
  for (const f of fingers) {
    g.addCurl(f, NoCurl, 1.0);
    for (const d of directions) g.addDirection(f, d, d === directions[0] ? 1.0 : 0.9);
  }
}

// 👎
export const ThumbsDownGesture = new GestureDescription('thumbs_down');
ThumbsDownGesture.addCurl(Thumb, NoCurl, 1.0);
ThumbsDownGesture.addDirection(Thumb, D.VerticalDown, 1.0);
ThumbsDownGesture.addDirection(Thumb, D.DiagonalDownLeft, 0.9);
ThumbsDownGesture.addDirection(Thumb, D.DiagonalDownRight, 0.9);
curled(ThumbsDownGesture, [Index, Middle, Ring, Pinky]);

// ✋
export const OpenPalmGesture = new GestureDescription('open_palm');
extended(OpenPalmGesture, [Index, Middle, Ring, Pinky]);
OpenPalmGesture.addCurl(Thumb, NoCurl, 1.0);
OpenPalmGesture.addCurl(Thumb, HalfCurl, 0.5);

// ✊
export const FistGesture = new GestureDescription('fist');
for (const f of [Index, Middle, Ring, Pinky]) FistGesture.addCurl(f, FullCurl, 1.0);
FistGesture.addCurl(Thumb, HalfCurl, 1.0);
FistGesture.addCurl(Thumb, FullCurl, 1.0);
FistGesture.addCurl(Thumb, NoCurl, 0.4);

// ☝️
export const PointingUpGesture = new GestureDescription('pointing_up');
extended(PointingUpGesture, [Index], [D.VerticalUp, D.DiagonalUpLeft, D.DiagonalUpRight]);
curled(PointingUpGesture, [Middle, Ring, Pinky]);

// 🤘
export const RockGesture = new GestureDescription('rock_on');
extended(RockGesture, [Index, Pinky]);
curled(RockGesture, [Middle, Ring]);

// 🤙
export const CallMeGesture = new GestureDescription('call_me');
CallMeGesture.addCurl(Thumb, NoCurl, 1.0);
CallMeGesture.addCurl(Pinky, NoCurl, 1.0);
// only thumb + pinky are described by curl, so require the others to be tightly
// folded; half-curled fingers (a relaxed open hand) should not reach 8.5
for (const f of [Index, Middle, Ring]) {
  CallMeGesture.addCurl(f, FullCurl, 1.0);
  CallMeGesture.addCurl(f, HalfCurl, 0.5);
}

import { Finger, FingerCurl, FingerDirection } from '../FingerDescription.js';
import GestureDescription from '../GestureDescription.js';

// 👍 (upstream definition)
const thumbsUp = new GestureDescription('thumbs_up');

// thumb: not curled, pointing up (best) or diagonally up (acceptable)
thumbsUp.addCurl(Finger.Thumb, FingerCurl.NoCurl, 1.0);
thumbsUp.addDirection(Finger.Thumb, FingerDirection.VerticalUp, 1.0);
thumbsUp.addDirection(Finger.Thumb, FingerDirection.DiagonalUpLeft, 0.9);
thumbsUp.addDirection(Finger.Thumb, FingerDirection.DiagonalUpRight, 0.9);

// other fingers: curled (best) or half curled (acceptable)
for (const finger of [Finger.Index, Finger.Middle, Finger.Ring, Finger.Pinky]) {
  thumbsUp.addCurl(finger, FingerCurl.FullCurl, 1.0);
  thumbsUp.addCurl(finger, FingerCurl.HalfCurl, 0.9);
}

// index finger somewhat left or right, but not down and not fully up
thumbsUp.addDirection(Finger.Index, FingerDirection.DiagonalUpLeft, 1.0);
thumbsUp.addDirection(Finger.Index, FingerDirection.HorizontalLeft, 1.0);
thumbsUp.addDirection(Finger.Index, FingerDirection.HorizontalRight, 1.0);
thumbsUp.addDirection(Finger.Index, FingerDirection.DiagonalUpRight, 1.0);

export default thumbsUp;

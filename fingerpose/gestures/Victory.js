import { Finger, FingerCurl, FingerDirection } from '../FingerDescription.js';
import GestureDescription from '../GestureDescription.js';

// ✌️ (upstream definition)
const victory = new GestureDescription('victory');

victory.addDirection(Finger.Thumb, FingerDirection.VerticalUp, 1.0);
victory.addDirection(Finger.Thumb, FingerDirection.DiagonalUpLeft, 1.0);
victory.addDirection(Finger.Thumb, FingerDirection.DiagonalUpRight, 1.0);

for (const finger of [Finger.Index, Finger.Middle]) {
  victory.addCurl(finger, FingerCurl.NoCurl, 1.0);
  victory.addDirection(finger, FingerDirection.VerticalUp, 1.0);
  victory.addDirection(finger, FingerDirection.DiagonalUpLeft, 1.0);
  victory.addDirection(finger, FingerDirection.DiagonalUpRight, 1.0);
  victory.addDirection(finger, FingerDirection.HorizontalLeft, 1.0);
  victory.addDirection(finger, FingerDirection.HorizontalRight, 1.0);
}

for (const finger of [Finger.Ring, Finger.Pinky]) {
  victory.addCurl(finger, FingerCurl.FullCurl, 1.0);
  victory.addCurl(finger, FingerCurl.HalfCurl, 0.9);
}

export default victory;

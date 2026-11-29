// fingerpose — finger pose / hand gesture classifier for 21-point hand landmarks.
// ES-module port of https://github.com/andypotato/fingerpose (MIT).
import GestureEstimator from './GestureEstimator.js';
import GestureDescription from './GestureDescription.js';
import FingerPoseEstimator, { DEFAULT_ESTIMATOR_OPTIONS } from './FingerPoseEstimator.js';
import { Finger, FingerCurl, FingerDirection } from './FingerDescription.js';
import * as Gestures from './gestures/index.js';

export {
  GestureEstimator,
  GestureDescription,
  FingerPoseEstimator,
  DEFAULT_ESTIMATOR_OPTIONS,
  Finger,
  FingerCurl,
  FingerDirection,
  Gestures,
};

export default {
  GestureEstimator,
  GestureDescription,
  FingerPoseEstimator,
  DEFAULT_ESTIMATOR_OPTIONS,
  Finger,
  FingerCurl,
  FingerDirection,
  Gestures,
};

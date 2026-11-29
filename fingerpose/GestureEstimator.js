import FingerPoseEstimator from './FingerPoseEstimator.js';
import { Finger, FingerCurl, FingerDirection } from './FingerDescription.js';

function toLandmarks(points) {
  return points.map((p) => (Array.isArray(p) ? p : [p.x, p.y, p.z ?? 0]));
}

export default class GestureEstimator {
  constructor(knownGestures, estimatorOptions = {}) {
    this.estimator = new FingerPoseEstimator(estimatorOptions);
    this.gestures = knownGestures;
  }

  // keypoints: 21 points, either {x, y, z} objects (MediaPipe / tfjs keypoints3D)
  // or [x, y, z] arrays. Returns gestures whose score >= minScore, best first.
  estimate(keypoints, minScore = 0) {
    const landmarks = toLandmarks(keypoints);
    const est = this.estimator.estimate(landmarks);

    const poseData = Finger.all.map((f) => [
      Finger.getName(f),
      FingerCurl.getName(est.curls[f]),
      FingerDirection.getName(est.directions[f]),
    ]);

    const gestures = [];
    for (const gesture of this.gestures) {
      const score = gesture.matchAgainst(est.curls, est.directions);
      if (score >= minScore) gestures.push({ name: gesture.name, score });
    }
    gestures.sort((a, b) => b.score - a.score);

    return {
      poseData,
      gestures,
      // raw values, handy for debugging / building new gestures
      curls: est.curls,
      directions: est.directions,
      curlAngles: est.curlAngles,
    };
  }
}

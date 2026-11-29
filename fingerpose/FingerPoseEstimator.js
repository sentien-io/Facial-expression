import { Finger, FingerCurl, FingerDirection } from './FingerDescription.js';

export const DEFAULT_ESTIMATOR_OPTIONS = Object.freeze({
  // curl estimation (angle in degrees at the middle joint)
  HALF_CURL_START_LIMIT: 60.0,
  NO_CURL_START_LIMIT: 130.0,

  // direction estimation (vote weights)
  DISTANCE_VOTE_POWER: 1.1,
  SINGLE_ANGLE_VOTE_POWER: 0.9,
  TOTAL_ANGLE_VOTE_POWER: 1.6,
});

export default class FingerPoseEstimator {
  constructor(options = {}) {
    this.options = { ...DEFAULT_ESTIMATOR_OPTIONS, ...options };
  }

  // landmarks: array of 21 [x, y, z] points. y grows downwards (image / MediaPipe convention).
  // Returns { curls: FingerCurl[5], directions: FingerDirection[5], curlAngles: number[5] }.
  estimate(landmarks) {
    // step 1: slope (in degrees, 0..180) of every bone in the XY plane
    const slopesXY = Finger.all.map((finger) =>
      Finger.getPoints(finger).map(([a, b]) => this.getSlopes(landmarks[a], landmarks[b])[0]),
    );

    // step 2: curl + direction per finger
    const curls = [];
    const directions = [];
    const curlAngles = [];

    for (const finger of Finger.all) {
      // start finger predictions from the palm - except for the thumb
      const pointIndexAt = finger === Finger.Thumb ? 1 : 0;
      const points = Finger.getPoints(finger);
      const startPoint = landmarks[points[pointIndexAt][0]];
      const midPoint = landmarks[points[pointIndexAt + 1][1]];
      const endPoint = landmarks[points[3][1]];

      const angle = this.getCurlAngle(startPoint, midPoint, endPoint);
      curlAngles[finger] = angle;
      curls[finger] = this.curlFromAngle(angle);
      directions[finger] = this.calculateFingerDirection(
        startPoint,
        midPoint,
        endPoint,
        slopesXY[finger].slice(pointIndexAt),
      );
    }

    return { curls, directions, curlAngles };
  }

  // point1, point2 are 2d or 3d point arrays (xy[z]); returns [slopeXY, slopeYZ?]
  getSlopes(point1, point2) {
    const slopeXY = this.calculateSlope(point1[0], point1[1], point2[0], point2[1]);
    if (point1.length === 2 || point1[2] === undefined) {
      return [slopeXY];
    }
    const slopeYZ = this.calculateSlope(point1[1], point1[2], point2[1], point2[2]);
    return [slopeXY, slopeYZ];
  }

  angleOrientationAt(angle, weightageAt = 1.0) {
    let isVertical = 0;
    let isDiagonal = 0;
    let isHorizontal = 0;

    if (angle >= 75.0 && angle <= 105.0) {
      isVertical = 1 * weightageAt;
    } else if (angle >= 25.0 && angle <= 155.0) {
      isDiagonal = 1 * weightageAt;
    } else {
      isHorizontal = 1 * weightageAt;
    }

    return [isVertical, isDiagonal, isHorizontal];
  }

  // Angle (degrees) at midPoint between start->mid and mid->end, via the law of cosines.
  // 180 = perfectly straight finger, small values = tightly curled.
  getCurlAngle(startPoint, midPoint, endPoint) {
    const dist = (p, q) => {
      const dx = p[0] - q[0];
      const dy = p[1] - q[1];
      const dz = (p[2] ?? 0) - (q[2] ?? 0);
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    };
    const startMid = dist(startPoint, midPoint);
    const startEnd = dist(startPoint, endPoint);
    const midEnd = dist(midPoint, endPoint);

    let cosIn = (midEnd * midEnd + startMid * startMid - startEnd * startEnd) / (2 * midEnd * startMid);
    if (!Number.isFinite(cosIn)) cosIn = -1.0; // degenerate (zero-length) bone: treat as straight
    cosIn = Math.min(1.0, Math.max(-1.0, cosIn));

    // Upstream computes (57.2958 * acos) % 180. Since 57.2958 > 180/PI, a perfectly
    // straight finger (acos = PI) wraps around to ~0 and is reported as fully curled.
    // Using the exact conversion keeps the result in 0..180 without the wrap.
    return (Math.acos(cosIn) * 180) / Math.PI;
  }

  curlFromAngle(angleOfCurve) {
    if (angleOfCurve > this.options.NO_CURL_START_LIMIT) return FingerCurl.NoCurl;
    if (angleOfCurve > this.options.HALF_CURL_START_LIMIT) return FingerCurl.HalfCurl;
    return FingerCurl.FullCurl;
  }

  estimateFingerCurl(startPoint, midPoint, endPoint) {
    return this.curlFromAngle(this.getCurlAngle(startPoint, midPoint, endPoint));
  }

  estimateHorizontalDirection(startEndX, startMidX, midEndX, maxDistX) {
    let d;
    if (maxDistX === Math.abs(startEndX)) d = startEndX;
    else if (maxDistX === Math.abs(startMidX)) d = startMidX;
    else d = midEndX;
    return d > 0 ? FingerDirection.HorizontalLeft : FingerDirection.HorizontalRight;
  }

  estimateVerticalDirection(startEndY, startMidY, midEndY, maxDistY) {
    let d;
    if (maxDistY === Math.abs(startEndY)) d = startEndY;
    else if (maxDistY === Math.abs(startMidY)) d = startMidY;
    else d = midEndY;
    return d < 0 ? FingerDirection.VerticalDown : FingerDirection.VerticalUp;
  }

  estimateDiagonalDirection(startEndY, startMidY, midEndY, maxDistY, startEndX, startMidX, midEndX, maxDistX) {
    const vertical = this.estimateVerticalDirection(startEndY, startMidY, midEndY, maxDistY);
    const horizontal = this.estimateHorizontalDirection(startEndX, startMidX, midEndX, maxDistX);

    if (vertical === FingerDirection.VerticalUp) {
      return horizontal === FingerDirection.HorizontalLeft
        ? FingerDirection.DiagonalUpLeft
        : FingerDirection.DiagonalUpRight;
    }
    return horizontal === FingerDirection.HorizontalLeft
      ? FingerDirection.DiagonalDownLeft
      : FingerDirection.DiagonalDownRight;
  }

  calculateFingerDirection(startPoint, midPoint, endPoint, fingerSlopes) {
    const startMidX = startPoint[0] - midPoint[0];
    const startEndX = startPoint[0] - endPoint[0];
    const midEndX = midPoint[0] - endPoint[0];

    const startMidY = startPoint[1] - midPoint[1];
    const startEndY = startPoint[1] - endPoint[1];
    const midEndY = midPoint[1] - endPoint[1];

    const maxDistX = Math.max(Math.abs(startMidX), Math.abs(startEndX), Math.abs(midEndX));
    const maxDistY = Math.max(Math.abs(startMidY), Math.abs(startEndY), Math.abs(midEndY));

    let voteVertical = 0.0;
    let voteDiagonal = 0.0;
    let voteHorizontal = 0.0;

    const ratio = maxDistY / (maxDistX + 0.00001);
    if (ratio > 1.5) voteVertical += this.options.DISTANCE_VOTE_POWER;
    else if (ratio > 0.66) voteDiagonal += this.options.DISTANCE_VOTE_POWER;
    else voteHorizontal += this.options.DISTANCE_VOTE_POWER;

    const startMidDist = Math.hypot(startMidX, startMidY);
    const startEndDist = Math.hypot(startEndX, startEndY);
    const midEndDist = Math.hypot(midEndX, midEndY);
    const maxDist = Math.max(startMidDist, startEndDist, midEndDist);

    let calcStart = [startPoint[0], startPoint[1]];
    let calcEnd = [endPoint[0], endPoint[1]];
    if (maxDist === startMidDist) {
      calcEnd = [endPoint[0], endPoint[1]];
    } else if (maxDist === midEndDist) {
      calcStart = [midPoint[0], midPoint[1]];
    }

    const totalAngle = this.getSlopes(calcStart, calcEnd)[0];
    const totalVotes = this.angleOrientationAt(totalAngle, this.options.TOTAL_ANGLE_VOTE_POWER);
    voteVertical += totalVotes[0];
    voteDiagonal += totalVotes[1];
    voteHorizontal += totalVotes[2];

    for (const slope of fingerSlopes) {
      const votes = this.angleOrientationAt(slope, this.options.SINGLE_ANGLE_VOTE_POWER);
      voteVertical += votes[0];
      voteDiagonal += votes[1];
      voteHorizontal += votes[2];
    }

    // ties: vertical wins, then horizontal, then diagonal
    if (voteVertical === Math.max(voteVertical, voteDiagonal, voteHorizontal)) {
      return this.estimateVerticalDirection(startEndY, startMidY, midEndY, maxDistY);
    }
    if (voteHorizontal === Math.max(voteDiagonal, voteHorizontal)) {
      return this.estimateHorizontalDirection(startEndX, startMidX, midEndX, maxDistX);
    }
    return this.estimateDiagonalDirection(
      startEndY, startMidY, midEndY, maxDistY,
      startEndX, startMidX, midEndX, maxDistX,
    );
  }

  // Slope of a line in degrees, folded into 0..180 (0/180 = horizontal, 90 = vertical).
  calculateSlope(point1x, point1y, point2x, point2y) {
    const value = (point1y - point2y) / (point1x - point2x);
    let slope = (Math.atan(value) * 180) / Math.PI;
    if (Number.isNaN(slope)) slope = 0; // identical points
    return slope <= 0 ? -slope : 180 - slope;
  }
}

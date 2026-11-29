// Port of fingerpose (https://github.com/andypotato/fingerpose, MIT, Andreas Schallwig).

function nameLookup(mapping) {
  return function getName(value) {
    return Object.prototype.hasOwnProperty.call(mapping, value) ? mapping[value] : false;
  };
}

const fingerNames = { 0: 'Thumb', 1: 'Index', 2: 'Middle', 3: 'Ring', 4: 'Pinky' };

// Joint mapping for the 21 hand landmarks (MediaPipe / handpose layout):
// [0] wrist, [1-4] thumb, [5-8] index, [9-12] middle, [13-16] ring, [17-20] pinky.
// Each finger is described by four bones; the last point of the last bone is the tip.
const fingerPoints = {
  0: [[0, 1], [1, 2], [2, 3], [3, 4]],
  1: [[0, 5], [5, 6], [6, 7], [7, 8]],
  2: [[0, 9], [9, 10], [10, 11], [11, 12]],
  3: [[0, 13], [13, 14], [14, 15], [15, 16]],
  4: [[0, 17], [17, 18], [18, 19], [19, 20]],
};

export const Finger = {
  Thumb: 0,
  Index: 1,
  Middle: 2,
  Ring: 3,
  Pinky: 4,
  all: [0, 1, 2, 3, 4],
  nameMapping: fingerNames,
  pointsMapping: fingerPoints,
  getName: nameLookup(fingerNames),
  getPoints(value) {
    return Object.prototype.hasOwnProperty.call(fingerPoints, value) ? fingerPoints[value] : false;
  },
};

const curlNames = { 0: 'No Curl', 1: 'Half Curl', 2: 'Full Curl' };

export const FingerCurl = {
  NoCurl: 0,
  HalfCurl: 1,
  FullCurl: 2,
  all: [0, 1, 2],
  nameMapping: curlNames,
  getName: nameLookup(curlNames),
};

const directionNames = {
  0: 'Vertical Up',
  1: 'Vertical Down',
  2: 'Horizontal Left',
  3: 'Horizontal Right',
  4: 'Diagonal Up Right',
  5: 'Diagonal Up Left',
  6: 'Diagonal Down Right',
  7: 'Diagonal Down Left',
};

export const FingerDirection = {
  VerticalUp: 0,
  VerticalDown: 1,
  HorizontalLeft: 2,
  HorizontalRight: 3,
  DiagonalUpRight: 4,
  DiagonalUpLeft: 5,
  DiagonalDownRight: 6,
  DiagonalDownLeft: 7,
  all: [0, 1, 2, 3, 4, 5, 6, 7],
  nameMapping: directionNames,
  getName: nameLookup(directionNames),
};

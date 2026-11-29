// Hand shape reading, the pose catalog and the per-frame analysis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFingers, Bend, Dir, HandShape, INDEX, MIDDLE, RING, PINKY, THUMB } from '../src/hands/shape.js';
import { POSES } from '../src/hands/poses.js';
import { FrameAnalyzer, palmFacing } from '../src/frame.js';
import { headPose } from '../src/face/pose.js';
import { handPoints, POSES as HAND, thumbHand, placeHand, handsResult, faceResult, faceGeom, wristFor, W, H } from './sim.js';

const bestPose = (points) => {
  const reading = readFingers(points);
  return POSES.map((p) => ({ name: p.name, score: (!p.check || p.check(points)) ? p.shape.score(reading) : 0 })).sort((a, b) => b.score - a.score)[0];
};

test('straight fingers read as straight, folded fingers as curled', () => {
  const open = readFingers(handPoints(HAND.open));
  assert.deepEqual([INDEX, MIDDLE, RING, PINKY].map((f) => open.bends[f]), Array(4).fill(Bend.STRAIGHT));
  const fist = readFingers(handPoints(HAND.fist));
  assert.deepEqual([INDEX, MIDDLE, RING, PINKY].map((f) => fist.bends[f]), Array(4).fill(Bend.CURLED));
  // a perfectly straight finger is 180 deg, not wrapped round to 0
  assert.ok(Math.abs(open.angles[MIDDLE] - 180) < 1e-6);
});

test('pointing direction follows the hand as it turns', () => {
  const turn = (deg) => handPoints(HAND.open).map(([x, y, z]) => {
    const r = (deg * Math.PI) / 180;
    return [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r), z];
  });
  assert.equal(readFingers(turn(0)).dirs[MIDDLE], Dir.UP);
  assert.equal(readFingers(turn(45)).dirs[MIDDLE], Dir.UP_RIGHT);
  assert.equal(readFingers(turn(90)).dirs[MIDDLE], Dir.RIGHT);
  assert.equal(readFingers(turn(180)).dirs[MIDDLE], Dir.DOWN);
  assert.equal(readFingers(turn(-90)).dirs[MIDDLE], Dir.LEFT);
});

test('each simulated pose is recognised as itself', () => {
  assert.equal(bestPose(handPoints(HAND.victory)).name, 'victory');
  assert.equal(bestPose(handPoints(HAND.open)).name, 'open_palm');
  assert.equal(bestPose(handPoints(HAND.pointing)).name, 'pointing_up');
  assert.equal(bestPose(handPoints(HAND.fist)).name, 'fist');
  assert.equal(bestPose(thumbHand(true)).name, 'thumbs_up');
  assert.equal(bestPose(thumbHand(false)).name, 'thumbs_down');
  assert.equal(bestPose(handPoints({ index: { dir: 8 }, middle: { dir: -6 }, ring: { dir: 6 }, pinky: { dir: 0 } })).name, 'vulcan');
  for (const p of [handPoints(HAND.victory), thumbHand(true)]) assert.ok(bestPose(p).score >= 9.2);
});

test('a pose score is the average weight of the described properties, out of 10', () => {
  const s = new HandShape('two').bend(INDEX, { [Bend.STRAIGHT]: 1 }).bend(THUMB, { [Bend.HALF]: 0.5 });
  assert.equal(s.score({ bends: [Bend.HALF, Bend.STRAIGHT], dirs: [] }), 7.5);
  assert.equal(s.score({ bends: [Bend.CURLED, Bend.CURLED], dirs: [] }), 0);
});

// ---- per-frame analysis ---------------------------------------------------------
const analyzer = new FrameAnalyzer();
const one = (points, opts) => analyzer.analyze({ hands: handsResult([placeHand(points, opts)]), width: W, height: H }).hands[0];

test('a clear pose in frame is an entry; one partly out of frame, tiny or unsure is not', () => {
  assert.equal(one(handPoints(HAND.victory), { at: [0.7, 0.85] }).entry?.name, 'victory');
  assert.equal(one(handPoints(HAND.victory), { at: [0.98, 0.85] }).gate, 'Hand partly out of frame');
  assert.equal(one(handPoints(HAND.victory), { at: [0.7, 0.85], scale: 0.02 }).gate, 'Hand too small');
  assert.equal(one(handPoints(HAND.victory), { at: [0.7, 0.85], score: 0.5 }).gate, 'Low detection confidence');
});

test('a finger right on the edge between two bend states blocks the pose', () => {
  // ring finger bent to sit on the straight/half limit
  const h = one(handPoints({ ...HAND.open, ring: { bend: 49 } }), { at: [0.7, 0.85] });
  assert.equal(h.entry, null);
  assert.ok(h.fragile);
});

test('the back of the hand is told from the palm by the label and the hand layout', () => {
  const palm = placeHand(handPoints(HAND.open), { side: 'Left' });
  assert.equal(palmFacing(palm.img, W, H, 'Left'), 'palm');
  assert.equal(palmFacing(palm.img, W, H, 'Right'), 'back');
  const edge = handPoints(HAND.open).map(([x, y, z]) => [0.01 * x, y, z]);
  assert.equal(palmFacing(placeHand(edge).img, W, H, 'Left'), 'edge');
});

test('an index finger on the lips is 🤫, never ☝️', () => {
  const g = faceGeom();
  const pts = handPoints(HAND.pointing);
  const at = wristFor(pts, 8, g.mouth);
  const a = analyzer.analyze({ hands: handsResult([placeHand(pts, { at })]), face: faceResult(), width: W, height: H });
  assert.equal(a.hands[0].entry?.name, 'shush');
  assert.equal(a.face.gate, 'Hand in front of face');
});

test('head pose reads yaw, pitch and roll from the transformation matrix', () => {
  const m = faceResult({ yaw: 12, pitch: -7, roll: 5 }).facialTransformationMatrixes[0];
  const p = headPose(m);
  assert.ok(Math.abs(p.yaw - 12) < 0.01 && Math.abs(p.pitch + 7) < 0.01 && Math.abs(p.roll - 5) < 0.01, JSON.stringify(p));
});

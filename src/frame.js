// Per-frame analysis of MediaPipe results, without any memory of earlier frames:
// quality gates, each hand's shape and best-matching pose, which side of the hand
// faces the camera, and the face's blendshapes, head pose and size.
import { readFingers, BEND_LIMITS } from './hands/shape.js';
import { POSES, SHUSH } from './hands/poses.js';
import { headPose, scoreMap } from './face/pose.js';

export const DEFAULT_FRAME_OPTIONS = Object.freeze({
  mirror: true, // left/right as seen in a selfie view
  hands: {
    minScore: 9.0, // a pose's score (0..10) to count as that pose
    minMargin: 0.8, // over the best pose with a different emoji
    bendMargin: 7, // degrees: a finger this close to a bend limit is "borderline"
    minSideScore: 0.75, // MediaPipe handedness confidence, a proxy for detection quality
    edge: 0.01, // all landmarks must be this far inside the frame
    minSize: 0.08, // hand box's longer side, as a fraction of the frame's shorter side
  },
  face: {
    maxYaw: 20,
    maxPitch: 20,
    maxRoll: 30,
    minSize: 0.15, // face width as a fraction of the frame's shorter side
  },
  shushRadius: 0.25, // fingertip to mouth, as a fraction of the face's width
});

function boxOf(points, W, H) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0: x0 * W, y0: y0 * H, x1: x1 * W, y1: y1 * H, w: (x1 - x0) * W, h: (y1 - y0) * H };
}

const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inFrame = (points, e) => points.every((p) => p.x >= e && p.x <= 1 - e && p.y >= e && p.y <= 1 - e);
const pxDist = (a, b, W, H) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H);

// Which side of the hand faces the camera: 'palm', 'back' or 'edge' (side on).
// MediaPipe's left/right label stays correct when the back of the hand is shown,
// while the image turns the hand's layout around (thumb on the other side). So
// the turn from wrist->index knuckle to wrist->little-finger knuckle, compared
// with the label, tells palm from back. Checked on real photos: palms labelled
// Right turn negatively (y down), backs labelled Right positively.
export function palmFacing(img, W, H, label) {
  if (!label) return null;
  const a = [(img[5].x - img[0].x) * W, (img[5].y - img[0].y) * H];
  const b = [(img[17].x - img[0].x) * W, (img[17].y - img[0].y) * H];
  const sin = (a[0] * b[1] - a[1] * b[0]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
  if (Math.abs(sin) < 0.15) return 'edge';
  return (label === 'Right') === sin < 0 ? 'palm' : 'back';
}

export class FrameAnalyzer {
  constructor(options = {}) {
    const d = DEFAULT_FRAME_OPTIONS;
    this.options = { ...d, ...options, hands: { ...d.hands, ...options.hands }, face: { ...d.face, ...options.face } };
  }

  // hands: HandLandmarkerResult | null, face: FaceLandmarkerResult (one face) | null
  analyze({ hands = null, face = null, width = 1, height = 1 }) {
    const W = width;
    const H = height;
    const handInfos = hands ? hands.landmarks.map((_, i) => this.#hand(hands, i, W, H)) : [];
    const faceInfo = face ? this.#face(face, W, H) : { present: false };

    // a first guess at which hand is which (the recognizer follows hands by position too)
    const used = new Set();
    for (const h of handInfos) {
      let key = `hand:${h.side ?? h.index}`;
      if (used.has(key)) key += '#2';
      used.add(key);
      h.track = key;
    }

    // a hand in front of the face makes its blendshapes unreliable
    if (faceInfo.present && !faceInfo.gate && handInfos.some((h) => overlaps(h.box, faceInfo.box))) {
      faceInfo.gate = 'Hand in front of face';
    }

    // 🤫: a raised index finger on the lips is that, never ☝️
    if (faceInfo.present && !faceInfo.poseGate) {
      for (const h of handInfos) if (!h.gate && this.#isShush(h, faceInfo, W, H)) h.entry = SHUSH;
    }
    return { face: faceInfo, hands: handInfos };
  }

  #hand(result, i, W, H) {
    const o = this.options;
    const img = result.landmarks[i];
    const world = result.worldLandmarks?.[i];
    const cat = (result.handedness ?? result.handednesses)?.[i]?.[0];
    // MediaPipe labels handedness as if the frame were mirrored; camera frames are
    // not, so the person's actual hand is the opposite label
    const side = cat ? (cat.categoryName === 'Left' ? 'Right' : 'Left') : null;

    // Two views of the same hand: MediaPipe's 3D world landmarks read fingers that
    // point at the camera best, but their depth isn't mirror-symmetric (the same
    // pose made with the left hand can score lower than with the right). The 2D
    // image view is exactly symmetric. Each pose is scored in both views and the
    // better match counts, so both hands are equally sensitive.
    const sx = o.mirror ? -1 : 1;
    const imgView = img.map((p) => [sx * p.x * W, p.y * H, (p.z ?? 0) * W]);
    const views = world ? [world.map((p) => [sx * p.x, p.y, p.z ?? 0]), imgView] : [imgView];

    const box = boxOf(img, W, H);
    const info = {
      index: i,
      side,
      sideScore: cat?.score ?? 1,
      facing: palmFacing(img, W, H, cat?.categoryName),
      box,
      img,
      points: views[0],
      gate: null,
      reason: null,
      entry: null,
    };
    if (cat && cat.score < o.hands.minSideScore) info.gate = 'Low detection confidence';
    else if (!inFrame(img, o.hands.edge)) info.gate = 'Hand partly out of frame';
    else if (Math.max(box.w, box.h) < o.hands.minSize * Math.min(W, H)) info.gate = 'Hand too small';

    info.readings = views.map((v) => readFingers(v));
    info.reading = info.readings[0];
    info.ranking = POSES.map((pose) => {
      let best = null;
      views.forEach((v, view) => {
        const fit = pose.shape.score(info.readings[view]);
        const ok = pose.check ? pose.check(v) : true;
        const score = ok ? fit : 0;
        if (!best || score > best.score) best = { item: pose, score, view };
      });
      return best;
    }).sort((a, b) => b.score - a.score);

    const [top] = info.ranking;
    info.fragile = top ? top.item.shape.borderline(info.readings, o.hands.bendMargin, BEND_LIMITS) : null;
    if (info.gate) {
      info.reason = info.gate;
      return info;
    }
    const runnerUp = info.ranking.find((r) => r.item.emoji !== top?.item.emoji);
    if (!top || top.score < o.hands.minScore) info.reason = 'No pose is a clear match';
    else if (runnerUp && top.score - runnerUp.score < o.hands.minMargin) info.reason = `Too close to ${runnerUp.item.name}`;
    else if (info.fragile) info.reason = `The ${info.fragile} is between two bend states`;
    else if (top.item.palm && info.facing && info.facing !== 'palm') info.reason = `${top.item.emoji} needs the palm towards the camera`;
    else info.entry = top.item;
    return info;
  }

  #isShush(h, face, W, H) {
    const fit = Math.max(...h.readings.map((r) => SHUSH.shape.score(r)));
    if (fit < this.options.hands.minScore) return false;
    const fl = face.landmarks;
    const mouth = { x: (fl[13].x + fl[14].x) / 2, y: (fl[13].y + fl[14].y) / 2 };
    return pxDist(h.img[8], mouth, W, H) < this.options.shushRadius * face.width;
  }

  #face(result, W, H) {
    const o = this.options.face;
    const landmarks = result.faceLandmarks?.[0];
    if (!landmarks) return { present: false };
    const raw = scoreMap(result.faceBlendshapes?.[0]);
    const matrix = result.facialTransformationMatrixes?.[0] ?? null;
    const pose = headPose(matrix);
    const box = boxOf(landmarks, W, H);
    const width = pxDist(landmarks[234], landmarks[454], W, H); // cheek to cheek

    let gate = null;
    let poseGate = null;
    if (!Object.keys(raw).length) gate = 'No expression data';
    else if (!inFrame(landmarks, 0)) gate = 'Face partly out of frame';
    else if (width < o.minSize * Math.min(W, H)) gate = 'Face too small';
    if (pose) {
      if (Math.abs(pose.yaw) > o.maxYaw) poseGate = 'Head turned sideways';
      else if (Math.abs(pose.pitch) > o.maxPitch) poseGate = 'Head tilted up or down';
      else if (Math.abs(pose.roll) > o.maxRoll) poseGate = 'Head tilted sideways';
    }
    return { present: true, landmarks, raw, pose, matrix, box, width, gate: gate ?? poseGate, poseGate };
  }
}

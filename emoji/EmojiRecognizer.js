// Fuses MediaPipe hand + face results into emojis, tuned for precision:
// it would rather show nothing than show the wrong emoji.
//
// Per frame, each hand and the face go through:
//   1. quality gates   (fully in frame, big enough, confident, head roughly frontal,
//                       no hand covering the face)
//   2. a strict match  (hands: fingerpose score >= 9, clear margin over the runner-up,
//                       no finger sitting on a curl threshold; face: every rule passes
//                       and exactly one expression matches)
//   3. the Stabilizer  (must hold for holdMs before showing; looser check to stay)
// The pure logic has no browser dependencies, so it runs in Node tests too.
import { FingerPoseEstimator, Finger } from '../fingerpose/index.js';
import {
  FaceExpressionClassifier,
  Expressions,
  toScoreMap,
  applyBaseline,
  medianBaseline,
  headPose,
  computeFeatures,
} from '../facepose/index.js';
import Stabilizer from './Stabilizer.js';
import { defaultHandCatalog, shushGesture } from './handCatalog.js';

export const DEFAULT_RECOGNIZER_OPTIONS = Object.freeze({
  mirror: true, // left/right as seen in a selfie view
  space: 'world', // landmarks fed to fingerpose: 'world' (3D metres) or 'image'
  releaseMs: 100,
  minFrames: 3,
  hands: {
    enabled: true,
    minScore: 9.0, // entry threshold (0..10)
    sustainScore: 8.5, // keep-alive threshold once shown
    minMargin: 0.8, // over the best gesture with a different emoji
    curlMargin: 7, // degrees: a finger this close to a curl threshold is "borderline"
    minSideScore: 0.75, // MediaPipe handedness confidence, a proxy for detection quality
    edge: 0.01, // all landmarks must be this far inside the frame
    minSize: 0.08, // hand bbox's longer side, as a fraction of the frame's shorter side
  },
  face: {
    enabled: true,
    maxYaw: 20,
    maxPitch: 20,
    maxRoll: 30,
    minSize: 0.15, // face width as a fraction of the frame's shorter side
    slack: 0.08, // rule relaxation while an expression is already showing
  },
  combos: {
    enabled: true,
    shushRadius: 0.25, // fingertip to mouth distance, as a fraction of face width
  },
  estimator: {},
});

const SHUSH = { name: 'shush', emoji: '🤫', holdMs: 350, combo: true };

function merge(defaults, opts = {}) {
  const out = { ...defaults, ...opts };
  for (const k of ['hands', 'face', 'combos', 'estimator']) out[k] = { ...defaults[k], ...(opts[k] ?? {}) };
  return out;
}

// Which side of the hand faces the camera: 'palm', 'back' or 'edge' (side on).
// MediaPipe's handedness label stays correct when the back of the hand is shown,
// while the image turns the hand's layout around (thumb on the other side). So
// the turn from wrist->index knuckle to wrist->little-finger knuckle, compared
// with the label, tells the palm from the back. Checked on real photos: palms
// labelled Right turn negatively (y down), backs labelled Right positively.
export function palmFacing(img, W, H, label) {
  if (!label) return null;
  const a = [(img[5].x - img[0].x) * W, (img[5].y - img[0].y) * H];
  const b = [(img[17].x - img[0].x) * W, (img[17].y - img[0].y) * H];
  const sin = (a[0] * b[1] - a[1] * b[0]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
  if (Math.abs(sin) < 0.15) return 'edge';
  return (label === 'Right') === sin < 0 ? 'palm' : 'back';
}

function bboxOf(points, W, H) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  return { x0: x0 * W, y0: y0 * H, x1: x1 * W, y1: y1 * H, w: (x1 - x0) * W, h: (y1 - y0) * H };
}

const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inFrame = (points, e) => points.every((p) => p.x >= e && p.x <= 1 - e && p.y >= e && p.y <= 1 - e);
const pxDist = (a, b, W, H) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H);

export default class EmojiRecognizer {
  constructor(options = {}) {
    this.setOptions(options);
    this.handCatalog = [...defaultHandCatalog];
    this.classifier = new FaceExpressionClassifier([...Expressions.defaultExpressions]);
    this.baseline = null;
    // names that are recognised but never shown. They still compete, so turning
    // one off can't let a near-tie with it through as some other emoji.
    this.disabled = new Set();
  }

  setOptions(options = {}) {
    this.options = merge(this.options ?? DEFAULT_RECOGNIZER_OPTIONS, options);
    this.estimator = new FingerPoseEstimator(this.options.estimator);
    this.stabilizer = new Stabilizer({ releaseMs: this.options.releaseMs, minFrames: this.options.minFrames });
  }

  // ---- calibration ---------------------------------------------------------
  // rawMaps: blendshape {name: score} maps captured while the face is neutral.
  calibrateFace(rawMaps) {
    this.baseline = rawMaps.length ? medianBaseline(rawMaps) : null;
    return this.baseline;
  }

  clearCalibration() {
    this.baseline = null;
  }

  reset() {
    this.stabilizer.reset();
  }

  // ---- main entry ----------------------------------------------------------
  // hands: HandLandmarkerResult | null, face: FaceLandmarkerResult | null,
  // width/height: source size in pixels, timestamp: ms, still: single image.
  update({ hands = null, face = null, width = 1, height = 1, timestamp, still = false }) {
    const t = timestamp ?? performance.now();
    const W = width;
    const H = height;
    const o = this.options;
    const { face: faceInfo, hands: handInfos } = this.analyze({ hands, face, width, height });

    // stabilize
    const emojis = [];
    const seen = new Set();
    for (const h of handInfos) {
      seen.add(h.track);
      h.active = this.stabilizer.update(h.track, h.entry, (item) => this.#handSustains(h, item, faceInfo, W, H), t, still);
      h.pending = this.stabilizer.pending(h.track, t);
    }
    if (faceInfo.present) {
      seen.add('face');
      const cand = faceInfo.classification.candidate;
      faceInfo.active = this.stabilizer.update(
        'face',
        faceInfo.gate || !cand || this.disabled.has(cand.name) ? null : cand,
        (expr) =>
          !faceInfo.gate && this.classifier.sustains(expr, faceInfo.features, o.face.slack, { calibrated: !!this.baseline }),
        t,
        still,
      );
      faceInfo.pending = this.stabilizer.pending('face', t);
    }
    // tracks that vanished (hand left the frame) end immediately
    for (const key of [...this.stabilizer.tracks.keys()]) if (!seen.has(key)) this.stabilizer.tracks.delete(key);

    if (faceInfo.active) {
      emojis.push({ emoji: faceInfo.active.emoji, name: faceInfo.active.name, source: 'face', track: 'face' });
    }
    const ordered = [...handInfos].sort((a, b) => a.screenX - b.screenX);
    for (const h of ordered) {
      if (h.active) {
        emojis.push({
          emoji: h.active.emoji,
          name: h.active.name,
          source: h.active.combo ? 'combo' : 'hand',
          track: h.track,
        });
      }
    }

    return { emojis, face: faceInfo, hands: handInfos, timestamp: t };
  }

  // Per-frame analysis without any temporal state: quality gates, fingerpose
  // ranking, strict per-frame winner, face features and expression matches.
  // Used by update() and by the temporal ActionRecognizer.
  analyze({ hands = null, face = null, width = 1, height = 1 }) {
    const W = width;
    const H = height;
    const o = this.options;

    const handInfos = o.hands.enabled && hands ? hands.landmarks.map((_, i) => this.#analyzeHand(hands, i, W, H)) : [];
    const faceInfo = o.face.enabled && face ? this.#analyzeFace(face, W, H) : { present: false };

    // track key = hand side, because MediaPipe's hand index can swap between frames
    const used = new Set();
    for (const h of handInfos) {
      let key = `hand:${h.side ?? h.index}`;
      if (used.has(key)) key += '#2';
      used.add(key);
      h.track = key;
    }

    // a hand in front of the face makes blendshapes unreliable
    if (faceInfo.present && !faceInfo.gate) {
      const covering = handInfos.find((h) => overlaps(h.bbox, faceInfo.bbox));
      if (covering) faceInfo.gate = 'Hand in front of face';
    }

    // combos: hand gestures that only mean something relative to the face
    if (o.combos.enabled && faceInfo.present && !faceInfo.poseGate) {
      for (const h of handInfos) {
        if (!h.gate && this.#isShush(h, faceInfo, W, H, false)) {
          // a finger on the lips is never "☝️", even when 🤫 is switched off
          const off = this.disabled.has(SHUSH.name);
          h.entry = off ? null : SHUSH;
          h.reason = off ? `${SHUSH.emoji} is switched off` : null;
        }
      }
    }

    return { face: faceInfo, hands: handInfos };
  }

  // ---- hands -----------------------------------------------------------------
  #analyzeHand(result, i, W, H) {
    const o = this.options;
    const img = result.landmarks[i];
    const world = result.worldLandmarks?.[i];
    const cat = (result.handedness ?? result.handednesses)?.[i]?.[0];
    // MediaPipe labels handedness as if the frame were mirrored; camera frames
    // and photos are not, so the person's actual hand is the opposite label.
    const side = cat ? (cat.categoryName === 'Left' ? 'Right' : 'Left') : null;

    // Two views of the same hand. MediaPipe's 3D world landmarks read fingers that
    // point at the camera best, but their depth isn't mirror-symmetric: the same
    // pose made with the left hand can score lower than with the right. The 2D
    // image view is exactly symmetric. Each pose is scored in both views and the
    // better match counts, so both hands are equally sensitive.
    const sx = o.mirror ? -1 : 1;
    const useWorld = o.space === 'world' && world;
    const lmImg = img.map((p) => [sx * p.x * W, p.y * H, (p.z ?? 0) * W]);
    const views = useWorld ? [world.map((p) => [sx * p.x, p.y, p.z ?? 0]), lmImg] : [lmImg];
    const lm = views[0];

    const bbox = bboxOf(img, W, H);
    const cx = (bbox.x0 + bbox.x1) / 2 / W;
    const info = {
      index: i,
      side,
      sideScore: cat?.score ?? 1,
      facing: palmFacing(img, W, H, cat?.categoryName),
      bbox,
      screenX: o.mirror ? 1 - cx : cx,
      img,
      lm,
      gate: null,
      reason: null,
      entry: null,
    };

    if (cat && cat.score < o.hands.minSideScore) info.gate = 'Low detection confidence';
    else if (!inFrame(img, o.hands.edge)) info.gate = 'Hand partly out of frame';
    else if (Math.max(bbox.w, bbox.h) < o.hands.minSize * Math.min(W, H)) info.gate = 'Hand too small';

    info.ests = views.map((v) => this.estimator.estimate(v));
    info.est = info.ests[0];
    info.ranking = this.handCatalog
      .map((item) => {
        let best = null;
        views.forEach((v, view) => {
          const e = info.ests[view];
          const rawScore = item.gesture.matchAgainst(e.curls, e.directions);
          const geometryOk = item.predicate ? item.predicate(v) : true;
          const score = geometryOk ? rawScore : 0;
          if (!best || score > best.score) best = { item, score, rawScore, geometryOk, view };
        });
        return best;
      })
      .sort((a, b) => b.score - a.score);

    // borderline finger of the best match (used for relaxed decisions elsewhere)
    info.fragile = info.ranking[0] ? this.#borderlineFinger(info.ranking[0].item.gesture, info.ests) : null;
    if (!info.gate) {
      const [top] = info.ranking;
      const runnerUp = info.ranking.find((r) => r.item.emoji !== top?.item.emoji);
      if (!top || top.score < o.hands.minScore) {
        info.reason = 'No gesture is a clear match';
      } else if (runnerUp && top.score - runnerUp.score < o.hands.minMargin) {
        info.reason = `Too close to ${runnerUp.item.name.replace(/_/g, ' ')}`;
      } else {
        const fragile = info.fragile;
        if (fragile) info.reason = `${fragile} is between two curl states`;
        else if (this.disabled.has(top.item.name)) info.reason = `${top.item.emoji} is switched off`;
        else if (top.item.palm && info.facing && info.facing !== 'palm') info.reason = `${top.item.emoji} needs the palm towards the camera`;
        else info.entry = top.item;
      }
    } else {
      info.reason = info.gate;
    }
    return info;
  }

  // A finger whose curl angle sits within curlMargin of a threshold, where the
  // other side of that threshold would NOT be accepted by the gesture.
  #borderlineFinger(gesture, ests) {
    // A finger is borderline when no view shows it clearly in an accepted state:
    // either its curl isn't accepted there, or it sits within curlMargin of a
    // threshold whose other side the gesture wouldn't accept.
    const { HALF_CURL_START_LIMIT: half, NO_CURL_START_LIMIT: none } = this.estimator.options;
    const clear = (est, f, accepted) => {
      const angle = est.curlAngles[f];
      if (!accepted.some(([c]) => c === est.curls[f])) return false;
      for (const limit of [half, none]) {
        if (Math.abs(angle - limit) < this.options.hands.curlMargin) {
          const other = this.estimator.curlFromAngle(angle > limit ? limit - 0.01 : limit + 0.01);
          if (!accepted.some(([c]) => c === other)) return false;
        }
      }
      return true;
    };
    for (const [f, accepted] of Object.entries(gesture.curls)) {
      if (!ests.some((est) => clear(est, Number(f), accepted))) return Finger.getName(Number(f));
    }
    return null;
  }

  #handSustains(h, item, face, W, H) {
    if (h.gate) return false;
    if (item.combo) return face.present && !face.poseGate && this.#isShush(h, face, W, H, true);
    const r = h.ranking.find((x) => x.item.name === item.name);
    return !!r && r.geometryOk && r.score >= this.options.hands.sustainScore;
  }

  #isShush(h, face, W, H, relaxed) {
    const minScore = relaxed ? this.options.hands.sustainScore : this.options.hands.minScore;
    const shushScore = Math.max(...h.ests.map((e) => shushGesture.matchAgainst(e.curls, e.directions)));
    if (shushScore < minScore) return false;
    const fl = face.landmarks;
    const mouth = { x: (fl[13].x + fl[14].x) / 2, y: (fl[13].y + fl[14].y) / 2 };
    const radius = this.options.combos.shushRadius * (relaxed ? 1.3 : 1) * face.width;
    return pxDist(h.img[8], mouth, W, H) < radius;
  }

  // ---- face ------------------------------------------------------------------
  #analyzeFace(result, W, H) {
    const o = this.options.face;
    const landmarks = result.faceLandmarks?.[0];
    if (!landmarks) return { present: false };

    const raw = toScoreMap(result.faceBlendshapes?.[0]);
    const pose = headPose(result.facialTransformationMatrixes?.[0]);
    const features = computeFeatures(applyBaseline(raw, this.baseline), pose);
    const bbox = bboxOf(landmarks, W, H);
    const width = pxDist(landmarks[234], landmarks[454], W, H);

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
    gate = gate ?? poseGate;

    return {
      present: true,
      landmarks,
      raw,
      pose,
      features,
      bbox,
      width,
      gate,
      poseGate,
      classification: this.classifier.classify(features, { calibrated: !!this.baseline }),
    };
  }
}

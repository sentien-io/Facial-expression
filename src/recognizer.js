// The reaction recognizer: turns a stream of MediaPipe hand and face results into
// discrete reactions, one emoji per reaction. Precision first: a reaction is
// emitted only when the evidence is clear; missing one is acceptable.
//
// Ideas used throughout:
// - Only one person counts: the most prominent live face (posters and photos never
//   move, see face/select.js), and only while they look at the screen (face/gaze.js).
// - Face signals are measured against the person's own rolling baseline, so small
//   deliberate expressions count but a resting smile doesn't.
// - "Is the person talking?" (the mouth changing shape back and forth) gates the
//   mouth-based expressions, which speech would otherwise trigger.
// - Every reaction is an event: emitted once, then not repeated until it has clearly
//   ended; an emoji shown in the last minute isn't shown again. A smile can be
//   upgraded in place as it grows (🙂 -> 😄), and a ✋ replaced by the 👋 it led to.
// - Sensitivity: each reaction's thresholds scale with a factor from the overall
//   and the per-reaction sensitivity (0 strict .. 1 sensitive, 0.5 = as tuned).
//
// The detectors live in face/expressions.js, face/head.js and hands/gestures.js.
import { FrameAnalyzer } from './frame.js';
import { Baseline, Oscillation, Trail, Seg, dist2, covers } from './signals.js';
import FaceSelector from './face/select.js';
import GazeModel from './face/gaze.js';
import { REACTIONS } from './catalog.js';
import { readTalking, faceExpressions } from './face/expressions.js';
import { headGestures } from './face/head.js';
import { trackHands, twoHands, oneHand } from './hands/gestures.js';

export const DEFAULT_OPTIONS = Object.freeze({
  mirror: true,
  repeatMs: 2500, // the same reaction (on the same hand) can't fire again sooner
  faceGapMs: 1200, // minimum gap between two different face expressions
  historyMs: 60000, // an emoji shown within this time isn't shown again (setHistoryMs)
  // How recently the person must have been looking at the screen for each kind of
  // reaction. Hands in front of the face often hide it, so hand reactions allow longer.
  attentionMs: { face: 300, head: 600, hand: 2000, hands: 2000 },
});

// blendshapes read for expressions, by short name
const FACE_KEYS = {
  smileL: 'mouthSmileLeft',
  smileR: 'mouthSmileRight',
  jaw: 'jawOpen',
  browDownL: 'browDownLeft',
  browDownR: 'browDownRight',
  browInnerUp: 'browInnerUp',
  browOuterUpL: 'browOuterUpLeft',
  browOuterUpR: 'browOuterUpRight',
  wideL: 'eyeWideLeft',
  wideR: 'eyeWideRight',
  squintL: 'eyeSquintLeft',
  squintR: 'eyeSquintRight',
  blinkL: 'eyeBlinkLeft',
  blinkR: 'eyeBlinkRight',
  pucker: 'mouthPucker',
  funnel: 'mouthFunnel',
  lookDownL: 'eyeLookDownLeft',
  lookDownR: 'eyeLookDownRight',
  upperUpL: 'mouthUpperUpLeft',
  upperUpR: 'mouthUpperUpRight',
  lowerDownL: 'mouthLowerDownLeft',
  lowerDownR: 'mouthLowerDownRight',
  pressL: 'mouthPressLeft',
  pressR: 'mouthPressRight',
  sneerL: 'noseSneerLeft',
  sneerR: 'noseSneerRight',
  frownL: 'mouthFrownLeft',
  frownR: 'mouthFrownRight',
  shrugLower: 'mouthShrugLower',
};
const HARD_FACE_GATES = new Set(['Face partly out of frame', 'Face too small', 'No expression data']);
const pt = (p, W, H) => ({ x: p.x * W, y: p.y * H });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export default class ReactionRecognizer {
  constructor({ disabled = [], sensitivity = 0.5, faceSelect = {}, gaze = {}, frame = {}, ...options } = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.analyzer = new FrameAnalyzer({ mirror: this.options.mirror, ...frame });
    this.selector = new FaceSelector(faceSelect);
    this.gaze = new GazeModel(gaze);
    this.disabled = new Set(disabled);
    this.sensitivity = { all: sensitivity, each: {} };
    this.reset();
  }

  // ---- settings -------------------------------------------------------------------
  // setSensitivity(0.7) sets the overall sensitivity; setSensitivity('smile', 0.7)
  // one reaction's. 0 = strict, 1 = sensitive, 0.5 = as tuned.
  setSensitivity(nameOrValue, value) {
    if (typeof nameOrValue === 'number') this.sensitivity.all = clamp(nameOrValue, 0, 1);
    else this.#known(nameOrValue) && (this.sensitivity.each[nameOrValue] = clamp(value, 0, 1));
  }

  getSensitivity(name) {
    return name ? this.sensitivity.each[name] ?? 0.5 : this.sensitivity.all;
  }

  setEnabled(name, on) {
    if (!this.#known(name)) return;
    if (on) this.disabled.delete(name);
    else this.disabled.add(name);
  }

  isEnabled(name) {
    return !this.disabled.has(name);
  }

  // How long before the same emoji can be shown again (ms). 0 still keeps one event
  // from repeating within `repeatMs` (2.5 s).
  setHistoryMs(ms) {
    this.options.historyMs = clamp(Number(ms) || 0, 0, 3600000);
  }

  getHistoryMs() {
    return this.options.historyMs;
  }

  // How much stricter (> 1) or looser (< 1) a reaction's thresholds are: each step
  // of 0.5 in either slider doubles or halves it (within 0.4 .. 2.5).
  k(name) {
    const s = (0.5 - this.sensitivity.all) + (0.5 - (this.sensitivity.each[name] ?? 0.5));
    return clamp(2 ** (1.2 * s), 0.4, 2.5);
  }

  #known(name) {
    if (REACTIONS[name]) return true;
    throw new Error(`Unknown reaction: ${name}`);
  }

  // ---- state ----------------------------------------------------------------------
  reset() {
    this.nextId = 1;
    this.baseline = new Baseline();
    this.faceTrail = new Trail(4000);
    this.lastFaceResult = null;
    this.lastFace = null;
    this.mouthBusyUntil = -Infinity;
    this.selector.reset();
    this.faceTrack = null;
    this.prevFaceGeom = null;
    this.gaze.reset(); // keeps the personal gaze offset
    this.live = false;
    this.onScreen = false;
    this.attendNow = false;
    this.lookingAway = false; // face clearly seen, eyes off the screen
    this.lastAttendT = -Infinity;
    // nods and shakes use the same sensitivity
    this.pitchOsc = new Oscillation({ hysteresis: 1.5 });
    this.yawOsc = new Oscillation({ hysteresis: 1.5 });
    this.headLock = { nod: false, head_shake: false, quietSince: {} };
    this.seg = {
      smile: new Seg(250),
      smirk: new Seg(150),
      surprise: new Seg(200),
      confused: new Seg(200),
      sad: new Seg(250),
      angry: new Seg(250),
      wink: new Seg(100),
      yawn: new Seg(250),
    };
    this.hands = new Map();
    this.pair = { clap: new Oscillation({ hysteresis: 0.3, staleMs: 700 }), hold: {}, activeUntil: -Infinity };
    this.lastEmit = new Map();
    this.shownAt = new Map(); // emoji -> last time it was shown
    this.locks = new Map();
    this.lastFaceEmitT = -Infinity;
    this.laughingUntil = -Infinity; // laughter bounces the head: no nods meanwhile
    this.surprisedLookUntil = -Infinity;
    this.handOverMouthUntil = -Infinity;
    this.handNearFaceUntil = -Infinity;
    this.headMovedUntil = -Infinity; // a nod or shake lately: brows read low while nodding
    this.events = [];
  }

  // ---- one frame --------------------------------------------------------------------
  // hands: HandLandmarkerResult, face: FaceLandmarkerResult (any number of faces),
  // width/height: frame size in pixels, timestamp: ms.
  // -> { events, state, analysis }
  update({ hands = null, face: faces = null, width = 1, height = 1, timestamp }) {
    const t = timestamp ?? performance.now();
    const W = width;
    const H = height;
    this.out = [];
    this.t = t;

    // several faces in view: keep only the prominent live one
    const sel = this.selector.select(faces, t);
    const face = sel.result;
    this.live = sel.live;
    // following a different face now: a different person, start their baseline afresh
    if (sel.track !== null && this.faceTrack != null && sel.track !== this.faceTrack) this.newPerson();
    if (sel.track !== null) this.faceTrack = sel.track;
    const a = this.analyzer.analyze({ hands, face, width: W, height: H });
    const faceFresh = !!face && face !== this.lastFaceResult;
    this.lastFaceResult = face;
    const talking = t < this.mouthBusyUntil;

    const fr = this.#faceFrame(a.face, t, W, H, faceFresh, talking);
    const handStates = trackHands(this, a.hands, t, W, H, talking);

    // a hand over the mouth (for 🤭 🫢), remembered briefly because it hides the face
    const lf = this.lastFace;
    if (lf && handStates.some((s) => covers(s.box, lf.mouth) && dist2(s.center, lf.mouth) <= 1.2 * lf.width)) this.handOverMouthUntil = t + 400;
    // a hand over or right beside the face: the head pose is unreliable (and waving
    // moves the head), so no nods or shakes are read then
    const m = lf ? 0.25 * lf.width : 0;
    if (lf && handStates.some((s) => s.box.x0 < lf.box.x1 + m && s.box.x1 > lf.box.x0 - m && s.box.y0 < lf.box.y1 + m && s.box.y1 > lf.box.y0 - m)) {
      this.handNearFaceUntil = t + 300;
    }
    if (fr) {
      fr.handOverMouth = t < this.handOverMouthUntil;
      fr.handNear = t < this.handNearFaceUntil;
    }

    // hand reactions count while the person looks at the screen (or did in the last
    // 2 s and the face is now hidden, e.g. by the hands)
    this.facingNow = !this.lookingAway && t - this.lastAttendT <= this.options.attentionMs.hand;
    if (this.facingNow) {
      twoHands(this, handStates, t);
      for (const s of handStates) oneHand(this, s, t, talking, handStates);
    }

    if (fr && fr.fresh) {
      readTalking(this, t);
      if (fr.usable && fr.ready) faceExpressions(this, fr, t, talking);
      if (fr.poseOk) headGestures(this, fr, t, talking);
    }

    return {
      events: this.out,
      state: {
        talking,
        face: !!fr,
        faces: sel.faces,
        faceTrack: sel.track, // which face is followed
        live: this.live,
        onScreen: this.onScreen,
        attending: this.attendNow,
        gazeMode: this.gaze.options.mode,
        faceReady: !!fr?.ready,
        faceUsable: !!fr?.usable,
        facing: this.facingNow,
        hands: handStates.length,
      },
      analysis: a,
    };
  }

  // ---- emitting -----------------------------------------------------------------------
  // -> the event, or null if blocked (switched off, not looking, too soon, shown lately)
  emit(name, { channel, track = null, upgradeOf = null, evidence = [] }) {
    const t = this.t;
    const meta = REACTIONS[name];
    this.lastBlock = null;
    if (this.disabled.has(name)) return (this.lastBlock = 'disabled'), null;
    // not looking at the screen (or no live person): nothing. When the face is hidden
    // (hands in front of it), the last time it looked at the screen counts.
    if (this.lookingAway || t - this.lastAttendT > (this.options.attentionMs[channel] ?? 0)) return (this.lastBlock = 'attention'), null;
    const key = `${name}|${track ?? ''}`;
    if (t - (this.lastEmit.get(key) ?? -Infinity) < this.options.repeatMs) return (this.lastBlock = 'repeat'), null;
    if (t - (this.shownAt.get(meta.emoji) ?? -Infinity) < this.options.historyMs) return (this.lastBlock = 'history'), null;
    if (channel === 'face' && !upgradeOf && t - this.lastFaceEmitT < this.options.faceGapMs) return (this.lastBlock = 'gap'), null;
    // an upgrade replaces the earlier reaction in place: that one no longer counts as shown
    if (upgradeOf) {
      const old = this.events.findLast((e) => e.id === upgradeOf);
      if (old && old.emoji !== meta.emoji) this.shownAt.delete(old.emoji);
    }
    const ev = { id: upgradeOf ?? this.nextId++, name, emoji: meta.emoji, label: meta.label, channel, track, t, evidence, upgraded: !!upgradeOf };
    this.lastEmit.set(key, t);
    this.shownAt.set(meta.emoji, t);
    if (channel === 'face') this.lastFaceEmitT = t;
    this.out.push(ev);
    this.events.push(ev);
    if (this.events.length > 100) this.events.shift();
    return ev;
  }

  // Emit for an event segment. If blocked, the segment is dropped, not delayed.
  tryEmit(seg, name, opts) {
    const ev = this.emit(name, opts);
    seg.emitted = ev ? name : 'blocked';
    if (!ev) seg.blockedBy = this.lastBlock;
    return ev;
  }

  // One emission per episode: once `key` fired it stays locked until its evidence has
  // been absent for `quietMs` (a long applause is one 👏).
  episode(key, t, activeNow, quietMs = 1000) {
    let L = this.locks.get(key);
    if (!L) this.locks.set(key, (L = { locked: false, lastActive: -Infinity }));
    if (activeNow) L.lastActive = t;
    else if (L.locked && t - L.lastActive > quietMs) L.locked = false;
    return L;
  }

  emitOnce(key, name, opts) {
    const L = this.locks.get(key);
    if (L?.locked) return null;
    const ev = this.emit(name, opts);
    if (ev && L) L.locked = true;
    return ev;
  }

  // a different person: forget the face's history
  newPerson() {
    this.baseline.reset();
    this.faceTrail = new Trail(4000);
    for (const seg of Object.values(this.seg)) seg.active = false;
    this.pitchOsc.reset();
    this.yawOsc.reset();
  }

  // ---- the face, this frame -----------------------------------------------------------
  #faceFrame(fi, t, W, H, fresh, talking) {
    if (!fi?.present) {
      this.attendNow = false;
      this.lookingAway = false; // unknown (e.g. hands hiding the face)
      return null;
    }
    const hard = HARD_FACE_GATES.has(fi.gate);
    const lm = fi.landmarks;
    const geom = {
      t,
      box: fi.box,
      width: fi.width,
      mouth: { x: ((lm[13].x + lm[14].x) / 2) * W, y: ((lm[13].y + lm[14].y) / 2) * H },
      chin: pt(lm[152], W, H),
      eyeY: ((lm[159].y + lm[386].y) / 2) * H,
      eyes: [pt(lm[159], W, H), pt(lm[386], W, H)],
    };
    if (!hard) this.lastFace = geom;
    if (!fresh) return { fresh: false, ...geom };

    // looking at the screen? (only a live face can be)
    const gf = this.gaze.features(fi, W, H);
    this.onScreen = !hard && !!gf && this.gaze.update(t, gf);
    this.attendNow = this.live && this.onScreen;
    this.lookingAway = !hard && !!gf && !this.onScreen && fi.gate !== 'Hand in front of face';
    if (this.attendNow) this.lastAttendT = t;

    const abs = {};
    for (const [k, name] of Object.entries(FACE_KEYS)) abs[k] = fi.raw[name] ?? 0;
    if (fi.pose) Object.assign(abs, { pitch: fi.pose.pitch, yaw: fi.pose.yaw, roll: fi.pose.roll });

    // A different face (camera cut, someone else sits down) jumps in position or size:
    // start learning a new baseline instead of comparing.
    const cx = (fi.box.x0 + fi.box.x1) / 2;
    const cy = (fi.box.y0 + fi.box.y1) / 2;
    const prev = this.prevFaceGeom;
    if (prev && !hard) {
      const recent = t - prev.t < 1500; // (a camera cut can hide the face for a moment)
      const jump = Math.hypot(cx - prev.cx, cy - prev.cy) / Math.max(fi.width, prev.w);
      const scale = Math.abs(fi.width - prev.w) / prev.w;
      if ((recent && (jump > 0.35 || scale > 0.25)) || t - prev.t > 3000) this.newPerson();
    }
    if (!hard) this.prevFaceGeom = { t, cx, cy, w: fi.width };

    const usable = !hard && !fi.poseGate && fi.gate !== 'Hand in front of face';
    if (usable) this.baseline.push(t, abs, Object.values(this.seg).some((s) => s.active));
    const base = this.baseline.values();
    const d = {};
    for (const k of Object.keys(abs)) d[k] = abs[k] - (base[k] ?? abs[k]);
    const both = (l, r) => Math.min(l, r); // paired blendshapes: both sides must agree

    const x = {
      smileD: both(d.smileL, d.smileR),
      smileA: both(abs.smileL, abs.smileR),
      asym: d.smileL - d.smileR,
      innerUpD: d.browInnerUp,
      outerUpD: both(d.browOuterUpL, d.browOuterUpR),
      browUpD: Math.max(d.browInnerUp, both(d.browOuterUpL, d.browOuterUpR)),
      browDownD: both(d.browDownL, d.browDownR),
      wideD: both(d.wideL, d.wideR),
      squintD: both(d.squintL, d.squintR),
      blinkMinD: both(d.blinkL, d.blinkR),
      jawD: d.jaw,
      lookDownD: both(d.lookDownL, d.lookDownR),
      puckerD: d.pucker,
      // lips drawn apart over the teeth (absolute: teeth showing is not a resting state)
      lips: Math.max(both(abs.upperUpL, abs.upperUpR), both(abs.lowerDownL, abs.lowerDownR)),
      pressD: both(d.pressL, d.pressR),
      sneerD: both(d.sneerL, d.sneerR),
      frownD: both(d.frownL, d.frownR),
      shrugD: d.shrugLower,
      pitchD: d.pitch ?? 0,
      yawAbs: Math.abs(abs.yaw ?? 0),
    };
    const fr = {
      fresh: true,
      ...geom,
      a: abs,
      d,
      x,
      pose: fi.pose,
      usable,
      ready: this.baseline.ready,
      poseOk: !hard && !!fi.pose,
      occluded: fi.gate === 'Hand in front of face',
      talking,
    };
    this.faceTrail.push(t, fr);
    return fr;
  }
}

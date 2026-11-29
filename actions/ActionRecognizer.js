// Action recognizer: turns a stream of MediaPipe hand/face results into
// discrete conversational actions (one emoji per action). Precision first: an
// action is emitted only when the evidence is clear.
//
// Ideas used throughout:
// - Face signals are measured against the person's own rolling baseline, so
//   small deliberate expressions count but a resting smile doesn't.
// - "Is the user talking?" (the jaw moving up and down) gates the mouth-based
//   expressions, which speech would otherwise trigger.
// - Every action is an event with a start; it is emitted once, then the same
//   action can't repeat until it has clearly ended. A smile event can be
//   upgraded as it grows (🙂 -> 😀 -> 😄 -> 😂), keeping its id.
// - Negative expressions (😞 😠) need strong, sustained, unambiguous evidence;
//   neighbouring expressions are separated by dead zones.
// - Only one person counts: the most prominent live face (posters and photos
//   never move, see FaceSelector), and only while they look at the screen
//   (see GazeModel). Nothing is emitted otherwise.
import EmojiRecognizer from '../emoji/EmojiRecognizer.js';
import { Baseline, Oscillation, Trail, dist2 } from './signals.js';
import FaceSelector from './faceSelect.js';
import GazeModel, { gazeFeatures } from './gaze.js';
import { ACTIONS, HOLD_MS, TALKING_HOLD_FACTOR } from './catalog.js';
import { FingerCurl, FingerDirection } from '../fingerpose/index.js';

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
const DOWN_DIRS = new Set([FingerDirection.VerticalDown, FingerDirection.DiagonalDownLeft, FingerDirection.DiagonalDownRight]);
const UP_DIRS = new Set([FingerDirection.VerticalUp, FingerDirection.DiagonalUpLeft, FingerDirection.DiagonalUpRight]);
// Poses people rarely make by accident. When a hand is clearly being *shown*
// (it rises or enters, holds a shape, goes back), these are accepted with a
// slightly less perfect shape and a shorter hold. ✋ ✊ ☝️ are common shapes in
// everyday gesturing, so they always use the strict rules.
const DISTINCTIVE = new Set(['thumbs_up', 'thumbs_down', 'victory', 'ok', 'rock_on', 'love_you', 'call_me', 'finger_heart', 'pinched', 'shush', 'vulcan']);

export const DEFAULT_ACTION_OPTIONS = Object.freeze({
  mirror: true,
  repeatMs: 2500, // the same action (on the same hand) can't fire again sooner
  faceGapMs: 1200, // minimum gap between two different face expressions
  historyMs: 60000, // an emoji shown within this time isn't shown again
  // How recently the user must have been looking at the screen (live face, gaze
  // on screen) for each kind of action. Hands in front of the face often hide
  // it, so hand actions allow longer.
  attentionMs: { face: 300, head: 600, hand: 2000, hands: 2000 },
});

class Seg {
  constructor(gapMs = 200) {
    this.gapMs = gapMs;
    this.active = false;
  }

  step(t, on, stay = on) {
    this.justEnded = false;
    if (!this.active) {
      if (on) {
        Object.assign(this, { active: true, start: t, last: t, n: 0, data: {}, emitted: null, id: null });
      }
    } else if (stay) {
      this.last = t;
    } else if (t - this.last > this.gapMs) {
      this.active = false;
      this.justEnded = true;
    }
    if (this.active && stay) this.n += 1;
    return this.active;
  }

  get dur() {
    return this.last - this.start;
  }
}

const pt = (p, W, H) => ({ x: p.x * W, y: p.y * H });
// A finger's curl, judged in either view of the hand (3D world or 2D image; see
// EmojiRecognizer): the same rule then works equally for the left and right hand.
const views = (h) => h.ests ?? [h.est];
const isCurl = (h, f, c) => views(h).some((e) => e.curls[f] === c);
const notCurl = (h, f, c) => views(h).some((e) => e.curls[f] !== c);
const extendedCount = (h) => [1, 2, 3, 4].filter((f) => isCurl(h, f, FingerCurl.NoCurl)).length;
const notFullCount = (h) => [1, 2, 3, 4].filter((f) => notCurl(h, f, FingerCurl.FullCurl)).length;
const fullCount = (h, fingers = [1, 2, 3, 4]) => fingers.filter((f) => isCurl(h, f, FingerCurl.FullCurl)).length;
const maxOf = (arr, fn) => arr.reduce((m, x) => Math.max(m, fn(x)), -Infinity);
const minOf = (arr, fn) => arr.reduce((m, x) => Math.min(m, fn(x)), Infinity);
const overlapX = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);

export default class ActionRecognizer {
  constructor({ disabled = [], calibration = null, faceSelect = {}, gaze = {}, ...options } = {}) {
    this.options = { ...DEFAULT_ACTION_OPTIONS, ...options };
    this.analyzer = new EmojiRecognizer({ mirror: this.options.mirror });
    this.disabled = new Set(disabled);
    this.selector = new FaceSelector(faceSelect);
    this.gaze = new GazeModel({ calibration, ...gaze });
    this.reset();
  }

  reset() {
    this.nextId = 1;
    this.baseline = new Baseline();
    this.faceTrail = new Trail(4000);
    this.lastFaceResult = null;
    this.lastFace = null;
    this.mouthBusyUntil = -Infinity;
    this.selector.reset();
    this.gaze.reset(); // keeps the calibration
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
    this.pair = {
      clap: new Oscillation({ hysteresis: 0.3, staleMs: 700 }),
      hold: {},
      activeUntil: -Infinity,
    };
    this.lastEmit = new Map();
    this.shownAt = new Map(); // emoji -> last time it was shown
    this.locks = new Map();
    this.lastFaceEmitT = -Infinity;
    this.laughingUntil = -Infinity; // laughter bounces the head: no nods meanwhile
    this.handOverMouthUntil = -Infinity;
    this.events = [];
  }

  // ---------------------------------------------------------------------------
  // gaze calibration (see GazeModel); a calibration can be saved and passed back
  // to the constructor or setCalibration() later
  get calibration() {
    return this.gaze.calibration;
  }

  setCalibration(cal) {
    this.gaze.setCalibration(cal);
  }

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
    const a = this.analyzer.analyze({ hands, face, width: W, height: H });
    const faceFresh = !!face && face !== this.lastFaceResult;
    this.lastFaceResult = face;
    const talking = t < this.mouthBusyUntil;

    const fr = this.#faceFrame(a.face, t, W, H, faceFresh, talking);
    const handStates = this.#handFrames(a.hands, t, W, H, talking);

    // hand over the mouth (for 🤭 / 🫢) – remembered briefly because it hides the face
    const mouthCover =
      this.lastFace &&
      handStates.find((s) => this.#covers(s.bbox, this.lastFace.mouth, 0) && dist2(s.center, this.lastFace.mouth) <= 1.2 * this.lastFace.width);
    if (mouthCover) this.handOverMouthUntil = t + 400;
    if (fr) fr.handOverMouth = t < this.handOverMouthUntil;

    // hand actions only count while the person is looking at the screen (or was in
    // the last 2 s: hands in front of the face often hide it)
    const facing = !this.lookingAway && t - this.lastAttendT <= this.options.attentionMs.hand;
    this.facingNow = facing;
    if (facing) {
      this.#twoHands(handStates, t);
      for (const s of handStates) this.#oneHand(s, t, talking, handStates);
    }

    if (fr && fr.fresh) {
      this.#visualTalking(t);
      if (fr.usable && fr.ready) this.#faceExpressions(fr, t, talking);
      if (fr.poseOk) this.#head(fr, t, talking);
    }

    return {
      events: this.out,
      state: {
        talking,
        face: !!fr,
        faces: sel.faces,
        live: this.live,
        onScreen: this.onScreen,
        attending: this.attendNow,
        calibrated: !!this.gaze.calibration,
        faceReady: !!fr?.ready,
        faceUsable: !!fr?.usable,
        facing,
        hands: handStates.length,
      },
      analysis: a,
    };
  }

  // ---- emission ---------------------------------------------------------------
  #emit(name, { channel, track = null, upgradeOf = null, evidence = [] }) {
    const t = this.t;
    const meta = ACTIONS[name];
    this.lastBlock = null;
    if (this.disabled.has(name)) return (this.lastBlock = 'disabled'), null;
    // not looking at the screen (or no live person): no reactions. When the face is
    // hidden (hands in front of it), the last time it looked at the screen counts.
    if (this.lookingAway || t - this.lastAttendT > (this.options.attentionMs[channel] ?? 0)) return (this.lastBlock = 'attention'), null;
    const key = `${name}|${track ?? ''}`;
    if (t - (this.lastEmit.get(key) ?? -Infinity) < this.options.repeatMs) return (this.lastBlock = 'repeat'), null;
    // the same emoji was already shown in the last minute
    if (t - (this.shownAt.get(meta.emoji) ?? -Infinity) < this.options.historyMs) return (this.lastBlock = 'history'), null;
    if (channel === 'face' && !upgradeOf && t - this.lastFaceEmitT < this.options.faceGapMs) return (this.lastBlock = 'gap'), null;
    // an upgrade replaces the earlier reaction in place: that one no longer counts as shown
    if (upgradeOf) {
      const old = this.events.findLast((e) => e.id === upgradeOf);
      if (old && old.emoji !== meta.emoji) this.shownAt.delete(old.emoji);
    }
    const ev = {
      id: upgradeOf ?? this.nextId++,
      name,
      emoji: meta.emoji,
      label: meta.label,
      channel,
      track,
      t,
      evidence,
      upgraded: !!upgradeOf,
    };
    this.lastEmit.set(key, t);
    this.shownAt.set(meta.emoji, t);
    if (channel === 'face') this.lastFaceEmitT = t;
    this.out.push(ev);
    this.events.push(ev);
    if (this.events.length > 100) this.events.shift();
    return ev;
  }

  // One emission per episode: once `key` fired, it stays locked until its
  // evidence has been absent for `quietMs` (a long applause is one 👏).
  #episode(key, t, activeNow, quietMs = 1000) {
    let L = this.locks.get(key);
    if (!L) this.locks.set(key, (L = { locked: false, lastActive: -Infinity }));
    if (activeNow) L.lastActive = t;
    else if (L.locked && t - L.lastActive > quietMs) L.locked = false;
    return L;
  }

  // emit for an event segment; if it's blocked (too soon after another face
  // expression, repeated, or switched off) the segment is dropped, not delayed
  #tryEmit(seg, name, opts) {
    const ev = this.#emit(name, opts);
    seg.emitted = ev ? name : 'blocked';
    if (!ev) seg.blockedBy = this.lastBlock;
    return ev;
  }

  #emitOnce(key, name, opts) {
    const L = this.locks.get(key);
    if (L?.locked) return null;
    const ev = this.#emit(name, opts);
    if (ev && L) L.locked = true;
    return ev;
  }

  // ---- face frame ---------------------------------------------------------------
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
      box: fi.bbox,
      width: fi.width,
      mouth: { x: ((lm[13].x + lm[14].x) / 2) * W, y: ((lm[13].y + lm[14].y) / 2) * H },
      chin: pt(lm[152], W, H),
      eyeY: ((lm[159].y + lm[386].y) / 2) * H,
      eyes: [pt(lm[159], W, H), pt(lm[386], W, H)],
    };
    if (!hard) this.lastFace = geom;
    if (!fresh) return { fresh: false, ...geom };

    // looking at the screen? (only a live face can be)
    const gf = gazeFeatures(fi.raw, fi.pose);
    this.onScreen = !hard && !!gf && this.gaze.update(t, gf);
    this.attendNow = this.live && this.onScreen;
    this.lookingAway = !hard && !!gf && !this.onScreen && fi.gate !== 'Hand in front of face';
    if (this.attendNow) this.lastAttendT = t;

    const raw = fi.raw;
    const abs = {};
    for (const [k, name] of Object.entries(FACE_KEYS)) abs[k] = raw[name] ?? 0;
    if (fi.pose) Object.assign(abs, { pitch: fi.pose.pitch, yaw: fi.pose.yaw, roll: fi.pose.roll });

    // A different face (camera cut, someone else sits down) jumps in position or
    // size between frames: start learning a new baseline instead of comparing.
    const cx = (fi.bbox.x0 + fi.bbox.x1) / 2;
    const cy = (fi.bbox.y0 + fi.bbox.y1) / 2;
    const prev = this.prevFaceGeom;
    if (prev && !hard) {
      const recent = t - prev.t < 400;
      const jump = Math.hypot(cx - prev.cx, cy - prev.cy) / Math.max(fi.width, prev.w);
      const scale = Math.abs(fi.width - prev.w) / prev.w;
      if ((recent && (jump > 0.35 || scale > 0.25)) || t - prev.t > 3000) this.#newPerson();
    }
    if (!hard) this.prevFaceGeom = { t, cx, cy, w: fi.width };

    const usable = !hard && !fi.poseGate && fi.gate !== 'Hand in front of face';
    const segActive = Object.values(this.seg).some((s) => s.active);
    if (usable) this.baseline.push(t, abs, segActive);
    const base = this.baseline.values();
    const d = {};
    for (const k of Object.keys(abs)) d[k] = abs[k] - (base[k] ?? abs[k]);
    const min2 = (a, b) => Math.min(a, b);

    const x = {
      smileD: min2(d.smileL, d.smileR),
      smileA: min2(abs.smileL, abs.smileR),
      asym: d.smileL - d.smileR,
      innerUpD: d.browInnerUp,
      outerUpD: min2(d.browOuterUpL, d.browOuterUpR),
      browUpD: Math.max(d.browInnerUp, min2(d.browOuterUpL, d.browOuterUpR)),
      browDownD: min2(d.browDownL, d.browDownR),
      wideD: min2(d.wideL, d.wideR),
      squintD: min2(d.squintL, d.squintR),
      blinkMinD: min2(d.blinkL, d.blinkR),
      jawD: d.jaw,
      lookDownD: min2(d.lookDownL, d.lookDownR),
      puckerD: d.pucker,
      // lips drawn apart over the teeth (absolute: teeth showing is not a resting state)
      lips: Math.max(min2(abs.upperUpL, abs.upperUpR), min2(abs.lowerDownL, abs.lowerDownR)),
      pressD: min2(d.pressL, d.pressR),
      sneerD: min2(d.sneerL, d.sneerR),
      frownD: min2(d.frownL, d.frownR),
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
      gaze: gf,
      talking,
    };
    this.faceTrail.push(t, fr);
    return fr;
  }

  #newPerson() {
    this.baseline.reset();
    this.faceTrail = new Trail(4000);
    for (const seg of Object.values(this.seg)) seg.active = false;
    this.pitchOsc.reset();
    this.yawOsc.reset();
  }

  // Talking = the mouth changing shape back and forth: the jaw moving up and down,
  // or (many people barely move the jaw) the lips and mouth corners flickering
  // between shapes several times a second. A deliberate expression changes the
  // mouth once and holds it. A jaw bouncing under a big continuous smile with
  // smiling eyes is laughter instead.
  #visualTalking(t) {
    // a hand near the face still leaves the jaw readable; only a covered mouth hides it
    const fr = this.faceTrail.since(t - 800).filter((f) => !f.handOverMouth);
    if (fr.length < 6) return;
    const jaw = fr.map((f) => f.a.jaw);
    const lo = Math.min(...jaw);
    const range = Math.max(...jaw) - lo;
    let peaks = 0;
    let lastPeakT = -Infinity;
    for (let i = 1; i < jaw.length - 1; i++) {
      if (jaw[i] > jaw[i - 1] && jaw[i] >= jaw[i + 1] && jaw[i] - lo >= 0.03) {
        peaks += 1;
        lastPeakT = fr[i].t;
      }
    }
    // the whole mouth shape over the last 1.2 s: reversals of at least 0.15 (jaw
    // counted double); syllables change it every 0.15-0.35 s
    const fr2 = this.faceTrail.since(t - 1200).filter((f) => !f.handOverMouth && f.x);
    const shape = fr2.map((f) => 2 * f.a.jaw + f.x.lips + f.x.smileA);
    let dir = 0; // +1 rising, -1 falling, 0 not yet known
    let top = { v: shape[0], t: fr2[0]?.t };
    let bottom = { v: shape[0], t: fr2[0]?.t };
    let flips = 0;
    let lastFlipT = -Infinity;
    for (let i = 1; i < shape.length; i++) {
      const v = shape[i];
      const ti = fr2[i].t;
      if (v > top.v) top = { v, t: ti };
      if (v < bottom.v) bottom = { v, t: ti };
      if (dir >= 0 && top.v - v >= 0.15) {
        // turned down from a high point
        if (dir > 0) [flips, lastFlipT] = [flips + 1, top.t];
        dir = -1;
        bottom = { v, t: ti };
      } else if (dir <= 0 && v - bottom.v >= 0.15) {
        // turned up from a low point
        if (dir < 0) [flips, lastFlipT] = [flips + 1, bottom.t];
        dir = 1;
        top = { v, t: ti };
      }
    }
    const mouthFlicker = flips >= 2;
    // a big smile with smiling eyes (not just a blink) for the last 0.4 s: the bouncing jaw is laughter
    const recent = fr.filter((f) => f.t >= t - 400);
    const laughing =
      recent.length >= 2 && minOf(recent, (f) => f.x.smileA) >= 0.5 && minOf(recent, (f) => Math.max(f.x.squintD, f.x.blinkMinD)) >= 0.12;
    if (laughing) {
      this.mouthBusyUntil = Math.min(this.mouthBusyUntil, t);
      if (range >= 0.08 && peaks >= 2) this.laughingUntil = t + 800;
    } else {
      // talking until shortly after the mouth's last movement
      if (range >= 0.08 && peaks >= 2) this.mouthBusyUntil = Math.max(this.mouthBusyUntil, lastPeakT + 900);
      if (mouthFlicker) this.mouthBusyUntil = Math.max(this.mouthBusyUntil, lastFlipT + 900);
    }
  }

  // ---- face expressions ---------------------------------------------------------
  // What the jaw is doing lately. Laughing bounces it; a yawn opens it slowly and
  // holds it wide and steady; an expression still forming is "rising".
  #jawShape(t) {
    const fr = this.faceTrail.since(t - 1000).filter((f) => f.fresh && !f.handOverMouth);
    if (fr.length < 4) return { bouncing: false, rising: false, wideSteady: false, settled: false };
    const jaw = fr.map((f) => f.a.jaw);
    const lo = Math.min(...jaw);
    let peaks = 0;
    for (let i = 1; i < jaw.length - 1; i++) if (jaw[i] > jaw[i - 1] && jaw[i] >= jaw[i + 1] && jaw[i] - lo >= 0.06) peaks += 1;
    const bouncing = peaks >= 2 && Math.max(...jaw) - lo >= 0.1;
    const now = jaw[jaw.length - 1];
    const last400 = fr.filter((f) => f.t >= t - 400).map((f) => f.a.jaw);
    const rising = now - Math.min(...last400) >= 0.15 && now >= Math.max(...last400) - 0.03;
    const last500 = fr.filter((f) => f.t >= t - 500).map((f) => f.a.jaw);
    const wideSteady = now >= 0.35 && Math.max(...last500) - Math.min(...last500) <= 0.15 && !bouncing;
    // the mouth has stopped changing shape (decide expressions only once settled)
    const last300 = fr.filter((f) => f.t >= t - 300);
    const range = (fn) => maxOf(last300, fn) - minOf(last300, fn);
    const settled = last300.length >= 2 && range((f) => f.a.jaw) <= 0.12 && range((f) => f.x.lips) <= 0.12;
    return { bouncing, rising, wideSteady, settled };
  }

  #smileCategory(st) {
    const sustained = (ms) => (ms ?? 0) >= 250;
    if ((st.hardLaughMs ?? 0) >= 800) return 'laugh';
    if (sustained(st.jawMs)) return 'laugh_open';
    if (sustained(st.teethMs)) return sustained(st.eyesMs) ? 'beaming' : 'grin';
    const closed = (st.lipsPeak ?? 0) < 0.15 && (st.jawPeak ?? 0) < 0.12;
    if (closed && sustained(st.bigMs) && sustained(st.eyesMs)) return 'smile_eyes';
    return 'smile';
  }

  #faceExpressions(fr, t, talking) {
    const { x, a } = fr;
    const S = this.seg;
    const jaw = this.#jawShape(t);
    // With the mouth open, the eyes tell these apart:
    //   yawn: eyes relatively closed; laughter: eyes open (smiling, not shut);
    //   surprise: eyes wider open than usual.
    const eyes = {
      closing: Math.min(a.blinkL, a.blinkR) >= 0.35 || x.blinkMinD >= 0.2,
      open: Math.max(a.blinkL, a.blinkR) < 0.5,
      wide: x.wideD >= 0.08,
    };
    // a mouth opening into a yawn passes through "lips apart + stretched corners":
    // no smile category is decided while that's happening
    const yawnish = jaw.rising || jaw.wideSteady || S.yawn.active || (a.jaw >= 0.3 && eyes.closing && !jaw.bouncing);

    // 🙂 😊 😀 😁 😄 smiles. Only the part of the smile while NOT talking counts:
    // people smile as they speak, which is part of talking, not a reaction.
    // The category is decided from what's sustained, and one smile event can be
    // upgraded as it grows.
    const smileOn = x.smileD >= 0.1 && x.smileA >= 0.25 && Math.abs(x.asym) <= 0.25;
    if (S.smile.step(t, smileOn, x.smileD >= 0.06)) {
      const s = S.smile;
      const st = s.data;
      const dt = Math.min(100, t - (st.prevT ?? t));
      st.prevT = t;
      if (!talking) {
        st.quietMs = (st.quietMs ?? 0) + dt;
        st.peakD = Math.max(st.peakD ?? 0, x.smileD);
        st.lipsPeak = Math.max(st.lipsPeak ?? 0, x.lips);
        st.jawPeak = Math.max(st.jawPeak ?? 0, x.jawD);
        const smiling = x.smileD >= 0.12;
        // Open-mouth laughter grows out of a smile: the corners pull wide first,
        // then the jaw drops and bounces, and the eyes stay open. A steady wide
        // mouth isn't laughing, and neither is a jaw dropping before any smile
        // (that's a yawn or surprise). A long, big bouncing laugh is laughing hard (😂).
        if (x.jawD >= 0.2) st.openT ??= t;
        const smiledFirst = !!s.emitted || (st.openT ?? t) - s.start >= 100;
        if (smiling && x.smileD >= 0.2 && x.jawD >= 0.2 && jaw.bouncing && eyes.open && smiledFirst) {
          st.jawMs = (st.jawMs ?? 0) + dt;
          if (x.smileD >= 0.35 && x.jawD >= 0.35) st.hardLaughMs = (st.hardLaughMs ?? 0) + dt;
        }
        if (smiling && x.lips >= 0.3 && x.jawD < 0.2) st.teethMs = (st.teethMs ?? 0) + dt;
        if (smiling && Math.max(x.squintD, x.blinkMinD) >= 0.12) st.eyesMs = (st.eyesMs ?? 0) + dt;
        if (x.smileD >= 0.3) st.bigMs = (st.bigMs ?? 0) + dt;
      }
      if (yawnish) st.yawnish = true;
      const decidable = !yawnish && (jaw.settled || jaw.bouncing);
      if ((st.peakD ?? 0) >= 0.15 && (st.quietMs ?? 0) >= 400 && decidable) {
        const cat = this.#smileCategory(st);
        if (!s.emitted) {
          const ev = this.#tryEmit(s, cat, { channel: 'face', evidence: ['face'] });
          if (ev) Object.assign(s, { id: ev.id, rank: ACTIONS[cat].rank, upgradedAt: t });
          else if (s.blockedBy === 'history') s.rank = ACTIONS[cat].rank;
        } else if (s.emitted === 'blocked' && s.blockedBy === 'history' && ACTIONS[cat].rank > (s.rank ?? 99)) {
          const ev = this.#emit(cat, { channel: 'face', evidence: ['face'] });
          if (ev) Object.assign(s, { emitted: cat, id: ev.id, rank: ACTIONS[cat].rank, upgradedAt: t });
        } else if (s.id && ACTIONS[cat].rank > (s.rank ?? 99) && t - s.upgradedAt >= 300) {
          if (this.#emit(cat, { channel: 'face', upgradeOf: s.id, evidence: ['face'] })) {
            Object.assign(s, { emitted: cat, rank: ACTIONS[cat].rank, upgradedAt: t });
          }
        }
      }
    }

    // 😏 smirk: one corner up, the other not
    const big = Math.max(fr.d.smileL, fr.d.smileR);
    const small = Math.min(fr.d.smileL, fr.d.smileR);
    const smirkOn = big >= 0.2 && small <= 0.06 && Math.abs(x.asym) >= 0.18 && x.yawAbs <= 12 && !talking;
    if (S.smirk.step(t, smirkOn, smirkOn) && !S.smirk.emitted && S.smirk.dur >= 600) {
      this.#tryEmit(S.smirk, 'smirk', { channel: 'face', evidence: ['face'] });
    }

    // 😮 surprise: brows shoot up (whole brows, inner and outer) — with eyes widening
    // or the jaw dropping, or a large brow raise on its own; not while talking.
    // Sadness lifts only the inner brows.
    const calm = x.smileD < 0.12 && x.blinkMinD < 0.12 && !eyes.closing && x.browDownD < 0.1 && x.frownD < 0.1;
    const withFace = x.browUpD >= 0.2 && eyes.wide;
    // Quiet speech can be missed: also require a still jaw.
    const lately = this.faceTrail.since(t - 1500).filter((f) => f.fresh);
    // (the jaw going up and down; a jaw dropping once in surprise is not speech)
    const prior = lately.map((f) => f.a.jaw);
    let jawPeaks = 0;
    for (let i = 1; i < prior.length - 1; i++) if (prior[i] > prior[i - 1] && prior[i] >= prior[i + 1] && prior[i] - Math.min(...prior) >= 0.02) jawPeaks += 1;
    const jawMoved = prior.length > 3 && Math.max(...prior) - Math.min(...prior) > 0.04 && jawPeaks >= 2;
    const recentTalk = lately.some((f) => f.talking) || jawMoved;
    const browsOnly = x.innerUpD >= 0.25 && x.outerUpD >= 0.2 && x.jawD < 0.2; // an open mouth needs wide eyes
    const before = this.faceTrail.since(t - 700).filter((f) => f.t <= t - 150 && f.usable);
    const rapid = before.length > 0 && minOf(before, (f) => f.x.browUpD) < 0.1;
    // (talking in the last 1.5 s: brows rise for emphasis)
    if (calm && (withFace || browsOnly) && rapid) this.surprisedLookUntil = t + 600;
    if (S.surprise.step(t, calm && (withFace || browsOnly) && rapid && !recentTalk, x.browUpD >= 0.12)) {
      const s = S.surprise;
      s.data.talkN = (s.data.talkN ?? 0) + (talking ? 1 : 0);
      s.data.full = s.data.full || withFace;
      if (!s.emitted && s.dur >= (s.data.full ? 250 : 350) && s.data.talkN / Math.max(1, s.n) < 0.3) {
        this.#tryEmit(s, 'surprise', { channel: 'face', evidence: ['face'] });
      }
    }

    // Negative expressions: kept apart by dead zones and only when clearly held.
    // 😠 angry: brows pulled hard down + tension (squint, sneer, pressed lips, frown)
    // 😕 confused: brows down without tension
    // 😞 sad: inner brows raised (outer not), with a frown / pout / pressed lips
    const notTalking = !talking;
    const level = Math.abs(x.pitchD) < 8 && x.lookDownD < 0.2; // looking down also lowers brows
    const tension = Math.max(x.squintD, x.sneerD, x.pressD, x.frownD * 1.5);
    const angryCue = x.browDownD >= 0.3 && x.innerUpD <= 0.05 && tension >= 0.15 && x.smileD <= 0.03 && level;
    if (S.angry.step(t, angryCue && notTalking, x.browDownD >= 0.22 && tension >= 0.1 && x.smileD <= 0.05)) {
      const s = S.angry;
      if (talking) s.data.talked = true;
      if (!s.emitted && !s.data.talked && s.dur >= 1000) this.#tryEmit(s, 'angry', { channel: 'face', evidence: ['face'] });
    }

    const confusedCue =
      x.browDownD >= 0.15 && tension < 0.1 && x.innerUpD < 0.12 && x.smileD < 0.08 && x.jawD < 0.25 && x.browUpD < 0.1 && level;
    if (S.confused.step(t, confusedCue && notTalking, x.browDownD >= 0.1 && tension < 0.12)) {
      const s = S.confused;
      if (talking) s.data.talked = true;
      if (!s.emitted && !s.data.talked && s.dur >= 900) this.#tryEmit(s, 'confused', { channel: 'face', evidence: ['face'] });
    }

    const pout = Math.max(x.frownD, x.shrugD * 0.6, x.pressD * 0.8);
    const sadCue =
      x.innerUpD >= 0.18 && x.outerUpD <= 0.08 && pout >= 0.1 && x.smileD <= 0.03 && x.jawD < 0.15 && x.wideD < 0.1;
    if (S.sad.step(t, sadCue && notTalking, x.innerUpD >= 0.12 && x.outerUpD <= 0.1 && x.smileD <= 0.05)) {
      const s = S.sad;
      if (talking) s.data.talked = true;
      if (!s.emitted && !s.data.talked && s.dur >= 1200) this.#tryEmit(s, 'sad', { channel: 'face', evidence: ['face'] });
    }

    // 😉 wink: one eye closed for a moment, the other open (blinks close both)
    const leftWink = a.blinkL >= 0.5 && fr.d.blinkL >= 0.3 && a.blinkR <= 0.35 && a.blinkL - a.blinkR >= 0.35;
    const rightWink = a.blinkR >= 0.5 && fr.d.blinkR >= 0.3 && a.blinkL <= 0.35 && a.blinkR - a.blinkL >= 0.35;
    const side = x.yawAbs <= 15 ? (leftWink ? 'L' : rightWink ? 'R' : null) : null;
    if (S.wink.active && S.wink.data.side && side && side !== S.wink.data.side) S.wink.active = false;
    if (S.wink.step(t, !!side, !!side)) {
      S.wink.data.side ??= side;
      if (!S.wink.emitted && S.wink.dur >= 200) {
        this.#tryEmit(S.wink, 'wink', { channel: 'face', evidence: ['face'] });
      }
    }

    // 🥱 yawn: the mouth opens slowly, tall rather than wide, and holds steady (no
    // bouncing), the eyes relatively closed for most of it (never wide), no speech
    // or laughter, and no smile just before (a smile that opens up is laughter).
    // Slightly stretched corners are allowed (a yawn pulls them), a wide smile isn't.
    const yawnCue = a.jaw >= 0.4 && x.jawD >= 0.3 && !jaw.bouncing && x.smileD < 0.3 && t >= (this.surprisedLookUntil ?? -Infinity);
    if (S.yawn.step(t, yawnCue, a.jaw >= 0.3 && !jaw.bouncing)) {
      const s = S.yawn;
      if (s.data.slow === undefined) {
        // how long the mouth took to open: from the last closed-ish frame to now
        const closed = this.faceTrail.since(t - 2000).filter((f) => f.fresh && f.t < t && f.a.jaw < 0.15);
        const from = closed.length ? closed[closed.length - 1].t : t - 2000;
        s.data.slow = t - from >= 250;
        const before = this.faceTrail.since(t - 1500).filter((f) => f.fresh && f.ready && f.t < from);
        s.data.smiledBefore = before.length > 0 && maxOf(before, (f) => f.x.smileD) >= 0.15;
      }
      s.data.frames = (s.data.frames ?? 0) + 1;
      s.data.closing = (s.data.closing ?? 0) + (eyes.closing || x.squintD >= 0.15 ? 1 : 0);
      s.data.wide = (s.data.wide ?? 0) + (eyes.wide ? 1 : 0);
      s.data.wideMouth = (s.data.wideMouth ?? 0) + (x.smileD >= 0.25 ? 1 : 0);
      if (t < this.laughingUntil) s.data.laughed = true;
      if (S.smile.active && !S.smile.emitted) S.smile.emitted = 'blocked'; // this mouth is a yawn, not a smile
      const eyesShut = s.data.closing >= 0.5 * s.data.frames && s.data.wide <= 0.1 * s.data.frames;
      const tall = s.data.wideMouth <= 0.3 * s.data.frames;
      if (!s.emitted && s.dur >= 1000 && eyesShut && tall && s.data.slow && !s.data.laughed && !s.data.smiledBefore) {
        this.#tryEmit(s, 'yawn', { channel: 'face', evidence: ['face'] });
      }
    }
  }

  // ---- head ---------------------------------------------------------------------
  #head(fr, t, talking) {
    this.pitchOsc.push(t, fr.pose.pitch);
    this.yawOsc.push(t, fr.pose.yaw);
    if (t < this.laughingUntil + 500) return; // laughing bounces the head
    const span = (sw) => this.faceTrail.since(sw.start?.t ?? t).filter((f) => f.fresh);

    const check = (osc, other, name, gaze, quietAmp) => {
      // first pass with listening thresholds, then re-judge if the person talked
      // at any point during the movement (heads bob while speaking)
      // nods and shakes are quick and even (each half ~0.2-0.4 s); slow drift isn't
      const opts = { minDur: 80, maxDur: 500, withinMs: 2500, consistency: 0.6 };
      let sw = osc.swings({ minAmp: quietAmp, ...opts });
      if (sw.count === 0) {
        this.headLock.quietSince[name] ??= t;
        if (t - this.headLock.quietSince[name] > 800) this.headLock[name] = false;
        return;
      }
      this.headLock.quietSince[name] = null;
      if (this.headLock[name]) return;
      let frames = span(sw);
      // talking during the movement, or just before it (the head keeps moving as a
      // sentence ends; signing moves the head between signs)
      const spoke = talking || this.faceTrail.since((sw.start?.t ?? t) - 700).some((f) => f.fresh && f.talking);
      if (spoke) {
        sw = osc.swings({ minAmp: 7, ...opts });
        frames = span(sw);
      }
      if (sw.count === 0 || frames.length < 3) return;
      const otherRange = maxOf(frames, (f) => f.pose[other]) - minOf(frames, (f) => f.pose[other]);
      if (otherRange > 0.6 * sw.amp + 1) return;
      if (gaze && maxOf(frames, (f) => f.x.lookDownD) >= 0.25) return; // eyes followed the head: a glance, not a nod
      const pts = sw.points.slice(-sw.count - 1);
      const longest = Math.max(...sw.durs);
      // a single small nod (down and back up) counts when listening; a shake needs a real back-and-forth
      const returned = Math.abs(pts[pts.length - 1].v - pts[0].v) <= 0.5 * sw.amp;
      const quick = pts[pts.length - 1].t - pts[0].t <= 1000; // down and back up in one go, not a slow drop and return
      const singleNod = name === 'nod' && !spoke && sw.count >= 2 && sw.amp >= 4.5 && longest <= 500 && returned && quick;
      // a small shake needs two full back-and-forths: the head drifts sideways
      // more than it bobs, and a few small sideways wobbles are common
      const need = spoke ? 4 : name === 'head_shake' && sw.amp < 5 ? 4 : 3;
      const ok = sw.count >= need || singleNod;
      if (ok && this.#emit(name, { channel: 'head', evidence: ['head'] })) this.headLock[name] = true;
    };
    check(this.pitchOsc, 'yaw', 'nod', true, 3);
    check(this.yawOsc, 'pitch', 'head_shake', false, 3);
  }

  // ---- hands --------------------------------------------------------------------
  #handFrames(infos, t, W, H, talking = false) {
    const seen = new Set();
    const states = [];
    for (const h of infos) {
      const P = (i) => pt(h.img[i], W, H);
      const size = Math.max(1, dist2(P(0), P(9)));
      const center = { x: (P(0).x + P(9).x) / 2, y: (P(0).y + P(9).y) / 2 };
      // Follow the same hand across frames. Fast motion blurs it: the tracker can
      // drop it for a few frames or flip its left/right label, so a hand seen
      // recently close by is the same hand whatever its label.
      let key = null;
      let best = Infinity;
      for (const [k, cand] of this.hands) {
        if (seen.has(k) || t - cand.t > 400) continue;
        const d = dist2(cand.center, center) / Math.max(size, cand.size) - (k === h.track ? 0.5 : 0);
        if (d <= 2.5 && d < best) [key, best] = [k, d];
      }
      if (!key) {
        key = h.track;
        for (let n = 2; seen.has(key); n++) key = `${h.track}#${n}`;
        if (this.hands.has(key)) {
          this.#showEnd(this.hands.get(key), t, 'left');
          this.hands.delete(key);
        }
      }
      h.track = key;
      seen.add(key);
      let st = this.hands.get(key);
      if (!st) {
        st = {
          trail: new Trail(2500),
          firstSeen: t,
          hold: { name: null },
          wave: new Oscillation({ hysteresis: 0.15, staleMs: 800 }),
          waveUntil: -Infinity,
          kiss: {},
          chin: new Seg(200),
          palm: new Seg(200),
          raise: new Seg(200),
          salute: new Seg(150),
          mouth: new Seg(200),
          show: { active: false },
        };
        this.hands.set(key, st);
      }
      const prev = st.trail.since(t - 200)[0];
      const speed = prev && t > prev.t ? dist2(center, prev.center) / size / ((t - prev.t) / 1000) : 0;
      const open = extendedCount(h) >= 3 && !DOWN_DIRS.has(h.est.directions[2]);
      st.trail.push(t, { center, size, talking, tipX: P(12).x / size, open });
      Object.assign(st, { info: h, P, size, center, speed, bbox: h.bbox, t, W, H });
      this.#showStart(st, t);
      states.push(st);
    }
    for (const [k, st] of [...this.hands]) {
      // out of view for more than a moment (not just a blurred frame or two)
      if (!seen.has(k) && t - st.t > 400) {
        this.#showEnd(st, t, 'left'); // the hand went back out of view
        this.hands.delete(k);
      }
    }
    return states;
  }

  // ---- show and return --------------------------------------------------------
  // A hand that appears (or rises from rest), holds a shape and goes back is
  // being shown deliberately. Track that episode and the shapes held during it.
  #showStart(s, t) {
    const sh = s.show;
    if (sh.active) {
      if (t - sh.start > 5000) sh.active = false; // too long to be a quick show
      return;
    }
    const entered = t - s.firstSeen <= 150;
    const past = s.trail.since(t - 900);
    const lowest = maxOf(past, (p) => p.center.y);
    const rose = lowest - s.center.y >= 0.8 * s.size;
    if (entered || rose) {
      Object.assign(s.show, { active: true, start: t, originY: entered ? null : lowest, poses: {}, total: 0, talked: false, emitted: new Set(), prevT: t });
    }
  }

  #showEnd(s, t, why) {
    const sh = s?.show;
    if (!sh?.active) return;
    sh.active = false;
    if (sh.talked || !this.facingNow) return;
    const [best, ms] = Object.entries(sh.poses).sort((a, b) => b[1] - a[1])[0] ?? [];
    if (best && ms >= 250 && ms >= 0.6 * sh.total && !sh.emitted.has(best)) {
      this.#emit(best, { channel: 'hand', track: s.info.track, evidence: ['hand', 'shown'] });
    }
  }

  #covers(bbox, p, pad = 0) {
    return p.x >= bbox.x0 - pad && p.x <= bbox.x1 + pad && p.y >= bbox.y0 - pad && p.y <= bbox.y1 + pad;
  }

  #twoHands(states, t) {
    const ok = states.filter((s) => !s.info.gate);
    if (ok.length < 2) {
      this.pair.clap.reset();
      this.pair.hold = {};
      this.#episode('clap', t, false);
      return;
    }
    const [A, B] = ok;
    const hs = (A.size + B.size) / 2;
    const dPalm = dist2(A.center, B.center) / hs;
    const still = A.speed < 1.2 && B.speed < 1.2;
    const conds = {};
    const face = this.lastFace && t - this.lastFace.t < 1500 ? this.lastFace : null;

    // 👏 clap: palms repeatedly meet and part
    this.pair.clap.push(t, dPalm);
    const sw = this.pair.clap.swings({ minAmp: 0.5, minDur: 60, maxDur: 700, withinMs: 2500 });
    const closeEnough = sw.points.length && minOf(sw.points, (p) => p.v) <= 1.3;
    this.#episode('clap', t, sw.count > 0);
    // hands moving against each other: neither hand is waving
    if (sw.count >= 2) this.pair.activeUntil = t + 600;
    if (closeEnough && sw.count >= 4) {
      this.#emitOnce('clap', 'clap', { channel: 'hands', evidence: ['hands'] });
      conds.clap = true;
    }

    // 🙏 palms together, fingers up
    const tipsUp = (s) => s.P(12).y < s.P(0).y;
    conds.pray =
      dPalm <= 0.9 && dist2(A.P(12), B.P(12)) / hs <= 0.9 && notFullCount(A.info) >= 3 && notFullCount(B.info) >= 3 && tipsUp(A) && tipsUp(B);

    // 🫶 heart: two pairs of matching fingertips touch (index/middle at the top and
    // thumbs at the bottom, or the other way round), hands apart on either side
    const touching = [4, 8, 12].filter((i) => dist2(A.P(i), B.P(i)) / hs <= 0.5);
    let heart = false;
    if (touching.length >= 2 && dPalm >= 1.0) {
      const ys = touching.map((i) => (A.P(i).y + B.P(i).y) / 2);
      const xs = touching.map((i) => (A.P(i).x + B.P(i).x) / 2);
      const mid = xs.reduce((m, v) => m + v, 0) / xs.length;
      const sides = (A.center.x - mid) * (B.center.x - mid) < 0; // one hand on each side
      heart = (Math.max(...ys) - Math.min(...ys)) / hs >= 0.4 && sides;
    }
    conds.heart_hands = heart;

    // 🙌 both open hands raised above the eyes
    // without a face to compare against, "raised" means the top 40% of the frame
    const eyeLine = face ? face.eyeY : 0.4 * A.H;
    const raised = (s) => s.center.y < eyeLine;
    conds.celebrate = extendedCount(A.info) >= 3 && extendedCount(B.info) >= 3 && raised(A) && raised(B) && tipsUp(A) && tipsUp(B);

    // 🙈 both hands over the eyes
    if (face) {
      const overEye = (s) => s.bbox.y0 < face.eyeY && s.bbox.y1 > face.eyeY && overlapX(s.bbox, face.box) >= 0.25 * face.width;
      conds.see_no_evil = overEye(A) && overEye(B) && !heart;
    }

    const holdFor = { pray: 600, heart_hands: 400, celebrate: 350, see_no_evil: 500 };
    for (const [name, on] of Object.entries(conds)) {
      if (name === 'clap') continue;
      const h = (this.pair.hold[name] ??= { since: null, emitted: false });
      if (on && (still || name === 'celebrate')) {
        h.since ??= t;
        if (!h.emitted && t - h.since >= holdFor[name] && this.#emit(name, { channel: 'hands', evidence: ['hands'] })) {
          h.emitted = true;
        }
      } else Object.assign(h, { since: null, emitted: false });
    }
    if (Object.values(conds).some(Boolean)) this.pair.activeUntil = t + 600;
  }

  #oneHand(s, t, talking, others = []) {
    const h = s.info;
    const face = this.lastFace && t - this.lastFace.t < 1500 ? this.lastFace : null;
    const otherNear = others.some((o) => o !== s && dist2(o.center, s.center) <= 2.5 * s.size);
    const pairBusy = t < this.pair.activeUntil;
    const fingersUp = UP_DIRS.has(h.est.directions[2]);

    // 👋 hi: an open hand swinging side to side — one full cycle (right, left) is enough.
    // Fast waves blur the fingers for a frame or two, so "open" is judged over the
    // last 0.6 s, and low-confidence frames still count for position.
    const recent = s.trail.since(t - 600);
    const openFrac = recent.filter((p) => p.open).length / Math.max(1, recent.length);
    const trackable = !h.gate || h.gate === 'Low detection confidence';
    const openUp = trackable && openFrac >= 0.5;
    if (openUp) {
      s.wave.push(t, s.P(12).x / s.size);
      // (no minimum swing time: a fast wave seen at 15 fps can cross in one frame)
      const sw = s.wave.swings({ minAmp: 0.4, minDur: 0, maxDur: 800, withinMs: 2000, consistency: 0.45 });
      this.#episode(`wave|${h.track}`, t, sw.count > 0);
      let ok = false;
      if (sw.count >= 2) {
        const pts = sw.points.slice(-sw.count - 1);
        const span = s.trail.since(sw.start.t);
        // a wave stays centred: the middle of each swing stays put; signing drifts
        // across the body
        const mids = pts.slice(1).map((p, i) => (p.v + pts[i].v) / 2);
        const drift = Math.max(...mids) - Math.min(...mids);
        const ys = span.map((p) => p.center.y);
        const yTravel = (Math.max(...ys) - Math.min(...ys)) / s.size;
        // raised: the fingers at face height (a big hand close to the camera has its
        // palm centre low even then), or the palm itself up near the chin
        const raised = !face || s.center.y < face.chin.y + 0.5 * face.width || Math.min(s.P(8).y, s.P(12).y) < face.chin.y;
        const back = sw.count > 2 || Math.abs(pts[2].v - pts[0].v) <= 0.6 * sw.maxAmp;
        const openSpan = span.filter((p) => p.open).length / Math.max(1, span.length);
        // while talking (people say "hi"), more swings and a steadier hand are needed;
        // signing makes smaller, drifting side-to-side moves
        const spoke = talking || span.some((p) => p.talking);
        const quiet = drift <= 0.6 * sw.maxAmp;
        const strictTalk = sw.count >= 4 && drift <= 0.35 * sw.maxAmp && openSpan >= 0.8;
        const bigClear = sw.amp >= 0.8 && extendedCount(h) === 4 && drift <= 0.35 * sw.maxAmp;
        ok = back && raised && yTravel <= 0.8 * sw.maxAmp && (spoke ? strictTalk || bigClear : quiet);
      }
      if (ok && !pairBusy) {
        // a ✋ shown just before was the start of this wave: replace it in place
        const palm = s.lastPalm && t - s.lastPalm.t <= 4000 ? s.lastPalm.id : null;
        if (this.#emitOnce(`wave|${h.track}`, 'wave', { channel: 'hand', track: h.track, upgradeOf: palm, evidence: ['hand'] })) s.lastPalm = null;
        s.waveUntil = t + 1200; // an open hand right after waving is not ✋
        if (s.show.active) s.show.poses = {}; // the episode was a wave, not a held pose
      }
    } else {
      this.#episode(`wave|${h.track}`, t, false);
      if (openFrac < 0.3) s.wave.reset();
    }

    // 🙋 raise hand: an open hand brought up to forehead height or above (not just held
    // in front). Raised hands often poke out of the top of the frame: fingertips may be
    // cut off as long as the palm is in view.
    const raiseLine = face ? face.eyeY - 0.3 * face.width : 0.3 * s.H;
    const palmInView = [0, 5, 9, 17].every((i) => h.img[i].x > 0 && h.img[i].x < 1 && h.img[i].y > 0 && h.img[i].y < 1);
    const raisable = !h.gate || (h.gate === 'Hand partly out of frame' && palmInView);
    const highOpen = raisable && extendedCount(h) >= 3 && fingersUp && s.center.y < raiseLine;
    if (s.raise.step(t, highOpen && !pairBusy && !otherNear, highOpen)) {
      if (!s.raise.data.cameUp) {
        const past = s.trail.since(t - 1500);
        const lowest = maxOf(past, (p) => p.center.y);
        s.raise.data.cameUp = t - s.firstSeen <= 1500 || lowest - s.center.y >= 1.2 * s.size;
      }
      if (!s.raise.emitted && s.raise.data.cameUp && s.raise.dur >= 300 && s.speed < 1.5 && t >= s.waveUntil - 1000) {
        this.#tryEmit(s.raise, 'raise_hand', { channel: 'hand', track: h.track, evidence: ['hand'] });
      }
    }
    const raisedHigh = highOpen || s.raise.active;

    if (face && !h.gate) {
      // 🤔 hand on chin: thinker pose (index along the face, other fingers curled)
      // at the chin, one hand only, nearly still
      const near =
        Math.min(dist2(s.P(4), face.chin), dist2(s.P(8), face.chin)) <= 0.28 * face.width &&
        dist2(s.P(8), face.mouth) > 0.18 * face.width; // index on the lips is 🤫, not 🤔
      const touchingFace = s.bbox.y0 < face.box.y1 && s.bbox.x0 < face.box.x1 && s.bbox.x1 > face.box.x0;
      const thinker = notCurl(h, 1, FingerCurl.FullCurl) && fullCount(h, [2, 3, 4]) >= 2;
      const chinOn = near && touchingFace && thinker && !otherNear && !pairBusy && s.center.y > face.mouth.y && s.speed < 0.6 && !talking;
      if (s.chin.step(t, chinOn)) {
        s.chin.data.speed = (s.chin.data.speed ?? 0) + s.speed;
        const meanSpeed = s.chin.data.speed / Math.max(1, s.chin.n);
        if (!s.chin.emitted && s.chin.dur >= 900 && meanSpeed < 0.35) {
          this.#tryEmit(s.chin, 'thinking', { channel: 'face', track: h.track, evidence: ['hand', 'face'] });
        }
      }

      // 🤦 a flat hand laid on the face over the eyes, fingers up across the
      // forehead, held, with the head dropping (or held long). Other gestures made
      // in front of the face are not facepalms: the hand must be a relaxed flat
      // hand (not a recognised pose), covering an eye, at the face's own depth
      // (a hand held out towards the camera looks much bigger than the face).
      const handW = s.bbox.x1 - s.bbox.x0;
      const faceCx = (face.box.x0 + face.box.x1) / 2;
      const top = h.ranking[0];
      const posing = !!top && top.score >= 8.5 && top.item.name !== 'open_palm';
      const flatHand = notFullCount(h) >= 3 && extendedCount(h) >= 2 && views(h).some((e) => UP_DIRS.has(e.directions[2]));
      const coversEye = face.eyes.some((e) => this.#covers(s.bbox, e, 0));
      const onFace =
        s.size >= 0.4 * face.width &&
        s.size <= 1.0 * face.width &&
        Math.abs(s.center.x - faceCx) <= 0.4 * face.width &&
        s.center.y >= face.box.y0 &&
        s.center.y <= face.chin.y &&
        Math.min(s.P(8).y, s.P(12).y) < face.eyeY;
      const overEyes = coversEye && flatHand && !posing && onFace && handW >= 0.5 * face.width;
      if (s.palm.step(t, overEyes && s.speed < 1.2 && !otherNear && !pairBusy) && !s.palm.emitted) {
        const prior = this.faceTrail.since(s.palm.start - 1500).filter((f) => f.t < s.palm.start && f.fresh);
        const dropped = prior.length && face.box.y0 - minOf(prior, (f) => f.box.y0) >= 0.08 * face.width;
        if ((s.palm.dur >= 700 && dropped) || s.palm.dur >= 1500) {
          this.#tryEmit(s.palm, 'facepalm', { channel: 'hand', track: h.track, evidence: ['hand'] });
        }
      }

      // 🫡 salute: a flat hand with the fingers together, held level beside the
      // head, the fingertips touching the brow at the temple and the wrist out to
      // the side. A hand raised near the face (fingers up, spread, or from above)
      // is not a salute.
      const sideSign = s.center.x < faceCx ? -1 : 1; // which side of the face the hand is on
      const edgeX = sideSign < 0 ? face.box.x0 : face.box.x1;
      const browY = face.eyeY - 0.25 * face.width;
      const out = (p) => (p.x - edgeX) * sideSign; // how far outside the face's edge
      const atTemple = [s.P(8), s.P(12)].some((p) => Math.abs(p.y - browY) <= 0.25 * face.width && out(p) >= -0.25 * face.width && out(p) <= 0.2 * face.width);
      const ax = s.P(12).x - s.P(0).x;
      const ay = s.P(12).y - s.P(0).y;
      const level = ax * sideSign < 0 && Math.abs(ay) <= 1.2 * Math.abs(ax); // fingers point towards the face, within 50 deg of level
      const wristOut = out(s.P(0)) >= 0.3 * face.width && s.P(0).y < face.chin.y && s.P(0).y > face.box.y0 - 0.5 * face.width;
      const together = Math.max(dist2(s.P(8), s.P(12)), dist2(s.P(12), s.P(16)), dist2(s.P(16), s.P(20))) <= 0.35 * s.size;
      const atFaceDepth = s.size >= 0.35 * face.width && s.size <= 1.1 * face.width;
      const saluteOn = atTemple && level && wristOut && together && extendedCount(h) >= 3 && atFaceDepth && !otherNear && !pairBusy && s.speed < 1.2;
      if (s.salute.step(t, saluteOn) && !s.salute.emitted && s.salute.dur >= 500) {
        this.#tryEmit(s.salute, 'salute', { channel: 'hand', track: h.track, evidence: ['hand', 'face'] });
      }

      // 🫢 hand over the mouth with a shocked face (brows up / eyes wide)
      // 🤭 hand over the mouth while laughing (a smile going in, smiling eyes above the hand)
      const overMouth =
        this.#covers(s.bbox, face.mouth, 0) &&
        dist2(s.center, face.mouth) <= 0.8 * face.width &&
        (handW >= 0.4 * face.width || extendedCount(h) >= 2);
      const shush = h.entry?.name === 'shush';
      if (s.mouth.step(t, overMouth && !shush && !otherNear && !pairBusy && s.speed < 0.8)) {
        const m = s.mouth;
        if (talking) m.data.talked = true;
        if (!m.emitted && m.dur >= 500 && !m.data.talked) {
          const look = this.faceTrail.since(m.start - 600).filter((f) => f.fresh && f.ready && f.t <= m.start + 600);
          const before = look.filter((f) => f.t < m.start && !f.handOverMouth);
          const during = this.faceTrail.since(m.start).filter((f) => f.fresh && f.ready);
          const smiledIn = before.length > 0 && maxOf(before, (f) => f.x.smileD) >= 0.25;
          const eyesSmile = during.length >= 3 && during.filter((f) => f.x.squintD >= 0.12 || f.x.blinkMinD >= 0.15).length >= 0.6 * during.length;
          const shocked = look.some((f) => f.x.browUpD >= 0.18 && f.x.outerUpD >= 0.05) || look.some((f) => f.x.wideD >= 0.12);
          if (smiledIn && eyesSmile && !shocked) {
            this.#tryEmit(m, 'laugh_covered', { channel: 'face', track: h.track, evidence: ['hand', 'face'] });
          } else if (shocked && !smiledIn) {
            this.#tryEmit(m, 'shocked', { channel: 'face', track: h.track, evidence: ['hand', 'face'] });
          }
        }
      }

      // 😘 fingertips to the lips, then the hand moves away, lips puckered
      // (not while talking: signing and mouthing words also bring fingers to the lips)
      const k = s.kiss;
      const tipToLips = Math.min(dist2(s.P(8), face.mouth), dist2(s.P(12), face.mouth)) <= 0.3 * face.width;
      const fingersOut = notCurl(h, 1, FingerCurl.FullCurl) && notCurl(h, 2, FingerCurl.FullCurl);
      if (talking) k.talked = t;
      if (tipToLips && fingersOut) {
        k.start ??= t;
        k.end = t;
      } else if (k.start) {
        const touch = k.end - k.start;
        const touched = touch >= 100 && touch <= 1500;
        const away = dist2(s.center, face.mouth) >= 1.1 * face.width;
        if (!touched || t - k.end > 600) s.kiss = { talked: k.talked };
        else if (away) {
          const quiet = !k.talked || k.talked < k.start - 500;
          const lips = this.faceTrail.since(k.start - 800).filter((f) => f.fresh && !f.occluded && f.ready);
          const puckered = lips.length && maxOf(lips, (f) => f.a.pucker) >= 0.55 && maxOf(lips, (f) => f.x.puckerD) >= 0.3;
          if (quiet && !talking && puckered && s.speed >= 1.5) {
            this.#emit('blow_kiss', { channel: 'face', track: h.track, evidence: ['hand', 'face'] });
            s.waveUntil = t + 1200; // the open hand after a kiss is not ✋
          }
          s.kiss = { talked: k.talked };
        }
      }
    }

    // held poses (👍 👎 ✌️ ☝️ ✋ ✊ 🤘 🤟 🤙 👌 🫰 🤌 🤫)
    // Stricter than a single photo: a near-perfect pose, raised to be shown (not
    // resting in the lap), steady, and for 👍 👎 a properly closed fist. While the
    // hand is being shown (see show-and-return), distinctive poses are accepted
    // with a slightly lower score and a shorter hold.
    const sh = s.show;
    if (sh.active && talking) sh.talked = true;
    const showing = sh.active && !sh.talked;
    let name = null;
    let relaxed = false;
    if (!h.gate) {
      const top = h.ranking[0];
      const runner = h.ranking.find((r) => r.item.emoji !== top?.item.emoji);
      const margin = top ? top.score - (runner?.score ?? 0) : 0;
      if (h.entry?.name === 'shush') name = 'shush';
      else if (top && h.entry?.name === top.item.name && top.score >= 9.2) name = top.item.name;
      else if (top && showing && DISTINCTIVE.has(top.item.name) && top.score >= 8.8 && margin >= 0.6 && !h.fragile && !(top.item.palm && h.facing !== 'palm')) {
        name = top.item.name;
        relaxed = true;
      }
    }
    if (name && name !== 'shush') {
      const shown = !face || s.center.y <= face.chin.y + 2.0 * face.width;
      const tightFist = !name.startsWith('thumbs') || fullCount(h) >= 3; // a cupped hand isn't 👍
      if (!shown || !tightFist) name = null;
      // an open hand held high is 🙋, not ✋
      if (name === 'open_palm' && (raisedHigh || (face && s.center.y < face.eyeY))) name = null;
    }
    // Situations where a hand shape isn't a gesture: the hand is over the face,
    // touching the other hand (clasped, fidgeting), part of another action, just
    // waved, or part of a two-hand action.
    const inFace =
      !!face &&
      name !== 'shush' &&
      this.#covers(
        { x0: face.box.x0 + 0.15 * face.width, x1: face.box.x1 - 0.15 * face.width, y0: face.box.y0, y1: face.box.y1 },
        s.center,
      );
    const handsTouch = others.some(
      (o) => o !== s && o.bbox.x0 < s.bbox.x1 + 0.2 * s.size && s.bbox.x0 < o.bbox.x1 + 0.2 * s.size && o.bbox.y0 < s.bbox.y1 + 0.2 * s.size && s.bbox.y0 < o.bbox.y1 + 0.2 * s.size,
    );
    const busy = s.chin.active || s.salute.active || s.mouth.active || s.palm.active || !!s.kiss.start;
    const suppressed = inFace || handsTouch || busy || t < s.waveUntil || pairBusy;

    // shapes held while the hand is being shown, for the decision when it goes back
    if (showing) {
      const dt = Math.min(100, t - sh.prevT);
      sh.prevT = t;
      if (s.speed < 1.5) {
        if (name && !suppressed && DISTINCTIVE.has(name)) sh.poses[name] = (sh.poses[name] ?? 0) + dt;
        sh.total += dt;
      }
      if (suppressed) sh.poses = {}; // e.g. hands clasped: nothing shown here counts
      // back to where it came from: decide now
      if (sh.originY !== null && s.center.y >= sh.originY - 0.4 * s.size && t - sh.start > 300) this.#showEnd(s, t, 'returned');
    }

    const hold = s.hold;
    if (name && s.speed < 1.5) {
      if (hold.name === name) {
        hold.last = t;
        hold.speedSum += s.speed;
        hold.n += 1;
      } else if (!hold.name || t - hold.last > 150) {
        Object.assign(hold, { name, start: t, last: t, emitted: false, speedSum: s.speed, n: 1 });
      }
    } else if (hold.name && t - hold.last > 150) {
      hold.name = null;
    }
    if (hold.name && !hold.emitted) {
      let need = (HOLD_MS[hold.name] ?? HOLD_MS.default) * (talking ? TALKING_HOLD_FACTOR[hold.name] ?? 1 : 1);
      if (showing && DISTINCTIVE.has(hold.name)) need = Math.min(need, 200);
      const steady = hold.speedSum / Math.max(1, hold.n) < 1.0;
      // fires only on a frame where the pose is actually being held still
      if (hold.last === t && t - hold.start >= need && steady && !suppressed) {
        const ev = this.#emit(hold.name, { channel: 'hand', track: h.track, evidence: relaxed ? ['hand', 'shown'] : ['hand'] });
        if (ev) {
          hold.emitted = true;
          if (hold.name === 'open_palm') s.lastPalm = { id: ev.id, t };
          if (sh.active) sh.emitted.add(hold.name);
        }
      }
    }
  }
}

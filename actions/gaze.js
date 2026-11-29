// Where is the user looking: at the screen, or away?
//
// Gaze direction = head direction + eye direction. MediaPipe gives the head's
// rotation (yaw/pitch, degrees) and, as blendshapes, how far each eye looks
// in / out / up / down (0..1). How many degrees one unit of eye blendshape is,
// and its sign, differs between people and setups, and where the screen is
// relative to the camera is unknown. A short calibration finds both:
//
//   1. look at a dot on the screen (the "straight at the screen" direction)
//   2. keep looking at it while turning the head a little: the eyes turn the
//      other way to stay on the dot (vestibulo-ocular reflex), so
//      head + k * eyes stays constant, which gives k for each axis
//   3. look at the screen's corners: the screen's extent in gaze angles
//
// Without calibration a conservative default is used: head roughly facing the
// camera and eyes not turned far away.

const PRIOR_K = 35; // degrees per unit of eye blendshape (typical)
const STEPS = ['center', 'follow', 'tl', 'tr', 'br', 'bl'];

export const DEFAULT_GAZE = Object.freeze({
  maxYaw: 25, // uncalibrated: head turned at most this far ...
  maxPitch: 25,
  maxEye: 0.45, // ... and eyes not turned further than this (blendshape units)
  offMs: 300, // looking away this long counts as away (glances shorter than this don't)
  onMs: 150, // looking back this long counts as back
  closed: 0.5, // eyes this closed: direction unknown (blink), keep the last answer
});

const median = (arr) => {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  return s[s.length >> 1];
};

export function gazeFeatures(raw, pose) {
  if (!raw || !pose) return null;
  const v = (k) => raw[k] ?? 0;
  // positive h: towards the person's left; positive v: up
  const h = (v('eyeLookOutLeft') - v('eyeLookInLeft') + v('eyeLookInRight') - v('eyeLookOutRight')) / 2;
  const up = (v('eyeLookUpLeft') + v('eyeLookUpRight')) / 2;
  const down = (v('eyeLookDownLeft') + v('eyeLookDownRight')) / 2;
  const blink = Math.min(v('eyeBlinkLeft'), v('eyeBlinkRight'));
  return { yaw: pose.yaw, pitch: pose.pitch, h, v: up - down, up, blink };
}

export default class GazeModel {
  constructor({ calibration = null, ...options } = {}) {
    this.options = { ...DEFAULT_GAZE, ...options };
    this.calibration = null;
    this.setCalibration(calibration);
    this.reset();
  }

  reset() {
    this.state = { on: true, flipSince: null, lastT: -Infinity };
    this.recording = null;
  }

  setCalibration(cal) {
    this.calibration = cal && Number.isFinite(cal.kx) && Array.isArray(cal.x) ? { ...cal } : null;
  }

  // gaze direction in degrees (calibrated), or null
  direction(f) {
    const c = this.calibration;
    if (!c || !f) return null;
    return { x: f.yaw + c.kx * f.h, y: f.pitch + c.ky * f.v };
  }

  // this frame alone: true (on screen), false (away) or null (eyes closed / unknown)
  judge(f) {
    if (!f) return null;
    const o = this.options;
    if (f.blink >= o.closed) return null;
    const c = this.calibration;
    if (!c) {
      return Math.abs(f.yaw) <= o.maxYaw && Math.abs(f.pitch) <= o.maxPitch && Math.abs(f.h) <= o.maxEye && f.up <= o.maxEye;
    }
    const d = this.direction(f);
    const inside = (val, [lo, hi]) => {
      const m = 0.25 * (hi - lo) + 4; // tolerance: posture shifts, tracking noise
      return val >= lo - m && val <= hi + m;
    };
    return inside(d.x, c.x) && inside(d.y, c.y);
  }

  // smoothed over time: a quick glance doesn't flip it, a blink keeps the last answer
  update(t, f) {
    const o = this.options;
    const s = this.state;
    if (this.recording) this.#record(t, f);
    const now = this.judge(f);
    if (t - s.lastT > 1000) s.flipSince = null; // after a gap, judge afresh
    s.lastT = t;
    if (now === null || now === s.on) {
      if (now !== null) s.flipSince = null;
      return s.on;
    }
    s.flipSince ??= t;
    if (t - s.flipSince >= (now ? o.onMs : o.offMs)) {
      s.on = now;
      s.flipSince = null;
    }
    return s.on;
  }

  // ---- calibration ------------------------------------------------------------
  // call step(name) as each target is shown (names in STEPS); frames are
  // collected until the next step or finish()
  beginCalibration() {
    this.recording = { step: null, samples: Object.fromEntries(STEPS.map((k) => [k, []])) };
  }

  step(name) {
    if (!this.recording) this.beginCalibration();
    if (!STEPS.includes(name)) throw new Error(`unknown calibration step: ${name}`);
    this.recording.step = name;
    this.recording.stepT = null;
  }

  #record(t, f) {
    const r = this.recording;
    if (!r.step || !f || f.blink >= this.options.closed) return;
    r.stepT ??= t;
    // the eyes need a moment to land on a new target
    if (r.step !== 'follow' && t - r.stepT < 400) return;
    r.samples[r.step].push(f);
  }

  cancelCalibration() {
    this.recording = null;
  }

  // -> { ok, calibration?, reason? }; applies the calibration when ok
  finishCalibration() {
    const r = this.recording;
    this.recording = null;
    if (!r) return { ok: false, reason: 'Calibration was not started' };
    const S = r.samples;
    const missing = STEPS.filter((k) => S[k].length < 5);
    if (missing.length) return { ok: false, reason: "Your eyes weren't seen clearly enough. Try again with your face well lit." };

    const corners = { left: [...S.tl, ...S.bl], right: [...S.tr, ...S.br], top: [...S.tl, ...S.tr], bottom: [...S.bl, ...S.br] };
    const kx = this.#gain([...S.follow, ...S.center], 'yaw', 'h', corners.left, corners.right);
    const ky = this.#gain([...S.follow, ...S.center], 'pitch', 'v', corners.top, corners.bottom);
    const dir = (f) => ({ x: f.yaw + kx * f.h, y: f.pitch + ky * f.v });
    const at = (arr) => {
      const ds = arr.map(dir);
      return { x: median(ds.map((d) => d.x)), y: median(ds.map((d) => d.y)) };
    };
    const center = at(S.center);
    const pts = ['tl', 'tr', 'br', 'bl'].map((k) => at(S[k]));
    const span = (vals, c) => {
      let lo = Math.min(c, ...vals);
      let hi = Math.max(c, ...vals);
      // looking at the corners with barely any change: assume a small screen around the centre
      if (hi - lo < 12) {
        lo = Math.min(lo, c - 6);
        hi = Math.max(hi, c + 6);
      }
      return [lo, hi];
    };
    const calibration = {
      kx,
      ky,
      x: span(pts.map((p) => p.x), center.x),
      y: span(pts.map((p) => p.y), center.y),
      center: [center.x, center.y],
      at: Date.now(),
    };
    this.setCalibration(calibration);
    this.state.flipSince = null;
    this.state.on = true;
    return { ok: true, calibration };
  }

  // Eye gain for one axis. Preferred: from the head-turning step, where the
  // gaze stays on one point, so head + k * eye is constant: k = -cov / var(eye).
  // Otherwise the prior size, with the sign that best separates the two sides
  // of the screen in the corner step.
  #gain(follow, head, eye, sideA, sideB) {
    const n = follow.length;
    const mh = follow.reduce((m, f) => m + f[head], 0) / n;
    const me = follow.reduce((m, f) => m + f[eye], 0) / n;
    let cov = 0;
    let vh = 0;
    let ve = 0;
    for (const f of follow) {
      cov += (f[head] - mh) * (f[eye] - me);
      vh += (f[head] - mh) ** 2;
      ve += (f[eye] - me) ** 2;
    }
    const sdHead = Math.sqrt(vh / n);
    const r = vh && ve ? cov / Math.sqrt(vh * ve) : 0;
    if (sdHead >= 3 && Math.abs(r) >= 0.5) {
      const k = -cov / ve;
      if (Math.abs(k) >= 8 && Math.abs(k) <= 90) return k;
    }
    const sep = (k) => {
      const a = sideA.map((f) => f[head] + k * f[eye]);
      const b = sideB.map((f) => f[head] + k * f[eye]);
      return Math.abs(median(a) - median(b));
    };
    return sep(PRIOR_K) >= sep(-PRIOR_K) ? PRIOR_K : -PRIOR_K;
  }
}

export { STEPS as CALIBRATION_STEPS };

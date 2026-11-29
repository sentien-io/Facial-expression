// Picks the one face that matters when several are in view: a live person
// (not a poster, photo or face on a screen), and of those the most prominent
// (largest, i.e. closest to the camera).
//
// Liveness: a real face is never perfectly still. Within `windowMs` it shifts,
// turns, blinks or changes expression; a printed face only shows tracker noise.
// A face counts as live once it moves that much, and stays live while it keeps
// being tracked, unless it then stays completely still for `forgetMs`.
import { headPose } from './pose.js';

export const DEFAULT_FACE_SELECT = Object.freeze({
  windowMs: 2000, // a new face must move within this time to be recognized
  forgetMs: 20000, // a live face completely still for this long stops being live
  lostMs: 1000, // a track not seen for this long is dropped
  minShift: 0.03, // movement of the face centre or size, in face widths
  minTurn: 2, // head rotation, degrees
  minChange: 0.3, // change of any eye/mouth blendshape (blinks, expressions)
  switchRatio: 1.3, // another live face must be this much larger to take over
  switchMs: 1000, // ... for this long
  holdMs: 500, // the followed face missing for a moment (blur, a hand) isn't replaced by another
});

const LIVE_KEYS = ['eyeBlinkLeft', 'eyeBlinkRight', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'browInnerUp'];

function describe(result, i) {
  const lm = result.faceLandmarks[i];
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of lm) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  const bs = {};
  for (const c of result.faceBlendshapes?.[i]?.categories ?? []) if (LIVE_KEYS.includes(c.categoryName)) bs[c.categoryName] = c.score;
  const pose = headPose(result.facialTransformationMatrixes?.[i]);
  return { i, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: Math.max(1e-6, x1 - x0), pose, bs };
}

export default class FaceSelector {
  constructor(options = {}) {
    this.options = { ...DEFAULT_FACE_SELECT, ...options };
    this.reset();
  }

  reset() {
    this.tracks = [];
    this.nextId = 1;
    this.chosen = null;
    this.challenger = null;
    this.lastIn = undefined;
    this.lastOut = null;
  }

  // -> { result: a FaceLandmarker result holding only the chosen face (or null),
  //      live: whether that face is a live person, faces: number in view }
  select(result, t) {
    // the same tracker output again (no new face frame): same answer, same object
    if (result === this.lastIn) return this.lastOut;
    this.lastIn = result;
    const n = result?.faceLandmarks?.length ?? 0;
    const seen = [];
    for (let i = 0; i < n; i++) seen.push(describe(result, i));
    this.#match(seen, t);

    const o = this.options;
    const live = this.tracks.filter((tr) => tr.live && tr.lastT === t);
    // the followed face is briefly not found: report no face rather than switch to someone else
    const held = this.tracks.find((tr) => tr.id === this.chosen);
    if (held && held.lastT !== t && t - held.lastT <= o.holdMs && held.live) {
      this.lastOut = { result: null, live: false, faces: n, track: held.id };
      return this.lastOut;
    }
    let pick = this.tracks.find((tr) => tr.id === this.chosen && tr.lastT === t && (tr.live || !live.length)) ?? null;
    const biggest = (arr) => arr.reduce((b, tr) => (!b || tr.f.w > b.f.w ? tr : b), null);
    if (!pick) {
      pick = biggest(live) ?? biggest(this.tracks.filter((tr) => tr.lastT === t));
      this.challenger = null;
    } else {
      // a clearly larger live face takes over after a moment (someone steps closer);
      // it may drop out of detection for a frame or two meanwhile
      const rival = biggest(live.filter((tr) => tr !== pick));
      if (rival && rival.f.w >= o.switchRatio * pick.f.w) {
        if (this.challenger?.id !== rival.id) this.challenger = { id: rival.id, since: t };
        if (t - this.challenger.since >= o.switchMs) {
          pick = rival;
          this.challenger = null;
        }
      } else {
        const c = this.challenger && this.tracks.find((tr) => tr.id === this.challenger.id);
        const briefGap = c && c.lastT !== t && t - c.lastT <= o.holdMs && c.f.w >= o.switchRatio * pick.f.w;
        if (!briefGap) this.challenger = null;
      }
    }
    this.chosen = pick?.id ?? null;

    let out = null;
    if (pick) {
      const i = pick.f.i;
      const one = (arr) => (arr?.[i] ? [arr[i]] : []);
      out =
        n === 1
          ? result
          : {
              ...result,
              faceLandmarks: one(result.faceLandmarks),
              faceBlendshapes: one(result.faceBlendshapes),
              facialTransformationMatrixes: one(result.facialTransformationMatrixes),
            };
    }
    this.lastOut = { result: out, live: !!pick?.live, faces: n, track: pick?.id ?? null };
    return this.lastOut;
  }

  #match(seen, t) {
    const o = this.options;
    this.tracks = this.tracks.filter((tr) => t - tr.lastT <= o.lostMs);
    const free = new Set(this.tracks);
    for (const f of seen) {
      let best = null;
      let bestD = Infinity;
      for (const tr of free) {
        const d = Math.hypot(f.cx - tr.f.cx, f.cy - tr.f.cy) / Math.max(f.w, tr.f.w);
        const ratio = f.w / tr.f.w;
        if (d < 0.6 && ratio > 0.7 && ratio < 1.43 && d < bestD) {
          best = tr;
          bestD = d;
        }
      }
      if (best) free.delete(best);
      else {
        best = { id: this.nextId++, firstT: t, hist: [], live: false, movedT: -Infinity };
        this.tracks.push(best);
      }
      best.f = f;
      best.lastT = t;
      best.hist.push({ t, ...f });
      while (best.hist.length && best.hist[0].t < t - o.windowMs) best.hist.shift();
      if (this.#moved(best.hist)) {
        best.movedT = t;
        best.live = true;
      } else if (best.live && t - best.movedT > o.forgetMs) best.live = false;
    }
  }

  #moved(hist) {
    if (hist.length < 3) return false;
    const o = this.options;
    const range = (fn) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const h of hist) {
        const v = fn(h);
        if (v === undefined || v === null || Number.isNaN(v)) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      return hi > lo ? hi - lo : 0;
    };
    const w = hist.reduce((m, h) => m + h.w, 0) / hist.length;
    if (range((h) => h.cx) / w >= o.minShift || range((h) => h.cy) / w >= o.minShift) return true;
    if (range((h) => h.w) / w >= o.minShift) return true;
    if (range((h) => h.pose?.yaw) >= o.minTurn || range((h) => h.pose?.pitch) >= o.minTurn) return true;
    return LIVE_KEYS.some((k) => range((h) => h.bs[k]) >= o.minChange);
  }
}

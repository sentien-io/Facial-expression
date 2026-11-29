// Small time-series helpers for the recognizer.

export const maxOf = (arr, fn) => arr.reduce((m, x) => Math.max(m, fn(x)), -Infinity);
export const minOf = (arr, fn) => arr.reduce((m, x) => Math.min(m, fn(x)), Infinity);
export const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// is point p inside box b (grown by pad on each side)?
export const covers = (b, p, pad = 0) => p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad;
export const overlapX = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);

// An event segment: starts when `on`, lasts while `stay`, ends after `gapMs`
// without it. Each reaction is one segment, emitted at most once.
export class Seg {
  constructor(gapMs = 200) {
    this.gapMs = gapMs;
    this.active = false;
  }

  step(t, on, stay = on) {
    if (!this.active) {
      if (on) Object.assign(this, { active: true, start: t, last: t, n: 0, data: {}, emitted: null, id: null });
    } else if (stay) {
      this.last = t;
    } else if (t - this.last > this.gapMs) {
      this.active = false;
    }
    if (this.active && stay) this.n += 1;
    return this.active;
  }

  get dur() {
    return this.last - this.start;
  }
}

// Rolling per-person baseline: median of each value over the last few seconds,
// sampled at a low rate. Freeze it while an expression is happening so a long
// smile doesn't become the new "neutral".
export class Baseline {
  constructor({ windowMs = 8000, sampleEveryMs = 100, minSamples = 12 } = {}) {
    this.windowMs = windowMs;
    this.sampleEveryMs = sampleEveryMs;
    this.minSamples = minSamples;
    this.reset();
  }

  reset() {
    this.samples = []; // {t, v: {key: number}}
    this.lastT = -Infinity;
    this.cache = null;
  }

  push(t, values, frozen = false) {
    if (frozen || t - this.lastT < this.sampleEveryMs) return;
    this.lastT = t;
    this.samples.push({ t, v: values });
    while (this.samples.length && this.samples[0].t < t - this.windowMs) this.samples.shift();
    this.cache = null;
  }

  get ready() {
    return this.samples.length >= this.minSamples;
  }

  // {key: median}
  values() {
    if (this.cache) return this.cache;
    const out = {};
    if (!this.samples.length) return (this.cache = out);
    for (const k of Object.keys(this.samples[this.samples.length - 1].v)) {
      const arr = this.samples.map((s) => s.v[k]).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
      out[k] = arr.length ? arr[Math.floor(arr.length / 2)] : 0;
    }
    return (this.cache = out);
  }
}

// Turning-point tracker for oscillations (nods, head shakes, waves, claps).
// A turning point is registered once the signal has moved back by `hysteresis`.
export class Oscillation {
  constructor({ hysteresis, keepMs = 3000, staleMs = 900 }) {
    this.h = hysteresis;
    this.keepMs = keepMs;
    this.staleMs = staleMs;
    this.reset();
  }

  reset() {
    this.extrema = []; // {t, v, type: 'max' | 'min'}
    this.recent = []; // last ~1 s of samples
    this.dir = 0;
    this.hi = null;
    this.lo = null;
    this.anchorT = -Infinity;
    this.last = null;
  }

  #restPoint(t, type) {
    const win = this.recent.filter((p) => p.t >= t - 400 && p.t < t);
    if (!win.length) return type === 'min' ? this.lo : this.hi;
    const ref = type === 'min' ? Math.min(...win.map((p) => p.v)) : Math.max(...win.map((p) => p.v));
    let at = win[0].t;
    for (const p of win) if (Math.abs(p.v - ref) <= 0.3 * this.h) at = p.t;
    return { t: at, v: ref };
  }

  push(t, v) {
    this.last = { t, v };
    this.recent.push({ t, v });
    while (this.recent.length && this.recent[0].t < t - this.keepMs) this.recent.shift();
    if (this.hi === null) {
      this.hi = { t, v };
      this.lo = { t, v };
      this.anchorT = t;
      return;
    }
    if (this.dir === 0) {
      if (v > this.hi.v) this.hi = { t, v };
      if (v < this.lo.v) this.lo = { t, v };
      // Leaving rest: the swing starts at the local rest level (last 0.4 s), timed
      // from the last moment the signal was near it — not from older jitter.
      if (v <= this.hi.v - this.h) {
        this.#mark(this.#restPoint(t, 'max'), 'max');
        this.dir = -1;
        this.lo = { t, v };
      } else if (v >= this.lo.v + this.h) {
        this.#mark(this.#restPoint(t, 'min'), 'min');
        this.dir = 1;
        this.hi = { t, v };
      } else if (t - this.anchorT > this.staleMs) {
        // still: re-anchor so the first swing's timing starts near the movement
        this.hi = { t, v };
        this.lo = { t, v };
        this.anchorT = t;
      }
    } else if (this.dir === -1) {
      if (v < this.lo.v) this.lo = { t, v };
      if (v >= this.lo.v + this.h) {
        this.#mark(this.lo, 'min');
        this.dir = 1;
        this.hi = { t, v };
      }
    } else {
      if (v > this.hi.v) this.hi = { t, v };
      if (v <= this.hi.v - this.h) {
        this.#mark(this.hi, 'max');
        this.dir = -1;
        this.lo = { t, v };
      }
    }
    // nothing happening for a while: forget direction
    const lastExt = this.extrema[this.extrema.length - 1];
    if (this.dir !== 0 && lastExt && t - lastExt.t > this.staleMs * 1.5) {
      this.dir = 0;
      this.hi = { t, v };
      this.lo = { t, v };
      this.anchorT = t;
    }
    while (this.extrema.length && this.extrema[0].t < t - this.keepMs) this.extrema.shift();
  }

  #mark(p, type) {
    this.extrema.push({ t: p.t, v: p.v, type });
  }

  // Swings (moves between consecutive turning points, plus the move in progress)
  // ending now, each with |amplitude| >= minAmp and duration in [minDur, maxDur].
  // Returns the run of qualifying swings counted backwards from the latest.
  // `consistency`: every swing in the run must be at least this fraction of the
  // largest one (a real oscillation repeats; a glance out and back doesn't).
  swings({ minAmp, minDur = 80, maxDur = 700, withinMs = 2500, consistency = 0.45 }) {
    if (!this.last) return { count: 0, amp: 0, maxAmp: 0, start: null, points: [], durs: [] };
    const now = this.last.t;
    const pts = this.extrema.filter((e) => e.t >= now - withinMs);
    const pending = this.dir === 1 ? this.hi : this.dir === -1 ? this.lo : null;
    // A swing's duration is its transit time from 20% to 80% of the way (scaled
    // to the whole move), so pauses and jitter at either end don't count.
    const transit = (p, q) => {
      const lo = p.v + 0.2 * (q.v - p.v);
      const hi = p.v + 0.8 * (q.v - p.v);
      const up = q.v > p.v;
      let t20 = null;
      let t80 = null;
      for (const r of this.recent) {
        if (r.t < p.t || r.t > q.t) continue;
        const pastLo = up ? r.v >= lo : r.v <= lo;
        const pastHi = up ? r.v >= hi : r.v <= hi;
        if (!pastLo) t20 = null; // still (or back) before the 20% point
        else if (t20 === null) t20 = r.t;
        if (pastHi && t20 !== null) {
          t80 = r.t;
          break;
        }
      }
      return t20 !== null && t80 !== null ? Math.max(1, t80 - t20) / 0.6 : q.t - p.t;
    };
    const run = (list) => {
      let count = 0;
      let amp = Infinity;
      let maxAmp = 0;
      let start = null;
      const durs = [];
      for (let i = list.length - 1; i > 0; i--) {
        const a = Math.abs(list[i].v - list[i - 1].v);
        const d = transit(list[i - 1], list[i]);
        if (a < minAmp || d < minDur || d > maxDur) break;
        if (Math.min(amp, a) < consistency * Math.max(maxAmp, a)) break;
        count += 1;
        amp = Math.min(amp, a);
        maxAmp = Math.max(maxAmp, a);
        start = list[i - 1];
        durs.unshift(d);
      }
      return { count, amp: count ? amp : 0, maxAmp, start, points: list, durs };
    };
    const settled = run(pts);
    // the move still in progress counts only if it continues the run
    if (pending && pts.length && pending.t > pts[pts.length - 1].t) {
      const withPending = run([...pts, { ...pending, pending: true }]);
      if (withPending.count > settled.count) return withPending;
    }
    return settled;
  }
}

// Track of recent samples for one object, used for speed and ranges.
export class Trail {
  constructor(keepMs = 3000) {
    this.keepMs = keepMs;
    this.items = [];
  }

  // stores the object itself (later changes to it stay visible)
  push(t, item) {
    item.t = t;
    this.items.push(item);
    while (this.items.length && this.items[0].t < t - this.keepMs) this.items.shift();
  }

  since(t0) {
    return this.items.filter((x) => x.t >= t0);
  }

  get latest() {
    return this.items[this.items.length - 1] ?? null;
  }
}


// Temporal gate between per-frame guesses and the emoji that is shown.
//
// - Onset: a label must be the strict per-frame winner continuously for its
//   holdMs (and at least minFrames frames) before it becomes active. Poses
//   passed through while moving between gestures never show up.
// - Sustain: once active, a looser check keeps it alive (hysteresis), so it
//   doesn't flicker on the edge of a threshold.
// - Release: a different strict winner ends it immediately; otherwise it ends
//   after releaseMs without even the loose check passing.

export default class Stabilizer {
  constructor({ releaseMs = 100, minFrames = 3 } = {}) {
    this.releaseMs = releaseMs;
    this.minFrames = minFrames;
    this.tracks = new Map();
  }

  // entry: {name, holdMs, ...} | null  (strict per-frame winner)
  // sustains(item): bool               (loose check for the active item)
  update(key, entry, sustains, t, still = false) {
    let s = this.tracks.get(key);
    if (!s) {
      s = { current: null, lastOk: 0, cand: null, since: 0, frames: 0, seen: t };
      this.tracks.set(key, s);
    }
    s.seen = t;

    if (still) {
      // single image: no history, the strict decision is final
      s.current = entry;
      s.cand = null;
      return s.current;
    }

    if (s.current) {
      if (entry && entry.name !== s.current.name) {
        s.current = null; // something else is clearly showing now
      } else if ((entry && entry.name === s.current.name) || sustains(s.current)) {
        s.lastOk = t;
      } else if (t - s.lastOk > this.releaseMs) {
        s.current = null;
      }
    }

    if (!s.current) {
      if (!entry) {
        s.cand = null;
      } else if (s.cand && s.cand.name === entry.name) {
        s.frames += 1;
        if (t - s.since >= (entry.holdMs ?? 300) && s.frames >= this.minFrames) {
          s.current = entry;
          s.lastOk = t;
          s.cand = null;
        }
      } else {
        s.cand = entry;
        s.since = t;
        s.frames = 1;
      }
    }
    return s.current;
  }

  // progress (0..1) of the pending candidate, for UI feedback
  pending(key, t) {
    const s = this.tracks.get(key);
    if (!s?.cand) return null;
    return { item: s.cand, progress: Math.min(1, (t - s.since) / (s.cand.holdMs ?? 300)) };
  }

  // forget tracks not updated since `before`
  prune(before) {
    for (const [k, s] of this.tracks) if (s.seen < before) this.tracks.delete(k);
  }

  reset() {
    this.tracks.clear();
  }
}

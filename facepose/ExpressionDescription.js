// A facial expression described as hard rules on features (see features.js).
// Unlike fingerpose's soft score, EVERY rule must pass: this favours precision.

const CONFIDENCE_SPAN = 0.2; // margin (in feature units) that counts as full confidence

export default class ExpressionDescription {
  constructor(name, emoji, { holdMs = 350, overrides = [], requiresCalibration = false } = {}) {
    this.name = name;
    this.emoji = emoji;
    this.holdMs = holdMs;
    // names of expressions this one wins against when both match
    this.overrides = overrides;
    // only usable once a neutral-face baseline exists (resting values vary too much
    // between people for an absolute threshold to be safe)
    this.requiresCalibration = requiresCalibration;
    this.rules = [];
  }

  // feature must lie in [min, max]
  require(feature, min = -Infinity, max = Infinity) {
    this.rules.push({ feature, min, max });
    return this;
  }

  atLeast(feature, min) {
    return this.require(feature, min, Infinity);
  }

  atMost(feature, max) {
    return this.require(feature, -Infinity, max);
  }

  // slack > 0 relaxes every bound (used to keep an active expression alive: hysteresis)
  match(features, slack = 0, { calibrated = false } = {}) {
    let confidence = 1;
    const failed = [];
    if (this.requiresCalibration && !calibrated) failed.push('calibration');
    for (const { feature, min, max } of this.rules) {
      const value = features[feature];
      if (value === undefined || Number.isNaN(value)) {
        failed.push(feature);
        confidence = 0;
        continue;
      }
      if (value < min - slack || value > max + slack) failed.push(feature);
      const margin = Math.min(value - min, max - value);
      confidence = Math.min(confidence, Math.max(0, Math.min(1, margin / CONFIDENCE_SPAN)));
    }
    return { ok: failed.length === 0, confidence: failed.length ? 0 : confidence, failed };
  }

  toJSON() {
    return { name: this.name, emoji: this.emoji, holdMs: this.holdMs, overrides: this.overrides, rules: this.rules };
  }
}

export default class GestureDescription {
  constructor(name) {
    // name (should be unique)
    this.name = name;
    // finger index -> [[curl, contribution], ...]
    this.curls = {};
    // finger index -> [[direction, contribution], ...]
    this.directions = {};
  }

  addCurl(finger, curl, contrib = 1.0) {
    (this.curls[finger] ??= []).push([curl, contrib]);
    return this;
  }

  addDirection(finger, position, contrib = 1.0) {
    (this.directions[finger] ??= []).push([position, contrib]);
    return this;
  }

  // Returns a score in the range 0..10 (10 = perfect match).
  //
  // Upstream behaviour is kept on purpose: a finger whose detected value is not
  // listed contributes 0 (the "penalty" in the original code is always 0), so
  // scores stay comparable with gestures written for the original library.
  matchAgainst(detectedCurls, detectedDirections) {
    let score = 0.0;
    let numParameters = 0;

    const tally = (detected, expectedByFinger) => {
      for (const fingerIdx in detected) {
        const expected = expectedByFinger[fingerIdx];
        if (expected === undefined) continue; // finger not described => no contribution
        numParameters++;
        const hit = expected.find(([value]) => value === detected[fingerIdx]);
        if (hit) score += hit[1];
      }
    };

    tally(detectedCurls, this.curls);
    tally(detectedDirections, this.directions);

    if (numParameters === 0) return 0;
    return (score / numParameters) * 10;
  }

  toJSON() {
    return { name: this.name, curls: this.curls, directions: this.directions };
  }

  static fromJSON(data) {
    const g = new GestureDescription(data.name);
    for (const [finger, list] of Object.entries(data.curls ?? {})) {
      for (const [curl, contrib] of list) g.addCurl(Number(finger), curl, contrib);
    }
    for (const [finger, list] of Object.entries(data.directions ?? {})) {
      for (const [dir, contrib] of list) g.addDirection(Number(finger), dir, contrib);
    }
    return g;
  }
}

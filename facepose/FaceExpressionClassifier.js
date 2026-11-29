import { defaultExpressions } from './expressions.js';

export default class FaceExpressionClassifier {
  constructor(expressions = defaultExpressions) {
    this.expressions = expressions;
  }

  // Returns the single expression that matches, or null. When several match and
  // none of them explicitly overrides the others, the face is ambiguous -> null.
  classify(features, { calibrated = false } = {}) {
    const results = this.expressions.map((e) => ({ expression: e, ...e.match(features, 0, { calibrated }) }));
    const matches = results.filter((r) => r.ok);

    const overridden = new Set(matches.flatMap((r) => r.expression.overrides));
    const winners = matches.filter((r) => !overridden.has(r.expression.name));

    return {
      candidate: winners.length === 1 ? winners[0].expression : null,
      confidence: winners.length === 1 ? winners[0].confidence : 0,
      ambiguous: winners.length > 1,
      results,
    };
  }

  // Is an already-active expression still (loosely) present?
  sustains(expression, features, slack = 0.08, { calibrated = false } = {}) {
    return expression.match(features, slack, { calibrated }).ok;
  }
}

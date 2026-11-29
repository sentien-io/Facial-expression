// Built-in expressions. Thresholds are deliberately strict and neighbouring
// expressions are separated by dead zones (e.g. jawOpen 0.12..0.22 between
// 😊 and 😃) so a borderline face produces no emoji instead of a wrong one.
//
// Tuned against real faces (FER2013 crops) for precision:
// - 😃 needs a very strong smile with relaxed brows and the lower lip not pulled
//   down; screams and fearful grimaces otherwise read as big smiles.
// - Face-only 😗 is NOT in the default set: MediaPipe's pucker score is just as
//   high for an "ooh" mouth, a pout, or even some neutral lips. 😘 stays because
//   it also needs a deliberate wink.
// - 😠 and 🙁 need a neutral-face calibration: resting brow and mouth-corner
//   values vary so much between people that an absolute threshold misfires.
import ExpressionDescription from './ExpressionDescription.js';

const E = (name, emoji, opts) => new ExpressionDescription(name, emoji, opts);

// one eye clearly shut, the other clearly open, head roughly frontal
const winkRules = (e) =>
  e.atLeast('blinkMax', 0.6).atMost('blinkMin', 0.3).atLeast('blinkDiff', 0.4).atMost('yawAbs', 15);

// head roughly frontal for expressions read from mouth shape
const frontal = (e) => e.atMost('yawAbs', 15).atMost('pitchAbs', 15);

export const Smile = frontal(E('smile', '😊', { holdMs: 350 }))
  .atLeast('smile', 0.7)
  .atMost('jawOpen', 0.12)
  .atMost('pucker', 0.3)
  .atMost('browDown', 0.4)
  .atMost('browInnerUp', 0.25)
  .atMost('blinkDiff', 0.35);

export const Grin = frontal(E('grin', '😃', { holdMs: 350 }))
  .atLeast('smile', 0.85)
  .atLeast('jawOpen', 0.22)
  .atMost('browDown', 0.15)
  .atMost('browInnerUp', 0.12)
  .atMost('lowerLipDown', 0.4)
  .atMost('blinkDiff', 0.35);

export const OpenMouth = frontal(E('open_mouth', '😮', { holdMs: 400 }))
  .atLeast('jawOpen', 0.45)
  .atMost('smileMax', 0.2)
  .atMost('browInnerUp', 0.3)
  .atMost('browDown', 0.1)
  .atMost('frown', 0.1)
  .atMost('lowerLipDown', 0.65) // a "yuck" / tongue-out face pulls the lower lip far down
  .atMost('blinkMax', 0.5);

export const Astonished = frontal(E('astonished', '😲', { holdMs: 400 }))
  .atLeast('jawOpen', 0.45)
  .atMost('smileMax', 0.2)
  .atLeast('browInnerUp', 0.45)
  .atMost('browDown', 0.1)
  .atMost('frown', 0.1)
  .atMost('lowerLipDown', 0.65)
  .atMost('blinkMax', 0.4);

export const Wink = winkRules(E('wink', '😉', { holdMs: 400, overrides: ['smile', 'grin'] }))
  .atMost('jawOpen', 0.35)
  .atMost('pucker', 0.4);

// Not in the default set (see note above); available for opt-in use.
export const Kiss = E('kiss', '😗', { holdMs: 400 })
  .atLeast('pucker', 0.6)
  .atMost('jawOpen', 0.15)
  .atMost('smileMax', 0.25)
  .atMost('blinkMax', 0.5);

export const BlowKiss = winkRules(E('blow_kiss', '😘', { holdMs: 450, overrides: ['kiss', 'wink'] }))
  .atLeast('pucker', 0.6)
  .atMost('jawOpen', 0.15);

export const Angry = E('angry', '😠', { holdMs: 500, requiresCalibration: true })
  .atLeast('browDown', 0.45)
  .atMost('smileMax', 0.1)
  .atMost('jawOpen', 0.3)
  .atMost('browInnerUp', 0.2)
  .atMost('pucker', 0.3)
  .atMost('pitchAbs', 15); // looking down also lowers the brows

export const Frown = E('frown', '🙁', { holdMs: 500, requiresCalibration: true })
  .atLeast('frown', 0.35)
  .atMost('smileMax', 0.05)
  .atMost('jawOpen', 0.2)
  .atMost('pucker', 0.3);

export const EyesClosed = E('eyes_closed', '😑', { holdMs: 1000 })
  .atLeast('blinkMin', 0.75)
  .atMost('jawOpen', 0.1)
  .atMost('smileMax', 0.3)
  .atMost('pitchAbs', 12); // looking down at a desk also reads as closed eyes

export const defaultExpressions = [Smile, Grin, OpenMouth, Astonished, Wink, BlowKiss, Angry, Frown, EyesClosed];

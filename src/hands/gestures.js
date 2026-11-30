// Hand reactions over time: held poses (👍 ✌️ ✋ 🖖 ...), 👋 wave, 🙋 raise hand,
// a hand with the face (🤔 🤦 🫡 🫢 🤭 😘), and two hands (👏 🙏 🙌 🫶 🙈).
// Each takes the recognizer `r` (state, settings, emit methods).
import { Trail, Oscillation, Seg, dist2, covers, overlapX, maxOf, minOf } from '../signals.js';
import { Bend, UPWARDS, DOWNWARDS, INDEX, MIDDLE } from './shape.js';
import { HOLD_MS, TALKING_HOLD_FACTOR } from '../catalog.js';

// Poses people rarely make by accident. When a hand is clearly being shown (it
// rises or enters, holds a shape, goes back), these are accepted with a slightly
// less perfect shape and a shorter hold. ✋ ✊ ☝️ are common in everyday gesturing,
// so they always use the strict rules.
const DISTINCTIVE = new Set(['thumbs_up', 'thumbs_down', 'victory', 'ok', 'rock_on', 'love_you', 'call_me', 'finger_heart', 'pinched', 'shush', 'vulcan']);
const UP = new Set(UPWARDS);
const DOWN = new Set(DOWNWARDS);
const FOUR = [1, 2, 3, 4];

// A finger's bend, judged in either view of the hand (3D world or 2D image, see
// frame.js): the same rule then works equally for the left and the right hand.
const isBent = (h, f, bend) => h.readings.some((r) => r.bends[f] === bend);
const notBent = (h, f, bend) => h.readings.some((r) => r.bends[f] !== bend);
const straightCount = (h) => FOUR.filter((f) => isBent(h, f, Bend.STRAIGHT)).length;
const notCurledCount = (h) => FOUR.filter((f) => notBent(h, f, Bend.CURLED)).length;
const curledCount = (h, fingers = FOUR) => fingers.filter((f) => isBent(h, f, Bend.CURLED)).length;
const px = (p, W, H) => ({ x: p.x * W, y: p.y * H });

// Follow each hand across frames. Fast motion blurs it: the tracker can drop it for a
// few frames or flip its left/right label, so a hand seen recently close by is the
// same hand whatever its label. -> the hands seen this frame (their tracked state)
export function trackHands(r, infos, t, W, H, talking) {
  const seen = new Set();
  const states = [];
  for (const h of infos) {
    const P = (i) => px(h.img[i], W, H);
    const size = Math.max(1, dist2(P(0), P(9)));
    const center = { x: (P(0).x + P(9).x) / 2, y: (P(0).y + P(9).y) / 2 };
    let key = null;
    let best = Infinity;
    for (const [k, cand] of r.hands) {
      if (seen.has(k) || t - cand.t > 400) continue;
      const d = dist2(cand.center, center) / Math.max(size, cand.size) - (k === h.track ? 0.5 : 0);
      if (d <= 2.5 && d < best) [key, best] = [k, d];
    }
    if (!key) {
      key = h.track;
      for (let n = 2; seen.has(key); n++) key = `${h.track}#${n}`;
      if (r.hands.has(key)) {
        showEnd(r, r.hands.get(key));
        r.hands.delete(key);
      }
    }
    h.track = key;
    seen.add(key);
    let st = r.hands.get(key);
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
      r.hands.set(key, st);
    }
    const prev = st.trail.since(t - 200)[0];
    const speed = prev && t > prev.t ? dist2(center, prev.center) / size / ((t - prev.t) / 1000) : 0;
    const open = straightCount(h) >= 3 && !DOWN.has(h.reading.dirs[MIDDLE]);
    st.trail.push(t, { center, size, talking, tipX: P(12).x / size, open });
    Object.assign(st, { info: h, P, size, center, speed, box: h.box, t, W, H });
    showStart(st, t);
    states.push(st);
  }
  for (const [k, st] of [...r.hands]) {
    // out of view for more than a moment (not just a blurred frame or two)
    if (!seen.has(k) && t - st.t > 400) {
      showEnd(r, st);
      r.hands.delete(k);
    }
  }
  return states;
}

// ---- show and return -------------------------------------------------------------
// A hand that appears (or rises from rest), holds a shape and goes back is being
// shown on purpose. Track that episode and the shapes held during it.
function showStart(s, t) {
  const sh = s.show;
  if (sh.active) {
    if (t - sh.start > 5000) sh.active = false; // too long to be a quick show
    return;
  }
  const entered = t - s.firstSeen <= 150;
  const lowest = maxOf(s.trail.since(t - 900), (p) => p.center.y);
  const rose = lowest - s.center.y >= 0.8 * s.size;
  if (entered || rose) {
    Object.assign(sh, { active: true, start: t, originY: entered ? null : lowest, poses: {}, total: 0, talked: false, emitted: new Set(), prevT: t });
  }
}

// the hand went back: report the pose it mostly held, if it wasn't reported already
function showEnd(r, s) {
  const sh = s?.show;
  if (!sh?.active) return;
  sh.active = false;
  if (sh.talked || !r.facingNow) return;
  const [best, ms] = Object.entries(sh.poses).sort((a, b) => b[1] - a[1])[0] ?? [];
  if (best && ms >= 250 * r.k(best) && ms >= 0.6 * sh.total && !sh.emitted.has(best)) {
    r.emit(best, { channel: 'hand', track: s.info.track, evidence: ['hand', 'shown'] });
  }
}

// ---- two hands -------------------------------------------------------------------
export function twoHands(r, states, t) {
  const ok = states.filter((s) => !s.info.gate);
  if (ok.length < 2) {
    r.pair.clap.reset();
    r.pair.hold = {};
    r.episode('clap', t, false);
    return;
  }
  const [A, B] = ok;
  const hs = (A.size + B.size) / 2;
  const dPalm = dist2(A.center, B.center) / hs;
  const still = A.speed < 1.2 && B.speed < 1.2;
  const conds = {};
  const face = r.lastFace && t - r.lastFace.t < 1500 ? r.lastFace : null;

  // 👏 clap: palms repeatedly meet and part
  r.pair.clap.push(t, dPalm);
  const sw = r.pair.clap.swings({ minAmp: 0.5, minDur: 60, maxDur: 700, withinMs: 2500 });
  const closeEnough = sw.points.length && minOf(sw.points, (p) => p.v) <= 1.3;
  r.episode('clap', t, sw.count > 0);
  if (sw.count >= 2) r.pair.activeUntil = t + 600; // hands moving against each other: neither is waving
  if (closeEnough && sw.count >= Math.max(3, Math.round(4 * r.k('clap')))) {
    r.emitOnce('clap', 'clap', { channel: 'hands', evidence: ['hands'] });
    conds.clap = true;
  }

  // 🙏 palms together, fingers up
  const tipsUp = (s) => s.P(12).y < s.P(0).y;
  conds.pray = dPalm <= 0.9 && dist2(A.P(12), B.P(12)) / hs <= 0.9 && notCurledCount(A.info) >= 3 && notCurledCount(B.info) >= 3 && tipsUp(A) && tipsUp(B);

  // 🫶 heart: two pairs of matching fingertips touch (index/middle at the top and the
  // thumbs at the bottom, or the other way round), the hands on either side
  const touching = [4, 8, 12].filter((i) => dist2(A.P(i), B.P(i)) / hs <= 0.5);
  let heart = false;
  if (touching.length >= 2 && dPalm >= 1.0) {
    const ys = touching.map((i) => (A.P(i).y + B.P(i).y) / 2);
    const mid = touching.reduce((m, i) => m + (A.P(i).x + B.P(i).x) / 2, 0) / touching.length;
    const sides = (A.center.x - mid) * (B.center.x - mid) < 0;
    heart = (Math.max(...ys) - Math.min(...ys)) / hs >= 0.4 && sides;
  }
  conds.heart_hands = heart;

  // 🙌 both open hands raised above the eyes (without a face: the top 40% of the frame)
  const eyeLine = face ? face.eyeY : 0.4 * A.H;
  const raised = (s) => s.center.y < eyeLine;
  conds.celebrate = straightCount(A.info) >= 3 && straightCount(B.info) >= 3 && raised(A) && raised(B) && tipsUp(A) && tipsUp(B);

  // 🙈 both hands over the eyes
  if (face) {
    const overEye = (s) => s.box.y0 < face.eyeY && s.box.y1 > face.eyeY && overlapX(s.box, face.box) >= 0.25 * face.width;
    conds.see_no_evil = overEye(A) && overEye(B) && !heart;
  }

  const holdFor = { pray: 600, heart_hands: 400, celebrate: 350, see_no_evil: 500 };
  for (const [name, on] of Object.entries(conds)) {
    if (name === 'clap') continue;
    const h = (r.pair.hold[name] ??= { since: null, emitted: false });
    if (on && (still || name === 'celebrate')) {
      h.since ??= t;
      if (!h.emitted && t - h.since >= holdFor[name] * r.k(name) && r.emit(name, { channel: 'hands', evidence: ['hands'] })) h.emitted = true;
    } else Object.assign(h, { since: null, emitted: false });
  }
  if (Object.values(conds).some(Boolean)) r.pair.activeUntil = t + 600;
}

// ---- a hand at the head -------------------------------------------------------------
// Touching the face or head (adjusting glasses, chin on the hand, a hand at the mouth
// while thinking, scratching the head) makes all kinds of hand shapes that aren't
// gestures. -> { touch: two or more fingertips on the face or head (from the top of
// the head to just under the chin), or the hand right under the chin; high: the hand
// reaching above the forehead right against the head (scratching it, fixing the
// hair) }.
// A pose held beside the face, lower down, isn't touching it.
const TIPS = [4, 8, 12, 16, 20];
function handAtHead(s, face) {
  const fw = face.width;
  const faceCx = (face.box.x0 + face.box.x1) / 2;
  const top = face.box.y0 - 0.6 * fw; // the top of the head, above the forehead
  const bottom = face.chin.y + 0.15 * fw;
  // the head's outline, half its width at each height: the full face down to the
  // mouth, narrowing to the chin; a fingertip must be a little inside it
  const half = (y) => {
    if (y < face.box.y0) return 0.45 * fw;
    if (y <= face.mouth.y) return 0.5 * fw;
    const k = Math.min(1, (y - face.mouth.y) / Math.max(1, face.chin.y - face.mouth.y));
    return (0.5 - 0.2 * k) * fw;
  };
  const on = (p) => p.y >= top && p.y <= bottom && Math.abs(p.x - faceCx) <= half(p.y) - 0.08 * fw;
  let handTop = Infinity;
  for (let i = 0; i < 21; i++) handTop = Math.min(handTop, s.P(i).y);
  const underChin = Math.abs(s.center.x - faceCx) <= 0.35 * fw && s.center.y > face.chin.y && handTop <= bottom;
  const touch = underChin || TIPS.filter((i) => on(s.P(i))).length >= 2;
  const b = s.box;
  const high = handTop < face.box.y0 && s.center.y < face.mouth.y && b.x0 < face.box.x1 + 0.2 * fw && b.x1 > face.box.x0 - 0.2 * fw;
  return { touch, high };
}

// ---- one hand --------------------------------------------------------------------
export function oneHand(r, s, t, talking, others = []) {
  const h = s.info;
  const face = r.lastFace && t - r.lastFace.t < 1500 ? r.lastFace : null;
  const otherNear = others.some((o) => o !== s && dist2(o.center, s.center) <= 2.5 * s.size);
  const pairBusy = t < r.pair.activeUntil;
  const fingersUp = UP.has(h.reading.dirs[MIDDLE]);

  // At the head: no hand pose while it's there, and none for a moment after it was
  // there a while (the hand coming back from the face isn't a gesture). Touching the
  // face is slow (glasses, chin, scratching); a wave beside the face sweeps the
  // fingertips over its edge quickly: only a slow stay counts.
  // (a raised hand and a wave may be high beside the head: only touching stops them)
  const head = face ? handAtHead(s, face) : { touch: false, high: false };
  const stay = (key, now) => {
    const k = (s[key] ??= { since: null, last: -Infinity, until: -Infinity });
    if (now) {
      k.since ??= t;
      k.last = t;
    } else if (t - k.last > 150) k.since = null;
    if (k.since !== null && t - k.since >= 200) k.until = t + 800;
    return t < k.until;
  };
  const touched = stay('touchHead', head.touch && s.speed < 2.0);
  const wasHigh = stay('highHead', head.high);
  s.touching = head.touch || touched;
  s.atHead = s.touching || head.high || wasHigh;

  wave(r, s, t, talking, face, pairBusy || touched);

  // 🙋 raise hand: an open hand brought up to forehead height or above (not just held
  // in front). Raised hands often poke out of the top of the frame: the fingertips may
  // be cut off as long as the palm is in view.
  const raiseLine = face ? face.eyeY - 0.3 * face.width : 0.3 * s.H;
  const palmInView = [0, 5, 9, 17].every((i) => h.img[i].x > 0 && h.img[i].x < 1 && h.img[i].y > 0 && h.img[i].y < 1);
  const raisable = !h.gate || (h.gate === 'Hand partly out of frame' && palmInView);
  // (a raised hand may be right beside the head, but not on it)
  const highOpen = raisable && straightCount(h) >= 3 && fingersUp && s.center.y < raiseLine && !s.touching;
  if (s.raise.step(t, highOpen && !pairBusy && !otherNear, highOpen)) {
    if (!s.raise.data.cameUp) {
      const lowest = maxOf(s.trail.since(t - 1500), (p) => p.center.y);
      s.raise.data.cameUp = t - s.firstSeen <= 1500 || lowest - s.center.y >= 1.2 * s.size;
    }
    if (!s.raise.emitted && s.raise.data.cameUp && s.raise.dur >= 300 * r.k('raise_hand') && s.speed < 1.5 && t >= s.waveUntil - 1000) {
      r.tryEmit(s.raise, 'raise_hand', { channel: 'hand', track: h.track, evidence: ['hand'] });
    }
  }
  const raisedHigh = highOpen || s.raise.active;

  if (face && !h.gate) handAndFace(r, s, t, talking, face, otherNear || pairBusy);
  heldPose(r, s, t, talking, face, others, pairBusy, raisedHigh);
}

// 👋 hi: an open hand swinging side to side. One full motion is enough: from where
// the hand was, out to one side and across to the other (centre-left-right or
// centre-right-left), with either hand. Out to one side and back to the start isn't
// a wave (reaching for the glasses, a hand going to the face and back). Fast waves
// blur the fingers for a frame or two, so "open" is judged over the last 0.6 s, and
// low-confidence frames still count for position.
function wave(r, s, t, talking, face, pairBusy) {
  const h = s.info;
  const recent = s.trail.since(t - 600);
  const openFrac = recent.filter((p) => p.open).length / Math.max(1, recent.length);
  const trackable = !h.gate || h.gate === 'Low detection confidence';
  if (!(trackable && openFrac >= 0.5)) {
    r.episode(`wave|${h.track}`, t, false);
    if (openFrac < 0.3) s.wave.reset();
    return;
  }
  s.wave.push(t, s.P(12).x / s.size);
  // no minimum swing time (a fast wave seen at 15 fps can cross in one frame), except
  // while talking (signing makes quick small flicks)
  const kw = r.k('wave');
  const sw = s.wave.swings({ minAmp: 0.4 * kw, minDur: talking ? 50 : 0, maxDur: 800, withinMs: 2000, consistency: 0.4 });
  r.episode(`wave|${h.track}`, t, sw.count > 0);
  if (sw.count < 2 || pairBusy) return;
  const pts = sw.points.slice(-sw.count - 1);
  const span = s.trail.since(sw.start.t);
  const spoke = talking || span.some((p) => p.talking);
  // a wave stays centred: the middle of each swing stays put; signing drifts across the body
  const mids = pts.slice(1).map((p, i) => (p.v + pts[i].v) / 2);
  const drift = Math.max(...mids) - Math.min(...mids);
  const ys = span.map((p) => p.center.y);
  const yTravel = (Math.max(...ys) - Math.min(...ys)) / s.size;
  // raised: the palm up near the chin, or (not while talking, as signers do) the
  // fingers at face height: a big hand close to the camera has its palm centre low
  const raised = !face || s.center.y < face.chin.y + 0.5 * face.width || (!spoke && Math.min(s.P(8).y, s.P(12).y) < face.chin.y);
  // one full motion: the second swing crosses where the hand started, well over to
  // the other side (centre-left-right); or, starting from one side, a wide swing
  // across and back (left-right-left; a small nudge out and back isn't one). Three
  // swings or more are side to side anyway.
  const out1 = pts[1].v - pts[0].v;
  const out2 = pts[2].v - pts[0].v;
  const across = out1 * out2 < 0 && Math.abs(out2) >= Math.max(0.25 * kw, 0.35 * Math.abs(out1));
  const acrossAndBack = Math.abs(out2) <= 0.6 * sw.maxAmp && sw.amp >= 1.0 * kw;
  // a wave turns straight back at each side; a hand that stops there (at the glasses,
  // the chin) went somewhere and came back
  const dwell = (p) => {
    const near = (q) => Math.abs(q.v - p.v) <= 0.15 * sw.maxAmp;
    const rec = s.wave.recent;
    let i = rec.findIndex((q) => q.t >= p.t);
    if (i < 0) return 0;
    let a = i;
    let b = i;
    while (a > 0 && near(rec[a - 1])) a -= 1;
    while (b < rec.length - 1 && near(rec[b + 1])) b += 1;
    return rec[b].t - rec[a].t;
  };
  const turnsQuick = pts.slice(1).every((p) => p.pending || dwell(p) <= 300);
  // ... and keeps a rhythm: no swing much slower than the others (a quick flick then a
  // slow sweep across is gesturing)
  const rhythm = Math.max(...sw.durs) <= 4 * Math.max(100, Math.min(...sw.durs));
  // (talking hands flick out and back: then only the motion through the centre counts)
  const full = sw.count > 2 || across || (acrossAndBack && !spoke);
  const openSpan = span.filter((p) => p.open).length / Math.max(1, span.length);
  // while talking (people say "hi"), more swings and a steadier hand are needed
  const quiet = drift <= 0.6 * sw.maxAmp;
  const strictTalk = sw.count >= 4 && drift <= 0.35 * sw.maxAmp && openSpan >= 0.8;
  const bigClear = sw.amp >= 0.8 && straightCount(h) === 4 && drift <= 0.35 * sw.maxAmp;
  if (!(full && turnsQuick && rhythm && raised && yTravel <= 0.8 * sw.maxAmp && (spoke ? strictTalk || bigClear : quiet))) return;
  // a ✋ shown just before was the start of this wave: replace it in place
  const palm = s.lastPalm && t - s.lastPalm.t <= 4000 ? s.lastPalm.id : null;
  if (r.emitOnce(`wave|${h.track}`, 'wave', { channel: 'hand', track: h.track, upgradeOf: palm, evidence: ['hand'] })) s.lastPalm = null;
  s.waveUntil = t + 1200; // an open hand right after waving is not ✋
  if (s.show.active) s.show.poses = {}; // the episode was a wave, not a held pose
}

function handAndFace(r, s, t, talking, face, busy) {
  const h = s.info;
  const fw = face.width;
  const handW = s.box.x1 - s.box.x0;
  const faceCx = (face.box.x0 + face.box.x1) / 2;

  // 🤔 hand on chin: thinker pose (index along the face, other fingers curled) at the
  // chin, one hand only, nearly still
  const near = Math.min(dist2(s.P(4), face.chin), dist2(s.P(8), face.chin)) <= 0.28 * fw && dist2(s.P(8), face.mouth) > 0.18 * fw; // on the lips is 🤫
  const touchingFace = s.box.y0 < face.box.y1 && s.box.x0 < face.box.x1 && s.box.x1 > face.box.x0;
  const thinker = notBent(h, INDEX, Bend.CURLED) && curledCount(h, [2, 3, 4]) >= 2;
  const chinOn = near && touchingFace && thinker && !busy && s.center.y > face.mouth.y && s.speed < 0.6 && !talking;
  if (s.chin.step(t, chinOn)) {
    s.chin.data.speed = (s.chin.data.speed ?? 0) + s.speed;
    const meanSpeed = s.chin.data.speed / Math.max(1, s.chin.n);
    if (!s.chin.emitted && s.chin.dur >= 900 * r.k('thinking') && meanSpeed < 0.35) {
      r.tryEmit(s.chin, 'thinking', { channel: 'face', track: h.track, evidence: ['hand', 'face'] });
    }
  }

  // 🤦 a flat hand laid on the face over the eyes, fingers up across the forehead, held,
  // with the head dropping (or held long). Other gestures in front of the face aren't:
  // the hand must be a relaxed flat hand (not a recognised pose), covering an eye, at
  // the face's own depth (a hand held out towards the camera looks much bigger).
  const top = h.ranking[0];
  const posing = !!top && top.score >= 8.5 && top.item.name !== 'open_palm';
  const flatHand = notCurledCount(h) >= 3 && straightCount(h) >= 2 && h.readings.some((rd) => UP.has(rd.dirs[MIDDLE]));
  const coversEye = face.eyes.some((e) => covers(s.box, e));
  const onFace =
    s.size >= 0.4 * fw &&
    s.size <= 1.0 * fw &&
    Math.abs(s.center.x - faceCx) <= 0.4 * fw &&
    s.center.y >= face.box.y0 &&
    s.center.y <= face.chin.y &&
    Math.min(s.P(8).y, s.P(12).y) < face.eyeY;
  const overEyes = coversEye && flatHand && !posing && onFace && handW >= 0.5 * fw;
  if (s.palm.step(t, overEyes && s.speed < 1.2 && !busy) && !s.palm.emitted) {
    const prior = r.faceTrail.since(s.palm.start - 1500).filter((f) => f.t < s.palm.start && f.fresh);
    const dropped = prior.length && face.box.y0 - minOf(prior, (f) => f.box.y0) >= 0.08 * fw;
    const kf = r.k('facepalm');
    if ((s.palm.dur >= 700 * kf && dropped) || s.palm.dur >= 1500 * kf) {
      r.tryEmit(s.palm, 'facepalm', { channel: 'hand', track: h.track, evidence: ['hand'] });
    }
  }

  // 🫡 salute: a flat hand with the fingers together, held level beside the head, the
  // fingertips at the brow by the temple and the wrist out to the side. A hand raised
  // near the face (fingers up, spread, or from above) isn't a salute.
  const sideSign = s.center.x < faceCx ? -1 : 1; // which side of the face the hand is on
  const edgeX = sideSign < 0 ? face.box.x0 : face.box.x1;
  const browY = face.eyeY - 0.25 * fw;
  const out = (p) => (p.x - edgeX) * sideSign; // how far outside the face's edge
  const atTemple = [s.P(8), s.P(12)].some((p) => Math.abs(p.y - browY) <= 0.25 * fw && out(p) >= -0.25 * fw && out(p) <= 0.2 * fw);
  const ax = s.P(12).x - s.P(0).x;
  const ay = s.P(12).y - s.P(0).y;
  const level = ax * sideSign < 0 && Math.abs(ay) <= 1.2 * Math.abs(ax); // towards the face, within 50 deg of level
  const wristOut = out(s.P(0)) >= 0.3 * fw && s.P(0).y < face.chin.y && s.P(0).y > face.box.y0 - 0.5 * fw;
  const together = Math.max(dist2(s.P(8), s.P(12)), dist2(s.P(12), s.P(16)), dist2(s.P(16), s.P(20))) <= 0.35 * s.size;
  const atFaceDepth = s.size >= 0.35 * fw && s.size <= 1.1 * fw;
  const saluteOn = atTemple && level && wristOut && together && straightCount(h) >= 3 && atFaceDepth && !busy && s.speed < 1.2;
  if (s.salute.step(t, saluteOn) && !s.salute.emitted && s.salute.dur >= 500 * r.k('salute')) {
    r.tryEmit(s.salute, 'salute', { channel: 'hand', track: h.track, evidence: ['hand', 'face'] });
  }

  // 🫢 hand over the mouth with a shocked look (brows up, eyes wide); 🤭 hand over the
  // mouth while laughing (a smile going in, smiling eyes above the hand)
  const overMouth = covers(s.box, face.mouth) && dist2(s.center, face.mouth) <= 0.8 * fw && (handW >= 0.4 * fw || straightCount(h) >= 2);
  const shush = h.entry?.name === 'shush';
  if (s.mouth.step(t, overMouth && !shush && !busy && s.speed < 0.8)) {
    const m = s.mouth;
    if (talking) m.data.talked = true;
    if (!m.emitted && !m.data.talked) {
      const look = r.faceTrail.since(m.start - 600).filter((f) => f.fresh && f.ready && f.t <= m.start + 600);
      const before = look.filter((f) => f.t < m.start && !f.handOverMouth);
      const during = r.faceTrail.since(m.start).filter((f) => f.fresh && f.ready);
      const smiledIn = before.length > 0 && maxOf(before, (f) => f.x.smileD) >= 0.25;
      const eyesSmile = during.length >= 3 && during.filter((f) => f.x.squintD >= 0.12 || f.x.blinkMinD >= 0.15).length >= 0.6 * during.length;
      const shocked = look.some((f) => f.x.browUpD >= 0.18 && f.x.outerUpD >= 0.05) || look.some((f) => f.x.wideD >= 0.12);
      // a gasp: the hand comes to the mouth quickly (or appears there); a hand
      // brought slowly up to the mouth is thinking, not shock
      if (m.data.quick === undefined) {
        const path = s.trail.since(m.start - 400).filter((p) => p.t <= m.start);
        const travelled = path.length > 1 ? dist2(path[0].center, path[path.length - 1].center) / s.size : 0;
        m.data.quick = m.start - s.firstSeen <= 300 || (path[0].t <= m.start - 300 && travelled >= 1.2);
      }
      if (smiledIn && eyesSmile && !shocked && m.dur >= 500 * r.k('laugh_covered')) {
        r.tryEmit(m, 'laugh_covered', { channel: 'face', track: h.track, evidence: ['hand', 'face'] });
      } else if (shocked && m.data.quick && !smiledIn && m.dur >= 500 * r.k('shocked')) {
        r.tryEmit(m, 'shocked', { channel: 'face', track: h.track, evidence: ['hand', 'face'] });
      }
    }
  }

  // 😘 fingertips to the lips, then the hand moves away, lips puckered (not while
  // talking: signing and mouthing words also bring fingers to the lips)
  const k = s.kiss;
  const tipToLips = Math.min(dist2(s.P(8), face.mouth), dist2(s.P(12), face.mouth)) <= 0.3 * fw;
  const fingersOut = notBent(h, INDEX, Bend.CURLED) && notBent(h, MIDDLE, Bend.CURLED);
  if (talking) k.talked = t;
  if (tipToLips && fingersOut) {
    k.start ??= t;
    k.end = t;
  } else if (k.start) {
    const touch = k.end - k.start;
    const touched = touch >= 100 && touch <= 1500;
    const away = dist2(s.center, face.mouth) >= 1.1 * fw;
    if (!touched || t - k.end > 600) s.kiss = { talked: k.talked };
    else if (away) {
      const quiet = !k.talked || k.talked < k.start - 500;
      const lips = r.faceTrail.since(k.start - 800).filter((f) => f.fresh && !f.occluded && f.ready);
      const kk = r.k('blow_kiss');
      const puckered = lips.length && maxOf(lips, (f) => f.a.pucker) >= 0.55 && maxOf(lips, (f) => f.x.puckerD) >= 0.3 * kk;
      if (quiet && !talking && puckered && s.speed >= 1.5) {
        r.emit('blow_kiss', { channel: 'face', track: h.track, evidence: ['hand', 'face'] });
        s.waveUntil = t + 1200; // the open hand after a kiss is not ✋
      }
      s.kiss = { talked: k.talked };
    }
  }
}

// Held poses (👍 👎 ✌️ ☝️ ✋ 🖖 ✊ 🤘 🤟 🤙 👌 🫰 🤌 🤫). Stricter than a single photo: a
// near-perfect pose, raised to be shown (not resting in the lap), steady, and for
// 👍 👎 a properly closed fist. While the hand is being shown (show and return),
// distinctive poses are accepted with a slightly lower score and a shorter hold.
function heldPose(r, s, t, talking, face, others, pairBusy, raisedHigh) {
  const h = s.info;
  const sh = s.show;
  if (sh.active && talking) sh.talked = true;
  const showing = sh.active && !sh.talked;
  let name = null;
  let relaxed = false;
  if (!h.gate) {
    const top = h.ranking[0];
    const runner = h.ranking.find((x) => x.item.emoji !== top?.item.emoji);
    const margin = top ? top.score - (runner?.score ?? 0) : 0;
    const kp = top ? r.k(top.item.name) : 1;
    const palmOk = !(top?.item.palm && h.facing && h.facing !== 'palm');
    if (h.entry?.name === 'shush') name = 'shush';
    else if (top && top.score >= 10 - 0.8 / kp && margin >= 0.8 && !h.fragile && palmOk) name = top.item.name;
    else if (top && showing && DISTINCTIVE.has(top.item.name) && top.score >= Math.max(8, 10 - 1.2 / kp) && margin >= 0.6 && !h.fragile && palmOk) {
      name = top.item.name;
      relaxed = true;
    }
  }
  if (name && name !== 'shush') {
    const shown = !face || s.center.y <= face.chin.y + 2.0 * face.width;
    const tightFist = !name.startsWith('thumbs') || curledCount(h) >= 3; // a cupped hand isn't 👍
    if (!shown || !tightFist) name = null;
    // an open hand held high is 🙋, not ✋
    if (name === 'open_palm' && (raisedHigh || (face && s.center.y < face.eyeY))) name = null;
  }
  // When a hand shape isn't a gesture: over the face, touching the other hand
  // (clasped, fidgeting), part of another action, just waved, or part of a two-hand action.
  const inFace =
    !!face &&
    name !== 'shush' &&
    covers({ x0: face.box.x0 + 0.15 * face.width, x1: face.box.x1 - 0.15 * face.width, y0: face.box.y0, y1: face.box.y1 }, s.center);
  const g = 0.2 * s.size;
  const handsTouch = others.some((o) => o !== s && o.box.x0 < s.box.x1 + g && s.box.x0 < o.box.x1 + g && o.box.y0 < s.box.y1 + g && s.box.y0 < o.box.y1 + g);
  const busy = s.chin.active || s.salute.active || s.mouth.active || s.palm.active || !!s.kiss.start;
  const atHead = s.atHead && name !== 'shush';
  const suppressed = inFace || atHead || handsTouch || busy || t < s.waveUntil || pairBusy;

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
    if (sh.originY !== null && s.center.y >= sh.originY - 0.4 * s.size && t - sh.start > 300) showEnd(r, s);
  }

  const hold = s.hold;
  if (name && s.speed < 1.5) {
    if (hold.name === name) {
      hold.last = t;
      hold.speedSum += s.speed;
      hold.n += 1;
    } else if (!hold.name || t - hold.last > 150) {
      Object.assign(hold, { name, start: t, last: t, emitted: false, speedSum: s.speed, n: 1, fromHead: false });
    }
  } else if (hold.name && t - hold.last > 150) {
    hold.name = null;
  }
  // a pose that was already there while the hand was at the head (and is just carried
  // away from it) isn't one: it has to be formed again
  if (hold.name && s.atHead) hold.fromHead = true;
  if (!hold.name || hold.emitted || hold.fromHead) return;
  let need = (HOLD_MS[hold.name] ?? HOLD_MS.default) * (talking ? TALKING_HOLD_FACTOR[hold.name] ?? 1 : 1) * r.k(hold.name);
  if (showing && DISTINCTIVE.has(hold.name)) need = Math.min(need, 200 * r.k(hold.name));
  const steady = hold.speedSum / Math.max(1, hold.n) < 1.0;
  // fires only on a frame where the pose is actually being held still
  if (hold.last === t && t - hold.start >= need && steady && !suppressed) {
    const ev = r.emit(hold.name, { channel: 'hand', track: h.track, evidence: relaxed ? ['hand', 'shown'] : ['hand'] });
    if (ev) {
      hold.emitted = true;
      if (hold.name === 'open_palm') s.lastPalm = { id: ev.id, t };
      if (sh.active) sh.emitted.add(hold.name);
    }
  }
}

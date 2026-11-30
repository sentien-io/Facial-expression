// Face expressions: smiles (🙂 😊 😀 😁 😄 😂), 😮 😕 😞 😠 😉 😏 🥱, and whether the
// person is talking. Each takes the recognizer `r` (its state and emit methods)
// and this frame's face `fr` (blendshapes against the person's baseline: x.*D).
// Thresholds scale with r.k(name): above 1 stricter, below 1 looser.
import { REACTIONS } from '../catalog.js';
import { maxOf, minOf } from '../signals.js';

// Talking = the mouth changing shape back and forth: the jaw moving up and down, or
// (many people barely move the jaw) the lips and mouth corners flickering between
// shapes several times a second. A deliberate expression changes the mouth once and
// holds it. A jaw bouncing under a big continuous smile with smiling eyes is laughter.
// Sets r.mouthBusyUntil (talking) and r.laughingUntil.
export function readTalking(r, t) {
  // a hand near the face still leaves the jaw readable; only a covered mouth hides it
  const fr = r.faceTrail.since(t - 800).filter((f) => !f.handOverMouth);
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
  const fr2 = r.faceTrail.since(t - 1200).filter((f) => !f.handOverMouth && f.x);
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
      if (dir > 0) [flips, lastFlipT] = [flips + 1, top.t]; // turned down from a high point
      dir = -1;
      bottom = { v, t: ti };
    } else if (dir <= 0 && v - bottom.v >= 0.15) {
      if (dir < 0) [flips, lastFlipT] = [flips + 1, bottom.t]; // turned up from a low point
      dir = 1;
      top = { v, t: ti };
    }
  }
  // a big smile with smiling eyes (not just a blink) for the last 0.4 s: laughter
  const recent = fr.filter((f) => f.t >= t - 400);
  const laughing =
    recent.length >= 2 && minOf(recent, (f) => f.x.smileA) >= 0.5 && minOf(recent, (f) => Math.max(f.x.squintD, f.x.blinkMinD)) >= 0.12;
  if (laughing) {
    r.mouthBusyUntil = Math.min(r.mouthBusyUntil, t);
    if (range >= 0.08 && peaks >= 2) r.laughingUntil = t + 800;
  } else {
    // talking until shortly after the mouth's last movement
    if (range >= 0.08 && peaks >= 2) r.mouthBusyUntil = Math.max(r.mouthBusyUntil, lastPeakT + 900);
    if (flips >= 2) r.mouthBusyUntil = Math.max(r.mouthBusyUntil, lastFlipT + 900);
  }
}

// What the jaw is doing lately. Laughing bounces it; a yawn opens it slowly and holds
// it wide and steady; an expression still forming is "rising".
function jawShape(r, t) {
  const fr = r.faceTrail.since(t - 1000).filter((f) => f.fresh && !f.handOverMouth);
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

// the smile's category from what was sustained (ms of each feature)
function smileCategory(r, st) {
  const held = (ms, name) => (ms ?? 0) >= 250 * r.k(name);
  if ((st.hardLaughMs ?? 0) >= 800 * r.k('laugh')) return 'laugh';
  if (held(st.jawMs, 'laugh_open')) return 'laugh_open';
  if (held(st.teethMs, 'grin')) return held(st.eyesMs, 'beaming') ? 'beaming' : 'grin';
  const closed = (st.lipsPeak ?? 0) < 0.15 && (st.jawPeak ?? 0) < 0.12;
  if (closed && held(st.bigMs, 'smile_eyes') && held(st.eyesMs, 'smile_eyes')) return 'smile_eyes';
  return 'smile';
}

export function faceExpressions(r, fr, t, talking) {
  const { x, a } = fr;
  const S = r.seg;
  const k = (name) => r.k(name);
  const jaw = jawShape(r, t);
  // With the mouth open, the eyes tell these apart: yawn = eyes relatively closed;
  // laughter = eyes open (smiling, not shut); surprise = eyes wider than usual.
  const eyes = {
    closing: Math.min(a.blinkL, a.blinkR) >= 0.35 || x.blinkMinD >= 0.2,
    open: Math.max(a.blinkL, a.blinkR) < 0.5,
    wide: x.wideD >= 0.08,
  };
  // a mouth opening into a yawn passes through "lips apart + stretched corners": no
  // smile category is decided while that's happening
  const yawnish = jaw.rising || jaw.wideSteady || S.yawn.active || (a.jaw >= 0.3 && eyes.closing && !jaw.bouncing);

  // 🙂 😊 😀 😁 😄 😂 smiles. Only the part of the smile while NOT talking counts:
  // people smile as they speak, which is part of talking, not a reaction. The
  // category is decided from what's sustained, and one smile event can be upgraded
  // as it grows.
  const ks = k('smile');
  const smileOn = x.smileD >= 0.1 * ks && x.smileA >= 0.25 * ks && Math.abs(x.asym) <= 0.25;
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
      // Open-mouth laughter grows out of a smile: the corners pull wide first, then
      // the jaw drops and bounces, and the eyes stay open. A steady wide mouth isn't
      // laughing, and neither is a jaw dropping before any smile (a yawn or surprise).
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
    const decidable = !yawnish && (jaw.settled || jaw.bouncing);
    if ((st.peakD ?? 0) >= 0.15 * ks && (st.quietMs ?? 0) >= 400 * ks && decidable) {
      const cat = smileCategory(r, st);
      const rank = REACTIONS[cat].rank;
      if (!s.emitted) {
        const ev = r.tryEmit(s, cat, { channel: 'face', evidence: ['face'] });
        if (ev) Object.assign(s, { id: ev.id, rank, upgradedAt: t });
        else if (s.blockedBy === 'history') s.rank = rank;
      } else if (s.emitted === 'blocked' && s.blockedBy === 'history' && rank > (s.rank ?? 99)) {
        // the first category was shown in the last minute: a bigger one still can be
        const ev = r.emit(cat, { channel: 'face', evidence: ['face'] });
        if (ev) Object.assign(s, { emitted: cat, id: ev.id, rank, upgradedAt: t });
      } else if (s.id && rank > (s.rank ?? 99) && t - s.upgradedAt >= 300) {
        if (r.emit(cat, { channel: 'face', upgradeOf: s.id, evidence: ['face'] })) Object.assign(s, { emitted: cat, rank, upgradedAt: t });
      }
    }
  }

  // 😏 smirk: one corner up, the other not
  const big = Math.max(fr.d.smileL, fr.d.smileR);
  const small = Math.min(fr.d.smileL, fr.d.smileR);
  const smirkOn = big >= 0.2 * k('smirk') && small <= 0.06 && Math.abs(x.asym) >= 0.18 && x.yawAbs <= 12 && !talking;
  if (S.smirk.step(t, smirkOn, smirkOn) && !S.smirk.emitted && S.smirk.dur >= 600 * k('smirk')) {
    r.tryEmit(S.smirk, 'smirk', { channel: 'face', evidence: ['face'] });
  }

  // 😮 surprise: brows shoot up (inner and outer) with the eyes widening, or a large
  // brow raise on its own (with the mouth closed); not while talking. Sadness lifts
  // only the inner brows.
  const ku = k('surprise');
  const calm = x.smileD < 0.12 && x.blinkMinD < 0.12 && !eyes.closing && x.browDownD < 0.1 && x.frownD < 0.1;
  const withFace = x.browUpD >= 0.2 * ku && eyes.wide;
  const browsOnly = x.innerUpD >= 0.25 * ku && x.outerUpD >= 0.2 * ku && x.jawD < 0.2;
  // talking lately (brows rise for emphasis): flagged, or the jaw going up and down
  // (quiet speech can be missed; a jaw dropping once in surprise isn't speech)
  const lately = r.faceTrail.since(t - 1500).filter((f) => f.fresh);
  const jawSeen = lately.map((f) => f.a.jaw);
  let jawPeaks = 0;
  for (let i = 1; i < jawSeen.length - 1; i++) {
    if (jawSeen[i] > jawSeen[i - 1] && jawSeen[i] >= jawSeen[i + 1] && jawSeen[i] - Math.min(...jawSeen) >= 0.02) jawPeaks += 1;
  }
  const jawMoved = jawSeen.length > 3 && Math.max(...jawSeen) - Math.min(...jawSeen) > 0.04 && jawPeaks >= 2;
  const recentTalk = lately.some((f) => f.talking) || jawMoved;
  const before = r.faceTrail.since(t - 700).filter((f) => f.t <= t - 150 && f.usable);
  const rapid = before.length > 0 && minOf(before, (f) => f.x.browUpD) < 0.1;
  if (calm && (withFace || browsOnly) && rapid) r.surprisedLookUntil = t + 600;
  if (S.surprise.step(t, calm && (withFace || browsOnly) && rapid && !recentTalk, x.browUpD >= 0.12)) {
    const s = S.surprise;
    s.data.talkN = (s.data.talkN ?? 0) + (talking ? 1 : 0);
    s.data.full = s.data.full || withFace;
    if (!s.emitted && s.dur >= (s.data.full ? 250 : 350) * ku && s.data.talkN / Math.max(1, s.n) < 0.3) {
      r.tryEmit(s, 'surprise', { channel: 'face', evidence: ['face'] });
    }
  }

  // Negative expressions: kept apart by dead zones and only when clearly held.
  // 😠 angry: brows pulled hard down + tension (squint, sneer, pressed lips, frown)
  // 😕 confused: brows down without tension
  // 😞 sad: inner brows raised (outer not), with a frown, pout or pressed lips
  const level = Math.abs(x.pitchD) < 8 && x.lookDownD < 0.2; // looking down also lowers the brows
  // ... and so does nodding: these need the head held still for the whole expression
  const headNow = r.faceTrail.since(t - 600).filter((f) => f.fresh && f.pose);
  const range = (fn) => (headNow.length ? maxOf(headNow, fn) - minOf(headNow, fn) : 0);
  const headStill = range((f) => f.pose.pitch) <= 5 && range((f) => f.pose.yaw) <= 7 && t >= r.headMovedUntil;
  const moving = (seg) => {
    if (seg.active && !headStill) seg.data.moved = true;
    return !!seg.data?.moved;
  };
  const tension = Math.max(x.squintD, x.sneerD, x.pressD, x.frownD * 1.5);
  const ka = k('angry');
  const angryCue = x.browDownD >= 0.3 * ka && x.innerUpD <= 0.05 && tension >= 0.15 * ka && x.smileD <= 0.03 && level;
  if (S.angry.step(t, angryCue && !talking, x.browDownD >= 0.22 && tension >= 0.1 && x.smileD <= 0.05)) {
    const s = S.angry;
    if (talking) s.data.talked = true;
    if (!moving(s) && !s.emitted && !s.data.talked && s.dur >= 1000 * ka) r.tryEmit(s, 'angry', { channel: 'face', evidence: ['face'] });
  }

  const kc = k('confused');
  const confusedCue =
    x.browDownD >= 0.15 * kc && tension < 0.1 && x.innerUpD < 0.12 && x.smileD < 0.08 && x.jawD < 0.25 && x.browUpD < 0.1 && level;
  if (S.confused.step(t, confusedCue && !talking, x.browDownD >= 0.1 && tension < 0.12)) {
    const s = S.confused;
    if (talking) s.data.talked = true;
    if (!moving(s) && !s.emitted && !s.data.talked && s.dur >= 900 * kc) r.tryEmit(s, 'confused', { channel: 'face', evidence: ['face'] });
  }

  const kd = k('sad');
  const pout = Math.max(x.frownD, x.shrugD * 0.6, x.pressD * 0.8);
  const sadCue = x.innerUpD >= 0.18 * kd && x.outerUpD <= 0.08 && pout >= 0.1 * kd && x.smileD <= 0.03 && x.jawD < 0.15 && x.wideD < 0.1;
  if (S.sad.step(t, sadCue && !talking, x.innerUpD >= 0.12 && x.outerUpD <= 0.1 && x.smileD <= 0.05)) {
    const s = S.sad;
    if (talking) s.data.talked = true;
    if (!moving(s) && !s.emitted && !s.data.talked && s.dur >= 1200 * kd) r.tryEmit(s, 'sad', { channel: 'face', evidence: ['face'] });
  }

  // 😉 wink: one eye closed for a moment, the other open (blinks close both)
  const leftWink = a.blinkL >= 0.5 && fr.d.blinkL >= 0.3 && a.blinkR <= 0.35 && a.blinkL - a.blinkR >= 0.35;
  const rightWink = a.blinkR >= 0.5 && fr.d.blinkR >= 0.3 && a.blinkL <= 0.35 && a.blinkR - a.blinkL >= 0.35;
  const side = x.yawAbs <= 15 ? (leftWink ? 'L' : rightWink ? 'R' : null) : null;
  if (S.wink.active && S.wink.data.side && side && side !== S.wink.data.side) S.wink.active = false;
  if (S.wink.step(t, !!side, !!side)) {
    S.wink.data.side ??= side;
    if (!S.wink.emitted && S.wink.dur >= 200 * k('wink')) r.tryEmit(S.wink, 'wink', { channel: 'face', evidence: ['face'] });
  }

  // 🥱 yawn: the mouth opens slowly, tall rather than wide, and holds steady (no
  // bouncing), the eyes relatively closed for most of it (never wide), no speech or
  // laughter, and no smile just before (a smile that opens up is laughter).
  const yawnCue = a.jaw >= 0.4 && x.jawD >= 0.3 && !jaw.bouncing && x.smileD < 0.3 && t >= r.surprisedLookUntil;
  if (S.yawn.step(t, yawnCue, a.jaw >= 0.3 && !jaw.bouncing)) {
    const s = S.yawn;
    if (s.data.slow === undefined) {
      // how long the mouth took to open: from the last closed-ish frame to now
      const closed = r.faceTrail.since(t - 2000).filter((f) => f.fresh && f.t < t && f.a.jaw < 0.15);
      const from = closed.length ? closed[closed.length - 1].t : t - 2000;
      s.data.slow = t - from >= 250;
      const prior = r.faceTrail.since(t - 1500).filter((f) => f.fresh && f.ready && f.t < from);
      s.data.smiledBefore = prior.length > 0 && maxOf(prior, (f) => f.x.smileD) >= 0.15;
    }
    s.data.frames = (s.data.frames ?? 0) + 1;
    s.data.closing = (s.data.closing ?? 0) + (eyes.closing || x.squintD >= 0.15 ? 1 : 0);
    s.data.wide = (s.data.wide ?? 0) + (eyes.wide ? 1 : 0);
    s.data.wideMouth = (s.data.wideMouth ?? 0) + (x.smileD >= 0.25 ? 1 : 0);
    if (t < r.laughingUntil) s.data.laughed = true;
    if (S.smile.active && !S.smile.emitted) S.smile.emitted = 'blocked'; // this mouth is a yawn, not a smile
    const eyesShut = s.data.closing >= 0.5 * s.data.frames && s.data.wide <= 0.1 * s.data.frames;
    const tall = s.data.wideMouth <= 0.3 * s.data.frames;
    if (!s.emitted && s.dur >= 1000 * k('yawn') && eyesShut && tall && s.data.slow && !s.data.laughed && !s.data.smiledBefore) {
      r.tryEmit(s, 'yawn', { channel: 'face', evidence: ['face'] });
    }
  }
}

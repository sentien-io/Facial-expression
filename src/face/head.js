// ✅ nod and ❌ head shake, from the head's pitch and yaw over time.
import { maxOf, minOf } from '../signals.js';

export function headGestures(r, fr, t, talking) {
  r.pitchOsc.push(t, fr.pose.pitch);
  r.yawOsc.push(t, fr.pose.yaw);
  if (t < r.laughingUntil + 500) return; // laughing bounces the head
  const span = (sw) => r.faceTrail.since(sw.start?.t ?? t).filter((f) => f.fresh);

  const check = (osc, other, name, isNod) => {
    const k = r.k(name);
    // nods and shakes are quick and even (each half ~0.2-0.4 s); slow drift isn't
    const opts = { minDur: 80, maxDur: 500, withinMs: 2500, consistency: 0.6 };
    let sw = osc.swings({ minAmp: 3 * k, ...opts });
    if (sw.count === 0) {
      r.headLock.quietSince[name] ??= t;
      if (t - r.headLock.quietSince[name] > 800) r.headLock[name] = false;
      return;
    }
    r.headLock.quietSince[name] = null;
    r.headMovedUntil = Math.max(r.headMovedUntil, t + 700); // swinging: no brow expressions now
    if (r.headLock[name]) return;
    let frames = span(sw);
    // Talking during the movement, or just before it (the head keeps moving as a
    // sentence ends; signing moves the head between signs): heads bob while speaking,
    // so it's judged again with a bigger movement.
    const spoke = talking || r.faceTrail.since((sw.start?.t ?? t) - 700).some((f) => f.fresh && f.talking);
    if (spoke) {
      sw = osc.swings({ minAmp: 7 * k, ...opts });
      frames = span(sw);
    }
    if (sw.count === 0 || frames.length < 3) return;
    if (frames.some((f) => f.handNear)) return; // a hand at the face: head pose unreliable
    const otherRange = maxOf(frames, (f) => f.pose[other]) - minOf(frames, (f) => f.pose[other]);
    if (otherRange > 0.6 * sw.amp + 1) return;
    if (isNod && maxOf(frames, (f) => f.x.lookDownD) >= 0.25) return; // the eyes followed the head: a glance down
    const pts = sw.points.slice(-sw.count - 1);
    const longest = Math.max(...sw.durs);
    // A single quick nod counts when listening: down first (pitch grows downwards),
    // back up within a second, and clean (the head doesn't also turn sideways, as it
    // does when the body moves). A chin lift and back isn't "yes".
    const returned = Math.abs(pts[pts.length - 1].v - pts[0].v) <= 0.5 * sw.amp;
    const quick = pts[pts.length - 1].t - pts[0].t <= 1000;
    const clean = otherRange <= 0.4 * sw.amp + 1;
    const downFirst = pts.length > 1 && pts[1].v > pts[0].v;
    const singleNod = isNod && !spoke && sw.count >= 2 && sw.amp >= 4.5 * k && longest <= 500 && returned && quick && clean && downFirst;
    // a small shake needs two full back-and-forths: small sideways wobbles are common
    const need = spoke ? 4 : !isNod && sw.amp < 5 * k ? 4 : 3;
    if ((sw.count >= need || singleNod) && r.emit(name, { channel: 'head', evidence: ['head'] })) r.headLock[name] = true;
  };
  check(r.pitchOsc, 'yaw', 'nod', true);
  check(r.yawOsc, 'pitch', 'head_shake', false);
}

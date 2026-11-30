// Offline evaluation: run recorded videos through the full reaction engine
// deterministically, one seeked frame at a time.
//   await runEval([{ name, url, start: 0, duration: 60, fps: 15, expect: [] }])
// (size: [w, h] to scale frames down first; crop: [x, y, w, h] in video pixels to
// analyse one part of the frame, e.g. one person of a group)
// expect: [] means "nothing should be emitted"; a list of reaction names means
// those should be emitted (in any order) and nothing else.
import { createReactionEngine } from '../src/index.js';

const video = document.getElementById('v');
const rows = document.getElementById('rows');
let enginePromise = null;
const scaled = document.createElement('canvas');

async function getEngine() {
  // people in recordings look at an interviewer or their camera, not at this screen
  enginePromise ??= createReactionEngine({ gaze: { mode: 'facing' }, fps: 1000 }); // the clip's own fps decides
  return enginePromise;
}

const seek = (t) =>
  new Promise((resolve) => {
    video.addEventListener('seeked', resolve, { once: true });
    video.currentTime = t;
  });

// size: [w, h] scales each frame down first, like a low-resolution webcam
export async function runClip({ name, url, start = 0, duration = 30, fps = 15, size = null, crop = null, expect = null }) {
  const engine = await getEngine();
  engine.reset();
  const buf = await (await fetch(url)).arrayBuffer();
  const blobUrl = URL.createObjectURL(new Blob([buf]));
  video.src = blobUrl;
  await new Promise((r) => video.addEventListener('loadeddata', r, { once: true }));
  const end = Math.min(start + duration, video.duration - 0.05);

  const base = performance.now() + 1e6; // timeline of this clip, in ms
  const events = [];
  const stats = { frames: 0, face: 0, usable: 0, talking: 0, hands: 0, attending: 0, ms: 0 };
  for (let vt = start; vt < end; vt += 1 / fps) {
    await seek(vt);
    const t = base + (vt - start) * 1000;
    let source = video;
    if (size || crop) {
      const [cx, cy, cw, ch] = crop ?? [0, 0, video.videoWidth, video.videoHeight];
      const [w, h] = size ?? [cw, ch];
      scaled.width = w;
      scaled.height = h;
      scaled.getContext('2d').drawImage(video, cx, cy, cw, ch, 0, 0, w, h);
      source = scaled;
    }
    const res = await engine.processFrame(source, t);
    stats.frames += 1;
    stats.face += res.state.face ? 1 : 0;
    stats.usable += res.state.faceUsable ? 1 : 0;
    stats.talking += res.state.talking ? 1 : 0;
    stats.hands += res.state.hands > 0 ? 1 : 0;
    stats.attending += res.state.attending ? 1 : 0;
    stats.ms += res.frame.ms;
    for (const e of res.events) {
      events.push({ at: +(vt).toFixed(1), name: e.name, emoji: e.emoji, evidence: e.evidence.join('+'), upgraded: e.upgraded });
    }
  }
  URL.revokeObjectURL(blobUrl);
  const pct = (k) => Math.round((100 * stats[k]) / Math.max(1, stats.frames));
  const result = {
    name,
    seconds: +(end - start).toFixed(1),
    events,
    coverage: { face: pct('face'), faceUsable: pct('usable'), talking: pct('talking'), hands: pct('hands'), attending: pct('attending'), msPerFrame: +(stats.ms / stats.frames).toFixed(1) },
    expect,
  };
  if (expect) {
    const got = events.map((e) => e.name);
    result.pass = expect.length === 0 ? got.length === 0 : got.every((g) => expect.includes(g)) && expect.every((x) => got.includes(x));
  }
  render(result);
  return result;
}

function render(r) {
  const tr = document.createElement('tr');
  const cls = r.pass === undefined ? '' : r.pass ? 'ok' : 'bad';
  tr.innerHTML = `<td>${r.name}<br><small>${r.seconds}s</small></td><td>${r.expect ? r.expect.join(', ') || 'nothing' : '—'}</td>
    <td class="${cls}">${r.events.map((e) => `${e.emoji} ${e.name} @${e.at}s (${e.evidence})`).join('<br>') || 'nothing'}</td>
    <td>face ${r.coverage.face}% (usable ${r.coverage.faceUsable}%), talking ${r.coverage.talking}%, hands ${r.coverage.hands}%, looking ${r.coverage.attending}%, ${r.coverage.msPerFrame} ms/frame</td>`;
  rows.append(tr);
}

export async function runEval(clips) {
  const out = [];
  for (const c of clips) out.push(await runClip(c));
  return out;
}

window.runEval = runEval;
window.runClip = runClip;

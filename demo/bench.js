import {
  createEmojiEngine,
  defaultHandCatalog,
  fingerpose,
  facepose,
} from '../emoji/index.js';

const { Finger, FingerCurl, FingerDirection, GestureDescription } = fingerpose;

const STORAGE = { custom: 'emojiBench.customGestures', baseline: 'emojiBench.faceBaseline', off: 'emojiBench.disabled' };

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

// a few face contours (MediaPipe face mesh indices) for the overlay
const FACE_LOOPS = [
  [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185], // lips
  [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246], // eye
  [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466], // eye
];
const FACE_LINES = [
  [70, 63, 105, 66, 107], // brow
  [300, 293, 334, 296, 336], // brow
];

const DIRECTION_ROTATION = {
  [FingerDirection.VerticalUp]: 0,
  [FingerDirection.DiagonalUpRight]: 45,
  [FingerDirection.HorizontalRight]: 90,
  [FingerDirection.DiagonalDownRight]: 135,
  [FingerDirection.VerticalDown]: 180,
  [FingerDirection.DiagonalDownLeft]: 225,
  [FingerDirection.HorizontalLeft]: 270,
  [FingerDirection.DiagonalUpLeft]: 315,
};

const FACE_BARS = [
  ['smile', 'Smile'],
  ['jawOpen', 'Mouth open'],
  ['pucker', 'Lips puckered'],
  ['blinkMax', 'Eye closed'],
  ['blinkMin', 'Both eyes closed'],
  ['browInnerUp', 'Brows raised'],
  ['browDown', 'Brows lowered'],
  ['frown', 'Frown'],
];
const FEATURE_LABEL = {
  ...Object.fromEntries(FACE_BARS),
  smileMax: 'Smile (either side)',
  blinkDiff: 'Eye difference',
  lowerLipDown: 'Lower lip pulled down',
  yawAbs: 'Head turn',
  pitchAbs: 'Head nod',
};

const SHUSH_ITEM = { name: 'shush', emoji: '🤫', kind: 'combo' };

// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const els = Object.fromEntries(
  [
    'status', 'stage', 'video', 'still', 'overlay', 'empty', 'countdown', 'readout', 'pending',
    'startCam', 'stopCam', 'fileInput', 'fileInput2', 'perf', 'faceState', 'faceNote', 'faceBars',
    'exprList', 'calibrate', 'clearCal', 'handState', 'hands', 'useHands', 'useFace', 'useCombos',
    'mirror', 'minScore', 'minScoreOut', 'emojiToggles', 'recForm', 'recEmoji', 'recName', 'recBtn',
    'recDirections', 'customList', 'exportBox', 'exportText', 'copyExport',
  ].map((id) => [id, $(id)]),
);

const state = {
  engine: null,
  source: 'none', // none | camera | image
  stream: null,
  frame: null,
  colors: {},
  readoutKey: '',
  panelAt: 0,
  fps: 0,
  ms: 0,
  lastFrameAt: 0,
  custom: [],
  capture: null, // { kind: 'record' | 'calibrate', samples: [] }
};

const pretty = (name) => name.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function store(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: settings last for this visit only */
  }
}
function load(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function setStatus(text, isError = false) {
  els.status.textContent = text;
  els.status.classList.toggle('error', isError);
}

function readColors() {
  const cs = getComputedStyle(document.documentElement);
  state.colors = {
    hand0: cs.getPropertyValue('--cobalt').trim(),
    hand1: cs.getPropertyValue('--hand2').trim(),
    face: cs.getPropertyValue('--face').trim(),
    warn: cs.getPropertyValue('--warn').trim(),
  };
}

const rec = () => state.engine?.recognizer;

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------
async function init() {
  readColors();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);
  try {
    state.engine = await createEmojiEngine();
  } catch (err) {
    console.error(err);
    setStatus(`Could not load hand and face tracking: ${err.message}. Check your internet connection and reload.`, true);
    return;
  }
  const r = rec();

  for (const c of load(STORAGE.custom) ?? []) {
    try {
      state.custom.push({ name: c.name, emoji: c.emoji, gesture: GestureDescription.fromJSON(c.gesture), holdMs: 250, custom: true });
    } catch {
      /* skip a corrupt entry */
    }
  }
  r.handCatalog.push(...state.custom);
  for (const n of load(STORAGE.off) ?? []) r.disabled.add(n);
  const baseline = load(STORAGE.baseline);
  if (baseline) r.baseline = baseline;

  syncSettings();
  renderToggles();
  renderCustomList();
  els.clearCal.hidden = !r.baseline;
  els.startCam.disabled = false;
  const d = state.engine.delegate;
  setStatus(`Ready (${d.hands === 'GPU' && d.face === 'GPU' ? 'GPU' : 'CPU'}). Start the camera or open an image.`);
}

function syncSettings() {
  const r = rec();
  if (!r) return;
  r.setOptions({
    mirror: els.mirror.checked,
    hands: { enabled: els.useHands.checked, minScore: Number(els.minScore.value) },
    face: { enabled: els.useFace.checked },
    combos: { enabled: els.useCombos.checked },
  });
  els.stage.classList.toggle('mirrored', els.mirror.checked);
  els.minScoreOut.textContent = Number(els.minScore.value).toFixed(1);
  reevaluate();
}

// re-run a still image after a settings change (video re-evaluates every frame)
async function reevaluate() {
  if (state.source === 'image' && state.engine) {
    const frame = await state.engine.detectImage(els.still);
    handleFrame(frame, true);
  }
}

// ---------------------------------------------------------------------------
// sources
// ---------------------------------------------------------------------------
async function startCamera() {
  if (!state.engine) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('This browser does not allow camera access here. Open the page on http://localhost.', true);
    return;
  }
  els.startCam.disabled = true;
  setStatus('Waiting for camera permission…');
  try {
    // 640x480 is plenty: both trackers downscale internally, and smaller frames upload faster
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false,
    });
  } catch (err) {
    els.startCam.disabled = false;
    setStatus(`Camera not available (${err.name}). Allow camera access in the browser, or open an image instead.`, true);
    return;
  }
  els.video.srcObject = state.stream;
  await els.video.play();
  els.still.hidden = true;
  els.video.hidden = false;
  els.empty.hidden = true;
  els.stopCam.hidden = false;
  state.source = 'camera';
  state.lastFrameAt = 0;
  setStatus('Camera running.');
  scheduleFrame();
}

function stopCamera(message = 'Camera stopped.') {
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
  els.video.srcObject = null;
  els.stopCam.hidden = true;
  els.startCam.disabled = !state.engine;
  if (state.source === 'camera') {
    state.source = 'none';
    els.empty.hidden = false;
    state.frame = null;
    clearOverlay();
    renderAll(null, true);
    els.perf.textContent = '';
    if (message) setStatus(message);
  }
}

const hasRVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
function scheduleFrame() {
  if (state.source !== 'camera') return;
  // run exactly once per decoded camera frame, never on duplicate frames
  if (hasRVFC) els.video.requestVideoFrameCallback(onVideoFrame);
  else requestAnimationFrame(onVideoFrame);
}

let lastVideoTime = -1;
async function onVideoFrame() {
  if (state.source !== 'camera') return;
  const v = els.video;
  if (v.readyState >= 2 && v.currentTime !== lastVideoTime) {
    lastVideoTime = v.currentTime;
    const frame = await state.engine.detectVideo(v);
    handleFrame(frame);
    const now = performance.now();
    if (state.lastFrameAt) {
      const inst = 1000 / (now - state.lastFrameAt);
      state.fps = state.fps ? state.fps * 0.9 + inst * 0.1 : inst;
    }
    state.ms = state.ms ? state.ms * 0.9 + frame.ms * 0.1 : frame.ms;
    state.lastFrameAt = now;
  }
  scheduleFrame();
}

async function openImage(file) {
  if (!file || !file.type.startsWith('image/')) {
    setStatus('That file is not an image. Choose a JPG, PNG or WebP.', true);
    return;
  }
  if (!state.engine) {
    setStatus('Tracking is still loading. Try again in a moment.', true);
    return;
  }
  if (state.source === 'camera') stopCamera(null);
  els.still.src = URL.createObjectURL(file);
  await els.still.decode();
  els.video.hidden = true;
  els.still.hidden = false;
  els.empty.hidden = true;
  state.source = 'image';
  const frame = await state.engine.detectImage(els.still);
  handleFrame(frame, true);
  const o = frame.output;
  const found = [o.face.present ? 'a face' : null, o.hands.length ? `${o.hands.length} hand${o.hands.length > 1 ? 's' : ''}` : null].filter(Boolean);
  setStatus(found.length ? `Found ${found.join(' and ')} in ${file.name}.` : `No face or hand found in ${file.name}.`);
  els.perf.textContent = `${frame.ms.toFixed(0)} ms for this image`;
}

// ---------------------------------------------------------------------------
// per frame
// ---------------------------------------------------------------------------
function handleFrame(frame, force = false) {
  state.frame = frame;
  if (state.capture) collectSample(frame.output);
  drawOverlay(frame);
  renderReadout(frame.output);

  const now = performance.now();
  if (force || now - state.panelAt > 100) {
    state.panelAt = now;
    renderAll(frame.output, false);
    if (state.source === 'camera') {
      els.perf.textContent = `${state.fps.toFixed(0)} fps, ${state.ms.toFixed(1)} ms per frame`;
    }
  }
}

function collectSample(out) {
  const c = state.capture;
  if (!c.sampling) return;
  if (c.kind === 'record' && out.hands[0]) c.samples.push(out.hands[0].est);
  if (c.kind === 'calibrate' && out.face.present && !out.face.poseGate) c.samples.push(out.face.raw);
}

// ---------------------------------------------------------------------------
// overlay
// ---------------------------------------------------------------------------
function clearOverlay() {
  const c = els.overlay;
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
}

function drawOverlay(frame) {
  const c = els.overlay;
  if (c.width !== frame.width || c.height !== frame.height) {
    c.width = frame.width;
    c.height = frame.height;
  }
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  const W = c.width;
  const H = c.height;
  const s = Math.max(W, H) / 640;
  const out = frame.output;

  // face
  if (out.face.present) {
    const fl = out.face.landmarks;
    ctx.strokeStyle = out.face.gate ? state.colors.warn : state.colors.face;
    ctx.lineWidth = 1.6 * s;
    ctx.lineJoin = 'round';
    const path = (idx, close) => {
      ctx.beginPath();
      idx.forEach((k, i) => (i ? ctx.lineTo(fl[k].x * W, fl[k].y * H) : ctx.moveTo(fl[k].x * W, fl[k].y * H)));
      if (close) ctx.closePath();
      ctx.stroke();
    };
    FACE_LOOPS.forEach((l) => path(l, true));
    FACE_LINES.forEach((l) => path(l, false));
    const b = out.face.bbox;
    ctx.setLineDash(out.face.gate ? [6 * s, 5 * s] : []);
    ctx.strokeRect(b.x0, b.y0, b.w, b.h);
    ctx.setLineDash([]);
  }

  // hands
  for (const h of out.hands) {
    const pts = h.img;
    const color = h.index === 0 ? state.colors.hand0 : state.colors.hand1;
    for (const [width, stroke] of [[5 * s, 'rgba(255,255,255,0.85)'], [2.5 * s, color]]) {
      ctx.lineWidth = width;
      ctx.strokeStyle = stroke;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(pts[a].x * W, pts[a].y * H);
        ctx.lineTo(pts[b].x * W, pts[b].y * H);
      }
      ctx.stroke();
    }
    for (const j of [4, 8, 12, 16, 20]) {
      ctx.beginPath();
      ctx.arc(pts[j].x * W, pts[j].y * H, 4.5 * s, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
}

// ---------------------------------------------------------------------------
// rendering
// ---------------------------------------------------------------------------
function trackLabel(track) {
  if (track === 'face') return 'Face';
  const side = track.replace('hand:', '').replace('#2', '');
  return /^\d+$/.test(side) ? `Hand ${Number(side) + 1}` : `${side} hand`;
}

function trackTint(e, out) {
  if (e.source === 'face') return 'var(--face)';
  const h = out.hands.find((x) => x.track === e.track);
  return h?.index === 1 ? 'var(--hand2)' : 'var(--cobalt)';
}

function renderReadout(out) {
  const key = out.emojis.map((e) => `${e.track}:${e.name}`).join('|');
  if (key !== state.readoutKey) {
    state.readoutKey = key;
    els.readout.innerHTML = out.emojis.length
      ? out.emojis
          .map(
            (e) => `<div class="reading" style="--tint:${trackTint(e, out)}">
              <div class="reading-emoji" role="img" aria-label="${esc(pretty(e.name))}">${e.emoji}</div>
              <div class="reading-meta"><b>${trackLabel(e.track)}</b>, ${esc(pretty(e.name).toLowerCase())}${
                e.source === 'combo' ? ' (hand and face)' : ''
              }</div>
            </div>`,
          )
          .join('')
      : `<p class="readout-idle">${state.source === 'none' ? 'No emoji' : 'No emoji right now'}</p>`;
  }

  const pend = [];
  if (out.face.pending) pend.push(out.face.pending);
  for (const h of out.hands) if (h.pending) pend.push(h.pending);
  els.pending.textContent = pend.length
    ? `Hold still: ${pend.map((p) => `${p.item.emoji} ${Math.round(p.progress * 100)}%`).join(', ')}`
    : '';
}

function renderAll(out, reset) {
  if (reset || !out) {
    els.readout.innerHTML = '<p class="readout-idle">No emoji</p>';
    state.readoutKey = '';
    els.pending.textContent = '';
  }
  renderFace(out);
  renderHands(out);
}

function chip(el, text, kind = '') {
  el.textContent = text;
  el.className = `chip ${kind}`.trim();
}

function describeRule(rule) {
  const label = FEATURE_LABEL[rule.feature] ?? rule.feature;
  const deg = rule.feature.endsWith('Abs');
  const fmt = (v) => (deg ? `${v}°` : v.toFixed(2));
  if (rule.min > -Infinity && rule.max < Infinity) return `${label} ${fmt(rule.min)} to ${fmt(rule.max)}`;
  return rule.min > -Infinity ? `${label} at least ${fmt(rule.min)}` : `${label} at most ${fmt(rule.max)}`;
}

function renderFace(out) {
  const f = out?.face;
  if (!f?.present) {
    chip(els.faceState, rec()?.options.face.enabled === false ? 'Switched off' : 'No face');
    els.faceNote.hidden = false;
    els.faceBars.innerHTML = '';
    els.exprList.innerHTML = '';
    return;
  }
  els.faceNote.hidden = true;
  if (f.active) chip(els.faceState, `Showing ${f.active.emoji}`, 'ok');
  else if (f.gate) chip(els.faceState, f.gate, 'warn');
  else if (f.classification.ambiguous) chip(els.faceState, 'Ambiguous, showing nothing', 'warn');
  else chip(els.faceState, f.pose ? `Head ${f.pose.yaw.toFixed(0)}° turn, ${f.pose.pitch.toFixed(0)}° nod` : 'Tracking', '');

  els.faceBars.innerHTML = FACE_BARS.map(([k, label]) => {
    const v = f.features[k] ?? 0;
    return `<div class="bar-row"><span>${label}</span><span class="bar"><span class="fill" style="width:${(v * 100).toFixed(0)}%"></span></span><span class="num">${v.toFixed(2)}</span></div>`;
  }).join('');

  const disabled = rec().disabled;
  els.exprList.innerHTML = f.classification.results
    .map((r) => {
      const e = r.expression;
      let why;
      let cls = '';
      if (f.active?.name === e.name) {
        why = 'Showing';
        cls = 'active';
      } else if (disabled.has(e.name)) {
        why = 'Switched off';
      } else if (f.pending?.item.name === e.name) {
        why = `Holding ${Math.round(f.pending.progress * 100)}%`;
        cls = 'match';
      } else if (r.ok) {
        why = f.gate ? `Matches, but ${f.gate.toLowerCase()}` : f.classification.ambiguous ? 'Matches, but so does another' : 'Matches';
        cls = 'match';
      } else if (r.failed.includes('calibration')) {
        why = 'Needs a neutral-face calibration first';
      } else {
        const rules = e.rules.filter((x) => r.failed.includes(x.feature)).slice(0, 2);
        why = `Needs ${rules.map(describeRule).join(', ').toLowerCase()}`;
      }
      return `<li class="${cls}"><span class="e">${e.emoji}</span><span>${esc(pretty(e.name))}</span><span class="why">${esc(why)}</span></li>`;
    })
    .join('');
}

function curlGlyph(curl) {
  const bend = [0, 38, 78][curl] ?? 0;
  let x = 6;
  let y = 21;
  let a = 0;
  const pts = [[x, y]];
  for (const len of [8, 6, 5]) {
    const r = (a * Math.PI) / 180;
    x += Math.sin(r) * len;
    y -= Math.cos(r) * len;
    pts.push([x, y]);
    a += bend;
  }
  return `<svg width="20" height="20" viewBox="0 0 22 22" aria-hidden="true"><polyline points="${pts
    .map((p) => p.map((n) => n.toFixed(1)).join(','))
    .join(' ')}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function directionGlyph(dir) {
  return `<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true" style="transform:rotate(${DIRECTION_ROTATION[dir] ?? 0}deg)"><path d="M10 17V4M5 8.5 10 3.5l5 5" fill="none" stroke="var(--tint)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function renderHands(out) {
  const hands = out?.hands ?? [];
  if (!hands.length) {
    chip(els.handState, rec()?.options.hands.enabled === false ? 'Switched off' : 'No hands');
    els.hands.innerHTML = `<p class="muted">${
      state.source === 'none'
        ? 'Finger curls, directions and gesture scores show up here once a hand is in view.'
        : 'No hand detected. Keep the whole hand in frame with good light.'
    }</p>`;
    return;
  }
  const showing = hands.filter((h) => h.active).length;
  chip(els.handState, `${hands.length} in view${showing ? `, ${showing} showing` : ''}`, showing ? 'ok' : '');
  const minScore = rec().options.hands.minScore;

  els.hands.innerHTML = hands
    .map((h) => {
      const tint = h.index === 1 ? 'var(--hand2)' : 'var(--cobalt)';
      let status;
      if (h.active) status = `<span>Showing ${h.active.emoji}</span>`;
      else if (h.pending) status = `<span>Holding ${h.pending.item.emoji} ${Math.round(h.pending.progress * 100)}%</span>`;
      else status = `<span class="warn">${esc(h.reason ?? '')}</span>`;

      const rows = Finger.all
        .map((f) => {
          const c = h.est.curls[f];
          const d = h.est.directions[f];
          return `<tr><td>${Finger.getName(f)}</td>
            <td><span class="cell">${curlGlyph(c)}${FingerCurl.getName(c)} <span class="angle">${Math.round(h.est.curlAngles[f])}°</span></span></td>
            <td><span class="cell">${directionGlyph(d)}${FingerDirection.getName(d)}</span></td></tr>`;
        })
        .join('');

      const scores = h.ranking
        .slice(0, 4)
        .map((r) => {
          const pass = r.score >= minScore;
          return `<li class="score${pass ? ' pass' : ''}"><span class="label">${r.item.emoji} ${esc(pretty(r.item.name))}</span>
            <span class="bar"><span class="fill" style="width:${Math.max(0, r.score * 10)}%"></span><span class="tick" style="left:${minScore * 10}%"></span></span>
            <span class="num">${r.score.toFixed(1)}</span></li>`;
        })
        .join('');

      return `<article class="hand" style="--tint:${tint}">
        <div class="hand-head"><h3>${trackLabel(h.track)}</h3>${status}</div>
        <table class="fingers"><thead><tr><th>Finger</th><th>Curl</th><th>Direction</th></tr></thead><tbody>${rows}</tbody></table>
        <ul class="scores" aria-label="Best gesture scores">${scores}</ul>
      </article>`;
    })
    .join('');
}

// ---------------------------------------------------------------------------
// emoji toggles + custom gestures
// ---------------------------------------------------------------------------
function allItems() {
  const r = rec();
  return [
    ...r.classifier.expressions.map((e) => ({ name: e.name, emoji: e.emoji })),
    ...r.handCatalog.map((i) => ({ name: i.name, emoji: i.emoji })),
    SHUSH_ITEM,
  ];
}

function renderToggles() {
  const r = rec();
  els.emojiToggles.innerHTML = allItems()
    .map(
      (i) => `<label class="check"><input type="checkbox" data-name="${esc(i.name)}" ${r.disabled.has(i.name) ? '' : 'checked'} /> ${i.emoji} ${esc(pretty(i.name))}</label>`,
    )
    .join('');
}

function rankValues(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value, n]) => ({ value, share: n / values.length }));
}

function buildGesture(name, samples, withDirections) {
  const g = new GestureDescription(name);
  for (const f of Finger.all) {
    const curls = rankValues(samples.map((s) => s.curls[f]));
    g.addCurl(f, curls[0].value, 1.0);
    if (curls[1]?.share >= 0.25) g.addCurl(f, curls[1].value, 0.8);
    if (withDirections) {
      const dirs = rankValues(samples.map((s) => s.directions[f]));
      g.addDirection(f, dirs[0].value, 1.0);
      if (dirs[1]?.share >= 0.25) g.addDirection(f, dirs[1].value, 0.8);
    }
  }
  return g;
}

async function capture(kind, label) {
  // camera: 3-2-1 then sample 1 s of frames; image: the single current frame
  state.capture = { kind, samples: [], sampling: state.source === 'image' };
  if (state.source === 'image') {
    collectSample(state.frame.output);
  } else {
    els.countdown.hidden = false;
    for (const n of [3, 2, 1]) {
      els.countdown.innerHTML = `<div>${n}<small>${label}</small></div>`;
      await sleep(700);
    }
    els.countdown.innerHTML = '<div><small>Sampling…</small></div>';
    state.capture.sampling = true;
    await sleep(1000);
    els.countdown.hidden = true;
  }
  const { samples } = state.capture;
  state.capture = null;
  return samples;
}

async function recordGesture(name, emoji, withDirections) {
  if (state.source === 'none') return setStatus('Start the camera or open an image before recording.', true);
  if (allItems().some((i) => i.name === name)) return setStatus(`"${name}" already exists. Pick another name.`, true);
  els.recBtn.disabled = true;
  const samples = await capture('record', 'Hold your pose');
  els.recBtn.disabled = false;
  if (!samples.length) return setStatus('No hand was visible while recording. Keep your hand in frame and try again.', true);

  const item = { name, emoji, gesture: buildGesture(name, samples, withDirections), holdMs: 250, custom: true };
  state.custom.push(item);
  rec().handCatalog.push(item);
  saveCustom();
  renderCustomList();
  renderToggles();
  els.recName.value = '';
  els.recEmoji.value = '';
  showExport(item);
  setStatus(`Recorded ${emoji} ${name} from ${samples.length} frame${samples.length > 1 ? 's' : ''}.`);
  reevaluate();
}

function saveCustom() {
  store(STORAGE.custom, state.custom.map((c) => ({ name: c.name, emoji: c.emoji, gesture: c.gesture.toJSON() })));
}

function renderCustomList() {
  els.customList.innerHTML = state.custom
    .map(
      (c, i) => `<li><span>${c.emoji} ${esc(pretty(c.name))}</span>
        <button class="btn small" type="button" data-code="${i}">Show code</button>
        <button class="btn small" type="button" data-delete="${i}" aria-label="Delete ${esc(c.name)}">Delete</button></li>`,
    )
    .join('');
}

const keyFor = (obj, value) => Object.keys(obj).find((k) => k !== 'all' && obj[k] === value);

function showExport(item) {
  const g = item.gesture;
  const v = g.name.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');
  const lines = [
    `import { Finger, FingerCurl, FingerDirection, GestureDescription } from './fingerpose/index.js';`,
    '',
    `const ${v} = new GestureDescription('${g.name}');`,
  ];
  for (const f of Finger.all) {
    for (const [c, w] of g.curls[f] ?? []) lines.push(`${v}.addCurl(Finger.${keyFor(Finger, f)}, FingerCurl.${keyFor(FingerCurl, c)}, ${w.toFixed(1)});`);
    for (const [d, w] of g.directions[f] ?? []) lines.push(`${v}.addDirection(Finger.${keyFor(Finger, f)}, FingerDirection.${keyFor(FingerDirection, d)}, ${w.toFixed(1)});`);
  }
  lines.push('', `// add to the recognizer: recognizer.handCatalog.push({ name: '${g.name}', emoji: '${item.emoji}', gesture: ${v}, holdMs: 250 });`);
  els.exportText.value = lines.join('\n');
  els.exportBox.hidden = false;
}

async function calibrate() {
  if (state.source === 'none') return setStatus('Start the camera or open an image before calibrating.', true);
  els.calibrate.disabled = true;
  const samples = await capture('calibrate', 'Relax your face');
  els.calibrate.disabled = false;
  if (!samples.length) return setStatus('No frontal face was visible. Face the camera and try again.', true);
  const baseline = rec().calibrateFace(samples);
  store(STORAGE.baseline, baseline);
  els.clearCal.hidden = false;
  setStatus(`Neutral face calibrated from ${samples.length} frame${samples.length > 1 ? 's' : ''}.`);
  reevaluate();
}

// ---------------------------------------------------------------------------
// events
// ---------------------------------------------------------------------------
els.startCam.addEventListener('click', startCamera);
els.stopCam.addEventListener('click', () => stopCamera());
for (const input of [els.fileInput, els.fileInput2]) {
  input.addEventListener('change', () => {
    openImage(input.files[0]);
    input.value = '';
  });
}
els.stage.addEventListener('dragover', (e) => {
  e.preventDefault();
  els.stage.classList.add('dragging');
});
els.stage.addEventListener('dragleave', () => els.stage.classList.remove('dragging'));
els.stage.addEventListener('drop', (e) => {
  e.preventDefault();
  els.stage.classList.remove('dragging');
  openImage(e.dataTransfer.files[0]);
});

for (const el of [els.useHands, els.useFace, els.useCombos, els.mirror]) el.addEventListener('change', syncSettings);
els.minScore.addEventListener('input', syncSettings);

els.emojiToggles.addEventListener('change', (e) => {
  const name = e.target.dataset.name;
  if (!name) return;
  if (e.target.checked) rec().disabled.delete(name);
  else rec().disabled.add(name);
  store(STORAGE.off, [...rec().disabled]);
  reevaluate();
});

els.recForm.addEventListener('submit', (e) => {
  e.preventDefault();
  recordGesture(els.recName.value.trim(), els.recEmoji.value.trim(), els.recDirections.checked);
});

els.customList.addEventListener('click', (e) => {
  const { delete: del, code } = e.target.dataset;
  if (del !== undefined) {
    const [removed] = state.custom.splice(Number(del), 1);
    const r = rec();
    r.handCatalog = r.handCatalog.filter((i) => i !== removed);
    r.disabled.delete(removed.name);
    saveCustom();
    renderCustomList();
    renderToggles();
    els.exportBox.hidden = true;
    setStatus(`Deleted ${removed.emoji} ${removed.name}.`);
    reevaluate();
  } else if (code !== undefined) {
    showExport(state.custom[Number(code)]);
  }
});

els.copyExport.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(els.exportText.value);
    els.copyExport.textContent = 'Copied';
  } catch {
    els.exportText.select();
    els.copyExport.textContent = 'Press Ctrl+C to copy';
  }
  setTimeout(() => (els.copyExport.textContent = 'Copy'), 1500);
});

els.calibrate.addEventListener('click', calibrate);
els.clearCal.addEventListener('click', () => {
  rec().clearCalibration();
  store(STORAGE.baseline, null);
  els.clearCal.hidden = true;
  setStatus('Calibration cleared.');
  reevaluate();
});

init();

// for console debugging
window.emojiBench = { state, openImage, defaultHandCatalog, facepose };

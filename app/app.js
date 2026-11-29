// The reactions app: camera in, one emoji per deliberate reaction out.
import { createReactionEngine, REACTIONS, GROUPS } from '../src/index.js';

const $ = (id) => document.getElementById(id);
const els = Object.fromEntries(
  ['stage', 'video', 'overlay', 'intro', 'startCam', 'fileInput', 'status', 'pop', 'hud', 'camDot', 'lookDot', 'talkDot', 'menuBtn', 'menu',
    'refind', 'openSettings', 'introSettings', 'debug', 'stop', 'history', 'hello', 'settings', 'closeSettings', 'overall', 'overallText',
    'reactionList', 'resetSettings'].map((id) => [id, $(id)]),
);

const state = { engine: null, stream: null, running: false, source: null, current: null, hideTimer: 0, warmup: false };
const HISTORY_MAX = 10;

function setStatus(text, error = false) {
  els.status.textContent = text;
  els.status.classList.toggle('error', error);
}

// ---------------------------------------------------------------------------
// settings: overall sensitivity, and per reaction on/off and sensitivity
// ---------------------------------------------------------------------------
const SETTINGS_KEY = 'reactions.settings';
const settings = loadSettings();

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    if (s && typeof s.all === 'number') return { all: s.all, each: s.each ?? {}, off: s.off ?? [] };
  } catch {
    // storage unavailable or damaged: defaults
  }
  return { all: 0.5, each: {}, off: [] };
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // not saved; the settings still apply until the app closes
  }
}

function applySettings(eng = state.engine) {
  if (!eng) return;
  eng.setSensitivity(settings.all);
  for (const name of Object.keys(REACTIONS)) {
    eng.setSensitivity(name, settings.each[name] ?? 0.5);
    eng.setEnabled(name, !settings.off.includes(name));
  }
}

const sensitivityWord = (v) => (v < 0.35 ? 'Strict' : v > 0.65 ? 'Sensitive' : 'Balanced');

function buildSettings() {
  els.overall.value = Math.round(settings.all * 100);
  els.overallText.textContent = sensitivityWord(settings.all);
  const groups = Object.entries(GROUPS).map(([group, title]) => {
    const rows = Object.entries(REACTIONS)
      .filter(([, r]) => r.group === group)
      .map(([name, r]) => {
        const on = !settings.off.includes(name);
        const value = Math.round((settings.each[name] ?? 0.5) * 100);
        return `<li class="row${on ? '' : ' off'}" data-name="${name}">
          <span class="row-emoji" aria-hidden="true">${r.emoji}</span>
          <label class="row-name" for="on-${name}">${r.label}</label>
          <input class="row-range" type="range" min="0" max="100" step="5" value="${value}" aria-label="${r.label} sensitivity" ${on ? '' : 'disabled'} />
          <input class="switch" id="on-${name}" type="checkbox" role="switch" ${on ? 'checked' : ''} aria-label="Show ${r.label}" />
        </li>`;
      })
      .join('');
    return `<section class="group"><h3>${title}</h3><ul>${rows}</ul></section>`;
  });
  els.reactionList.innerHTML = groups.join('');
}

function openSettings() {
  els.menu.hidden = true;
  buildSettings();
  els.settings.hidden = false;
  els.closeSettings.focus();
}

els.overall.addEventListener('input', () => {
  settings.all = els.overall.value / 100;
  els.overallText.textContent = sensitivityWord(settings.all);
  state.engine?.setSensitivity(settings.all);
  saveSettings();
});
els.reactionList.addEventListener('input', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  const name = row.dataset.name;
  if (e.target.classList.contains('row-range')) {
    settings.each[name] = e.target.value / 100;
    state.engine?.setSensitivity(name, settings.each[name]);
  } else if (e.target.classList.contains('switch')) {
    const on = e.target.checked;
    settings.off = settings.off.filter((n) => n !== name).concat(on ? [] : [name]);
    state.engine?.setEnabled(name, on);
    row.classList.toggle('off', !on);
    row.querySelector('.row-range').disabled = !on;
  }
  saveSettings();
});
els.resetSettings.addEventListener('click', () => {
  Object.assign(settings, { all: 0.5, each: {}, off: [] });
  saveSettings();
  applySettings();
  buildSettings();
});
els.openSettings.addEventListener('click', openSettings);
els.introSettings.addEventListener('click', openSettings);
els.closeSettings.addEventListener('click', () => {
  els.settings.hidden = true;
});

// ---------------------------------------------------------------------------
// start / stop
// ---------------------------------------------------------------------------
async function engine() {
  if (!state.engine) {
    setStatus('Loading hand and face tracking…');
    state.engine = await createReactionEngine({ gaze: { env: screenEnv() } });
    applySettings(state.engine);
    state.engine.onReaction(showReaction);
  }
  return state.engine;
}

async function startCamera() {
  els.startCam.disabled = true;
  try {
    const eng = await engine();
    setStatus('Waiting for camera permission…');
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false,
    });
    els.video.srcObject = state.stream;
    await els.video.play();
    eng.gaze.setMode('screen');
    eng.gaze.setEnvironment(screenEnv());
    begin('camera');
    findScreen();
  } catch (err) {
    console.error(err);
    els.startCam.disabled = false;
    setStatus(`Couldn't start: ${err.name === 'NotAllowedError' ? 'camera permission was denied' : err.message}.`, true);
  }
}

async function startFile(file) {
  if (!file) return;
  els.startCam.disabled = true;
  try {
    const eng = await engine();
    // people in a recording look at an interviewer or their own camera, not at this screen
    eng.gaze.setMode('facing');
    els.video.srcObject = null;
    els.video.src = URL.createObjectURL(file);
    els.video.loop = false;
    try {
      await els.video.play();
    } catch {
      setStatus('Click the video to start it.');
      await new Promise((r) => els.stage.addEventListener('click', r, { once: true }));
      await els.video.play();
    }
    els.stage.classList.add('file');
    begin('file');
  } catch (err) {
    console.error(err);
    els.startCam.disabled = false;
    setStatus(`Couldn't play that video: ${err.message}`, true);
  }
}

function begin(source) {
  state.source = source;
  state.running = true;
  els.intro.hidden = true;
  els.hud.hidden = false;
  els.menuBtn.hidden = false;
  els.refind.hidden = source !== 'camera';
  els.camDot.textContent = source === 'file' ? 'Video' : 'Camera';
  setStatus('');
  schedule();
}

function stop() {
  stopFindScreen();
  state.running = false;
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
  els.video.pause();
  els.video.removeAttribute('src');
  els.video.srcObject = null;
  state.engine?.reset();
  els.stage.classList.remove('file');
  els.intro.hidden = false;
  els.hud.hidden = els.menuBtn.hidden = els.menu.hidden = true;
  els.overlay.hidden = !els.debug.checked;
  els.startCam.disabled = false;
  setStatus('');
}

// ---------------------------------------------------------------------------
// finding the screen: a short text at the start
// ---------------------------------------------------------------------------
// The gaze model assumes a common laptop (camera centred above the screen) and takes
// the screen's size from the browser. People read the text, so where their eyes rest
// longest is where the text is: that gives their own offset.
const READ_MS = 5000;
let helloRun = 0;

function screenEnv() {
  const mac = /Mac/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '');
  return { screenW: screen.width, screenH: screen.height, mac };
}

// the text's centre on the physical screen, in the gaze model's coordinates (cm: x
// right in the camera image = the user's left, y down from the camera)
function textPointCm(gaze) {
  const r = els.hello.getBoundingClientRect();
  const border = (window.outerWidth - window.innerWidth) / 2;
  const x = window.screenX - (screen.availLeft ?? 0) + border + r.left + r.width / 2;
  const y = window.screenY - (screen.availTop ?? 0) + (window.outerHeight - window.innerHeight) - border + r.top + r.height / 2;
  const { pxPerCm } = gaze.screen;
  const cx = Math.max(0, Math.min(screen.width, x));
  const cy = Math.max(0, Math.min(screen.height, y));
  return [-(cx - screen.width / 2) / pxPerCm, 0.8 + cy / pxPerCm];
}

async function findScreen() {
  const run = ++helloRun;
  const gaze = state.engine.gaze;
  state.warmup = true;
  els.menu.hidden = true;
  els.hello.hidden = false;
  els.hello.classList.remove('done', 'reading');
  void els.hello.offsetWidth;
  els.hello.classList.add('reading');
  gaze.beginFixation(textPointCm(gaze));
  await new Promise((r) => setTimeout(r, READ_MS));
  if (run !== helloRun) return;
  gaze.finishFixation();
  state.engine.reset(); // nothing from these seconds counts as a reaction
  els.hello.classList.remove('reading');
  els.hello.classList.add('done');
  setTimeout(() => {
    if (run !== helloRun) return;
    els.hello.hidden = true;
    state.warmup = false;
  }, 600);
}

function stopFindScreen() {
  helloRun += 1;
  state.engine?.gaze.cancelFixation();
  els.hello.hidden = true;
  state.warmup = false;
}

// ---------------------------------------------------------------------------
// per frame
// ---------------------------------------------------------------------------
const hasFrameCallback = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
function schedule() {
  if (!state.running) return;
  if (hasFrameCallback) els.video.requestVideoFrameCallback(onFrame);
  else requestAnimationFrame(onFrame);
}

let lastVideoTime = -1;
async function onFrame() {
  if (!state.running) return;
  const v = els.video;
  if (state.source === 'file' && v.ended) return stop();
  if (v.readyState >= 2 && v.currentTime !== lastVideoTime) {
    lastVideoTime = v.currentTime;
    const res = await state.engine.processFrame(v, performance.now());
    showState(res.state);
    if (els.debug.checked) drawDebug(res);
  }
  schedule();
}

// why reactions might not be showing right now
function showState(s) {
  els.talkDot.hidden = !s.talking || !s.attending;
  let look = '';
  if (!s.face) look = 'No face in view';
  else if (!s.live) look = 'Finding you…';
  else if (!s.onScreen) look = 'Looking away';
  els.lookDot.hidden = !look || state.warmup;
  els.lookDot.textContent = look;
}

// ---------------------------------------------------------------------------
// showing reactions
// ---------------------------------------------------------------------------
function showReaction(ev) {
  if (state.warmup) return;
  // an upgrade (🙂 -> 😄, ✋ -> 👋) changes the reaction already on screen and in the history
  if (ev.upgraded) {
    const chip = els.history.querySelector(`[data-id="${ev.id}"]`);
    if (chip) {
      chip.textContent = ev.emoji;
      chip.title = ev.label;
    }
    if (state.current?.dataset.id === String(ev.id)) {
      state.current.querySelector('.e').textContent = ev.emoji;
      state.current.querySelector('.l').textContent = ev.label;
      state.current.classList.remove('morph');
      void state.current.offsetWidth;
      state.current.classList.add('morph');
      armHide();
      return;
    }
  }

  const card = document.createElement('div');
  card.className = 'reaction';
  card.dataset.id = ev.id;
  card.innerHTML = '<span class="e" role="img"></span><span class="l"></span>';
  card.querySelector('.e').textContent = ev.emoji;
  card.querySelector('.e').setAttribute('aria-label', ev.label);
  card.querySelector('.l').textContent = ev.label;
  els.pop.replaceChildren(card);
  state.current = card;
  armHide();

  if (!ev.upgraded || !els.history.querySelector(`[data-id="${ev.id}"]`)) {
    const li = document.createElement('li');
    li.dataset.id = ev.id;
    li.textContent = ev.emoji;
    li.title = ev.label;
    els.history.append(li);
    while (els.history.children.length > HISTORY_MAX) els.history.firstElementChild.remove();
  }
}

function armHide() {
  clearTimeout(state.hideTimer);
  state.hideTimer = setTimeout(() => {
    const card = state.current;
    if (!card) return;
    card.classList.add('leaving');
    setTimeout(() => card.remove(), 400);
    state.current = null;
  }, 1800);
}

// ---------------------------------------------------------------------------
// tracking overlay (developer view)
// ---------------------------------------------------------------------------
function drawDebug(res) {
  const c = els.overlay;
  const { width, height } = res.frame;
  if (c.width !== width || c.height !== height) {
    c.width = width;
    c.height = height;
  }
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  // every face the tracker sees (thin), the one being followed (thick)
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  for (const lm of res.frame.faceResult?.faceLandmarks ?? []) {
    const xs = lm.map((p) => p.x * width);
    const ys = lm.map((p) => p.y * height);
    ctx.strokeRect(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  }
  const f = res.analysis.face;
  const s = res.state;
  if (f.present) {
    ctx.strokeStyle = !s.live ? '#8a98a2' : s.attending ? '#4cc9b4' : '#f0a640';
    ctx.lineWidth = 3;
    ctx.strokeRect(f.box.x0, f.box.y0, f.box.w, f.box.h);
  }
  ctx.fillStyle = '#7d95ff';
  for (const h of res.analysis.hands) for (const p of h.img) ctx.fillRect(p.x * width - 2, p.y * height - 2, 4, 4);
  ctx.save();
  ctx.scale(state.source === 'file' ? 1 : -1, 1);
  ctx.font = '14px sans-serif';
  ctx.fillStyle = '#fff';
  const x = state.source === 'file' ? 10 : -width + 10;
  const look = !s.face ? 'no face' : !s.live ? 'not live yet' : s.onScreen ? 'looking at screen' : 'looking away';
  const g = state.engine.gaze;
  const p = g.last && g.options.mode === 'screen' ? g.target(g.last) : null;
  const where = p ? ` (${p[0].toFixed(0)}, ${p[1].toFixed(0)} cm, ${g.last.D.toFixed(0)} cm away)` : '';
  ctx.fillText(`${s.talking ? 'talking' : 'listening'} | ${look}${where} | faces ${s.faces} | hands ${s.hands} | ${res.frame.ms.toFixed(0)} ms`, x, height - 12);
  ctx.restore();
}

// ---------------------------------------------------------------------------
els.startCam.addEventListener('click', startCamera);
els.fileInput.addEventListener('change', () => startFile(els.fileInput.files[0]));
els.stop.addEventListener('click', stop);
els.menuBtn.addEventListener('click', () => {
  els.menu.hidden = !els.menu.hidden;
  els.menuBtn.setAttribute('aria-expanded', String(!els.menu.hidden));
});
els.refind.addEventListener('click', findScreen);
els.debug.addEventListener('change', () => {
  els.overlay.hidden = !els.debug.checked;
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  els.menu.hidden = true;
  els.settings.hidden = true;
});

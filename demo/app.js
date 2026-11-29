import { createActionEngine } from '../actions/index.js';

const $ = (id) => document.getElementById(id);
const els = Object.fromEntries(
  ['stage', 'video', 'overlay', 'intro', 'startCam', 'fileInput', 'status', 'pop', 'hud', 'camDot', 'lookDot', 'talkDot',
    'menuBtn', 'menu', 'recalibrate', 'debug', 'stop', 'history',
    'calib', 'calibDot', 'calibText', 'calibGo', 'calibSkip', 'calibActions'].map((id) => [id, $(id)]),
);

const state = { engine: null, stream: null, running: false, source: null, current: null, hideTimer: 0, calibrating: false };
const HISTORY_MAX = 10;
const CAL_KEY = 'reactions.gazeCalibration';

function setStatus(text, error = false) {
  els.status.textContent = text;
  els.status.classList.toggle('error', error);
}

// the gaze calibration belongs to this device and seat; kept between visits
function savedCalibration() {
  try {
    return JSON.parse(localStorage.getItem(CAL_KEY) ?? 'null');
  } catch {
    return null;
  }
}
function saveCalibration(cal) {
  try {
    localStorage.setItem(CAL_KEY, JSON.stringify(cal));
  } catch {
    /* storage unavailable: calibrate again next time */
  }
}

async function engine() {
  if (!state.engine) {
    setStatus('Loading hand and face tracking…');
    state.engine = await createActionEngine({ calibration: savedCalibration() });
    state.engine.onAction(showAction);
  }
  return state.engine;
}

// ---------------------------------------------------------------------------
// start / stop
// ---------------------------------------------------------------------------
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
    eng.setCalibration(savedCalibration());
    begin('camera');
    if (!eng.calibration) openCalibration();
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
    // people in a recording look at their own camera: use the default gaze model
    eng.setCalibration(null);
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
    setStatus('');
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
  els.recalibrate.hidden = source !== 'camera';
  els.camDot.textContent = source === 'file' ? 'Video' : 'Camera';
  setStatus('');
  schedule();
}

function stop() {
  closeCalibration();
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
// gaze calibration: where is the screen, relative to the camera?
// ---------------------------------------------------------------------------
// Each step puts the dot somewhere on the screen; the engine records the eyes
// and head while the person looks at it.
const CAL_STEPS = [
  { step: 'center', at: [50, 50], ms: 1800, text: 'Look at the dot.' },
  { step: 'follow', at: [50, 50], ms: 4500, text: 'Keep looking at the dot and slowly turn your head a little: left, right, up, down.', moving: true },
  { step: 'tl', at: [0, 0], ms: 1600, text: 'Follow the dot with your eyes.' },
  { step: 'tr', at: [100, 0], ms: 1600, text: 'Follow the dot with your eyes.' },
  { step: 'br', at: [100, 100], ms: 1600, text: 'Follow the dot with your eyes.' },
  { step: 'bl', at: [0, 100], ms: 1600, text: 'Follow the dot with your eyes.' },
];
let calRun = 0;

function placeDot([x, y]) {
  // corners sit just inside the window's edges
  const pad = 28;
  els.calibDot.style.left = `calc(${pad}px + (100% - ${2 * pad}px) * ${x / 100})`;
  els.calibDot.style.top = `calc(${pad}px + (100% - ${2 * pad}px) * ${y / 100})`;
}

function openCalibration() {
  els.menu.hidden = true;
  state.calibrating = true;
  els.calib.hidden = false;
  els.calib.classList.remove('running');
  els.calibActions.hidden = false;
  els.calibGo.textContent = 'Start';
  els.calibText.textContent = 'Reactions only count while you look at the screen. To learn where it is, follow a dot with your eyes for about 15 seconds.';
  placeDot([50, 50]);
  els.calibGo.focus();
}

function closeCalibration() {
  calRun += 1;
  state.engine?.gaze.cancelCalibration();
  state.calibrating = false;
  els.calib.hidden = true;
}

async function runCalibration() {
  const run = ++calRun;
  const gaze = state.engine.gaze;
  els.calibActions.hidden = true;
  els.calib.classList.add('running');
  gaze.beginCalibration();
  for (const s of CAL_STEPS) {
    if (run !== calRun) return;
    placeDot(s.at);
    els.calibDot.classList.toggle('moving', !!s.moving);
    els.calibText.textContent = s.text;
    // let the dot arrive before recording
    await new Promise((r) => setTimeout(r, 350));
    if (run !== calRun) return;
    gaze.step(s.step);
    await new Promise((r) => setTimeout(r, s.ms));
  }
  if (run !== calRun) return;
  els.calibDot.classList.remove('moving');
  const res = gaze.finishCalibration();
  els.calib.classList.remove('running');
  placeDot([50, 50]);
  if (res.ok) {
    saveCalibration(res.calibration);
    state.engine.reset(); // fresh start: nothing from the calibration counts as a reaction
    els.calibText.textContent = 'Done. Reactions now count while you look at the screen.';
    els.calibActions.hidden = true;
    setTimeout(() => run === calRun && closeCalibration(), 1400);
  } else {
    els.calibText.textContent = res.reason;
    els.calibGo.textContent = 'Try again';
    els.calibActions.hidden = false;
  }
}

// ---------------------------------------------------------------------------
// per frame
// ---------------------------------------------------------------------------
const hasRVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
function schedule() {
  if (!state.running) return;
  if (hasRVFC) els.video.requestVideoFrameCallback(onFrame);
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
  els.lookDot.hidden = !look || state.calibrating;
  els.lookDot.textContent = look;
}

// ---------------------------------------------------------------------------
// showing reactions
// ---------------------------------------------------------------------------
function showAction(ev) {
  if (state.calibrating) return;
  // an upgrade (🙂 -> 😄) changes the reaction already on screen and in history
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
  const all = res.frame.faceResult?.faceLandmarks ?? [];
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  for (const lm of all) {
    const xs = lm.map((p) => p.x * width);
    const ys = lm.map((p) => p.y * height);
    ctx.strokeRect(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  }
  const f = res.analysis.face;
  const s = res.state;
  if (f.present) {
    ctx.strokeStyle = !s.live ? '#8a98a2' : s.attending ? '#4cc9b4' : '#f0a640';
    ctx.lineWidth = 3;
    ctx.strokeRect(f.bbox.x0, f.bbox.y0, f.bbox.w, f.bbox.h);
  }
  ctx.fillStyle = '#7d95ff';
  for (const h of res.analysis.hands) {
    for (const p of h.img) ctx.fillRect(p.x * width - 2, p.y * height - 2, 4, 4);
  }
  ctx.save();
  ctx.scale(state.source === 'file' ? 1 : -1, 1);
  ctx.font = '14px sans-serif';
  ctx.fillStyle = '#fff';
  const x = state.source === 'file' ? 10 : -width + 10;
  const look = !s.face ? 'no face' : !s.live ? 'not live yet' : s.onScreen ? 'looking at screen' : 'looking away';
  ctx.fillText(
    `${s.talking ? 'talking' : 'listening'} | ${look}${s.calibrated ? '' : ' (uncalibrated)'} | faces ${s.faces} | hands ${s.hands} | ${res.frame.ms.toFixed(0)} ms`,
    x,
    height - 12,
  );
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
els.recalibrate.addEventListener('click', openCalibration);
els.calibGo.addEventListener('click', runCalibration);
els.calibSkip.addEventListener('click', closeCalibration);
els.debug.addEventListener('change', () => {
  els.overlay.hidden = !els.debug.checked;
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (state.calibrating) closeCalibration();
  els.menu.hidden = true;
});

window.reactions = { state, showAction, engine };

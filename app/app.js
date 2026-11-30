// The reactions app: camera in, one emoji per deliberate reaction out.
import { createReactionEngine, REACTIONS, GROUPS, readBrowserEnv } from '../src/index.js';
import { emojiHTML } from './emoji.js';
import { toProfile, fromProfile } from './profile.js';

const $ = (id) => document.getElementById(id);
const els = Object.fromEntries(
  ['stage', 'video', 'intro', 'startCam', 'fileInput', 'status', 'pop', 'hud', 'camDot', 'lookDot', 'talkDot', 'menuBtn', 'menu', 'target',
    'refind', 'openSettings', 'introSettings', 'stop', 'history', 'hello', 'settings', 'closeSettings', 'overall', 'overallText',
    'reactionList', 'resetSettings', 'repeatAfter', 'repeatAfterText', 'introCamera', 'introCameraPick', 'menuCamera', 'menuCameraPick',
    'saveSettings', 'loadSettings', 'loadFile', 'fileStatus', 'tune', 'tuneEmoji', 'tuneName', 'tuneOn', 'tuneRange', 'tuneText'].map((id) => [id, $(id)]),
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
// how long before the same emoji can show again: the slider's steps
const HISTORY_STEPS = [0, 10000, 30000, 60000, 120000, 300000, 600000];
const DEFAULT_HISTORY_MS = 60000;
const settings = loadSettings();

const historyWord = (ms) => (ms === 0 ? 'Right away' : ms < 60000 ? `${ms / 1000} s` : `${ms / 60000} min`);
const historyStep = (ms) => {
  let best = 0;
  HISTORY_STEPS.forEach((v, i) => Math.abs(v - ms) < Math.abs(HISTORY_STEPS[best] - ms) && (best = i));
  return best;
};

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    if (s && typeof s.all === 'number') return { all: s.all, each: s.each ?? {}, off: s.off ?? [], historyMs: s.historyMs ?? DEFAULT_HISTORY_MS };
  } catch {
    // storage unavailable or damaged: defaults
  }
  return { all: 0.5, each: {}, off: [], historyMs: DEFAULT_HISTORY_MS };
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
  eng.setHistoryMs(settings.historyMs);
  for (const name of Object.keys(REACTIONS)) {
    eng.setSensitivity(name, settings.each[name] ?? 0.5);
    eng.setEnabled(name, !settings.off.includes(name));
  }
}

const sensitivityWord = (v) => (v < 0.35 ? 'Strict' : v > 0.65 ? 'Sensitive' : 'Balanced');
const DEFAULTS = { all: 0.5, historyMs: DEFAULT_HISTORY_MS };

// one reaction's sensitivity or on/off, from the settings panel or the popover on a
// recent emoji; both show the change
function setReactionSensitivity(name, value) {
  if (value === 0.5) delete settings.each[name];
  else settings.each[name] = value;
  state.engine?.setSensitivity(name, value);
  saveSettings();
  showReactionSetting(name);
}
function setReactionOn(name, on) {
  settings.off = settings.off.filter((n) => n !== name).concat(on ? [] : [name]);
  state.engine?.setEnabled(name, on);
  saveSettings();
  showReactionSetting(name);
}
function showReactionSetting(name) {
  const on = !settings.off.includes(name);
  const value = Math.round((settings.each[name] ?? 0.5) * 100);
  const row = els.reactionList.querySelector(`.row[data-name="${name}"]`);
  if (row) {
    row.classList.toggle('off', !on);
    row.querySelector('.switch').checked = on;
    const range = row.querySelector('.row-range');
    range.value = value;
    range.disabled = !on;
  }
  for (const chip of els.history.querySelectorAll(`li[data-name="${name}"]`)) chip.classList.toggle('off', !on);
  if (tune.chip?.dataset.name === name) fillTune(name);
}

function buildSettings() {
  els.overall.value = Math.round(settings.all * 100);
  els.overallText.textContent = sensitivityWord(settings.all);
  els.repeatAfter.value = historyStep(settings.historyMs);
  els.repeatAfterText.textContent = historyWord(settings.historyMs);
  const groups = Object.entries(GROUPS).map(([group, title]) => {
    const rows = Object.entries(REACTIONS)
      .filter(([, r]) => r.group === group)
      .map(([name, r]) => {
        const on = !settings.off.includes(name);
        const value = Math.round((settings.each[name] ?? 0.5) * 100);
        return `<li class="row${on ? '' : ' off'}" data-name="${name}">
          <span class="row-emoji">${emojiHTML(r.emoji, r.label)}</span>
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
  hideTune();
  fileStatus('');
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
els.repeatAfter.addEventListener('input', () => {
  settings.historyMs = HISTORY_STEPS[els.repeatAfter.value];
  els.repeatAfterText.textContent = historyWord(settings.historyMs);
  state.engine?.setHistoryMs(settings.historyMs);
  saveSettings();
});
els.reactionList.addEventListener('input', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  const name = row.dataset.name;
  if (e.target.classList.contains('row-range')) setReactionSensitivity(name, e.target.value / 100);
  else if (e.target.classList.contains('switch')) setReactionOn(name, e.target.checked);
});

// replace all settings at once (reset, or loaded from a file)
function replaceSettings(next) {
  Object.assign(settings, next);
  saveSettings();
  applySettings();
  buildSettings();
  for (const name of Object.keys(REACTIONS)) showReactionSetting(name);
}
els.resetSettings.addEventListener('click', () => {
  replaceSettings({ all: DEFAULTS.all, each: {}, off: [], historyMs: DEFAULTS.historyMs });
  fileStatus('');
});

// ---------------------------------------------------------------------------
// settings as a JSON file
// ---------------------------------------------------------------------------
const PROFILE_NAME = 'reaction-settings.json';

function fileStatus(text, error = false) {
  els.fileStatus.textContent = text;
  els.fileStatus.classList.toggle('error', error);
}

els.saveSettings.addEventListener('click', async () => {
  const json = `${JSON.stringify(toProfile(settings, REACTIONS), null, 2)}\n`;
  // where the browser lets people choose the place, ask; otherwise an ordinary download
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: PROFILE_NAME,
        types: [{ description: 'Reaction settings', accept: { 'application/json': ['.json'] } }],
      });
      const out = await handle.createWritable();
      await out.write(json);
      await out.close();
      fileStatus(`Saved to ${handle.name}.`);
      return;
    } catch (err) {
      if (err.name === 'AbortError') return; // cancelled
      // not allowed here: fall back to a download
    }
  }
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: PROFILE_NAME });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  fileStatus(`Saved as ${PROFILE_NAME}.`);
});

els.loadSettings.addEventListener('click', () => els.loadFile.click());
els.loadFile.addEventListener('change', async () => {
  const file = els.loadFile.files[0];
  els.loadFile.value = ''; // the same file can be loaded again
  if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error("it's too large to be a settings file");
    replaceSettings(fromProfile(await file.text(), REACTIONS, DEFAULTS));
    fileStatus(`Loaded ${file.name}.`);
  } catch (err) {
    fileStatus(`Couldn't load ${file.name}: ${err.message}.`, true);
  }
});
els.openSettings.addEventListener('click', openSettings);
els.introSettings.addEventListener('click', openSettings);
els.closeSettings.addEventListener('click', () => {
  els.settings.hidden = true;
});

// ---------------------------------------------------------------------------
// which camera
// ---------------------------------------------------------------------------
const CAMERA_KEY = 'reactions.camera';
const cameraPicks = [
  [els.introCamera, els.introCameraPick],
  [els.menuCamera, els.menuCameraPick],
];

function chosenCamera() {
  try {
    return localStorage.getItem(CAMERA_KEY) || '';
  } catch {
    return '';
  }
}

// fill both camera lists (names show once the camera has been allowed)
async function listCameras() {
  const cams = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput');
  const current = state.stream?.getVideoTracks()[0]?.getSettings().deviceId || chosenCamera();
  for (const [select, pick] of cameraPicks) {
    select.replaceChildren(
      ...cams.map((d, i) => {
        const o = new Option(d.label || `Camera ${i + 1}`, d.deviceId);
        o.selected = d.deviceId === current;
        return o;
      }),
    );
    pick.hidden = cams.length < 2; // nothing to choose with one camera
  }
}

async function chooseCamera(id) {
  try {
    localStorage.setItem(CAMERA_KEY, id);
  } catch {
    // not remembered; still used now
  }
  for (const [select] of cameraPicks) select.value = id;
  if (state.source === 'camera' && state.running) {
    // switch the running stream over
    try {
      const next = await openCamera(id);
      state.stream?.getTracks().forEach((t) => t.stop());
      state.stream = next;
      els.video.srcObject = next;
      await els.video.play();
      state.engine.reset();
    } catch (err) {
      console.error(err);
    }
  }
}

// 640x480 keeps hands sharp enough (at 320x240 they blur into false gestures);
// 15 frames a second is all the engine uses
function openCamera(id) {
  const video = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } };
  if (id) video.deviceId = { exact: id };
  else video.facingMode = 'user';
  return navigator.mediaDevices.getUserMedia({ video, audio: false });
}

for (const [select] of cameraPicks) select.addEventListener('change', () => chooseCamera(select.value));
navigator.mediaDevices?.addEventListener('devicechange', listCameras);
listCameras();

// ---------------------------------------------------------------------------
// start / stop
// ---------------------------------------------------------------------------
async function engine() {
  if (!state.engine) {
    setStatus('Loading hand and face tracking…');
    // (the engine follows where the window is on the screen by itself)
    state.engine = await createReactionEngine();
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
    // the chosen camera, or the default one if it's gone
    state.stream = await openCamera(chosenCamera()).catch((err) => (err.name === 'OverconstrainedError' || err.name === 'NotFoundError' ? openCamera('') : Promise.reject(err)));
    listCameras(); // now with the cameras' names
    els.video.srcObject = state.stream;
    await els.video.play();
    eng.gaze.setMode('screen');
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
  els.startCam.disabled = false;
  setStatus('');
}

// ---------------------------------------------------------------------------
// finding the screen: look at the circle for a few seconds at the start
// ---------------------------------------------------------------------------
// The gaze model assumes a common laptop (camera centred above the screen) and reads
// the screen's size and the window's place on it from the browser. People look at
// the circle, so where their eyes rest longest is where the circle is: that gives
// their own offset.
const LOOK_MS = 4000;
let helloRun = 0;

// the circle's centre on the screen, in the gaze model's coordinates (cm)
function targetPointCm(gaze) {
  const env = readBrowserEnv(window) ?? {};
  if (env.screenW) gaze.setEnvironment(env);
  const r = els.target.getBoundingClientRect();
  // where the page is on the screen (unknown under Wayland: assume the window is centred)
  const page = env.page ?? { x: (screen.width - innerWidth) / 2, y: (screen.height - innerHeight) / 2 };
  return gaze.pointCm([page.x + r.left + r.width / 2, page.y + r.top + r.height / 2]);
}

async function findScreen() {
  const run = ++helloRun;
  const gaze = state.engine.gaze;
  state.warmup = true;
  els.menu.hidden = true;
  els.hello.style.setProperty('--look-ms', `${LOOK_MS}ms`);
  els.hello.hidden = false;
  els.hello.classList.remove('done', 'reading');
  void els.hello.offsetWidth;
  els.hello.classList.add('reading');
  gaze.beginFixation(targetPointCm(gaze));
  await new Promise((r) => setTimeout(r, LOOK_MS));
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
  }
  schedule();
}

// why reactions might not be showing right now
function showState(s) {
  els.talkDot.hidden = !s.talking || !s.attending;
  let look = '';
  if (!s.face) look = 'No face in view';
  else if (!s.live) look = 'Finding you…';
  else if (!s.onScreen) look = 'Not looking at the app';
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
      fillChip(chip, ev);
      if (tune.chip === chip) fillTune(ev.name);
    }
    if (state.current?.dataset.id === String(ev.id)) {
      state.current.querySelector('.e').innerHTML = emojiHTML(ev.emoji, ev.label);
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
  card.innerHTML = `<span class="e">${emojiHTML(ev.emoji, ev.label)}</span><span class="l"></span>`;
  card.querySelector('.l').textContent = ev.label;
  els.pop.replaceChildren(card);
  state.current = card;
  armHide();

  if (!ev.upgraded || !els.history.querySelector(`[data-id="${ev.id}"]`)) {
    const li = document.createElement('li');
    li.dataset.id = ev.id;
    fillChip(li, ev);
    els.history.append(li);
    while (els.history.children.length > HISTORY_MAX) {
      if (tune.chip === els.history.firstElementChild) hideTune();
      els.history.firstElementChild.remove();
    }
  }
}

function fillChip(li, ev) {
  li.dataset.name = ev.name;
  li.classList.toggle('off', settings.off.includes(ev.name));
  li.innerHTML = `<button type="button" class="chip" aria-label="${ev.label}: sensitivity and on or off" aria-haspopup="dialog">${emojiHTML(ev.emoji, ev.label)}</button>`;
}

// ---------------------------------------------------------------------------
// the popover on a recent emoji: that reaction's sensitivity, and on or off
// ---------------------------------------------------------------------------
const tune = { chip: null, hideTimer: 0 };

function fillTune(name) {
  const r = REACTIONS[name];
  const on = !settings.off.includes(name);
  const value = settings.each[name] ?? 0.5;
  els.tuneEmoji.innerHTML = emojiHTML(r.emoji, r.label);
  els.tuneName.textContent = r.label;
  els.tuneOn.checked = on;
  els.tuneOn.setAttribute('aria-label', `Show ${r.label}`);
  els.tuneRange.value = Math.round(value * 100);
  els.tuneRange.disabled = !on;
  els.tuneRange.setAttribute('aria-label', `${r.label} sensitivity`);
  els.tuneText.textContent = on ? sensitivityWord(value) : 'Off';
  els.tune.classList.toggle('off', !on);
}

function showTune(chip) {
  clearTimeout(tune.hideTimer);
  if (tune.chip === chip && !els.tune.hidden) return;
  tune.chip?.classList.remove('tuning');
  tune.chip = chip;
  chip.classList.add('tuning');
  fillTune(chip.dataset.name);
  els.tune.hidden = false;
  placeTune();
}

// above the emoji, kept inside the window
function placeTune() {
  if (!tune.chip) return;
  const c = tune.chip.getBoundingClientRect();
  const w = els.tune.offsetWidth;
  const h = els.tune.offsetHeight;
  const left = Math.min(window.innerWidth - w - 8, Math.max(8, c.left + c.width / 2 - w / 2));
  const above = c.top - h - 12 >= 8;
  els.tune.style.left = `${left}px`;
  els.tune.style.top = `${above ? c.top - h - 12 : c.bottom + 12}px`;
  els.tune.style.setProperty('--arrow-x', `${c.left + c.width / 2 - left}px`);
  els.tune.classList.toggle('below', !above);
}

function hideTune() {
  clearTimeout(tune.hideTimer);
  tune.chip?.classList.remove('tuning');
  tune.chip = null;
  els.tune.hidden = true;
}
const hideTuneSoon = () => {
  clearTimeout(tune.hideTimer);
  tune.hideTimer = setTimeout(hideTune, 250);
};

// mouse: shows while pointing at the emoji or the popover
els.history.addEventListener('pointerover', (e) => {
  const chip = e.target.closest('li');
  if (chip && e.pointerType === 'mouse') showTune(chip);
});
// (not while a button is held: the slider may still be dragging)
const mouseLeft = (e) => e.pointerType === 'mouse' && e.buttons === 0 && hideTuneSoon();
els.history.addEventListener('pointerout', mouseLeft);
els.tune.addEventListener('pointerenter', () => clearTimeout(tune.hideTimer));
els.tune.addEventListener('pointerleave', mouseLeft);
// touch and keyboard: tap or focus the emoji
els.history.addEventListener('click', (e) => {
  const chip = e.target.closest('li');
  if (chip) showTune(chip);
});
els.history.addEventListener('focusin', (e) => {
  const chip = e.target.closest('li');
  if (chip && e.target.matches(':focus-visible')) showTune(chip);
});
for (const el of [els.history, els.tune]) {
  el.addEventListener('focusout', (e) => {
    const next = e.relatedTarget;
    if (next && (els.tune.contains(next) || tune.chip?.contains(next))) return;
    if (!els.tune.matches(':hover') && !tune.chip?.matches(':hover')) hideTuneSoon();
  });
}
// keyboard order: emoji -> its popover -> the next emoji
els.history.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || e.shiftKey || els.tune.hidden || !tune.chip?.contains(e.target)) return;
  e.preventDefault();
  els.tuneOn.focus();
});
els.tune.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || !tune.chip) return;
  const last = els.tuneRange.disabled ? els.tuneOn : els.tuneRange;
  if (e.shiftKey && e.target === els.tuneOn) {
    e.preventDefault();
    tune.chip.querySelector('button').focus();
  } else if (!e.shiftKey && e.target === last) {
    const next = tune.chip.nextElementSibling?.querySelector('button');
    if (next) {
      e.preventDefault();
      next.focus();
    } else hideTune();
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!els.tune.hidden && !els.tune.contains(e.target) && !els.history.contains(e.target)) hideTune();
});
window.addEventListener('resize', hideTune);

els.tuneRange.addEventListener('input', () => {
  const name = tune.chip?.dataset.name;
  if (name) setReactionSensitivity(name, els.tuneRange.value / 100);
});
els.tuneOn.addEventListener('change', () => {
  const name = tune.chip?.dataset.name;
  if (name) setReactionOn(name, els.tuneOn.checked);
});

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
els.startCam.addEventListener('click', startCamera);
els.fileInput.addEventListener('change', () => startFile(els.fileInput.files[0]));
els.stop.addEventListener('click', stop);
els.menuBtn.addEventListener('click', () => {
  els.menu.hidden = !els.menu.hidden;
  els.menuBtn.setAttribute('aria-expanded', String(!els.menu.hidden));
});
els.refind.addEventListener('click', findScreen);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!els.tune.hidden) {
    const chip = tune.chip;
    const inside = chip?.contains(document.activeElement) || els.tune.contains(document.activeElement);
    if (inside) chip.querySelector('button')?.focus(); // (focusing it would show the popover again:)
    hideTune();
    return;
  }
  els.menu.hidden = true;
  els.settings.hidden = true;
});

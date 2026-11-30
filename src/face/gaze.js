// Where is the user looking: at the screen, or away? Fully automatic.
//
// The setup is assumed to be a common laptop: the webcam sits centred just
// above the screen, and the screen is as big as the browser reports (laptop
// display scaling makes CSS pixels close to a fixed physical size). From the
// camera image alone:
//   - distance: how big the face looks (an adult face is about 14.5 cm across
//     at the cheeks) and the webcam's field of view;
//   - head direction: MediaPipe's facial transformation matrix;
//   - eye direction: where each iris sits between the eye's corners (the eye
//     is a ball about 1.2 cm in radius, the eye opening about 3 cm wide).
// Following that gaze from the eyes to the screen's plane gives the point the
// person looks at.
//
// Looking at the app: the browser also tells where the app's window is on the
// screen (window position and size, in CSS pixels, on every OS). Only a gaze
// landing around the middle of the app counts; elsewhere on the screen (another
// window, the taskbar) is looking away. Without the window's position (Linux under
// Wayland doesn't report it) the whole screen counts instead.
//
// Everyone's eyes and face differ a little, so the measured gaze has a personal
// offset. At the start a short text is shown; people read it, so where the gaze
// rests longest is where the text is. The difference is that offset.
//
// Recorded videos (people looking at an interviewer, not a screen) use the
// 'facing' mode instead: head roughly towards the camera, eyes not turned far.
//
// In the browser, readBrowserEnv() gives the environment (createReactionEngine
// keeps it up to date as the window moves).

export const LAPTOP = Object.freeze({
  hfov: 64, // webcam horizontal field of view, degrees
  faceWidthCm: 14.5, // landmarks 234-454
  eyeballCm: 1.2,
  eyeWidthCm: 3.0,
  cameraAboveCm: 0.8, // camera to the screen's top edge
  cssPxPerInch: 110, // Windows laptops at their recommended scaling (Mac: 125)
  macCssPxPerInch: 125,
  laptopWidthCm: [25, 40], // 11"-17" laptops
  monitorWidthCm: [40, 70], // an external monitor (very wide CSS screen)
});

export const DEFAULT_GAZE = Object.freeze({
  mode: 'screen', // 'screen' (live camera, laptop geometry) or 'facing' (recordings)
  // CSS screen size; the browser passes the real one (readBrowserEnv), with `area`:
  // where the app is on the screen ({x, y, w, h}, CSS px from the screen's top left)
  // and `visible` (false while the app is minimised or in a background tab)
  env: { screenW: 1536, screenH: 864, mac: false, area: null, visible: true },
  marginCm: 4, // without an area: tolerance around the screen ...
  marginFrac: 0.2, // ... plus this fraction of its size
  // with an area: the gaze must land around its middle, within this fraction of its
  // width and height either side of the centre (but at least minHalfCm), plus
  // toleranceCm for the measuring error
  centerFrac: 0.35,
  minHalfCm: 5,
  toleranceCm: 3,
  maxEyeDeg: 35, // eyes rotate at most this far
  offMs: 300, // looking away this long counts as away (glances shorter than this don't)
  onMs: 150, // looking back this long counts as back
  closed: 0.5, // eyes this closed: direction unknown (blink), keep the last answer
  // 'facing' mode
  maxYaw: 25,
  maxPitch: 25,
  maxEye: 0.45,
});

const RAD = Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l);
};

// The head's axes in camera coordinates (x right in the image, y down, z away
// from the camera), from MediaPipe's facial transformation matrix (OpenGL
// convention: y up, z towards the viewer). `normal` points out of the face.
export function headAxes(matrix) {
  const d = matrix?.data ?? matrix;
  if (!d || d.length < 16) return null;
  const r = (i, j) => d[j * 4 + i];
  return {
    normal: [r(0, 2), -r(1, 2), -r(2, 2)],
    right: [r(0, 0), -r(1, 0), -r(2, 0)],
    down: [-r(0, 1), r(1, 1), r(2, 1)],
  };
}

// The physical screen, from the browser's screen size in CSS pixels.
export function screenSize({ screenW, screenH, mac }, k = LAPTOP) {
  const ppi = mac ? k.macCssPxPerInch : k.cssPxPerInch;
  const [lo, hi] = screenW > 2200 ? k.monitorWidthCm : k.laptopWidthCm;
  const w = clamp((screenW / ppi) * 2.54, lo, hi);
  return { w, h: (w * screenH) / screenW, pxPerCm: screenW / w };
}

// A point on the screen (CSS px from its top left) in the gaze model's plane (cm:
// x right in the camera image, which is the user's left; y down from the camera).
export function screenPointCm([sx, sy], env, k = LAPTOP) {
  const { pxPerCm } = screenSize(env, k);
  const x = clamp(sx, 0, env.screenW);
  const y = clamp(sy, 0, env.screenH);
  return [-(x - env.screenW / 2) / pxPerCm, k.cameraAboveCm + y / pxPerCm];
}

// The browser's view of the setup: screen size, whether it's a Mac, where the page
// (or `element`) is on the screen, and whether it's visible. Uses only standard
// properties (screen, window.screenX/Y, inner/outer sizes), the same on Windows,
// macOS, Linux and in Electron. -> env for GazeModel.setEnvironment
export function readBrowserEnv(win = globalThis.window, element = null) {
  if (!win?.screen) return null;
  const scr = win.screen;
  const nav = win.navigator ?? {};
  const platform = nav.userAgentData?.platform ?? nav.platform ?? '';
  const mac = /Mac/i.test(platform);
  // the page's top left on the screen: the window's position plus its frame (the
  // frame is even at the sides and bottom; the rest of it is at the top)
  const side = Math.max(0, (win.outerWidth - win.innerWidth) / 2);
  // this screen's origin among several screens: screen.left/top where the browser
  // has them, else the available area's (which is offset by a taskbar or the macOS
  // menu bar, under 200 px: only a larger offset means another screen)
  const origin = (exact, avail) => exact ?? (Math.abs(avail ?? 0) >= 200 ? avail : 0);
  const pageX = win.screenX - origin(scr.left, scr.availLeft) + side;
  const pageY = win.screenY - origin(scr.top, scr.availTop) + Math.max(0, win.outerHeight - win.innerHeight - side);
  // under Wayland the window's position is never reported (always 0, 0): unknown,
  // unless the window fills the screen anyway
  const fills = win.outerWidth >= scr.availWidth - 8 && win.outerHeight >= scr.availHeight - 8;
  const known = !(/Linux/i.test(platform) && win.screenX === 0 && win.screenY === 0 && !fills);
  const r = element?.getBoundingClientRect?.() ?? { left: 0, top: 0, width: win.innerWidth, height: win.innerHeight };
  return {
    screenW: scr.width,
    screenH: scr.height,
    mac,
    page: known ? { x: pageX, y: pageY } : null,
    area: known ? { x: pageX + r.left, y: pageY + r.top, w: r.width, h: r.height } : null,
    visible: win.document?.visibilityState !== 'hidden',
  };
}

// Where the eyes are (cm, camera coordinates) and which way they look, from one
// face: landmarks (normalized), the transformation matrix, the frame size.
export function eyeRay(landmarks, matrix, W, H, k = LAPTOP, maxEyeDeg = 35) {
  const axes = headAxes(matrix);
  if (!axes || !landmarks?.length) return null;
  const px = (p) => [p.x * W, p.y * H];
  const f = W / 2 / Math.tan((k.hfov / 2) * RAD);
  // distance from the face's apparent width (corrected for turning the head)
  const [a, b] = [px(landmarks[234]), px(landmarks[454])];
  const cosYaw = Math.max(0.5, Math.sqrt(1 - axes.normal[0] ** 2));
  const D = (f * k.faceWidthCm * cosYaw) / Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1]));

  // each eye: the iris between the corners, along the face's right and down axes
  const r2 = norm([axes.right[0], axes.right[1], 0]);
  const d2 = norm([axes.down[0], axes.down[1], 0]);
  const eyes = [
    [33, 133, 468],
    [362, 263, 473],
  ];
  let ax = 0;
  let ay = 0;
  let n = 0;
  let ex = 0;
  let ey = 0;
  for (const [c1, c2, iris] of eyes) {
    const p1 = px(landmarks[c1]);
    const p2 = px(landmarks[c2]);
    const mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
    ex += mid[0] / 2;
    ey += mid[1] / 2;
    if (!landmarks[iris]) continue; // no iris landmarks: head direction only
    const ew = Math.max(1, Math.hypot(p2[0] - p1[0], p2[1] - p1[1]));
    const ip = px(landmarks[iris]);
    const off = [(ip[0] - mid[0]) / ew, (ip[1] - mid[1]) / ew];
    const s = k.eyeWidthCm / k.eyeballCm; // offset (in eye widths) -> sine of the eye's turn
    ax += Math.asin(clamp((off[0] * r2[0] + off[1] * r2[1]) * s, -0.95, 0.95));
    ay += Math.asin(clamp((off[0] * d2[0] + off[1] * d2[1]) * s, -0.95, 0.95));
    n += 1;
  }
  const lim = maxEyeDeg * RAD;
  ax = n ? clamp(ax / n, -lim, lim) : 0;
  ay = n ? clamp(ay / n, -lim, lim) : 0;
  const dir = norm(axes.normal.map((v, i) => v + Math.tan(ax) * axes.right[i] + Math.tan(ay) * axes.down[i]));
  const eye = [((ex - W / 2) / f) * D, ((ey - H / 2) / f) * D, D];
  return { eye, dir, D };
}

// Inverse of eyeRay's eye model, for simulations: the iris offsets (in eye
// widths, along the face's projected right and down axes) that make the eyes look
// along `dir` given the head's axes. Eye turns are limited to maxEyeDeg.
export function irisFor(axes, dir, k = LAPTOP, maxEyeDeg = 35) {
  const fwd = dot(dir, axes.normal);
  const lim = maxEyeDeg * RAD;
  const ax = clamp(Math.atan2(dot(dir, axes.right), fwd), -lim, lim);
  const ay = clamp(Math.atan2(dot(dir, axes.down), fwd), -lim, lim);
  const s = k.eyeWidthCm / k.eyeballCm;
  return { x: Math.sin(ax) / s, y: Math.sin(ay) / s };
}

// angles (radians) of a direction, sideways and up/down, as seen from the eye
// looking towards the camera's plane
const anglesOf = (dir) => [Math.atan2(dir[0], -dir[2]), Math.atan2(dir[1], -dir[2])];

export default class GazeModel {
  constructor({ env, ...options } = {}) {
    this.options = { ...DEFAULT_GAZE, ...options };
    this.setEnvironment(env ?? this.options.env);
    this.bias = [0, 0];
    this.reset();
  }

  reset() {
    this.state = { on: true, flipSince: null, lastT: -Infinity };
    this.fixation = null;
    this.last = null;
  }

  setMode(mode) {
    this.options.mode = mode;
    this.state.flipSince = null;
  }

  // the browser's screen size in CSS pixels, whether it's a Mac, and where the app is
  // (see DEFAULT_GAZE.env and readBrowserEnv)
  setEnvironment(env) {
    this.env = { ...DEFAULT_GAZE.env, ...env };
    this.screen = screenSize(this.env);
    // the app's area in cm (x0 < x1 in the model's x, which runs to the user's left)
    const a = this.env.area;
    if (a && a.w > 0 && a.h > 0) {
      const [xa, ya] = screenPointCm([a.x, a.y], this.env);
      const [xb, yb] = screenPointCm([a.x + a.w, a.y + a.h], this.env);
      this.area = { x0: Math.min(xa, xb), x1: Math.max(xa, xb), y0: ya, y1: yb, cx: (xa + xb) / 2, cy: (ya + yb) / 2 };
    } else this.area = null;
  }

  // a point on the screen (CSS px from its top left) -> cm in the model's plane
  pointCm(screenPx) {
    return screenPointCm(screenPx, this.env);
  }

  // one face frame -> what the model needs (or null)
  features(fi, W, H) {
    if (!fi?.present) return null;
    const raw = fi.raw ?? {};
    const blink = Math.min(raw.eyeBlinkLeft ?? 0, raw.eyeBlinkRight ?? 0);
    if (this.options.mode === 'facing') {
      if (!fi.pose) return null;
      const v = (k) => raw[k] ?? 0;
      const h = (v('eyeLookOutLeft') - v('eyeLookInLeft') + v('eyeLookInRight') - v('eyeLookOutRight')) / 2;
      const up = (v('eyeLookUpLeft') + v('eyeLookUpRight')) / 2;
      return { yaw: fi.pose.yaw, pitch: fi.pose.pitch, h, up, blink };
    }
    const ray = eyeRay(fi.landmarks, fi.matrix, W, H, LAPTOP, this.options.maxEyeDeg);
    return ray ? { ...ray, blink } : null;
  }

  // where on the screen's plane the gaze lands (cm, x right in the camera image,
  // y down from the camera), after the personal offset; null if it never gets there
  target(f) {
    if (!f?.dir || f.dir[2] > -0.05) return null;
    const [tx, ty] = anglesOf(f.dir);
    const [bx, by] = this.bias;
    return [f.eye[0] + f.eye[2] * Math.tan(tx + bx), f.eye[1] + f.eye[2] * Math.tan(ty + by)];
  }

  // this frame alone: true (on screen), false (away) or null (eyes closed / unknown)
  judge(f) {
    if (!f) return null;
    const o = this.options;
    if (f.blink >= o.closed) return null;
    if (o.mode === 'facing') {
      return Math.abs(f.yaw) <= o.maxYaw && Math.abs(f.pitch) <= o.maxPitch && Math.abs(f.h) <= o.maxEye && f.up <= o.maxEye;
    }
    if (this.env.visible === false) return false; // the app isn't on the screen at all
    const p = this.target(f);
    if (!p) return false;
    const A = this.area;
    if (A) {
      // around the middle of the app
      const hx = Math.max(o.minHalfCm, o.centerFrac * (A.x1 - A.x0)) + o.toleranceCm;
      const hy = Math.max(o.minHalfCm, o.centerFrac * (A.y1 - A.y0)) + o.toleranceCm;
      return Math.abs(p[0] - A.cx) <= hx && Math.abs(p[1] - A.cy) <= hy;
    }
    const { w, h } = this.screen;
    const mx = o.marginCm + o.marginFrac * w;
    const my = o.marginCm + o.marginFrac * h;
    const top = LAPTOP.cameraAboveCm;
    return Math.abs(p[0]) <= w / 2 + mx && p[1] >= top - my && p[1] <= top + h + my;
  }

  // smoothed over time: a quick glance doesn't flip it, a blink keeps the last answer
  update(t, f) {
    const o = this.options;
    const s = this.state;
    this.last = f;
    if (this.fixation && f && f.blink < o.closed && f.dir) this.fixation.samples.push({ t, a: anglesOf(f.dir), eye: f.eye });
    const now = this.judge(f);
    if (t - s.lastT > 1000) s.flipSince = null; // after a gap, judge afresh
    s.lastT = t;
    if (now === null || now === s.on) {
      if (now !== null) s.flipSince = null;
      return s.on;
    }
    s.flipSince ??= t;
    if (t - s.flipSince >= (now ? o.onMs : o.offMs)) {
      s.on = now;
      s.flipSince = null;
    }
    return s.on;
  }

  // ---- personal offset ---------------------------------------------------------
  // While a text is shown at `pointCm` ([x, y] in the screen's plane, camera
  // coordinates), collect where the eyes point; finishFixation() takes the place
  // they rested longest as the text's position.
  beginFixation(pointCm) {
    this.fixation = { point: pointCm, samples: [] };
  }

  cancelFixation() {
    this.fixation = null;
  }

  // -> { ok, bias?: [deg, deg], dwellMs?, reason? }; applies the offset when ok
  finishFixation() {
    const fx = this.fixation;
    this.fixation = null;
    if (!fx) return { ok: false, reason: 'Not started' };
    const S = fx.samples;
    if (S.length < 10) return { ok: false, reason: 'Face or eyes not seen clearly' };
    // densest cluster of gaze directions (within 6 deg, about a short text's
    // width at laptop distance): the longest rest
    const r = 6 * RAD;
    let best = null;
    for (const c of S) {
      const near = S.filter((q) => Math.hypot(q.a[0] - c.a[0], q.a[1] - c.a[1]) <= r);
      if (!best || near.length > best.length) best = near;
    }
    const span = (S[S.length - 1].t - S[0].t) / Math.max(1, S.length - 1); // ms per sample
    const dwellMs = best.length * span;
    // resting there for at least a second, and for a good part of the time
    if (dwellMs < 1000 || best.length < 0.4 * S.length) return { ok: false, reason: 'The eyes did not rest anywhere long enough', dwellMs };
    const mean = (fn) => best.reduce((m, q) => m + fn(q), 0) / best.length;
    const seen = [mean((q) => q.a[0]), mean((q) => q.a[1])];
    const eye = [0, 1, 2].map((i) => mean((q) => q.eye[i]));
    const want = [Math.atan2(fx.point[0] - eye[0], eye[2]), Math.atan2(fx.point[1] - eye[1], eye[2])];
    const bias = [want[0] - seen[0], want[1] - seen[1]];
    if (Math.abs(bias[0]) > 20 * RAD || Math.abs(bias[1]) > 20 * RAD) {
      return { ok: false, reason: 'The eyes rested too far from the text', dwellMs };
    }
    this.bias = bias;
    this.state.flipSince = null;
    return { ok: true, bias: bias.map((b) => b / RAD), dwellMs };
  }
}

# Integrating Facial Expression Capture

*Facial expression capture by [Sentien.io](https://sentien.io). Author: Masum Hasan. Apache-2.0.*

This engine watches a webcam and reports **deliberate reactions** (a smile, a nod, a thumbs up, a wave and so on) as events, **one emoji per reaction**. It was built for people talking to an AI avatar, where showing a wrong emoji is worse than missing one. So it is tuned for precision: talking, blinking, glancing away and everyday gesturing produce nothing.

It runs entirely in the browser (or in Electron) on [MediaPipe](https://github.com/google-ai-edge/mediapipe). No video leaves the device.

---

## Install

Requires Node.js 22.12 or newer, and a browser with WebGL2 (any current Chrome, Edge, Firefox or Safari).

```bash
npm install github:sentien-io/Facial-expression
```

`npm install` also downloads the two MediaPipe model files (11.6 MB) into the package's `models/` folder. The engine needs three things served next to your app:

| Asset | Where it is | Size |
| --- | --- | --- |
| MediaPipe runtime | `node_modules/@mediapipe/tasks-vision/` (`vision_bundle.mjs` and `wasm/`) | about 10 MB loaded |
| Hand model | `models/hand_landmarker.task` | 7.8 MB |
| Face model | `models/face_landmarker.task` | 3.8 MB |

Copy them into your app's static files (or serve them from wherever you like) and pass their URLs as `assets`. Or, to try it quickly, use the pinned CDN copies: `assets: CDN_ASSETS`.

## Use

```js
import { createReactionEngine, CDN_ASSETS } from 'facial-expression-capture';

const engine = await createReactionEngine({
  assets: { runtime: '/mediapipe/', handModel: '/models/hand_landmarker.task', faceModel: '/models/face_landmarker.task' },
  gaze: { env: { screenW: screen.width, screenH: screen.height } }, // the screen, for "looking at it"
});

engine.onReaction((ev) => {
  // { id, name: 'thumbs_up', emoji: '👍', label: 'Thumbs up', upgraded: false, ... }
  // ev.upgraded: replace the earlier reaction with the same id (🙂 → 😄, ✋ → 👋)
  show(ev.emoji);
});

// once per camera frame, from a <video> showing getUserMedia({ video: true })
async function loop() {
  await engine.processFrame(video);
  video.requestVideoFrameCallback(loop);
}
loop();
```

The engine analyses at most **15 frames a second** (`fps` option); extra frames are skipped cheaply, so you can call `processFrame` on every video frame. 15 recognises the same reactions as 30 at half the work; below that, fast waves and quick poses are missed or misread. Feed it at least **640×480**: smaller frames save no memory (the trackers resize to 128–256 px themselves) but blur the hands enough to cause false gestures.

MediaPipe runs on the **CPU** first (`delegate: 'auto'`): the same results on every machine and about 130 MB less memory than on the GPU, whose numbers depend on the graphics driver. If the CPU takes more than 60 ms a frame on average (too close to the 66 ms that 15 frames a second allow), the engine moves to the GPU by itself; `engine.delegate` tells which is in use. Pass `delegate: 'CPU'` or `'GPU'` to fix it.

Create **one engine per page** and reuse it (call `engine.close()` when you're done): each one holds GPU resources for two trackers, and browsers allow only a few.

`processFrame` also returns the frame's `state`: `{ talking, faces, live, onScreen, attending, hands, ... }`, useful to tell the user why nothing shows (for example "looking away").

**The first 5 seconds (recommended).** Show a short text the person will read, and tell the engine where it is on the screen. Where the eyes rest longest is taken to be the text, which corrects for the person's own eyes:

```js
engine.gaze.beginFixation([xCm, yCm]); // the text's centre on the screen, see app/app.js textPointCm()
setTimeout(() => engine.gaze.finishFixation(), 5000);
```

**Already running MediaPipe?** Use the recognizer alone and feed it your results (hands from HandLandmarker, faces from FaceLandmarker with blendshapes and transformation matrices):

```js
import { ReactionRecognizer } from 'facial-expression-capture';
const rec = new ReactionRecognizer();
const { events, state } = rec.update({ hands, face, width, height, timestamp });
```

**Recorded video** (people looking at an interviewer, not at your screen): `engine.gaze.setMode('facing')`.

### Settings

```js
engine.setSensitivity(0.7);           // overall: 0 strict … 0.5 as tuned … 1 sensitive
engine.setSensitivity('smile', 0.8);  // one reaction, on top of the overall setting
engine.setEnabled('fist', false);     // never show ✊
```

Sensitivity scales each reaction's thresholds (how big, how long, how many swings). Each 0.5 step of either slider changes them about 2×.

---

## How a reaction is chosen

```mermaid
flowchart LR
  F[Camera frame] --> MP[MediaPipe<br/>hands and up to 3 faces]
  MP --> P{Prominent live face?}
  P -- "no (poster, photo,<br/>nobody)" --> X[Nothing from the face]
  P -- yes --> G{Looking at<br/>the screen?}
  G -- no --> Y[Nothing at all]
  G -- yes --> D[Detectors<br/>face, head, hands]
  MP --> D
  D --> E{Emit?}
  E --> R[One emoji]
```

1. **One person.** Up to three faces are tracked. A face counts once it has moved (shifted, turned, blinked) within 2 s, so posters and photos never count. The largest live face (the closest) is followed.
2. **Looking at the screen.** A common laptop is assumed: the webcam centred above the screen, whose size comes from the browser. The distance comes from the face's size in the image, the gaze from the head's direction plus each iris's position between the eye's corners. Where that gaze meets the screen's plane must be on the screen (with a margin). Glances under 0.3 s are ignored.
3. **Talking.** When the mouth keeps changing shape (jaw or lips), mouth-based expressions don't count, hand poses need longer, and nods need a bigger movement.
4. **Baseline.** Face signals are compared with the person's own face over the last 8 s, so a resting smile isn't a smile.
5. **Detectors** look for each reaction as an event over time (below).
6. **Emitting** has its own checks:

```mermaid
flowchart TD
  C[A detector sees a reaction] --> A{Switched on?}
  A -- yes --> B{Looking at the screen?<br/>or, for hands, in the last 2 s}
  B -- yes --> R{Same reaction in<br/>the last 2.5 s?}
  R -- no --> H{Same emoji in<br/>the last minute?}
  H -- no --> G{Another face reaction<br/>in the last 1.2 s?}
  G -- no --> OK[Emit once]
  A -- no --> DROP[Drop it, don't delay it]
  B -- no --> DROP
  R -- yes --> DROP
  H -- yes --> DROP
  G -- yes --> DROP
```

Each reaction is emitted **once per occurrence**: a long smile is one 🙂, ten seconds of applause is one 👏. A smile that grows is **upgraded in place** (🙂 → 😀 → 😄 → 😂, same `id`), and a ✋ that turns into a wave becomes 👋.

**With the mouth open, the eyes decide:**

```mermaid
flowchart LR
  O[Mouth open] --> W{Eyes}
  W -- "wider than usual,<br/>brows shoot up" --> S["😮 surprise"]
  W -- "mostly closed, opened slowly,<br/>tall, no smile before" --> Yw["🥱 yawn"]
  W -- "open, after a smile,<br/>jaw bouncing" --> L["😄 laughing → 😂"]
```

---

## Reactions

| Group | Emoji | Name | What it takes |
| --- | --- | --- | --- |
| Face | 🙂 😊 😀 😁 | `smile` `smile_eyes` `grin` `beaming` | A smile held while not talking; smiling eyes, teeth, or both decide which |
| | 😄 😂 | `laugh_open` `laugh` | After a smile: the jaw bouncing, eyes open; 😂 when big and long |
| | 😮 | `surprise` | Brows shoot up with the eyes widening (or a large brow raise alone) |
| | 😕 😞 😠 | `confused` `sad` `angry` | Brows down; inner brows up with a pout; brows hard down with tension. Held, not while talking |
| | 😉 😏 🥱 | `wink` `smirk` `yawn` | One eye closed; one mouth corner up; a slow, tall, held yawn with the eyes closing |
| Head | ✅ ❌ | `nod` `head_shake` | Quick, even swings (3°+); one quick nod down and up counts |
| Hand and face | 🤔 🤦 🫡 | `thinking` `facepalm` `salute` | Hand on the chin; a flat hand over the eyes; a flat hand level at the temple |
| | 🤫 🫢 🤭 😘 | `shush` `shocked` `laugh_covered` `blow_kiss` | Finger on the lips; hand over the mouth with a shocked look or while laughing; a kiss blown off the fingertips |
| One hand | 👍 👎 ✌️ ☝️ ✋ 🖖 ✊ 🤘 🤟 🤙 👌 🫰❤️ 🤌 | `thumbs_up` `thumbs_down` `victory` `pointing_up` `open_palm` `vulcan` `fist` `rock_on` `love_you` `call_me` `ok` `finger_heart` `pinched` | The pose held still and raised (or shown and taken back). ✋ and 🖖 need the palm towards the camera |
| | 👋 🙋 | `wave` `raise_hand` | An open hand swinging side to side; an open hand brought up above the forehead |
| Two hands | 👏 🙏 🙌 🫶❤️ 🙈 | `clap` `pray` `celebrate` `heart_hands` `see_no_evil` | Palms meeting repeatedly; palms together; both raised; fingertips forming a heart; both over the eyes |

Labels, emoji and groups are in `REACTIONS` (`src/catalog.js`). Events carry the emoji as text; to look the same on every system (older ones, such as Windows 10, lack newer emoji like 🫡 🫢 🫰 🫶), show them as images: `app/emoji.js` has `emojiHTML(emoji, label)` and `app/emoji/` the 43 Noto Emoji SVGs (Apache-2.0). `node scripts/fetch-emoji.mjs` fetches them again after adding a reaction.

---

## Files

| Path | What it is |
| --- | --- |
| `src/index.js` | The public API |
| `src/engine.js`, `src/vision.js` | Camera frames in, reactions out; loading MediaPipe |
| `src/recognizer.js` | The core: one frame at a time, settings, emitting |
| `src/face/` | Expressions, head gestures, face selection, gaze, head pose |
| `src/hands/` | Hand shape reading, the pose catalog, hand gestures over time |
| `src/frame.js`, `src/signals.js`, `src/catalog.js` | Per-frame analysis, time-series helpers, the reaction list |
| `app/` | The ready-made app (browser and desktop) |
| `desktop/` | The Electron window around the app |
| `test/` | Tests and the face/hand simulator (`npm test`) |

## Platforms

Pure JavaScript with no native code: the engine runs in any browser with WebGL2 and WebAssembly, on Windows, macOS and Linux. The desktop app (`npm run desktop`, or the Windows `.exe` from the releases) is the same app in an Electron window. Typical cost: 20–40 ms per frame for MediaPipe on a laptop GPU, about 0.2 ms for the reaction logic.

## Acknowledgements and licences

| Used | Version | Licence |
| --- | --- | --- |
| [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) and its Hand Landmarker and Face Landmarker models (Google) | 0.10.14; models float16 v1 | Apache-2.0 |
| [Noto Emoji](https://github.com/googlefonts/noto-emoji) images (app/emoji/; the engine itself only returns emoji text) | v2.051 | Apache-2.0 |
| [IBM Plex Sans](https://github.com/IBM/plex) and [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) fonts (app/fonts/, via Fontsource) | 5.3.0 | OFL-1.1 |
| [Electron](https://www.electronjs.org/) (desktop app only) | 45.3.2 | MIT |
| [electron-builder](https://www.electron.build/) (building the app only) | 26.18.1 | MIT |

The idea of reading a hand pose as finger curls and directions comes from [fingerpose](https://github.com/andypotato/fingerpose) by Andreas Schallwig (MIT). This project's implementation is its own; no fingerpose code is included.

This project is licensed under the Apache License 2.0. See `LICENSE` and `NOTICE`.

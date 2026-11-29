# Facial Expression Capture

**[Facial expression capture by Sentien.io](https://sentien.io)** · by Masum Hasan · Apache-2.0

[![CI](https://github.com/sentien-io/Facial-expression/actions/workflows/ci.yml/badge.svg)](https://github.com/sentien-io/Facial-expression/actions/workflows/ci.yml)

Your webcam turns deliberate reactions into emoji, **one emoji per reaction**: a smile, a laugh, a nod, a thumbs up, a wave, a heart. It was built for people talking to an AI avatar, so it is tuned for **precision**: talking, blinking, glancing away and everyday gesturing show nothing, and a missed reaction is preferred to a wrong one.

Everything runs on your computer. No video is uploaded.

## Download

**Windows:** get `FacialExpressionCapture-<version>.exe` from [Releases](https://github.com/sentien-io/Facial-expression/releases) and double-click it. It's one portable file that opens in its own window; there's nothing to install. Windows may warn that the app isn't signed: choose **More info → Run anyway**.

## Run from source (Windows, macOS, Linux)

Needs [Node.js](https://nodejs.org/) 20 or newer.

```bash
npm install          # also downloads the two MediaPipe models into models/
npm run desktop      # the app in its own window
npm start            # or in your browser: http://localhost:5173/
npm test             # the test suite
```

Build the app yourself: `npm run build:win` (a single `.exe` in `dist/`), `npm run build:mac` or `npm run build:linux`.

## What it recognises

42 reactions. Every one can be switched off, and has its own sensitivity (in the app: **Reactions and sensitivity**).

| | |
| --- | --- |
| Face | 🙂 😊 😀 😁 😄 😂 😮 😕 😞 😠 😉 😏 🥱 |
| Head | ✅ nod, ❌ head shake |
| Hand and face | 🤔 🤦 🫡 🤫 🫢 🤭 😘 |
| One hand | 👍 👎 ✌️ ☝️ ✋ 🖖 ✊ 🤘 🤟 🤙 👌 🫰❤️ 🤌 👋 🙋 |
| Two hands | 👏 🙏 🙌 🫶❤️ 🙈 |

## How it decides

- **One person:** the closest live face is followed. Posters and photos never move, so they never count.
- **Only while you look at the screen.** A common laptop is assumed (webcam centred above the screen). Your distance comes from your face's size, your gaze from your head and irises. A short text at the start learns your own eyes; there are no calibration dots.
- **Not while you talk:** the mouth changing shape gates mouth-based expressions.
- **Against your own resting face:** a resting smile isn't a smile.
- **Once per reaction:** a long smile is one 🙂, and the same emoji isn't repeated within a minute. A growing smile is upgraded in place (🙂 → 😄), and a ✋ that turns into a wave becomes 👋.

The full logic, with diagrams, the list of reactions and how to use the engine in another app, is in **[docs/INTEGRATION.md](docs/INTEGRATION.md)**.

## Tested on

- 109 automated tests (`npm test`): every reaction scripted through a face and hand simulator, plus the tricky negatives (talking, glances, posters, a second person, signing, clasped hands, gestures in front of the face, camera cuts).
- 72 simulated minutes of natural conversation (talking, blinks, small smiles, glances, gesturing): no reactions.
- About 8 minutes of freely licensed real footage from Wikimedia Commons (interviews and sign language): no false reactions. A real waving clip: 👋 within half a second. Real photos of palms and backs of hands: all told apart. `tools/eval.html` reruns recorded videos through the engine.

## Project layout

| Path | |
| --- | --- |
| `src/` | The engine (plain JavaScript modules, no build step) |
| `app/` | The app: camera view, reactions, settings |
| `desktop/` | The Electron window for the desktop app |
| `test/` | Tests and the simulator |
| `tools/eval.html` | Evaluation on recorded videos |
| `scripts/` | Local server, model download, icon |
| `docs/` | Integration guide and release notes |

## Releasing

Push a version tag (`git tag v1.0.0 && git push origin v1.0.0`). GitHub Actions tests the code, builds the Windows `.exe` and publishes a release with the notes in `docs/releases/<tag>.md`.

## Licence and acknowledgements

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Copyright 2026 Sentien.io. Author: Masum Hasan.

Built on [MediaPipe](https://github.com/google-ai-edge/mediapipe) (Apache-2.0, `@mediapipe/tasks-vision` 0.10.14 and its hand and face models). The desktop app uses [Electron](https://www.electronjs.org/) 45.3.2 and [electron-builder](https://www.electron.build/) 26.18.1 (both MIT). The finger curl-and-direction idea for hand poses comes from [fingerpose](https://github.com/andypotato/fingerpose) (MIT); no fingerpose code is included.

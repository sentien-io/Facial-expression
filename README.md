<p align="center"><img src="build/icon.png" width="112" alt="" /></p>

<h1 align="center">Facial Expression Capture</h1>

<p align="center"><b>Your webcam turns deliberate reactions into emoji, one emoji per reaction.</b><br />Smile, laugh, nod, wave, give a thumbs up or a heart: it shows. Talking and fidgeting don't.</p>

<p align="center">
  <a href="https://github.com/sentien-io/Facial-expression/releases/latest/download/FacialExpressionCapture-Windows.exe"><img src="https://img.shields.io/badge/Download_for_Windows-2b4cdb?style=for-the-badge" alt="Download for Windows" /></a>
  <a href="https://github.com/sentien-io/Facial-expression/releases/latest/download/FacialExpressionCapture-macOS.dmg"><img src="https://img.shields.io/badge/Download_for_macOS-2b4cdb?style=for-the-badge" alt="Download for macOS" /></a>
  <a href="https://github.com/sentien-io/Facial-expression/releases/latest/download/FacialExpressionCapture-Linux.AppImage"><img src="https://img.shields.io/badge/Download_for_Linux-2b4cdb?style=for-the-badge" alt="Download for Linux" /></a>
  <br />
  <sub>Windows: 122 MB &emsp; macOS: 238 MB &emsp; Linux: 141 MB</sub>
</p>

<p align="center">Free and open source · runs offline · no video leaves your computer<br /><a href="https://github.com/sentien-io/Facial-expression/releases/latest">All downloads and release notes</a></p>

<p align="center">
  <b>Facial expression capture by <a href="https://sentien.io">Sentien</a>™</b> · by Masum Hasan · Apache-2.0<br />
  <a href="https://github.com/sentien-io/Facial-expression/releases/latest"><img src="https://img.shields.io/github/v/release/sentien-io/Facial-expression?label=latest%20release" alt="Latest release" /></a>
  <a href="https://github.com/sentien-io/Facial-expression/actions/workflows/ci.yml"><img src="https://github.com/sentien-io/Facial-expression/actions/workflows/ci.yml/badge.svg" alt="Tests" /></a>
</p>

---

It was built for people talking to an AI avatar, so it is tuned for **precision**: talking, blinking, glancing away and everyday gesturing show nothing, and a missed reaction is preferred to a wrong one. Everything runs on your computer; no video is uploaded.

## Download

| System | Download | Size | How to open |
| --- | --- | --- | --- |
| **Windows** 10 or 11 | [FacialExpressionCapture-Windows.exe](https://github.com/sentien-io/Facial-expression/releases/latest/download/FacialExpressionCapture-Windows.exe) | 122 MB | Double-click it. It's one file: nothing to install. |
| **macOS** 12 or later, Intel and Apple Silicon | [FacialExpressionCapture-macOS.dmg](https://github.com/sentien-io/Facial-expression/releases/latest/download/FacialExpressionCapture-macOS.dmg) | 238 MB | Open it and drag the app to Applications. |
| **Linux** x64 | [FacialExpressionCapture-Linux.AppImage](https://github.com/sentien-io/Facial-expression/releases/latest/download/FacialExpressionCapture-Linux.AppImage) | 141 MB | Make it executable (`chmod +x FacialExpressionCapture-Linux.AppImage`), then run it. |

These links always get the newest version. Older versions are on the [Releases](https://github.com/sentien-io/Facial-expression/releases) page.

The apps aren't code-signed yet, so the first time:
- **Windows** may say it protected your PC: choose **More info → Run anyway**.
- **macOS** may say the app can't be checked: right-click it, choose **Open**, then **Open** again.

Then press **Start camera** and allow the camera. Look at the circle that appears for 4 seconds while the app learns where it is on your screen.

## Run from source (Windows, macOS, Linux)

Needs [Node.js](https://nodejs.org/) 22.12 or newer.

```bash
npm install          # also downloads the two MediaPipe models into models/
npm run desktop      # the app in its own window
npm start            # or in your browser: http://localhost:5173/
npm test             # the test suite
```

Build the app yourself: `npm run build:win` (a single `.exe` in `dist/`), `npm run build:mac` or `npm run build:linux`.

## What it recognises

42 reactions. Every one can be switched off, and has its own sensitivity; you can also choose how soon the same emoji may show again (1 minute by default). In the app: **Reactions and sensitivity**, or point at an emoji in the row of recent reactions to change just that one. The settings can be saved to a JSON file and loaded again (also on another computer).

| | |
| --- | --- |
| Face | 🙂 😊 😀 😁 😄 😂 😮 😕 😞 😠 😉 😏 🥱 |
| Head | ✅ nod, ❌ head shake |
| Hand and face | 🤔 🤦 🫡 🤫 🫢 🤭 😘 |
| One hand | 👍 👎 ✌️ ☝️ ✋ 🖖 ✊ 🤘 🤟 🤙 👌 🫰❤️ 🤌 👋 🙋 |
| Two hands | 👏 🙏 🙌 🫶❤️ 🙈 |

## How it decides

- **One person:** the closest live face is followed. Posters and photos never move, so they never count.
- **Only while you look at the app.** A common laptop is assumed (webcam centred above the screen). Your distance comes from your face's size, your gaze from your head and irises, and the app window's place on the screen from the browser (on every system). Looking at another window gives nothing. A circle to look at for 4 seconds at the start learns your own eyes.
- **Hands at your face aren't gestures:** adjusting glasses, resting your chin on your hand, a hand at your mouth while thinking, or scratching your head show nothing (the hand-and-face reactions such as 🤔 and 🤦 still count).
- **Not while you talk:** the mouth changing shape gates mouth-based expressions.
- **Against your own resting face:** a resting smile isn't a smile.
- **Once per reaction:** a long smile is one 🙂, and the same emoji isn't repeated within a minute (adjustable). A growing smile is upgraded in place (🙂 → 😄), and a ✋ that turns into a wave becomes 👋.

The full logic, with diagrams, the list of reactions and how to use the engine in another app, is in **[docs/INTEGRATION.md](docs/INTEGRATION.md)**.

## Tested on

- 109 automated tests (`npm test`): every reaction scripted through a face and hand simulator, plus the tricky negatives (talking, glances, posters, a second person, signing, clasped hands, gestures in front of the face, camera cuts).
- 72 simulated minutes of natural conversation (talking, blinks, small smiles, glances, gesturing): no reactions.
- About 8 minutes of freely licensed real footage from Wikimedia Commons (interviews and sign language): no false reactions. A real waving clip: 👋 within half a second to a second, as soon as the first full motion is done. Real photos of palms and backs of hands: all told apart. `tools/eval.html` reruns recorded videos through the engine.

## Project layout

| Path | |
| --- | --- |
| `src/` | The engine (plain JavaScript modules, no build step) |
| `app/` | The app: camera view, reactions, settings, emoji images |
| `desktop/` | The Electron window for the desktop app |
| `test/` | Tests and the simulator |
| `tools/eval.html` | Evaluation on recorded videos |
| `scripts/` | Local server, model and emoji downloads, icon |
| `docs/` | Integration guide and release notes |

## Releasing

Set the version in `package.json`, add `docs/releases/v<version>.md`, then push a tag (`git tag v1.2.0 && git push origin v1.2.0`). GitHub Actions tests the code on all three systems, builds the Windows, macOS and Linux apps, and publishes a release with them and the notes. The files keep fixed names, so the download links above always get the newest release. To try the builds without publishing, run the Release workflow by hand from the Actions tab.

## Licence and acknowledgements

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Copyright 2026 Sentien.io. Author: Masum Hasan.

Built on [MediaPipe](https://github.com/google-ai-edge/mediapipe) (Apache-2.0, `@mediapipe/tasks-vision` 0.10.14 and its hand and face models). The app bundles its fonts (IBM Plex Sans and Bricolage Grotesque, OFL-1.1) and emoji images, so it looks the same on Windows, macOS and Linux. Emoji images are from [Noto Emoji](https://github.com/googlefonts/noto-emoji) (Apache-2.0, release v2.051), so every system shows the same emoji. The desktop app uses [Electron](https://www.electronjs.org/) 45.3.2 and [electron-builder](https://www.electron.build/) 26.18.1 (both MIT). The finger curl-and-direction idea for hand poses comes from [fingerpose](https://github.com/andypotato/fingerpose) (MIT); no fingerpose code is included.

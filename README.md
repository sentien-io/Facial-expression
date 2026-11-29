# Conversation reactions: camera to emoji

This project watches a person who is talking to an AI avatar, through the camera. Whenever
they deliberately react (smile, laugh, nod, give a thumbs up, wave and so on), it emits that
reaction once, as one emoji. Normal conversation movements (talking, blinking, glancing
away, gesturing) produce nothing.

It's built for **precision**: missing a reaction is acceptable, showing a wrong one is not.

```powershell
npm start
```

Open http://localhost:5173/ and choose **Start camera**. The first time, a dot on the screen
shows the app where the screen is (about 15 seconds, can be skipped). Only detected
reactions appear on screen.

```powershell
npm test
```

## Reactions it detects

| Kind | Reactions | Evidence |
| --- | --- | --- |
| Smiles (one event, upgraded as it grows) | 🙂 smile → 😊 warm smile (closed, smiling eyes) / 😀 grin (teeth) → 😁 beaming (teeth and smiling eyes) → 😄 laughing (open mouth, jaw bouncing) → 😂 laughing hard (big, long, bouncing laugh) | Face |
| Other face | 😮 surprise, 😕 confused, 😞 sad, 😠 angry, 😉 wink, 😏 smirk, 🥱 yawn | Face |
| Head | ✅ nod (yes), ❌ head shake (no) | Head movement |
| One hand, held | 👍 👎 ✌️ ☝️ ✋ ✊ 🤘 🤟 🤙 👌 🫰❤️ finger heart, 🤌 pinched fingers | Hand pose held still, or shown and taken back |
| One hand, moving | 👋 hi (one right-left cycle is enough), 🙋 raise hand (brought up above the forehead) | Movement |
| Hand and face | 🤫 shush, 🤔 hand on chin, 🤦 facepalm, 😘 blow a kiss, 🫡 salute, 🫢 hand over mouth (shocked), 🤭 laugh behind a hand | Hand position relative to the face |
| Two hands | 👏 clap, 🙏 thank you, 🙌 celebrate, 🫶❤️ heart hands (fingertips meeting at the top and thumbs at the bottom, or the other way round), 🙈 hands over eyes | Both hands |

**Negative expressions are deliberately hard to trigger.**

| Reaction | What it needs |
| --- | --- |
| 😞 sad | Inner brows raised (outer brows not) plus a frown, pout or pressed lips, held for 1.2 s |
| 😠 angry | Brows pulled hard down plus visible tension (squint, sneer, pressed lips or frown), held for 1 s |
| 😕 confused | Brows lowered without tension |

Faces in between these patterns produce nothing. None of the three is reported while the
person is talking.

## Who counts, and when

- **One person: the prominent live face.** Up to three faces are tracked. A face only counts
  once it has moved (shifted, turned, blinked or changed expression) within 2 s. Posters,
  photos and faces on a screen behind the user never move, so they are ignored. Of the live
  faces, the largest (closest to the camera) is followed. Another live face takes over only
  if it is clearly larger (1.3×) for a second.
- **Only while looking at the screen.** Gaze is head direction plus eye direction (MediaPipe's
  head pose and its eye-look blendshapes). Reactions are emitted only while the user looks at
  the screen.
  - Glances away shorter than 0.3 s don't count, and blinks keep the last answer.
  - Hand reactions also count if the eyes were on the screen within the last 2 s and the face
    is now hidden (hands in front of it, as in 🙈 or 🤦). If the face is visible and looking
    away, nothing counts.
- **Calibration** (first start, or ⋯ → Recalibrate). A dot is shown:
  1. in the middle: the "looking at the screen" direction;
  2. still in the middle while the user turns their head a little: the eyes turn the other
     way to stay on the dot, which gives how many degrees one unit of eye movement is, and
     its sign;
  3. in the four corners: the screen's extent, with a margin.

  It's saved in the browser for next time. Without calibration, a conservative default is
  used: head within 25° of the camera, eyes not turned far away.

## How a sequence becomes one emoji

- **No repeats within a minute.** An emoji shown in the last 60 s isn't shown again
  (`historyMs`). A smile blocked this way can still appear if it grows into a different
  category, for example 😄.
- **Both hands are equal.** Every hand pose is scored in two views of the hand: MediaPipe's
  3D world landmarks and the 2D image landmarks. The better match counts.
  - The 3D view reads fingers pointing at the camera well, but its depth isn't
    mirror-symmetric. Mirrored real photos lost up to 1.7 points of score (✌️ 10.0 → 8.6,
    ☝️ 10.0 → 8.3).
  - With both views, every test photo scores the same for both hands.
- **Shown and taken back.** A hand that rises into view or enters the frame, holds a shape,
  then goes back is being shown on purpose. During such a show:
  - distinctive poses (👍 👎 ✌️ 👌 🤘 🤟 🤙 🫰 🤌 🤫) count with a slightly less perfect
    shape (8.8 instead of 9.2) and a 0.2 s hold;
  - if the hand returns before a pose fired, the pose it mostly held (at least 0.25 s) is
    reported then.

  This doesn't apply while talking, or to ✋ ✊ ☝️, which are common in everyday gesturing.
- **Face expressions are decided once settled.** Smile categories are only decided when the
  mouth has stopped changing shape, so a yawn opening (lips apart, stretched corners) never
  shows as 😀 or 😁.
- **With the mouth open, the eyes decide.**

  | Open mouth plus | Is |
  | --- | --- |
  | Eyes relatively closed for most of it, opening slowly (0.25 s or more), wide and steady | 🥱 yawn |
  | Eyes open (smiling, not shut), the jaw bouncing | 😄 / 😂 laughter |
  | Eyes wider than usual, brows shooting up | 😮 surprise |

  A jaw drop with the eyes closing is never surprise, and a bouncing laugh with the eyes
  shut is never laughter.

Each reaction is treated as an **event**. A smile that rises, holds and fades is one 🙂. A
thumbs up held for five seconds is one 👍. Ten seconds of applause is one 👏.

- **Per-person baseline.** Face signals are compared against the person's own face over the
  last 8 seconds, so a small deliberate smile counts but a resting smile doesn't. The
  baseline freezes during an expression, and it resets when a different face appears (a
  camera cut, or another person sitting down).
- **Talking detection.** While the mouth keeps changing shape like speech, until 0.9 s after
  its last movement. That is the jaw moving up and down, or the lips and mouth corners
  switching between shapes several times a second (many people barely move the jaw when
  they talk: in one interview the jaw stayed at 0.00–0.03 while the lips went 0.5 → 0.1 →
  0.4). While talking:
  - smiles and surprise don't count, because they are part of talking;
  - held hand poses need longer;
  - nods and shakes need more swings and a bigger movement, also right after talking (the
    head keeps moving as a sentence ends).

  A jaw bouncing under a big smile with smiling eyes is laughter, not talking.
- **Upgrades, not duplicates.** A smile that turns into a laugh is reported once as 🙂 and
  then upgraded to 😄 or 😂, with the same event ID.
- **Fast movement still counts.** Motion blur can smear the fingers for a frame or two, so
  for waves "open hand" is judged over the last 0.6 s, and low-confidence frames still count
  for position. A 5 Hz wave with blurred frames is detected.
- **Movement means oscillation.** Nods, shakes, waves and claps are tracked as swings,
  each timed by its movement (20–80% transit), so pauses and jitter don't count.
  - **Nods and shakes** have the same sensitivity: 3° swings, each half under 0.5 s and
    similar in size, so slow drifting or a glance aside and back doesn't count.
  - **Nods:** three swings, or a single quick nod of 4.5° that returns within a second.
  - **Shakes:** three swings, or four if they are under 5° (small sideways wobbles are
    common).
  - **Waves:** one right-left cycle counts, as long as the hand doesn't drift sideways overall
    (judged by a straight-line trend through its sideways positions). While talking (signing,
    for example), more swings and a steadier, open hand are needed.
- **Transitions are ignored.** A hand pose must be held still: about 0.3 s for most poses,
  0.45–0.8 s for ones people also make by accident (☝️, ✊, and ✋, which often starts a
  wave or a raised hand). The pose must be held on the very frame it fires. The fist passed
  through on the way to 👍 is never reported.
- **Lookalikes are separated by geometry.**
  - A 👍 needs a tight fist with the thumb standing clear of the index finger. A finger
    heart tucks the thumb against the bent index finger, and a cupped gesturing hand isn't
    a fist.
  - ✋ needs spread fingertips; bunched fingertips are 🤌.
  - 🤔 (hand on chin) needs a thinker pose with one hand, so a heart held near the chin
    stays 🫶.
  - 🤦 needs a relaxed flat hand laid on the face: fingers up across the forehead, covering
    an eye, at the face's own depth (a hand held out towards the camera looks much bigger
    than the face). A pose such as ✌️ 👍 ✊ shown in front of the face isn't a facepalm.
  - 🤭 needs a smile going in and smiling eyes above the hand; 🫢 needs a shocked look
    (brows up or eyes wide) without the smile.
- **One at a time.**
  - Face expressions are at least 1.2 s apart. A blocked one is dropped, not delayed.
  - The same reaction can't repeat within 2.5 s.
  - Continuous reactions (clapping, waving, nodding) fire once per episode.

## Using it in code

```js
import { createActionEngine } from './actions/index.js';

const engine = await createActionEngine({ calibration: saved }); // camera models (hands + faces)
engine.onAction((ev) => {
  // ev: { id, name: 'smile', emoji: '🙂', label: 'Smile', evidence: ['face'], upgraded }
  // if ev.upgraded, replace the earlier event with the same id (🙂 -> 😄)
});

// once per camera frame
const { state } = await engine.processFrame(videoElement);
// state: { talking, faces, live, onScreen, attending, calibrated, hands, ... }

// gaze calibration, while frames keep being processed
engine.gaze.beginCalibration();
engine.gaze.step('center'); // then 'follow', 'tl', 'tr', 'br', 'bl', each while the dot is there
const { ok, calibration, reason } = engine.gaze.finishCalibration(); // save `calibration`
```

`ActionRecognizer` (the rules) has no browser dependency. It takes MediaPipe result objects,
so it runs in Node for testing. `recognizer.disabled` is a set of action names that are
never emitted. `FaceSelector` and `GazeModel` can also be used on their own.

## Testing

**Automated (`npm test`, 114 tests):**
- Unit tests for the hand library, face expression rules, head pose, baseline, oscillation
  tracker, face selection and gaze calibration (the eye gain and its sign are recovered for
  simulated people with different eyes).
- Scripted scenarios, one per reaction, run through a 30 fps simulator. Each must produce
  exactly that one emoji. Simulated faces sway slightly, as live people do.
- Tricky negatives:
  - a poster face (even a bigger one), a slideshow, a second person further back;
  - looking away from the screen, while smiling or giving a thumbs up;
  - blinks, half blinks and winks with the head turned;
  - brow raises for emphasis while talking;
  - reading notes;
  - smiling while talking, including talking with the lips while the jaw stays still;
  - a head bob right as speech ends;
  - a glance aside;
  - a hand passing the chin;
  - poses and a held-out hand in front of the face (not 🤦);
  - an open mouth with the eyes open or wide (not 🥱), a jaw drop with the eyes closing (not
    😮), laughing with the eyes shut;
  - signing-style hand motion;
  - clasped hands;
  - camera cuts;
  - gestures while turned away.
- A conversation-noise generator (talking, blinks, small smiles, brow emphasis, glances down
  and aside with the eyes leading, gesturing). Eight minutes across four seeds must produce
  zero reactions. During development, 72 simulated minutes across 24 seeds also produced
  zero.

**Real recordings (`demo/eval.html`).** This page runs recorded video through the full
engine frame by frame. All clips are freely licensed and from Wikimedia Commons.

| Recording | First version | Now (camera only) |
| --- | --- | --- |
| Nigerian Sign Language, 3 clips (22 s, fluent signing while mouthing words) | 🙂 👋 😘 | nothing |
| Interview, Michael Kende (90 s) | nothing | nothing |
| Interview, Royal Society (150 s: two people, camera cuts, expressive speaker, gesturing) | 14 emojis | nothing |
| Interview, WoA (120 s: profile view, clasped hands) | 👍 × 5 | nothing |

With the microphone gone, talking had to be seen rather than heard. The first camera-only
run gave four false reactions (😀 🙂 🙂 while the speakers talked, ✅ from a signer's head
bob as she finished signing). Watching the whole mouth shape, not only the jaw, fixed them.
The one correct reaction the microphone version found (the Royal Society interviewer's
listening 🙂 at about 123 s) is now missed.

Each false positive in the first version was traced and fixed, with a regression test:

| Problem | Fix |
| --- | --- |
| Signing looked like waving | A wave must be rhythmic, centred and raised |
| Mouthing near the fingers looked like 😘 | 😘 isn't checked while talking, and needs a strong pucker |
| Camera cuts compared one person against another's baseline | The baseline resets on a face jump |
| An expressive speaker's smiles counted | Smiles count only while not talking |
| Clasped, cupped or lap-resting hands looked like 👍 | Poses need a near-perfect score, must be raised and steady, and hands must not touch |
| Head bobbing while speaking looked like nodding | Talking is judged over the whole movement |
| Gestures made while turned to someone else counted | Reactions need the eyes on the screen |

Real photos were run as the left hand and the right hand (mirrored), next to a real face,
through the full engine:

| Pose | Time to show, one hand / other hand |
| --- | --- |
| 👍 | 0.27 / 0.23 s |
| ✌️ | 0.30 / 0.27 s |
| 🫰❤️ | 0.30 / 0.27 s |
| ☝️ | 0.47 / 0.53 s |
| 🫶❤️ | 0.50 / 0.57 s |

Missing reactions is the accepted trade-off. In one signing clip, a real smile is not
reported because she was mouthing words at the same time.

## Speed and size

| Part | Size or speed |
| --- | --- |
| Our code | About 145 KB of plain JavaScript, comments included, no dependencies |
| Rules | About 0.2 ms per frame |
| Camera runtime and models | About 21 MB (MediaPipe vision runtime, hand model 7.8 MB, face model 3.8 MB) |
| Camera tracking (this machine, GPU) | About 18–28 ms per frame with a face and hands in view |

The browser caches all downloads after the first visit.

## Layout

| Path | What it is |
| --- | --- |
| `actions/` | The action recogniser, face selection, gaze model, catalogue, signal helpers and browser engine (main entry) |
| `emoji/` | Per-frame analysis: hand catalogue, quality gates, face features; the shared MediaPipe vision tasks |
| `facepose/` | Face expression features, head pose, rule descriptions |
| `fingerpose/` | Hand pose library (a fingerpose port, with the straight-finger bug fixed) |
| `demo/index.html` | Minimal app: camera view, gaze calibration, and the emoji when a reaction happens |
| `demo/bench.html` | Developer bench for single poses: every score, gate and finger curl |
| `demo/eval.html` | Offline evaluation on recorded videos |
| `test/` | Node tests and the simulator (`sim.js`) |

## Known limits

- **Gaze is approximate.** Webcam gaze from blendshapes is good to roughly 5–10°, enough
  for "screen or not" but not for where on the screen. Moving far from where calibration
  was done (another seat, a different monitor) needs a recalibration.
- **Surprise vs fear.** Lowered brows and frowns vary too much between people, and surprise
  vs fear is ambiguous. 😮 means "brows shot up", and there is no 😨.
- **Tuned on limited data.** Thresholds were tuned on simulated data, small FER2013 face
  crops and public recordings. None of it is a recording of a real user talking to an
  avatar. Expect to adjust a few thresholds after testing with real users. The developer
  bench and `eval.html` exist for that.
- **Hard cases.** Hands that merge while clapping, and palms pressed together for 🙏, are
  hard for the hand tracker.

## Licences

- Our code is MIT (see `LICENSE`). The `fingerpose/` port keeps its original MIT notice.
- MediaPipe Tasks and its models (hand, face) are Apache-2.0. They're loaded from jsDelivr
  and Google storage at runtime, not bundled.
- Test media is streamed from Wikimedia Commons at test time and isn't stored here. It covers
  interviews (CC BY) and sign-language clips (CC BY-SA).

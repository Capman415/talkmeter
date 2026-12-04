# Talk Meter v0.4.2

A small classroom web app for Christopher Parsons (Steady Bots / Benton Grade School). Park it in a corner of the Smartboard. While you are talking, it watches for *other* voices and fills a riveted meter. At the end of class it reports how many times chatter started and how quickly it usually began.

v0.4.2 is a **diagnose-and-fix release** after v0.4.1 sat in a real classroom and the cat never got sick while the kids talked over the teacher. In recorded-audio simulations v0.4.1 counted 0 – 1 % of crowd babble, because the teacher-voice match could not tell a crowd from the teacher. v0.4.2 adds **CrowdNet** ("many voices at once", `assets/crowdnet.json`), a noise floor that can only go down, a faster and gap-tolerant cat, a **What I hear** debug readout, a **Music time** pause button, a network-first service worker, and a migration so upgraded browsers show the cat. Full evidence, numbers and limits: [`docs/diagnosis_v0.4.2.md`](docs/diagnosis_v0.4.2.md). **Not yet tested with a real microphone or a real class.**

v0.4.1 added the **cat display** with a big dramatic arc. A high-energy cat sprints outside while the room is calm, slows down, then (as chatter builds up over time) turns green in a waiting-room chair, then gets sicker and sicker in a hospital bed. If chatter keeps going for a long stretch, a stormy **skull-and-crossbones headstone** appears; you press **Revive** and that records a *class mark* for the report. The headstone is a rare catalyst for a reset, not a goal. The riveted **Gauge** is still there as the other display option (setup → *Meter display*).

v0.3 retrained **SpeechNet** on more openly licensed speech, music (including vocals), and noise, and added **Learn my room**. The meter is meant to move only for human voices (children and adults), not claps, chairs, music, or other room noise.

## Privacy

- No audio is recorded or sent anywhere.
- No names, and no attempt to identify students.
- Only a numeric voice profile (MFCC averages), settings, and class counts are stored in this browser’s `localStorage`.
- The privacy line is shown on every screen.

## How to run it

Open `index.html` from a local web server or (later, with your approval) GitHub Pages. A bare `file://` page may not be able to use the microphone or the optional service worker.

```bash
cd talkmeter
python3 -m http.server 8080
```

Then open http://localhost:8080/ in Chrome or another current Chromium browser.

On a Smartboard, open the page, use **Full screen** (or the `F` key), pick **Size** and **Corner**, and leave the window in the corner of the board. The default microphone is used unless you pick another one. An always-connected Onn USB mic is fine if it is the system default.

First-time setup:

1. Allow the microphone and confirm the right device.
2. Calibrate room noise in a quiet moment (music off). Optionally use **Learn my room** (30 seconds) so leftover HVAC or board hum is less likely to count as voices. Only a couple of numbers are saved, never the sound.
3. Read the on-screen script in your normal teaching voice for 10 seconds. That builds the fingerprint. Use **Re-enroll** if you change rooms, mics, or your voice.
4. Start class. **End class** when you are done to see the report. Trends stay in this browser and can be exported as CSV or cleared.

After the first load, the optional service worker lets the page keep working offline.

## SpeechNet (v0.3)

The Level 4 clap detector uses a fast DSP trigger plus a tiny int8 **ClapNet** MLP in plain JavaScript (no TensorFlow.js). Talk Meter uses the same recipe for voices:

- Offline training on openly licensed FSD50K / Freesound (CC0 and CC-BY 3.0 only), LibriSpeech (CC-BY 4.0), MUSAN (CC-BY 4.0, with sung/music-with-vocals labeled as music), plus cheap room-reverb (OpenSLR 28, Apache 2.0, augmentation only), USB-mic EQ, and speech-over-noise mixes. ESC-50 (CC-BY-NC), DEMAND (CC-BY-SA), and research-only kids corpora were skipped. Licenses are listed in `docs/speechnet_v0.3.md`.
- A compact **SpeechNet** (128-d log-mel summary → 64 → 32 → 4, int8 weights, **about 21 KB**) shipped in `assets/speechnet.json`.
- Plain JS inference in `js/speechnet.js`. Nothing is uploaded. After the first load, the model is cached by the service worker for offline use.
- About **0.6–0.8 ms per 512 ms window** on a development CPU (first call a few ms), well under ClapNet’s 12 ms budget. On a weaker Smartboard panel, a 10–30× slowdown would still be a few milliseconds, at about 12 scores per second.
- A smoothed speech score (default threshold **0.50**) gates the existing teacher / chatter logic. Settings include an optional **“what I hear”** label and **Learn my room**.

On the **same frozen FSD50K held-out set** as v0.2, the published majority-vote speech vs non-speech score went from accuracy 0.856 / precision 0.667 / recall 0.700 to 0.844 / 0.629 / 0.733 (not an improvement). The live **speech gate**, which is what fills the meter, is better: accuracy **0.874**, precision **0.717**, recall **0.717** (43 of 60 speech clips, 193 of 210 non-speech, 17 false speech vs 21 in v0.2 majority vote). A second held-out set (LibriSpeech test + MUSAN holdout) is easier (clip accuracy 0.931) and should not be compared directly to the FSD number. Details, licenses, and per-class false-alarm rates are in `docs/speechnet_v0.3.md`. These are still not classroom / Onn-mic / Promethean numbers.

A full YAMNet (or similar) model was considered as a live classifier, the way the clap research used YAMNet as an *offline teacher*. For the Smartboard we ship the tiny student, like ClapNet, instead of a multi-megabyte TensorFlow.js model.

## The cat (v0.4)

Details are in `docs/cat_v0.4.md`. In short:

- **Pixel art**, original, drawn in code (`js/pixelcat.js`, 96×72 pixels, scaled in whole-number steps with `image-rendering: pixelated`). Works in the compact corner window and in full screen. Each phase has its own big silhouette and background color so it reads from the back of the room. It respects the browser’s reduced-motion setting.
- **Outside (stages 0–3):** *Feeling great!* sprints with sparkles, zoom lines and a big grin; *Jogging along*; *Standing tall*; *Getting yawny* (slouching, yawning, a peach sky).
- **Waiting room (stages 4–7):** a doctor’s-office waiting room with a clock, a “PLEASE WAIT” sign, a “41” now-serving board, blue chairs and a number ticket. The cat gets greener each stage (*Feeling queasy* → *Getting greener* → *Tummy trouble* (a thermometer appears) → *Very green*), clutching its tummy.
- **Hospital bed (stages 8–12):** *Off to bed*, *Feverish* (ice pack, shivers, rain), *Very droopy*, *Needs lots of rest*, *Really needs quiet*: the room dims each step, the heart monitor beeps faster, tissues pile up, the thermometer climbs to red.
- **Headstone (stage 13):** a dark, stormy night with a stone showing a skull (with little cat ears) and crossbones. Cartoony, not gory.
- **Progress is chatter-seconds, weighted by how many voices** (1–2 voices ×0.5, a few ×1.0, lots ×1.3), scaled by a **class length** setting. At the default 30-minute class, nonstop “a few voices” chatter makes the first visible change in about 26 seconds, reaches the waiting room in about 1.4 minutes, the hospital bed in about 2.8 minutes and the gravestone after about 5.6 minutes (v0.4.2; v0.4.1 was 35 s per stage and 7½ min).
- **Healing:** once chatter has stopped for about 6 seconds of continuous calm (quiet, or just you talking), the cat recovers, about one stage every 20 seconds, and a small “getting better!” heart floats up when a stage is recovered (in every scene). A detector that flickers on and off does not heal the cat.
- **Revive** (at the gravestone) puts the cat back to healthy and records one **class mark**. **Reset cat** makes it healthy without a mark. If class ends while the gravestone is still showing, the report counts that as one mark.
- **Settings:** class length (5–90 min), how fast it gets sick, how fast it gets better.
- The **class report and CSV** show class marks, the cat’s hardest stage, a timeline strip, and time spent in each stage. They appear only if the cat display was used that class.

## What the app can do


- Voice-activity detection and a simple teacher fingerprint (averaged MFCCs, plus short vowel snapshots).
- The gauge rises when other voices talk over you, and (v0.4.2) whenever **many voices at once** are heard, even if you are quiet (waiting for the room to settle). CrowdNet decides “many voices”; the teacher profile alone could not tell a crowd from you.
- **What I hear** (live screen) shows the level, P(crowd), P(speech), the room floor, the counting yes/no and the browser’s mic filters. **Music time** pauses counting for singing and board music.
- Rough voice-count labels: **1–2 voices**, **a few**, **lots**. These are honest estimates, labeled as such — not a headcount.
- Chatter-start count (still reported, but the cat does not use it), and the time from when you begin talking until chatter starts. End-of-class line, for example: “Chatter started 9 times, usually about 8 seconds after you began.”
- Sensitivity slider, a 3-second room-noise calibrate, and an optional 30-second **Learn my room** step (numbers only).
- Best-effort ignoring of steady tones and simple held-chord loops (Smartboard music). This is not perfect.

## Limits (please read)

These were checked with **synthetic** speech-like signals and tones on this computer. They are **not** yet validated with a real microphone, an Onn USB mic, a Promethean Smartboard, classroom acoustics, or real student voices.

- The “teacher” model is a lightweight MFCC profile, not a neural speaker model. Similar voices, a sore throat, a different mic distance, or a very noisy room can confuse it.
- Overlap detection is approximate. Mixed teacher-plus-class audio can be harder than a clearly different second voice.
- The 3-level voice count is rough and can under- or over-estimate a busy class.
- SpeechNet reduces false chatter from claps, tones, and many non-voice noises, but it is not perfect. Music with vocals, very short interjections, overlapping classroom noise, and laughter can still be confused. Turn board music down when you can, and use the “what I hear” label while you tune sensitivity.
- Pitch tracking can jump octaves on some voices; timbre matching is trusted more than pitch when the fingerprint is close.
- The cat’s pace (about 26 s to the first change, 5½ min to the gravestone at the default) is chosen from simulations on recorded speech mixed on a computer (`docs/diagnosis_v0.4.2.md`). It needs tuning in a real class with the class-length and speed sliders and the **What I hear** box.
- v0.4.2: singing and music with voices can still read as a crowd about a third of the time in simulation; use **Music time**. Two children whispering barely registers by design.
- Previews and screenshots are offline fixture renders, not live classroom captures.

## Tests

Synthetic tests (no microphone) live in `tests/run.js`, including SpeechNet checks:

```bash
node tests/run.js
```

`node tests/run.js` currently reports 125 passing synthetic checks (v0.4.2 added crowd-detection, floor, pause, migration and gap-tolerant cat checks with a scripted stand-in for CrowdNet; the recorded-audio results are from `tools/sim/` and are not in the test suite). The first 37 cover enrollment vs a different synthetic speaker, SpeechNet speech vs sine/music/clicks, Learn-my-room threshold math (no audio stored), teacher-alone (no false chatter), overlap chatter and delay, two separate starts, child-only, steady-tone, chord-loop and click rejection under the teacher, summary wording, and storage that never keeps audio. The cat adds 68 more: stage mapping and ordering, pace, healing and the calm grace period, hysteresis, the gravestone freezing until Revive, marks (including a pending mark at class end), light chatter never reaching the gravestone, settings scaling, timeline and time-in-stage, the engine driving the cat from synthetic teacher/children audio, pixel renders of all 14 stages (every step visible, dramatic phase changes, strong background color per phase, a skull on the headstone, sprint/jog/yawn animation, deterministic), the CSV columns, and the Gauge/Cat display defaults.

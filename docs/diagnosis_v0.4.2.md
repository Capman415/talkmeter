# Talk Meter v0.4.2 — why the cat never got sick, and what changed

**Report from a real classroom on live v0.4.1:** "the cat didn't get sick at all and the kids talked endlessly over me."

Everything below is **offline**: real recorded speech (LibriSpeech), real room impulse responses (RIRS_NOISES), and real FSD50K recordings, mixed into
classroom-style scenes and run through the real engine in node (and once through headless Chrome with a *fake microphone* file).
It is **not** a real USB mic, an Onn mic, a Promethean board or a classroom of children. See "Honest limits" at the end.

## What I could reproduce

I built a classroom simulator (`tools/sim/`): a LibriSpeech teacher (enrolled from different recordings, quiet near-field), 12 overlapping
"kids" (other LibriSpeech speakers sped up ×1.35–1.7 for child-like pitch, ~45 % talking each, through far-field room responses),
plus real FSD50K "Chatter" crowd clips, HVAC hiss, and held-out non-speech sounds. The v0.4.1 engine **counted 0 – 1.3 % of the time in every babble scene,
even with the kids as loud as, or 6 dB louder than, the teacher.** That is the teacher's report, reproduced.

## Root causes (with evidence)

**1. The teacher-profile match cannot tell a crowd of kids from the teacher (primary cause).**
In v0.4.1 a frame is "chatter" only if it is *not* close to the enrolled voice, and chatter is only counted while the teacher is active. The enrolled profile is 12 averaged MFCCs.
A babble of many voices sits close to the *average voice* in that space, so it landed on the teacher's side of the line:

| Audio | median distance ÷ teacher threshold | frames labelled "teacher" |
|---|---|---|
| Teacher alone | 0.43 | 910 of 960 voiced (the rest vetoed as noise) |
| Kids babble only (teacher silent) | 0.47 – 0.49 | ≈ 2,100 of 2,400 |
| Teacher + kids (kids −6 dB … +6 dB re teacher) | 0.45 – 0.52 | 90 – 98 % |
| frames labelled "other" (= chatter) | | **0 – 2 frames** |

("Under 1.0 = teacher".) Because babble looked like the teacher, nothing was ever "other", so the chatter counter never started. The louder the kids, the more their mix looked like "a loud voice", still the teacher.

**2. SpeechNet gives crowd babble much lower speech scores than single voices.** Mean P(speech) on kids-only babble was 0.31 – 0.58 against the 0.50 gate (gate passed only 27 – 68 % of the time); there is also a hard "quiet" cut at 0.004 RMS, which far / low-gain babble sits under (kids at ¼ gain: mean RMS 0.0037). SpeechNet was trained on single talkers, and the v0.4.1 chain used it as a veto on `other`/`uncertain` frames. A quiet far crowd was vetoed even when the profile would have flagged it.

**3. "Learn my room" run while kids chatter makes it worse.** Reproduced: calibrating on 30 s of babble gave a noise floor of 0.017 (≈ 10× the quiet-room 0.0017) and raised the voice gate to the 0.70 cap. With that, v0.4.1 counted 8 % of a babble scene instead of ~0 %, and a crowd would sit under the new "voiced" loudness gate (floor × 1.9). The floor was never re-learned.

**4. The cat math needed ~100 % detection.** At 35 s per stage and 28 s per stage of healing, detection had to be on more than ~55 % of the time just to break even. With 50 % of chatter seconds detected, the v0.4.1 cat took 10 minutes to reach stage 6. At v0.4.1's 4 s calm grace a flickering detector also kept healing the cat between detections.

**5. Possible stale / wrong display (could not confirm from here).** (a) v0.3 saved `character: gauge` in every browser that ever changed a setting, and v0.4.x "keeps what was saved", so an upgraded browser could still show the Gauge. (b) The service worker was *cache-first*, so after an update a browser could run the older build until a second reload. (c) The mic requested `echoCancellation: true`; with nothing playing that should be harmless, but it is the one browser filter that can duck distant talking and I cannot rule it out on the Onn mic. All three are fixed (below), and the new debug readout shows which display and which filters are really in effect.

## What changed in v0.4.2

* **CrowdNet (new, `assets/crowdnet.json`, 21 KB, ~0.3 ms per 80 ms hop):** a small MLP on SpeechNet's existing 128-d log-mel summary with three classes — *none* / *single voice* / *many voices*. It is the crowd detector that does not depend on the teacher profile. Trained (`tools/train_crowdnet.py`) on LibriSpeech test-clean + test-other speakers (mixes of 1 – 14 talkers, adult and child-like pitch, real room responses, hiss, USB-mic EQ), real FSD50K chatter, and non-speech sounds; 1 in 5 speakers and 1 in 5 non-speech files held out. Window accuracy on held-out data (0.5 threshold): 3+ talkers 83 – 99 % detected, one voice wrongly flagged 8 %, non-speech wrongly flagged 4 %; two talkers only 44 % (a lone second voice is intentionally hard). The engine smooths it (≈0.3 s) and needs ~0.4 s to turn on and ~1.5 s of calm to turn off, so single-window mistakes do not trigger anything.
* **Babble is its own thing now.** When CrowdNet says "many voices" the frames are labelled *crowd* (never "teacher"), chatter turns on **whether or not the teacher is mid-sentence** (waiting for a noisy room to settle should make the cat feel it too). The old teacher-plus-"other voice" path is kept for a single loud voice talking over you.
* **Noise floor can only go down, never up.** A slow 20 s minimum tracker lowers an inflated saved floor; nothing ever raises it. Calibration and Learn-my-room cap the floor at 0.008 and, if Learn-my-room hears talking, keep the normal voice gate instead of raising it. SpeechNet's old fixed 0.004 "quiet" cut is no longer the crowd gate (the crowd gate is relative to the room floor, min 0.0012).
* **Mic filters:** echo cancellation is now off too (AGC and noise suppression were already off); the debug box shows what Chrome actually applied.
* **Cat pace (30-minute-class defaults):** sustained "a few voices" reaches the first visible change in ~26 s (was 35 s), the waiting room in ~1.4 min, the hospital bed in ~2.8 min, and the gravestone after ~5.6 min (was 7.5 min); "lots" ×1.3 → ~4.3 min. Healing is faster (≈ 20 s per stage, was 28 s) but needs **6 s of continuous calm** (was 4 s), so detector flicker does not heal the cat. The existing "Gets sick / Gets better / Class length" sliders still scale all of this.
* **Sensitivity slider** now also moves the crowd threshold (0.76 at 0 … 0.44 at 100).
* **"What I hear" button** (live screen): level and dB over the room, P(crowd) vs its threshold, P(speech) vs the gate, room floor (and the saved one), counting yes/no and why, cat stage and display, mic filters (AGC / noise-suppress / echo-cancel as Chrome reports them), and whether both nets loaded. It is numbers only; also `?debug=1`.
* **Music time** button: pauses counting (the cat is frozen, status "Paused") for singing, recorders and board music.
* **Upgrade fixes:** browsers that only ever had v0.3's default "gauge" now get the cat (unless the teacher picked Gauge), and the service worker is network-first with the cache as the offline fallback.

## Simulation results (v0.4.1 → v0.4.2, same audio)

### Chatter scenarios (240 s each; "counted" = % of time the meter was counting chatter)

| Scenario | v0.4.1 counted | v0.4.2 counted | v0.4.1 cat: end stage / first reached | v0.4.2 cat: end stage / first reached |
|---|---|---|---|---|
| Kids babble talking over the teacher (kids ≈ −6 dB re teacher) | 0% | 94.6% | 0 /  | 11 / s4@83s, s8@167s |
| …kids as loud as the teacher | 0.4% | 97.2% | 0 /  | 11 / s4@81s, s8@163s |
| …kids 6 dB louder than the teacher | 0.4% | 98% | 0 /  | 11 / s4@82s, s8@161s |
| …far / quiet kids (≈ −14 dB re teacher) | 0% | 68.6% | 0 /  | 7 / s4@158s |
| …whole mix at ¼ gain (quiet mic) | 0% | 78.5% | 0 /  | 8 / s4@102s, s8@234s |
| Kids babble, teacher silent (waiting for quiet) | 0% | 97% | 0 /  | 11 / s4@83s, s8@164s |
| Real FSD50K "Chatter" recordings over the teacher (−6 dB) | 0.9% | 50.8% | 0 /  | 3 /  |
| …same at 0 dB | 1.3% | 53.2% | 0 /  | 4 / s4@216s |
| Three kids chatting while the teacher talks | 0% | 61% | 0 /  | 6 / s4@150s |
| Two kids whispering while the teacher talks | 0.8% | 32.3% | 0 /  | 1 /  |
| Five kids very softly (indoor voices) | 0.4% | 28.5% | 0 /  | 1 /  |
| Calm 60 s / noisy 60 s / calm 60 s / noisy 60 s | 0.4% | 47.6% | 0 /  | 3 /  |

### Should stay calm

| Scenario | v0.4.1 counted | v0.4.2 counted | v0.4.1 cat end stage | v0.4.2 cat end (peak) stage |
|---|---|---|---|---|
| Teacher alone, quiet room | 0% | 1% | 0 | 0 (0) |
| Teacher alone, far + reverberant | 0% | 0% | 0 | 0 (0) |
| Teacher alone, far, loud HVAC | 0% | 0% | 0 | 0 (0) |
| Teacher + one child answering | 0% | 5.6% | 0 | 0 (0) |
| Teacher over instrumental music | 2.6% | 16.8% | 0 | 0 (0) |
| Taps / chairs / claps / fans while teacher talks | 1.6% | 10.9% | 0 | 0 (0) |
| Same noises, no speech | 0.9% | 6.6% | 0 | 0 (0) |
| Teacher over recorded SINGING (weak spot) | 3.8% | 35.2% | 0 | 1 (2) |
| HVAC only | 0% | 0% | 0 | 0 (0) |

Speed of the cat under continuous chatter (30-minute class defaults, weight "a few"): stage 4 (waiting room) ≈ 83 s, stage 8 (hospital bed) ≈ 165 s, gravestone ≈ 335 s; "lots" gravestone ≈ 258 s.
With the engine in the loop at about 95 % detection (kids ≈ −6 dB re teacher) the cat was at stage 11 after 4 minutes. With real FSD chatter (~51 % detected) it was at stage 3 – 4 after 4 minutes.

### Cat model alone: stage after N minutes for a pattern of counted chatter (`tools/sim/cat_math.js`)

| Pattern ("a few" weight) | v0.4.1 3 / 5 / 10 min | v0.4.2 3 / 5 / 10 min |
|---|---|---|
| continuous | 5 / 8 / 13 | 6 / 11 / 13 |
| 75 % counted (random 2 s bits) | 3 / 6 / 13 | 5 / 8 / 13 |
| 50 % counted (random 2 s bits) | 1 / 3 / 6 | 2 / 5 / 10 |
| 30 s chatter, 10 s calm | 3 / 5 / 9 | 4 / 7 / 13 |
| 20 s chatter, 20 s calm | 0 / 0 / 0 | 1 / 1 / 1 |
| 60 s chatter, 60 s calm | 1 / 1 / 0 | 2 / 2 / 0 |
| 10 s chatter, 30 s calm (light) | 0 / 0 / 0 | 0 / 0 / 0 |

### Other checks

* 48 kHz input with mic hiss through the app's own resampler: same results as 16 kHz (kids −6 dB: 92 % counted; teacher alone 0.7 %).
* Sensitivity 0.2 / 0.5 / 0.8, kids −6 dB: 87 / 95 / 98 % counted; teacher alone 0.4 / 1.0 / 3.4 %; three kids chatting: 43 / 61 / 74 %; five very soft kids 16 / 28 / 41 %.
* "Learn my room" taken during chatter with the new code: floor capped at 0.008, gate stays 0.50; kids −6 dB still 75 % counted (stage 7 in 4 min). v0.4.1 under the same bad calibration: 8 %.
* Headless Chrome with a fake-mic WAV of the kids-over-teacher scene: both nets load, mic reports AGC / noise suppression / echo cancellation all off, the readout says "Counting YES — many voices", and the cat went 0 → 4 (waiting room) in 105 s. `tools/e2e_fake_mic.py`.
* Node tests: 125 pass (was 105).

## Honest limits

* **No real-microphone test has been done.** Not the Onn USB mic, not the Promethean/Smartboard, not a real classroom. Everything above is recordings mixed on a computer.
* The "kids" are adults' read speech sped up with reverb, not children. Real children (shouting, squealing, laughing, overlapping at rhythm-class volume) may behave differently; the one set of real crowd recordings (FSD50K chatter, mostly cafeterias / street noise, varied quality) was detected only ~51 % of the time, which is why the cat got to stage 3 – 4 in 4 minutes rather than 11.
* Two kids whispering is intentionally a weak signal (stage 1 in 4 minutes); that is by design ("dead cat is not the goal"), and the sensitivity slider moves it.
* **Singing and music with voices still look like a crowd about a third of the time** (singing scene: 35 % counted, cat peaked at stage 2 in 4 minutes). Instrumental music was 17 % / stage 0. Use the **Music time** button for sing-alongs until this is tested with real classes.
* A very loud, constant, voice-like room (cafeteria, a video with talking) will read as a crowd.
* The teacher-talk time and "usual delay" statistics are now less exact in babble (during a crowd the teacher's own frames are not credited to the teacher).
* CrowdNet is small and trained on simulated mixes; it needs the data from a real class before I would call the threshold tuned. The debug box is there so that class can be read off in minutes.

## Reproduce

```
python3 tools/sim/gen_classroom.py 240     # needs the speechnet-data corpora on this box; writes /tmp/tmsim
node tools/sim/run_classroom.js out.json   # real engine, real weights;  TMSIM_BRIEF=1 for a table;  --sens=0.8  --sr=48000 (after tools/sim/to_sr.py)  --calib=babble
node tools/sim/cat_math.js [old-catcare.js]
python3 tools/train_crowdnet.py            # retrains assets/crowdnet.json (≈1 min)
node tests/run.js
```

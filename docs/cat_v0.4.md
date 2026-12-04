# Cat display (v0.4.1)

A pixel-art cat that gets sicker as chatter builds up over time (sprinting outside → queasy in a waiting room → hospital bed → headstone) and recovers when the room is calm. The gauge is still available. Nothing here records or sends audio; the cat only sees the detector’s yes/no “chatter right now” flag and a rough voice-level tag.

## Stages (v0.4.1: three scenes plus the headstone)

| # | Phase | Name | What you see |
|---|-------|------|--------------|
| 0 | Outside | Feeling great! | Sprinting through a sunny meadow: stretched/tucked gallop, tail streaming, big grin, zoom lines, sparkles, scrolling scenery |
| 1 | Outside | Jogging along | Slower stride, still smiling, a few sparkles, scenery scrolls slowly |
| 2 | Outside | Standing tall | Stopped, tail swaying, relaxed smile, one slow twinkle |
| 3 | Outside | Getting yawny | Slouched and yawning, drooping tail and ears, sweat drop, peach sunset sky |
| 4 | Waiting room | Feeling queasy | Doctor's-office waiting room (clock, PLEASE WAIT sign, "41" now-serving board, blue chairs). A number ticket (42), slightly green |
| 5 | Waiting room | Getting greener | Greener, paws on the tummy, wavy mouth, green squiggles, wall tints green, sneezes |
| 6 | Waiting room | Tummy trouble | A thermometer appears; hunched; more sweat |
| 7 | Waiting room | Very green | Slumped low in the chair, droopy ears, heavy lids |
| 8 | Hospital bed | Off to bed | Hospital room, bed, blanket, tissues, monitor, thermometer, cloudy window |
| 9 | Hospital bed | Feverish | Ice pack, shivers, rosy cheeks on green, rain on the window, get-well card |
| 10 | Hospital bed | Very droopy | Ears flat, eyes nearly shut, tissues pile up, monitor faster, room dims |
| 11 | Hospital bed | Needs lots of rest | Eyes closed, sleepy "z" bubble, darker room |
| 12 | Hospital bed | Really needs quiet | Head low on the pillow, thermometer full, monitor racing, darkest room |
| 13 | Headstone | Oh no… | A stormy night with a skull (with little cat ears) and crossbones on a headstone, rain, drifting clouds, one slow lightning bolt (never a full-screen flash), a bare tree, a wilted flower. No cat, no celebration. "Oh no… Class mark." and a big **Revive the cat** button. |

Phase changes are deliberately big: the background and the whole scene change at stage 4, stage 8 and stage 13, and the caption color under the picture changes with the phase (green, yellow, orange, gray-blue). The thermometer's mercury climbs one notch per stage (green → red) once it appears, and the cat's fur tint gets greener each step from stage 4 to 12.

## How progress is computed

`js/catcare.js` keeps one number, **illness**, from 0 to 13 in stage units. The stage shown is `floor(illness)`.

- **Sickening** (only while chatter is active, meaning you are talking and other voices are talking over you):

  `illness += weight × dt × sickRate`

  - `weight` comes from the rough voice-level tag: `1–2 voices` 0.5, `a few` 1.0, `lots` 1.6.
  - `sickRate = 13 / (classSeconds × 0.25) × sickMult`. At the default class length (30 min) that is 0.0289 stages per weighted second, so one stage takes ~35 s at weight 1, and the gravestone takes ~450 s of nonstop “a few voices”, ~280 s of “lots”, or ~900 s of “1–2 voices”.
- **Healing** (chatter off, meaning quiet or only you talking), after a 4-second calm grace period:

  `illness -= dt × healRate`, where `healRate = 13 / (classSeconds × 0.20) × healMult` (about 28 s per stage at the defaults).
- **Equilibrium:** at the defaults, chatter has to occupy roughly 44% of the time, at weight 1, just to hold the cat steady. Anything lighter and it heals; that is why light chatter never reaches the gravestone.
- **Hysteresis:** the shown stage goes up as soon as `floor(illness)` increases, but only goes down once illness is 0.3 below that stage’s line, so it does not flicker at a boundary.
- **Gravestone:** reached at illness ≥ 13. The model freezes there (no healing) until **Revive**.
- **Revive** at the gravestone: marks += 1, back to healthy. **Reset cat** (not at the gravestone): back to healthy, no mark.
- If class ends with the gravestone still up, the report counts one pending mark.

Counting “times chatter started” plays no part, so lots of tiny starts do not add up the way strikes would.

## Settings (Setup → Cat care)

| Setting | Range | Effect |
|---|---|---|
| Class length | 5–90 min (default 30) | Scales both rates: a 60-minute class takes twice as long to reach each stage |
| Gets sick | slider (default Normal) | 0.5× … 2× sickening speed (log scale) |
| Gets better | slider (default Normal) | 0.5× … 2× healing speed |

Settings apply during class too. The display itself (Cat or Gauge) is chosen in Setup under **Meter display**. Fresh installs default to Cat; a browser that already saved Gauge keeps Gauge until you change it.

## Report and CSV

For classes where the cat display was used, the report shows the number of class marks, the hardest stage, a timeline strip (worst stage in each 1/60th of the class), and seconds spent in each stage. The CSV adds `class_marks`, `cat_peak_stage`, `cat_stage_seconds` (14 numbers, stage 0…13) and `cat_timeline` (`seconds:stage` pairs, up to 60). These columns are empty for classes where the gauge was shown.

## Art

Original pixel art, drawn in code in `js/pixelcat.js` (side-view running cat for the outside phase, front-facing sitting/lying cat for the rest): a 96×72 scene rendered to an RGBA buffer (pure function of stage and time) and drawn with `putImageData`. The canvas is scaled by whole numbers (×3 compact and medium, ×4 large, ×6 full screen) with `image-rendering: pixelated`, so edges stay crisp. A frame takes about 1 ms and is redrawn at ~15 fps. With `prefers-reduced-motion`, the cat holds still.

## Honest limits

- Previews are offline fixture renders. They have not been run with a real microphone, an Onn mic, a Promethean board or in a classroom.
- The pace numbers are a first guess. Expect to adjust class length and the two sliders after a few real classes.
- The cat is only as good as the chatter detector (see the README’s Limits).


## v0.4.2 pace change

v0.4.2 retuned the cat (see `diagnosis_v0.4.2.md`): about 26 s to the first visible change, ~1.4 min to the waiting room, ~2.8 min to the hospital bed and ~5.6 min of steady "a few voices" to the gravestone at the 30-minute-class defaults ("lots" counts ×1.3, ~4.3 min). Healing is ~20 s per stage but starts only after **6 s of continuous calm**, so a flickering detector can't heal the cat. The Class length / Gets sick / Gets better sliders still scale it. The numbers in the v0.4.1 section above (7.5 minutes, 35 s per stage, 4 s grace, ×1.6) are superseded.

# Cat display (v0.4)

A pixel-art cat in a hospital bed that gets sicker as chatter builds up over time and recovers when the room is calm. The gauge is still available. Nothing here records or sends audio; the cat only sees the detector’s yes/no “chatter right now” flag and a rough voice-level tag.

## Stages

| # | Name | What changes |
|---|------|--------------|
| 0 | Feeling great | Bright eyes, ears up, cool thermometer |
| 1 | A little sniffly | Red nose; mercury one notch |
| 2 | Feeling warm | Light blush |
| 3 | Achoo! | Sneeze puff; tissue box appears |
| 4 | Sweaty forehead | First sweat drop; lids start to lower |
| 5 | Ears drooping | Ears bend and start to droop |
| 6 | Sleepy eyes | Heavier eyelids; ice pack on the head; get-well card |
| 7 | Flushed and tired | Rosy cheeks; second sweat drop |
| 8 | Feeling a bit green | Faint green tint; monitor beeps faster; rain on the window |
| 9 | Shivery | Tiny shivers; blanket pulled up over the paws |
| 10 | Very droopy | Ears flat, eyes nearly shut, more sweat |
| 11 | Needs lots of rest | Eyes closed; sleepy “z” bubble |
| 12 | Really needs quiet | Head low on the pillow, thermometer full, monitor fast |
| 13 | Oh no… | A gentle twilight gravestone with cat ears and a paw print. “Oh no… Class mark.” and a big **Revive the cat** button. No cat, no celebration. |

The thermometer’s mercury also climbs one notch per stage (green → yellow → orange → red), the window goes from sunny to cloudy to rainy, and the three monitor lights step from green to amber to red.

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

Original pixel art, drawn in code in `js/pixelcat.js`: a 96×72 scene rendered to an RGBA buffer (pure function of stage and time) and drawn with `putImageData`. The canvas is scaled by whole numbers (×3 compact and medium, ×4 large, ×6 full screen) with `image-rendering: pixelated`, so edges stay crisp. A frame takes about 1 ms and is redrawn at ~10 fps. With `prefers-reduced-motion`, the cat holds still.

## Honest limits

- Previews are offline fixture renders. They have not been run with a real microphone, an Onn mic, a Promethean board or in a classroom.
- The pace numbers are a first guess. Expect to adjust class length and the two sliders after a few real classes.
- The cat is only as good as the chatter detector (see the README’s Limits).

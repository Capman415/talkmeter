/* CatCare — how sick the cat is, driven by accumulated chatter over time.
   Pure logic (no DOM, no audio) so it can be tested in node.

   Progress is a continuous "illness" value in stage units, 0 … 13.
     0            healthy
     1 … 12       twelve sick stages (each a small visible change)
     13           gravestone ("class mark"), only after sustained chatter

   Sickening: while chatter is active, illness rises by (weight × rate) per second.
   `weight` comes from the rough voice level: 1–2 voices 0.5, a few 1.0, lots 1.3.
   Healing: once things have been calm for a few seconds (quiet, or only the teacher
   talking), illness falls, so good behavior visibly helps.
   Nothing here counts incidents; it is chatter seconds, weighted by voice level. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CatCare = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var N_SICK = 12;
  var GRAVE = 13;

  // Fraction of the class length that "a few voices" chatter (weight 1) must last,
  // with no calm moments, to go from healthy all the way to the gravestone.
  var SICK_FRAC = 0.186;  // v0.4.2: was 0.25 (7.5 min). Now ~5.6 min of steady "a few voices", ~4.3 min of "lots", at the 30-min default
  // Fraction of the class length of calm needed to heal from the edge of the
  // gravestone back to healthy.
  var HEAL_FRAC = 0.15;
  // Chatter must stop this long before healing starts (so a short pause doesn't heal).
  var GRACE_MS = 6000;    // v0.4.2: was 4000; detection flickers, so a few seconds of gap must not heal
  // A displayed stage only steps down once illness is this far below its threshold.
  var HYST = 0.3;

  var WEIGHTS = { 'one-two': 0.5, 'a-few': 1.0, 'lots': 1.3 };

  var DEFAULTS = {
    classMinutes: 30,
    sickSpeed: 0.5,   // 0 … 1 slider; 0.5 = normal
    healSpeed: 0.5
  };

  // phase: 'outside' (0–3), 'waiting' (4–7), 'bed' (8–12), 'grave' (13)
  var STAGES = [
    { id: 0,  phase: 'outside', name: 'Feeling great!',     note: 'Sprinting outside with sparkles and zoom lines.' },
    { id: 1,  phase: 'outside', name: 'Jogging along',      note: 'Still happy, a little slower.' },
    { id: 2,  phase: 'outside', name: 'Standing tall',      note: 'Stopped to catch a breath.' },
    { id: 3,  phase: 'outside', name: 'Getting yawny',      note: 'Slouching and yawning; the sky turns peach.' },
    { id: 4,  phase: 'waiting', name: 'Feeling queasy',     note: 'Waiting room chair, a number ticket, a little green.' },
    { id: 5,  phase: 'waiting', name: 'Getting greener',    note: 'Greener, paws on the tummy.' },
    { id: 6,  phase: 'waiting', name: 'Tummy trouble',      note: 'Hunched over; a thermometer appears.' },
    { id: 7,  phase: 'waiting', name: 'Very green',         note: 'Slumped in the chair, still waiting.' },
    { id: 8,  phase: 'bed',     name: 'Off to bed',         note: 'Hospital bed, thermometer, tissues.' },
    { id: 9,  phase: 'bed',     name: 'Feverish',           note: 'Ice pack, shivers, rain on the window.' },
    { id: 10, phase: 'bed',     name: 'Very droopy',        note: 'Ears flat, eyes nearly shut, monitor faster.' },
    { id: 11, phase: 'bed',     name: 'Needs lots of rest', note: 'Eyes closed, sleepy bubble, room dims.' },
    { id: 12, phase: 'bed',     name: 'Really needs quiet', note: 'Thermometer full; monitor racing.' },
    { id: 13, phase: 'grave',   name: 'Oh no…',             note: 'A stormy skull-and-crossbones headstone. Press Revive to start again.' }
  ];


  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  // 0 … 1 slider -> 0.5× … 2× (log scale, 0.5 = 1×)
  function speedMult(v) {
    v = v == null ? 0.5 : clamp(+v, 0, 1);
    return Math.pow(2, (v - 0.5) * 2);
  }

  function weightForTag(tag) {
    return Object.prototype.hasOwnProperty.call(WEIGHTS, tag) ? WEIGHTS[tag] : 1.0;
  }

  // Which stage does an illness value map to (no hysteresis; for display math/tests)?
  function stageForIll(ill) {
    if (ill >= GRAVE) return GRAVE;
    return clamp(Math.floor(ill), 0, N_SICK);
  }

  function CatCare(opts) {
    this.cfg = {};
    this.configure(opts || {});
    this.reset();
  }

  CatCare.prototype.configure = function (o) {
    var k;
    for (k in DEFAULTS) {
      if (o && Object.prototype.hasOwnProperty.call(o, k) && o[k] != null) this.cfg[k] = +o[k];
      else if (this.cfg[k] == null) this.cfg[k] = DEFAULTS[k];
    }
    this.cfg.classMinutes = clamp(this.cfg.classMinutes, 5, 90);
    this.cfg.sickSpeed = clamp(this.cfg.sickSpeed, 0, 1);
    this.cfg.healSpeed = clamp(this.cfg.healSpeed, 0, 1);
    return this;
  };

  // Stage units per weighted chatter second, and per calm second.
  CatCare.prototype.sickRate = function () {
    var classSec = this.cfg.classMinutes * 60;
    return GRAVE / (classSec * SICK_FRAC) * speedMult(this.cfg.sickSpeed);
  };
  CatCare.prototype.healRate = function () {
    var classSec = this.cfg.classMinutes * 60;
    return GRAVE / (classSec * HEAL_FRAC) * speedMult(this.cfg.healSpeed);
  };

  CatCare.prototype.reset = function () {
    this.ill = 0;
    this.stage = 0;
    this.grave = false;
    this.marks = 0;          // marks recorded by pressing Revive at the gravestone
    this.graveCount = 0;     // how many times the gravestone appeared
    this.resets = 0;         // plain resets (no mark)
    this.tMs = 0;
    this.calmMs = 0;
    this.healTick = 0;       // +1 each time a stage is recovered ("getting better!")
    this.sickTick = 0;
    this.peakStage = 0;
    this.stageMs = [];
    for (var i = 0; i <= GRAVE; i++) this.stageMs.push(0);
    this.timeline = [[0, 0]];
    this.chatterSec = 0;     // weighted chatter seconds (informational)
    return this;
  };

  CatCare.prototype._setStage = function (next) {
    if (next === this.stage) return;
    var prev = this.stage;
    this.stage = next;
    if (next > this.peakStage) this.peakStage = next;
    if (next > prev) this.sickTick += 1;
    else if (next < prev && prev !== GRAVE) this.healTick += 1;
    this.timeline.push([Math.round(this.tMs) / 1000, next]);
  };

  // Advance by dtMs. `chatter` = chatter is active now; `tag` = rough voice level tag.
  CatCare.prototype.tick = function (dtMs, chatter, tag) {
    if (!(dtMs > 0)) return this;
    this.tMs += dtMs;
    this.stageMs[this.stage] += dtMs;
    if (this.grave) return this;            // frozen at the gravestone until Revive
    var dt = dtMs / 1000;
    if (chatter) {
      var w = weightForTag(tag);
      this.calmMs = 0;
      this.chatterSec += w * dt;
      this.ill = Math.min(GRAVE, this.ill + w * dt * this.sickRate());
    } else {
      this.calmMs += dtMs;
      if (this.calmMs >= GRACE_MS && this.ill > 0) {
        this.ill = Math.max(0, this.ill - dt * this.healRate());
      }
    }
    if (this.ill >= GRAVE) {
      this.grave = true;
      this.graveCount += 1;
      this._setStage(GRAVE);
      return this;
    }
    var want = stageForIll(this.ill);
    if (want > this.stage) {
      this._setStage(want);
    } else if (want < this.stage) {
      // step down only once illness is clearly below the current stage's threshold
      var s = this.stage;
      while (s > 0 && this.ill < s - HYST) s -= 1;
      if (s !== this.stage) this._setStage(s);
    }
    return this;
  };

  // Press Revive: back to healthy. At the gravestone it records a class mark.
  CatCare.prototype.revive = function () {
    var wasGrave = this.grave;
    if (wasGrave) this.marks += 1;
    else this.resets += 1;
    this.grave = false;
    this.ill = 0;
    this.calmMs = 0;
    var prev = this.stage;
    this.stage = 0;
    if (prev !== 0) this.timeline.push([Math.round(this.tMs) / 1000, 0]);
    return { mark: wasGrave, marks: this.marks };
  };

  // Jump straight to a stage (previews/tests only).
  CatCare.prototype.forceStage = function (n) {
    n = clamp(Math.round(n), 0, GRAVE);
    this.grave = n === GRAVE;
    this.ill = n === GRAVE ? GRAVE : n + 0.01;
    this.stage = n;
    if (n > this.peakStage) this.peakStage = n;
    return this;
  };

  function compactTimeline(tl, max) {
    if (!tl || tl.length <= max) return (tl || []).map(function (p) { return [p[0], p[1]]; });
    // keep first, last, the peak, and an even spread of the rest
    var peakI = 0, i;
    for (i = 1; i < tl.length; i++) if (tl[i][1] > tl[peakI][1]) peakI = i;
    var keep = {};
    keep[0] = true; keep[tl.length - 1] = true; keep[peakI] = true;
    var step = (tl.length - 1) / (max - 3);
    for (i = 0; i < max - 3; i++) keep[Math.round(i * step)] = true;
    var out = [];
    for (i = 0; i < tl.length; i++) if (keep[i]) out.push([tl[i][0], tl[i][1]]);
    return out;
  }

  CatCare.prototype.getState = function () {
    return {
      ill: this.ill,
      stage: this.stage,
      stageName: STAGES[this.stage].name,
      phase: STAGES[this.stage].phase,
      grave: this.grave,
      marks: this.marks,
      pendingMark: this.grave ? 1 : 0,
      graveCount: this.graveCount,
      resets: this.resets,
      healTick: this.healTick,
      sickTick: this.sickTick,
      peakStage: this.peakStage,
      sec: this.tMs / 1000
    };
  };

  // Report block for the end-of-class summary / CSV. A gravestone still showing at the
  // end counts as one class mark (the teacher just didn't press Revive).
  CatCare.prototype.summary = function () {
    var st = [];
    for (var i = 0; i <= GRAVE; i++) st.push(Math.round(this.stageMs[i] / 100) / 10);
    return {
      catMarks: this.marks + (this.grave ? 1 : 0),
      catRevives: this.marks,
      catGraveShown: this.grave,
      catPeakStage: this.peakStage,
      catStageSec: st,
      catTimeline: compactTimeline(this.timeline, 60),
      catChatterSec: Math.round(this.chatterSec * 10) / 10
    };
  };

  return {
    CatCare: CatCare,
    STAGES: STAGES,
    N_SICK: N_SICK,
    GRAVE: GRAVE,
    DEFAULTS: DEFAULTS,
    SICK_FRAC: SICK_FRAC,
    HEAL_FRAC: HEAL_FRAC,
    GRACE_MS: GRACE_MS,
    WEIGHTS: WEIGHTS,
    speedMult: speedMult,
    weightForTag: weightForTag,
    stageForIll: stageForIll,
    compactTimeline: compactTimeline
  };
});

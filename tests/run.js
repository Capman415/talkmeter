#!/usr/bin/env node
'use strict';

var TMAudio = require('../js/audio.js');
var TMSynth = require('../js/synth.js');
var TMDetector = require('../js/detector.js');
var TMStore = require('../js/store.js');
var SpeechNetMod = require('../js/speechnet.js');
var CatMod = require('../js/catcare.js');
var PixelCat = require('../js/pixelcat.js');
var TMCharacters = require('../js/characters.js');
var fs = require('fs');
var path = require('path');
var speechNet = SpeechNetMod.load(JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/speechnet.json'), 'utf8')));

var passed = 0;
var failed = 0;
var results = [];

function approx(a, b, tol) {
  return Math.abs(a - b) <= (tol == null ? 1e-6 : tol);
}

function assert(name, cond, detail) {
  if (cond) {
    passed++;
    results.push({ name: name, ok: true, detail: detail || '' });
    console.log('  PASS  ' + name + (detail ? '  — ' + detail : ''));
  } else {
    failed++;
    results.push({ name: name, ok: false, detail: detail || '' });
    console.log('  FAIL  ' + name + (detail ? '  — ' + detail : ''));
  }
}

console.log('\nTalk Meter v0.4.2 tests (synthetic audio + SpeechNet + cat care)\n');

// --- Features ---
console.log('Features');
(function () {
  var sine = TMSynth.sine(440, 0.6, 16000, 0.3);
  var noise = TMSynth.whiteNoise(0.6, 16000, 0.3);
  var featsS = TMAudio.analyzeBuffer(sine, 16000);
  var featsN = TMAudio.analyzeBuffer(noise, 16000);
  var mid = featsS[Math.floor(featsS.length / 2)];
  var midN = featsN[Math.floor(featsN.length / 2)];
  assert('sine has low spectral flatness vs noise', mid.flatness < midN.flatness * 0.4,
    'sine=' + mid.flatness.toFixed(4) + ' noise=' + midN.flatness.toFixed(4));
  assert('sine F0 near 440 Hz', mid.f0 > 400 && mid.f0 < 480 && mid.f0conf > 0.3,
    'f0=' + mid.f0.toFixed(1) + ' conf=' + mid.f0conf.toFixed(2));
  assert('silence VAD is false', (function () {
    var z = TMSynth.silence(0.5, 16000);
    var f = TMAudio.analyzeBuffer(z, 16000);
    var v = 0;
    for (var i = 0; i < f.length; i++) if (TMAudio.isVoiced(f[i], 0.002, 0.5)) v++;
    return v === 0;
  })(), '');
})();

// --- Enrollment / speaker distance ---
console.log('\nVoice profile');
var teacherEnroll = TMSynth.speaker('teacher', 3.0, { seed: 11 });
var profile = TMAudio.buildProfile(teacherEnroll, 16000, 0.001, 0.5);
assert('enrollment finds voiced frames', profile.ok && profile.voiced >= 40,
  'voiced=' + profile.voiced + ' / ' + profile.total);
assert('profile stores numeric mean/std only',
  Array.isArray(profile.mean) && Array.isArray(profile.std) && profile.mean.length === 12 && !profile.samples,
  'dim=' + (profile.mean && profile.mean.length));

var teacherHold = TMSynth.speaker('teacher', 2.0, { seed: 99 }); // same speaker, different seed/contour
var childHold = TMSynth.speaker('childA', 2.0, { seed: 22 });
function medianDist(buf, prof) {
  var feats = TMAudio.analyzeBuffer(buf, 16000);
  var ds = [];
  for (var i = 0; i < feats.length; i++) {
    if (TMAudio.isVoiced(feats[i], 0.001, 0.5)) {
      ds.push(TMAudio.speakerDistance(TMAudio.embed(feats[i]), prof));
    }
  }
  ds.sort(function (a, b) { return a - b; });
  return ds.length ? ds[Math.floor(ds.length / 2)] : 999;
}
var dT = medianDist(teacherHold, profile);
var dC = medianDist(childHold, profile);
assert('same speaker is closer than a different speaker', dT < dC * 0.7 && dT < profile.threshold,
  'dTeacher=' + dT.toFixed(2) + ' dChild=' + dC.toFixed(2) + ' thr=' + profile.threshold.toFixed(2));
assert('different speaker is above the teacher threshold', dC > profile.threshold,
  'dChild=' + dC.toFixed(2) + ' thr=' + profile.threshold.toFixed(2));

// --- Detector: teacher alone does not raise chatter ---
console.log('\nSpeechNet (tiny speech gate)');
(function () {
  var sp = speechNet.analyze16k(TMSynth.speaker('teacher', 1.2, { seed: 11 }));
  var ch = speechNet.analyze16k(TMSynth.speaker('childA', 0.6, { seed: 22 }));
  var tone = speechNet.analyze16k(TMSynth.sine(440, 0.6, 16000, 0.25));
  var loop = speechNet.analyze16k(TMSynth.musicLoop(0.8, 16000));
  var clicks = speechNet.analyze16k(TMSynth.concat([
    TMSynth.whiteNoise(0.05, 16000, 0.4),
    TMSynth.silence(0.1, 16000),
    TMSynth.whiteNoise(0.04, 16000, 0.5),
    TMSynth.silence(0.1, 16000),
    TMSynth.whiteNoise(0.05, 16000, 0.35),
    TMSynth.silence(0.26, 16000)
  ]));
  assert('adult-like synthetic speech is Voices', sp.isSpeech && sp.label === 'speech',
    'label=' + sp.label + ' p=' + sp.pSpeech.toFixed(2) + ' ' + sp.ms.toFixed(2) + 'ms');
  assert('child-like synthetic speech is Voices', ch.isSpeech && ch.label === 'speech',
    'label=' + ch.label + ' p=' + ch.pSpeech.toFixed(2));
  assert('steady sine is not treated as speech', !tone.isSpeech,
    'label=' + tone.label + ' pSpeech=' + tone.pSpeech.toFixed(2));
  assert('held-chord loop is not treated as speech', !loop.isSpeech,
    'label=' + loop.label + ' pSpeech=' + loop.pSpeech.toFixed(2));
  assert('burst clicks are not treated as speech', !clicks.isSpeech,
    'label=' + clicks.label + ' pSpeech=' + clicks.pSpeech.toFixed(2));
  var med = speechNet.medianMs();
  var bytes = fs.statSync(path.join(__dirname, '../assets/speechnet.json')).size;
  assert('SpeechNet inference stays well under the 12 ms ClapNet-style budget',
    med != null && med < 12 && bytes < 100000,
    'median=' + (med != null ? med.toFixed(2) : 'n/a') + ' ms, model ' + Math.round(bytes / 1024) + ' KB');
})();

console.log('\nLearn my room');
(function () {
  var formula = SpeechNetMod.SpeechNet.roomThresholdFromScores([0, 0.01, 0.02, 0.04, 0.03], { baseTh: 0.40, margin: 0.10 });
  assert('a quiet room keeps the usual voice threshold',
    formula.speechTh === 0.40 && formula.p95Speech < 0.2,
    'th=' + formula.speechTh + ' p95=' + formula.p95Speech);
  var high = SpeechNetMod.SpeechNet.roomThresholdFromScores([0.55, 0.58, 0.62, 0.60, 0.59], { baseTh: 0.40, margin: 0.10 });
  assert('a room the model confuses for speech raises the threshold',
    high.speechTh > 0.40 && high.speechTh <= 0.70,
    'th=' + high.speechTh.toFixed(2) + ' p95=' + high.p95Speech.toFixed(2));
  var cap = SpeechNetMod.SpeechNet.roomThresholdFromScores([0.99, 0.99, 0.99], { baseTh: 0.40, cap: 0.70, margin: 0.10 });
  assert('the adapted threshold is capped', cap.speechTh === 0.70, 'th=' + cap.speechTh);
  var before = speechNet.TH;
  speechNet.setThreshold(0.40);
  var quiet = TMSynth.whiteNoise(2.0, 16000, 0.002);
  var adapted = speechNet.adaptFromRoom(quiet, 16000, { baseTh: 0.40 });
  assert('Learn my room on quiet noise returns numbers only, close to the default threshold',
    adapted.windows >= 4 && adapted.speechTh <= 0.50 && adapted.samples == null && !adapted.audio,
    'th=' + adapted.speechTh.toFixed(2) + ' windows=' + adapted.windows + ' floor=' + Number(adapted.noiseFloor).toFixed(5));
  speechNet.setThreshold(before);
  var mem = TMStore._memoryStorage();
  var prev = TMStore.load;
  TMStore._setStorage(mem);
  TMStore.updateSettings({ roomSpeechTh: 0.52, roomP95Speech: 0.42, roomLearnedAt: '2026-11-18T12:00:00.000Z', roomWindows: 58 });
  var s = TMStore.load();
  assert('room profile stores numeric thresholds and no audio',
    s.settings.roomSpeechTh === 0.52 && !s.settings.samples && !s.settings.audio && !TMStore.profileHasAudio(s.profile),
    'th=' + s.settings.roomSpeechTh);
  TMStore._setStorage(typeof localStorage !== 'undefined' ? localStorage : TMStore._memoryStorage());
})();

console.log('\nDetector');

function runEngine(profile, parts) {
  // parts: [{buf, sr, startSec}] concatenated on a timeline
  var eng = new TMDetector.TalkMeterEngine({
    profile: profile,
    sensitivity: 0.5,
    noiseFloor: 0.001,
    speechNet: speechNet
  });
  eng.resetSession(0);
  // Build one long buffer with known events, process in chunks of 1600 samples (100ms)
  var sr = 16000;
  var total = 0;
  var i;
  for (i = 0; i < parts.length; i++) {
    var end = (parts[i].at || 0) + parts[i].buf.length / sr;
    if (end > total) total = end;
  }
  var timeline = new Float32Array(Math.ceil(total * sr) + 1);
  for (i = 0; i < parts.length; i++) {
    TMSynth.addAt(timeline, parts[i].buf, Math.floor((parts[i].at || 0) * sr), parts[i].gain == null ? 1 : parts[i].gain);
  }
  var hop = 1600;
  var tMs = 0;
  for (i = 0; i < timeline.length; i += hop) {
    var chunk = timeline.subarray(i, Math.min(i + hop, timeline.length));
    var copy = new Float32Array(chunk.length);
    copy.set(chunk);
    tMs = (i / sr) * 1000;
    eng.processSamples(copy, sr, tMs);
  }
  return eng;
}

var teacherOnly = runEngine(profile, [
  { buf: TMSynth.speaker('teacher', 4.0, { seed: 15 }), at: 0.2 }
]);
var s1 = teacherOnly.getState();
assert('teacher alone: teacher becomes active', s1.teacherTalkSec > 1.5,
  'talkSec=' + s1.teacherTalkSec.toFixed(2) + ' status=' + s1.status);
assert('teacher alone: no chatter starts', s1.chatterStarts === 0 && s1.gauge < 0.15,
  'starts=' + s1.chatterStarts + ' gauge=' + s1.gauge.toFixed(3));

// Teacher, then overlap with child 2s after teacher begins (teacher starts ~0.2)
var tBuf = TMSynth.speaker('teacher', 6.0, { seed: 18 });
var cBuf = TMSynth.speaker('childA', 3.0, { seed: 22 });
var overlapEng = runEngine(profile, [
  { buf: tBuf, at: 0.0, gain: 1 },
  { buf: cBuf, at: 2.0, gain: 1.05 }
]);
var s2 = overlapEng.getState();
assert('teacher + other voice: one chatter stretch (not a flicker)', s2.chatterStarts >= 1 && s2.chatterStarts <= 2,
  'starts=' + s2.chatterStarts + ' delay=' + (s2.usualDelaySec != null ? s2.usualDelaySec.toFixed(2) : 'n/a') +
  ' status=' + s2.status + ' peak=' + s2.peakGauge.toFixed(3));
assert('chatter delay is roughly 2 seconds', s2.usualDelaySec != null && s2.usualDelaySec > 1.2 && s2.usualDelaySec < 3.2,
  'delay=' + (s2.usualDelaySec != null ? s2.usualDelaySec.toFixed(2) : 'n/a'));

// Two separate chatter starts in two teacher utterances
var twoEng = runEngine(profile, [
  { buf: TMSynth.speaker('teacher', 2.2, { seed: 3 }), at: 0.0, gain: 1 },
  { buf: TMSynth.speaker('childA', 0.8, { seed: 4 }), at: 0.9, gain: 1.1 },
  // gap > hangover
  { buf: TMSynth.speaker('teacher', 2.2, { seed: 5 }), at: 4.0, gain: 1 },
  { buf: TMSynth.speaker('childB', 0.8, { seed: 6 }), at: 4.9, gain: 1.1 }
]);
var s3 = twoEng.getState();
assert('two utterances each with chatter: two starts', s3.chatterStarts === 2,
  'starts=' + s3.chatterStarts + ' delays=' + JSON.stringify(s3.delays.map(function (d) { return +d.toFixed(2); })));

// Child only (no teacher) should not count chatter
var childOnly = runEngine(profile, [
  { buf: TMSynth.speaker('childA', 3.0, { seed: 22 }), at: 0.1 }
]);
var s4 = childOnly.getState();
assert('other voice alone does not count as chatter (teacher not talking)', s4.chatterStarts === 0 && s4.gauge < 0.15,
  'starts=' + s4.chatterStarts + ' gauge=' + s4.gauge.toFixed(3) + ' status=' + s4.status);

// --- Music rejection ---
console.log('\nMusic / tone rejection');
(function () {
  var tone = TMSynth.sine(440, 2.0, 16000, 0.25);
  var feats = TMAudio.analyzeBuffer(tone, 16000);
  var score = TMAudio.musicScore(feats);
  assert('steady sine gets a high music score', score >= 0.62, 'score=' + score.toFixed(2));

  var speechFeats = TMAudio.analyzeBuffer(TMSynth.speaker('teacher', 2.0, { seed: 11 }), 16000);
  var sScore = TMAudio.musicScore(speechFeats);
  assert('speech-like signal gets a low music score', sScore < 0.5, 'score=' + sScore.toFixed(2));

  var musicEng = runEngine(profile, [
    { buf: TMSynth.speaker('teacher', 5.0, { seed: 20 }), at: 0.0, gain: 1 },
    { buf: TMSynth.sine(440, 3.0, 16000, 0.22), at: 1.5, gain: 1.0 }
  ]);
  var sm = musicEng.getState();
  assert('steady tone under teacher does not add a chatter start', sm.chatterStarts === 0,
    'starts=' + sm.chatterStarts + ' music=' + sm.musicLikely + ' gauge=' + sm.gauge.toFixed(3));

  var loopEng = runEngine(profile, [
    { buf: TMSynth.speaker('teacher', 5.0, { seed: 21 }), at: 0.0, gain: 1 },
    { buf: TMSynth.musicLoop(3.5, 16000), at: 1.2, gain: 1.0 }
  ]);
  var sl = loopEng.getState();
  assert('simple held-chord loop under teacher does not add a chatter start', sl.chatterStarts === 0,
    'starts=' + sl.chatterStarts + ' gauge=' + sl.gauge.toFixed(3));
})();

// --- Voice level (honest / rough) ---
(function () {
  var clickEng = runEngine(profile, [
    { buf: TMSynth.speaker('teacher', 5.0, { seed: 21 }), at: 0.0, gain: 1 },
    { buf: TMSynth.concat([
      TMSynth.whiteNoise(0.04, 16000, 0.5), TMSynth.silence(0.12, 16000),
      TMSynth.whiteNoise(0.04, 16000, 0.5), TMSynth.silence(0.12, 16000),
      TMSynth.whiteNoise(0.04, 16000, 0.5), TMSynth.silence(0.2, 16000)
    ]), at: 1.5, gain: 1.2 }
  ]);
  var sc = clickEng.getState();
  assert('burst clicks under teacher do not add a chatter start', sc.chatterStarts === 0,
    'starts=' + sc.chatterStarts + ' heard=' + sc.speechHeard + ' gate=' + sc.speechGate + ' gauge=' + sc.gauge.toFixed(3));
})();

console.log('\nRough voice level');

(function () {
  var one = runEngine(profile, [
    { buf: TMSynth.speaker('teacher', 4.0, { seed: 8 }), at: 0, gain: 1 },
    { buf: TMSynth.speaker('childA', 2.5, { seed: 22 }), at: 1.0, gain: 1.1 }
  ]);
  var many = runEngine(profile, [
    { buf: TMSynth.speaker('teacher', 4.5, { seed: 8 }), at: 0, gain: 1 },
    { buf: TMSynth.speaker('childA', 3.0, { seed: 22 }), at: 1.0, gain: 0.95 },
    { buf: TMSynth.speaker('childB', 3.0, { seed: 33 }), at: 1.0, gain: 0.95 },
    { buf: TMSynth.speaker('childC', 3.0, { seed: 44 }), at: 1.0, gain: 0.95 }
  ]);
  assert('a single extra voice and a mixed group both register chatter',
    one.getState().chatterStarts >= 1 && many.getState().chatterStarts >= 1,
    'oneStarts=' + one.getState().chatterStarts + ' manyStarts=' + many.getState().chatterStarts +
    ' one=' + one.getState().voiceLabel + ' many=' + many.getState().voiceLabel);
})();

// --- Summary text ---
console.log('\nSummary + storage');
assert('summary: 9 starts, 8s delay',
  TMDetector.formatSummary({ chatterStarts: 9, usualDelaySec: 8 }) ===
    'Chatter started 9 times, usually about 8 seconds after you began.',
  '');
assert('summary: zero starts',
  TMDetector.formatSummary({ chatterStarts: 0 }) ===
    'Chatter never started while you were talking.',
  '');
assert('summary: 1 start, ~1s',
  TMDetector.formatSummary({ chatterStarts: 1, usualDelaySec: 1.2 }) ===
    'Chatter started 1 time, usually about 1 second after you began.',
  '');

(function () {
  var mem = TMStore._memoryStorage();
  TMStore._setStorage(mem);
  var p = TMAudio.buildProfile(TMSynth.speaker('teacher', 1.5, { seed: 11 }), 16000, 0.001, 0.5);
  p.samples = new Float32Array(100); // attacker-style slip; must be stripped
  p.audio = 'nope';
  TMStore.setProfile(p);
  var loaded = TMStore.load();
  assert('stored profile has mean vector and no audio fields',
    loaded.profile && loaded.profile.mean && loaded.profile.mean.length === 12 &&
      !loaded.profile.samples && !loaded.profile.audio && !TMStore.profileHasAudio(loaded.profile),
    '');
  TMStore.addHistory({
    durationSec: 1800,
    chatterStarts: 9,
    usualDelaySec: 8,
    peakGauge: 0.8,
    peakLevel: 'lots',
    teacherTalkSec: 600,
    endedAt: '2026-11-18T13:30:00.000Z'
  });
  var csv = TMStore.historyCsv();
  assert('CSV has header and one data row, no raw audio',
    csv.split('\n').length === 2 && csv.indexOf('chatter_starts') >= 0 && csv.indexOf('9') >= 0 && csv.indexOf('Float32') < 0,
    csv.replace(/\n/g, ' | '));
  assert('CSV without the cat shown leaves the cat columns empty',
    csv.split('\n')[0].split(',').length === 11 && /,,,,$/.test(csv.split('\n')[1]),
    csv.split('\n')[1]);
  TMStore.addHistory({
    durationSec: 1500, chatterStarts: 5, usualDelaySec: 6, peakGauge: 0.9, peakLevel: 'lots', teacherTalkSec: 400,
    endedAt: '2026-11-19T13:30:00.000Z',
    catShown: true, catMarks: 2, catPeakStage: 13,
    catStageSec: [900, 100, 80, 70, 60, 50, 40, 30, 20, 20, 20, 20, 20, 70],
    catTimeline: [[0, 0], [35.5, 1], [70.2, 2], [1000, 13]]
  });
  var csv2 = TMStore.historyCsv().split('\n');
  assert('CSV with the cat shown has marks, peak stage, stage seconds and a one-line timeline',
    csv2.length === 3 && /,2,13,"?900 100 80/.test(csv2[2]) && csv2[2].indexOf('35.5:1') > 0 && csv2[2].indexOf('1000:13') > 0,
    csv2[2]);
  assert('history row keeps the cat block only when shown',
    TMStore.load().history[0].catShown === undefined && TMStore.load().history[1].catMarks === 2, '');
  TMStore.clearHistory();
  assert('clear history empties rows', TMStore.load().history.length === 0, '');
})();

// --- Cat care (v0.4) ---
console.log('\nCat care model');
(function () {
  var CC = CatMod.CatCare;
  function run(c, sec, chatter, tag) {
    for (var i = 0; i < sec * 10; i++) c.tick(100, chatter, tag);
    return c;
  }
  // time (s) of sustained chatter until a stage / the grave
  function secsUntil(opts, tag, pred, cap) {
    var c = new CC(opts), t = 0;
    while (!pred(c) && t < (cap || 20000)) { run(c, 1, true, tag); t++; }
    return t;
  }

  assert('stage list: healthy, 12 sick stages, gravestone', CatMod.STAGES.length === 14 && CatMod.N_SICK === 12 && CatMod.GRAVE === 13 &&
    CatMod.STAGES[13].name.indexOf('Oh no') === 0, CatMod.STAGES.map(function (x) { return x.name; }).join(' | '));
  assert('phases: outside 0–3, waiting room 4–7, hospital bed 8–12, grave 13',
    CatMod.STAGES.map(function (x) { return x.phase; }).join(',') ===
    'outside,outside,outside,outside,waiting,waiting,waiting,waiting,bed,bed,bed,bed,bed,grave', '');
  assert('every stage has a name and a note', CatMod.STAGES.every(function (x) { return x.name && x.note; }), '');
  assert('stage mapping from illness', CatMod.stageForIll(0) === 0 && CatMod.stageForIll(0.99) === 0 && CatMod.stageForIll(1) === 1 &&
    CatMod.stageForIll(12.99) === 12 && CatMod.stageForIll(13) === 13 && CatMod.stageForIll(-2) === 0 && CatMod.stageForIll(99) === 13, '');

  var c = new CC();
  assert('starts healthy: stage 0, no marks, no gravestone', c.stage === 0 && !c.grave && c.marks === 0 && c.getState().stageName === 'Feeling great!' && c.getState().phase === 'outside', '');

  // sustained chatter walks through every stage, one at a time
  var seen = [0], last = 0, ok = true;
  for (var t = 0; t < 1000 && !c.grave; t++) {
    run(c, 1, true, 'a-few');
    if (c.stage !== last) { if (c.stage !== last + 1) ok = false; seen.push(c.stage); last = c.stage; }
  }
  assert('sustained chatter steps through all 12 sick stages in order, then the gravestone',
    ok && seen.join(',') === '0,1,2,3,4,5,6,7,8,9,10,11,12,13', seen.join(','));
  var tg = t;
  assert('default pace: "a few voices" nonstop takes about 5.6 minutes to reach the gravestone (v0.4.2; was 7.5)', tg >= 325 && tg <= 345, tg + ' s');
  var t1 = secsUntil({}, 'a-few', function (x) { return x.stage >= 1; });
  assert('default pace: first visible change after about 26 s of chatter (v0.4.2; was 35)', t1 >= 23 && t1 <= 29, t1 + ' s');
  var tl = secsUntil({}, 'lots', function (x) { return x.grave; });
  var to = secsUntil({}, 'one-two', function (x) { return x.grave; });
  assert('louder chatter sickens faster (lots < a few < 1–2 voices)', tl < tg && tg < to && Math.abs(tl - tg / 1.3) < 8 && Math.abs(to - tg * 2) < 12,
    'lots=' + tl + ' s, a-few=' + tg + ' s, one-two=' + to + ' s');

  // light chatter never reaches the gravestone
  var lightPeak = 0, lightGrave = false;
  var lc = new CC();
  for (var k = 0; k < 180; k++) {            // 90 minutes of: 10 s chatter, 20 s calm
    run(lc, 10, true, 'a-few'); lightPeak = Math.max(lightPeak, lc.stage);
    run(lc, 20, false, 'quiet');
    if (lc.grave) lightGrave = true;
  }
  assert('light chatter (10 s in every 30 s) never gets the cat sick for long: stays under stage 3',
    !lightGrave && lightPeak <= 2, 'peak stage ' + lightPeak + ' over 90 min');
  var hc = new CC(); var hp = 0;
  for (k = 0; k < 60; k++) { run(hc, 15, true, 'a-few'); hp = Math.max(hp, hc.stage); run(hc, 15, false, 'quiet'); }
  assert('half the class chattering for 30 min still does not reach the gravestone', !hc.grave && hp < 13 && hp >= 1, 'peak stage ' + hp);
  var ec = new CC(); var ep = 0;
  for (k = 0; k < 60; k++) { run(ec, 3, true, 'one-two'); ep = Math.max(ep, ec.stage); run(ec, 27, false, 'quiet'); }
  assert('a few short chatter bursts do not change the cat much', ep <= 1 && !ec.grave, 'peak stage ' + ep);

  // no incident counting: many tiny chatter starts with calm gaps do not add up to a mark
  var tiny = new CC();
  for (k = 0; k < 400; k++) { run(tiny, 0.5, true, 'a-few'); run(tiny, 9.5, false, 'quiet'); }
  assert('many tiny chatter starts (a strike-counter would trip) leave the cat healthy', tiny.stage <= 1 && tiny.marks === 0 && !tiny.grave, 'stage ' + tiny.stage);

  // healing
  var h = new CC().forceStage(8);
  run(h, 5.5, false, 'quiet');
  assert('healing waits through a short calm grace period (6 s)', h.stage === 8 && h.ill > 8, 'ill=' + h.ill.toFixed(3));
  run(h, 3, false, 'quiet');
  var afterGrace = h.ill;
  assert('then illness falls while quiet', afterGrace < 8, 'ill=' + afterGrace.toFixed(3));
  run(h, 120, false, 'quiet');
  assert('quiet room heals the cat stage by stage (8 → under 5 in 2 minutes) with a "getting better" tick each stage', h.stage < 5 && h.healTick >= 4, 'stage=' + h.stage + ' healTick=' + h.healTick);
  run(h, 400, false, 'quiet');
  assert('and heals fully given enough calm', h.stage === 0 && h.ill === 0, 'stage=' + h.stage);
  // teacher talking alone (chatter false) heals the same as quiet: model only sees chatter yes/no
  var sick = new CC().forceStage(5); run(sick, 90, false, 'just-you');
  assert('teacher talking alone counts as calm and heals', sick.stage < 5, 'stage=' + sick.stage);
  // chatter interrupts healing right away and resets the grace
  var itr = new CC().forceStage(6); run(itr, 20, false, 'quiet');
  var before = itr.ill; run(itr, 1, true, 'a-few'); run(itr, 3, false, 'quiet');
  assert('chatter interrupts healing, and calm must start over', itr.ill > before - 0.1 && itr.calmMs < 4000, 'before=' + before.toFixed(2) + ' after=' + itr.ill.toFixed(2));

  // hysteresis: no flicker at a boundary
  var hy = new CC().forceStage(3); hy.ill = 3.05; hy.stage = 3; hy.calmMs = 5000;
  var firstBelow3 = null, dropAt = null;
  for (k = 0; k < 400 && hy.stage === 3; k++) {
    hy.tick(100, false, 'quiet');
    if (firstBelow3 == null && hy.ill < 3) firstBelow3 = hy.ill;
    if (hy.stage !== 3) dropAt = hy.ill;
  }
  assert('stage steps down only once illness is clearly below the line (hysteresis)', firstBelow3 != null && dropAt != null && dropAt < 2.75, 'dropped at ill=' + (dropAt && dropAt.toFixed(2)));

  // gravestone, revive, marks
  var g = new CC(); while (!g.grave) run(g, 1, true, 'lots');
  assert('gravestone only after sustained chatter', g.stage === 13 && g.grave && g.graveCount === 1 && g.marks === 0, '');
  var ill0 = g.ill; run(g, 120, false, 'quiet');
  assert('the gravestone stays until the teacher presses Revive (no auto-heal)', g.stage === 13 && g.grave && g.ill === ill0, '');
  var s0 = g.summary();
  assert('class ending on the gravestone counts a pending mark', s0.catMarks === 1 && s0.catRevives === 0 && s0.catGraveShown === true, '');
  var rv = g.revive();
  assert('Revive resets to healthy and records one class mark', rv.mark === true && g.marks === 1 && g.stage === 0 && !g.grave && g.ill === 0, '');
  assert('after Revive the report shows 1 mark (not double counted)', g.summary().catMarks === 1 && g.summary().catRevives === 1 && !g.summary().catGraveShown, '');
  var rr = new CC().forceStage(4).revive();
  assert('Reset when not at the gravestone adds no mark', rr.mark === false, '');
  var g2 = new CC(); while (!g2.grave) run(g2, 1, true, 'lots'); g2.revive();
  while (!g2.grave) run(g2, 1, true, 'lots'); g2.revive();
  assert('two gravestones, two Revives: two marks', g2.marks === 2 && g2.graveCount === 2, '');

  // settings
  var fast = secsUntil({ sickSpeed: 1 }, 'a-few', function (x) { return x.grave; });
  var slow = secsUntil({ sickSpeed: 0 }, 'a-few', function (x) { return x.grave; });
  assert('sickening speed slider: fast is ~2× faster, slow is ~2× slower', Math.abs(fast - tg / 2) < 8 && Math.abs(slow - tg * 2) < 16, 'fast=' + fast + ' normal=' + tg + ' slow=' + slow);
  var long60 = secsUntil({ classMinutes: 60 }, 'a-few', function (x) { return x.grave; });
  var short15 = secsUntil({ classMinutes: 15 }, 'a-few', function (x) { return x.grave; });
  assert('class length scales the pace (60 min ≈ 2× longer, 15 min ≈ 2× shorter)', Math.abs(long60 - tg * 2) < 16 && Math.abs(short15 - tg / 2) < 8, '60min=' + long60 + ' 15min=' + short15);
  var hf = new CC({ healSpeed: 1 }).forceStage(10), hs = new CC({ healSpeed: 0 }).forceStage(10);
  run(hf, 100, false, 'quiet'); run(hs, 100, false, 'quiet');
  assert('healing speed slider changes recovery pace', hf.ill < hs.ill - 2, 'fast=' + hf.ill.toFixed(2) + ' slow=' + hs.ill.toFixed(2));
  var cl = new CC({ classMinutes: 1000, sickSpeed: 7, healSpeed: -4 });
  assert('settings are clamped to sane ranges', cl.cfg.classMinutes === 90 && cl.cfg.sickSpeed === 1 && cl.cfg.healSpeed === 0, JSON.stringify(cl.cfg));
  assert('speed multiplier covers 0.5× … 2×', approx(CatMod.speedMult(0.5), 1) && approx(CatMod.speedMult(0), 0.5) && approx(CatMod.speedMult(1), 2), '');

  // report data
  var rp = new CC(); run(rp, 60, false, 'quiet'); run(rp, 200, true, 'lots'); run(rp, 100, false, 'quiet');
  var sm = rp.summary();
  var tot = sm.catStageSec.reduce(function (a, b) { return a + b; }, 0);
  assert('time-in-stage adds up to the class length', Math.abs(tot - 360) < 1.5 && sm.catStageSec.length === 14, 'total=' + tot.toFixed(1));
  assert('timeline starts at 0 s, times only go forward, stages change one step at a time while sickening',
    sm.catTimeline[0][0] === 0 && sm.catTimeline[0][1] === 0 && sm.catTimeline.every(function (p, i, a) { return i === 0 || p[0] >= a[i - 1][0]; }), sm.catTimeline.length + ' points');
  assert('peak stage is reported', sm.catPeakStage >= 8 && sm.catPeakStage === rp.peakStage, 'peak=' + sm.catPeakStage);
  var big = []; for (k = 0; k < 500; k++) big.push([k, k % 14]);
  var cp = CatMod.compactTimeline(big, 60);
  assert('long timelines are compacted but keep the first, last and peak', cp.length <= 60 && cp[0][0] === 0 && cp[cp.length - 1][0] === 499 && cp.some(function (p) { return p[1] === 13; }), cp.length + ' points');
})();

console.log('\nCat inside the engine (synthetic audio)');
(function () {
  function runCare(parts, care) {
    var e = new TMDetector.TalkMeterEngine({ profile: profile, sensitivity: 0.5, noiseFloor: 0.001, speechNet: speechNet, care: care });
    e.resetSession(0);
    var sr = 16000, total = 0, i;
    for (i = 0; i < parts.length; i++) total = Math.max(total, (parts[i].at || 0) + parts[i].buf.length / sr);
    var tl = new Float32Array(Math.ceil(total * sr) + 1);
    for (i = 0; i < parts.length; i++) TMSynth.addAt(tl, parts[i].buf, Math.floor((parts[i].at || 0) * sr), parts[i].gain == null ? 1 : parts[i].gain);
    for (i = 0; i < tl.length; i += 1600) {
      var chunk = new Float32Array(tl.subarray(i, Math.min(i + 1600, tl.length)));
      e.processSamples(chunk, sr, (i / sr) * 1000);
    }
    return e;
  }
  var speedy = { classMinutes: 5, sickSpeed: 1, healSpeed: 1 };   // fast settings so a short test clip moves the cat
  var tOnly = runCare([{ buf: TMSynth.speaker('teacher', 10.0, { seed: 31 }), at: 0.1 }], speedy);
  var cs = tOnly.getState().cat;
  assert('engine: teacher alone keeps the cat at stage 0', cs.stage === 0 && cs.ill === 0, 'ill=' + cs.ill.toFixed(3));
  var kids = runCare([{ buf: TMSynth.speaker('childA', 8.0, { seed: 32 }), at: 0.1 }], speedy);
  assert('engine: other voices alone (teacher silent) do not sicken the cat', kids.getState().cat.ill === 0, '');
  var both = runCare([
    { buf: TMSynth.speaker('teacher', 16.0, { seed: 33 }), at: 0.0 },
    { buf: TMSynth.speaker('childA', 12.0, { seed: 34 }), at: 2.0, gain: 1.05 },
    { buf: TMSynth.speaker('childB', 12.0, { seed: 35 }), at: 2.5, gain: 1.0 }
  ], speedy);
  var bs = both.getState().cat;
  assert('engine: teacher + children talking over her raises the cat\'s illness', bs.ill > 0.6 && bs.stage >= 0, 'ill=' + bs.ill.toFixed(2) + ' stage=' + bs.stage + ' tag=' + both.getState().voiceTag);
  var defaultPace = runCare([
    { buf: TMSynth.speaker('teacher', 16.0, { seed: 33 }), at: 0.0 },
    { buf: TMSynth.speaker('childA', 12.0, { seed: 34 }), at: 2.0, gain: 1.05 }
  ]);
  assert('engine: at the default pace a short burst barely moves the cat (stage 0)', defaultPace.getState().cat.stage === 0, 'ill=' + defaultPace.getState().cat.ill.toFixed(3));
  var sum = both.endSession('2026-11-20T10:00:00.000Z');
  assert('engine: class summary carries marks, peak stage, stage seconds and timeline',
    sum.catMarks === 0 && typeof sum.catPeakStage === 'number' && sum.catStageSec.length === 14 && Array.isArray(sum.catTimeline) && sum.catTimeline[0][0] === 0,
    'peak=' + sum.catPeakStage);
  both.resetSession(0);
  assert('engine: starting a new class resets the cat', both.getState().cat.stage === 0 && both.getState().cat.ill === 0 && both.getState().cat.marks === 0, '');
  both.setCare({ classMinutes: 90 });
  assert('engine: cat settings can change during class', both.care.cfg.classMinutes === 90, '');
})();

console.log('\nCat pixel art');
(function () {
  var W = PixelCat.W, H = PixelCat.H;
  var bufs = [], i;
  for (i = 0; i <= 13; i++) bufs.push(PixelCat.render(i, 1000, {}));
  // counts pixels that change visibly (sum of channel differences over 24), so the faint mood dimming doesn't count
  function diff(a, b, thr) { var n = 0; thr = thr || 24; for (var p = 0; p < a.length; p += 4) if (Math.abs(a[p] - b[p]) + Math.abs(a[p + 1] - b[p + 1]) + Math.abs(a[p + 2] - b[p + 2]) > thr) n++; return n; }
  assert('pixel art is a 96×72 RGBA scene for all 14 stages, fully opaque', W === 96 && H === 72 && bufs.every(function (b) {
    if (b.length !== W * H * 4) return false;
    for (var p = 3; p < b.length; p += 4) if (b[p] !== 255) return false;
    return true;
  }), '');
  var minAdj = 1e9, minAt = -1;
  for (i = 1; i <= 12; i++) { var d = diff(bufs[i - 1], bufs[i]); if (d < minAdj) { minAdj = d; minAt = i; } }
  assert('each sick stage looks different from the one before (every step visible)', minAdj >= 12, 'smallest step = ' + minAdj + ' px at stage ' + minAt);
  var maxBed = 0;
  for (i = 9; i <= 12; i++) maxBed = Math.max(maxBed, diff(bufs[i - 1], bufs[i], 70));
  assert('within the hospital phase the steps are gradual (strong local changes stay under a fifth of the scene; the room also dims a little each step)', maxBed < W * H / 5, 'largest bed step = ' + maxBed + ' px');
  assert('phase changes are dramatic: outside → waiting room, waiting room → bed, bed → headstone each repaint over a third of the scene',
    diff(bufs[3], bufs[4]) > W * H / 3 && diff(bufs[7], bufs[8]) > W * H / 3 && diff(bufs[12], bufs[13]) > W * H / 3,
    [diff(bufs[3], bufs[4]), diff(bufs[7], bufs[8]), diff(bufs[12], bufs[13])].join(' / ') + ' px');
  function avg(buf, y0, y1) {
    var r = 0, g = 0, bl = 0, n = 0;
    for (var yy = y0; yy < y1; yy++) for (var xx = 0; xx < W; xx++) { var p = (yy * W + xx) * 4; r += buf[p]; g += buf[p + 1]; bl += buf[p + 2]; n++; }
    return [r / n, g / n, bl / n];
  }
  var skyOut = avg(bufs[0], 0, 8), wallWait = avg(bufs[5], 0, 4), wallBed = avg(bufs[9], 0, 4), skyGrave = avg(bufs[13], 0, 8);
  function dist(a, b2) { return Math.abs(a[0] - b2[0]) + Math.abs(a[1] - b2[1]) + Math.abs(a[2] - b2[2]); }
  assert('each phase has its own strong background color (readable from far away)',
    dist(skyOut, wallWait) > 120 && dist(wallWait, wallBed) > 40 && dist(wallBed, skyGrave) > 200 && skyOut[2] > skyOut[0] + 60 && skyGrave[0] < 70 && skyGrave[2] < 110,
    'sky=' + skyOut.map(Math.round) + ' wait=' + wallWait.map(Math.round) + ' bed=' + wallBed.map(Math.round) + ' storm=' + skyGrave.map(Math.round));
  assert('the cat gets greener with every step from the waiting room into bed (tint table never goes down, ends strong)',
    PixelCat.TINT.slice(4).every(function (x, k, a) { return k === 0 || x >= a[k - 1]; }) && PixelCat.TINT[12] >= 0.5 && PixelCat.TINT[4] > 0 && PixelCat.TINT[3] === 0, PixelCat.TINT.join(','));
  assert('the gravestone scene is very different from the sick cat', diff(bufs[12], bufs[13]) > W * H / 3, '');
  (function () {
    // headstone shows a skull: bright off-white skull pixels with dark eye sockets on a gray stone
    var g = bufs[13], white = 0, dark = 0;
    for (var yy = 28; yy < 41; yy++) for (var xx = 41; xx < 54; xx++) {
      var p = (yy * W + xx) * 4;
      if (g[p] > 235 && g[p + 1] > 232 && g[p + 2] > 215) white++;
      if (g[p] < 30 && g[p + 1] < 35 && g[p + 2] < 40) dark++;
    }
    assert('headstone art contains a skull (white bone pixels plus dark eye sockets)', white > 50 && dark > 14, 'white=' + white + ' dark=' + dark);
  })();
  var run0 = [0, 105, 210, 315].map(function (ms) { return PixelCat.render(0, ms, {}); });
  assert('sprint animation: stretched and tucked gallop frames alternate', diff(run0[0], run0[1]) > 150 && diff(run0[0], run0[1]) > 2 * diff(run0[0], run0[2]) && diff(run0[1], run0[2]) > 2 * diff(run0[1], run0[3]),
    'stretched→tucked = ' + diff(run0[0], run0[1]) + ' px, stretched→stretched = ' + diff(run0[0], run0[2]) + ' px');
  assert('jog and yawn animate too', diff(PixelCat.render(1, 0, {}), PixelCat.render(1, 170, {})) > 40 && diff(PixelCat.render(3, 0, {}), PixelCat.render(3, 2600, {})) > 20, '');
  assert('vitality fades step by step: sparkle/zoom-line pixels (white-ish in the sky) shrink from sprint to standing', (function () {
    function bright(buf) { var n = 0; for (var yy = 24; yy < 52; yy++) for (var xx = 0; xx < 30; xx++) { var p = (yy * W + xx) * 4; if (buf[p] > 235 && buf[p + 1] > 235 && buf[p + 2] > 235) n++; } return n; }
    return bright(PixelCat.render(0, 1000, {})) > bright(PixelCat.render(2, 1000, {}));
  })(), '');
  assert('rendering is deterministic', diff(PixelCat.render(7, 4321, {}), PixelCat.render(7, 4321, {})) === 0, '');
  assert('idle animation changes the picture over time (breathing / blinking / wiggle)', diff(PixelCat.render(0, 0, {}), PixelCat.render(0, 1500, {})) > 10 &&
    diff(PixelCat.render(9, 0, {}), PixelCat.render(9, 150, {})) > 10 && diff(PixelCat.render(5, 0, {}), PixelCat.render(5, 700, {})) > 10, '');
  assert('reduced-motion "still" mode does not animate', diff(PixelCat.render(5, 0, { still: true }), PixelCat.render(5, 1500, { still: true })) === 0, '');
  assert('"getting better" heart appears in every scene', [0, 5, 9].every(function (st) { return diff(PixelCat.render(st, 1000, { heart: null }), PixelCat.render(st, 1000, { heart: 0.4 })) > 8; }), '');
  assert('sneeze puff shows in the waiting room', diff(PixelCat.render(5, 1000, {}), PixelCat.render(5, 4200, {})) > 20, '');
  assert('out-of-range stages are clamped, not crashed', PixelCat.render(-5, 0, {}).length === W * H * 4 && PixelCat.render(99, 0, {}).length === W * H * 4, '');
  var ms = 0; for (i = 0; i < 100; i++) { var t0 = Date.now(); PixelCat.render(i % 14, i * 97, {}); ms += Date.now() - t0; }
  assert('a frame renders in well under a millisecond or two', ms / 100 < 8, (ms / 100).toFixed(2) + ' ms avg');
})();

console.log('\nDisplay picker and defaults');
(function () {
  var ids = TMCharacters.catalog.map(function (c) { return c.id + ':' + c.available; }).join(',');
  assert('display picker offers Cat and Gauge, both available', ids === 'cat:true,gauge:true', ids);
  assert('cat is the default display for fresh installs', TMStore.get().settings.character === 'cat', '');
  var st = TMStore.get().settings;
  assert('cat settings default to a 30-minute class and normal speeds', st.catClassMin === 30 && st.catSickSpeed === 0.5 && st.catHealSpeed === 0.5, '');
  TMStore.updateSettings({ character: 'gauge', characterChosen: true });
  assert('a browser where the teacher picked Gauge keeps Gauge', TMStore.get().settings.character === 'gauge', '');
  TMStore.clearAll();
})();

// --- Noise floor ---
console.log('\nCalibration');
(function () {
  var quiet = TMSynth.whiteNoise(2.0, 16000, 0.004);
  var floor = TMAudio.noiseFloorFromSamples(quiet, 16000);
  assert('noise floor from quiet noise is in a sensible range', floor > 0.0003 && floor < 0.02,
    'floor=' + floor.toFixed(5));
})();

// --- v0.4.2: crowd detector, never-inflated floor, music time, debug readout, gap-tolerant cat ---
console.log('\nv0.4.2: crowd detection, floor, pause, debug, gaps');
(function () {
  var cnet = SpeechNetMod.load(JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/crowdnet.json'), 'utf8')));
  assert('CrowdNet model loads: classes none/single/multi, under 30 KB',
    cnet.classes.join(',') === 'none,single,multi' && fs.statSync(path.join(__dirname, '../assets/crowdnet.json')).size < 30000, cnet.classes.join(','));
  var sc = cnet.forward(cnet.feat(TMSynth.speaker('childA', 1.0, { seed: 5 }).subarray(0, 8192)));
  assert('CrowdNet outputs three probabilities that sum to 1', Math.abs(sc.none + sc.single + sc.multi - 1) < 1e-4, JSON.stringify(sc));

  // a scripted stand-in for CrowdNet so engine behaviour is tested deterministically
  function fakeNet(box) {
    return { ready: true, feat: function () { return 0; }, forward: function () { return { none: 1 - box.multi, single: 0, multi: box.multi }; } };
  }
  function engineWith(box, opts) {
    var o = { profile: profile, sensitivity: 0.5, noiseFloor: 0.001, speechNet: speechNet, crowdNet: fakeNet(box), care: { classMinutes: 30 } };
    for (var k in (opts || {})) o[k] = opts[k];
    var e = new TMDetector.TalkMeterEngine(o); e.resetSession(0); return e;
  }
  function feed(e, buf, fromSec) {
    var sr = 16000, t0 = fromSec * 1000;
    for (var i = 0; i < buf.length; i += 1600) e.processSamples(new Float32Array(buf.subarray(i, Math.min(i + 1600, buf.length))), sr, t0 + (i / sr) * 1000);
    return t0 + (buf.length / sr) * 1000;
  }
  var kids = TMSynth.speaker('childA', 14.0, { seed: 61 });

  var box = { multi: 0.9 };
  var e1 = engineWith(box);
  feed(e1, kids, 0);
  var s1 = e1.getState();
  assert('many voices (crowd net says multi) turn chatter on even when the teacher is silent', s1.crowdActive && s1.chatterActive && !s1.teacherActive, 'crowd=' + s1.crowdActive + ' chatter=' + s1.chatterActive);
  assert('...and the cat gets sick from it', s1.cat.ill > 0.2, 'ill=' + s1.cat.ill.toFixed(2));
  assert('...and the debug readout says why (counting, crowd probability, floor, level)', s1.debug.counting === true && s1.debug.pMulti > 0.5 && s1.debug.floor > 0 && s1.debug.level > 0 && s1.debug.crowd === true, JSON.stringify({ p: s1.debug.pMulti }));

  var box2 = { multi: 0.05 };
  var e2 = engineWith(box2);
  feed(e2, kids, 0);
  assert('one voice (crowd net says single) with the teacher silent does not count', !e2.getState().crowdActive && !e2.getState().chatterActive && e2.getState().cat.ill === 0, '');

  // hysteresis + hold: stays on between the off and on thresholds, turns off only after ~1.5 s clearly below
  var box3 = { multi: 0.9 };
  var e3 = engineWith(box3);
  var t = feed(e3, TMSynth.speaker('childA', 4.0, { seed: 62 }), 0);
  assert('crowd turns on after a sustained crowd reading', e3.getState().crowdActive, '');
  box3.multi = 0.5;
  t = feed(e3, TMSynth.speaker('childA', 3.0, { seed: 63 }), t / 1000);
  assert('a middling reading (between off and on thresholds) keeps it on', e3.getState().crowdActive, 'pMulti=' + e3.getState().pMulti.toFixed(2));
  box3.multi = 0.02;
  t = feed(e3, TMSynth.speaker('childA', 1.0, { seed: 64 }), t / 1000);
  assert('a one-second dip does not turn it off (flicker-proof)', e3.getState().crowdActive, '');
  t = feed(e3, TMSynth.speaker('childA', 3.0, { seed: 65 }), t / 1000);
  assert('several clear seconds of single/none turn it off', !e3.getState().crowdActive && !e3.getState().chatterActive, '');

  // sensitivity slider moves the crowd threshold
  var hiS = engineWith({ multi: 0.5 }, { sensitivity: 1.0 }), loS = engineWith({ multi: 0.5 }, { sensitivity: 0.0 });
  feed(hiS, kids, 0); feed(loS, kids, 0);
  assert('sensitivity slider: at max a 0.5 crowd reading counts; at min it does not', hiS.getState().crowdActive && !loS.getState().crowdActive,
    hiS._crowdOnTh().toFixed(2) + ' / ' + loS._crowdOnTh().toFixed(2));

  // music time
  var ep = engineWith({ multi: 0.9 });
  ep.setPaused(true);
  feed(ep, kids, 0);
  var sp = ep.getState();
  assert('Music time: nothing is counted and the cat is untouched, status says paused', sp.cat.ill === 0 && sp.chatterStarts === 0 && sp.status === 'paused' && sp.gauge === 0, 'ill=' + sp.cat.ill + ' status=' + sp.status);

  // floor can only go down
  var fl = engineWith({ multi: 0 }, { noiseFloor: 0.02 });
  feed(fl, TMSynth.whiteNoise(25.0, 16000, 0.003), 0);
  var d = fl.getState().debug;
  assert('a floor inflated by a chatty calibration (0.02) is pulled down by the slow tracker after ~25 s', d.floor < 0.012 && d.floorBase === 0.02, 'eff=' + d.floor.toFixed(4));
  var fl2 = engineWith({ multi: 0 }, { noiseFloor: 0.001 });
  feed(fl2, TMSynth.whiteNoise(25.0, 16000, 0.02), 0);
  assert('...but a loud room never raises it above the saved floor', fl2.getState().debug.floor <= 0.001 + 1e-9, 'eff=' + fl2.getState().debug.floor);

  // Learn my room with talking in it
  var fakeRoom = { ready: true, TH: 0.5, baseTH: 0.5, QUIET: 0.004, setThreshold: SpeechNetMod.SpeechNet.prototype.setThreshold,
    analyze: function () { return { pSpeech: 0.9, rms: 0.02 }; } };
  var talkRoom = SpeechNetMod.SpeechNet.prototype.adaptFromRoom.call(fakeRoom, new Float32Array(16000 * 6), 16000, { baseTh: 0.5 });
  assert('Learn my room: if the "quiet" sample is mostly voices it keeps the normal gate (does not raise it to 0.70)', talkRoom.heardTalking === true && talkRoom.speechTh === 0.5, JSON.stringify({ th: talkRoom.speechTh, f: talkRoom.voiceFrac }));
  var quietRoomNet = { ready: true, TH: 0.5, baseTH: 0.5, QUIET: 0.004, setThreshold: SpeechNetMod.SpeechNet.prototype.setThreshold, analyze: function () { return { pSpeech: 0.02, rms: 0.003 }; } };
  var qRoom = SpeechNetMod.SpeechNet.prototype.adaptFromRoom.call(quietRoomNet, new Float32Array(16000 * 6), 16000, { baseTh: 0.5 });
  assert('Learn my room: a really quiet room is still handled as before', qRoom.heardTalking === false && qRoom.speechTh === 0.5, JSON.stringify(qRoom));

  // upgrade migration: v0.3 saved "gauge" for everyone
  var mem = TMStore._memoryStorage();
  TMStore._setStorage(mem);
  mem.setItem(TMStore.KEY, JSON.stringify({ version: 1, profile: null, settings: { character: 'gauge', sensitivity: 0.6 }, history: [] }));
  var mig = TMStore.load().settings;
  assert('upgrade: a browser that only has the old default "gauge" now shows the cat (sensitivity kept)', mig.character === 'cat' && mig.sensitivity === 0.6, mig.character);
  mem.setItem(TMStore.KEY, JSON.stringify({ version: 1, profile: null, settings: { character: 'gauge', characterChosen: true }, history: [] }));
  assert('upgrade: a teacher who picked the gauge keeps it', TMStore.load().settings.character === 'gauge', '');
  TMStore.clearAll();

  // detection flicker must not heal the cat (6 s of calm needed)
  var fc = new CatMod.CatCare().forceStage(5);
  var prev = fc.ill, monotone = true;
  for (var k = 0; k < 40; k++) {
    for (var q = 0; q < 20; q++) fc.tick(100, true, 'a-few');   // 2 s "counting"
    for (q = 0; q < 50; q++) fc.tick(100, false, 'quiet');       // 5 s gap (detector missed it)
    if (fc.ill < prev - 1e-9) monotone = false;
    prev = fc.ill;
  }
  assert('detection flicker (2 s counted, 5 s missed, repeating) never lets the cat heal', monotone && fc.stage > 5, 'stage ' + fc.stage);
  var sustained = new CatMod.CatCare().forceStage(8);
  for (k = 0; k < 600; k++) sustained.tick(100, false, 'quiet');
  assert('a real calm minute heals about three stages (v0.4.2: 20 s per stage)', sustained.stage <= 5, 'stage ' + sustained.stage);
})();

console.log('\n' + passed + ' passed, ' + failed + ' failed\n');
process.exit(failed ? 1 : 0);

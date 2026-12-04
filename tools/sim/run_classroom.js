#!/usr/bin/env node
/* Run the real Talk Meter engine (real SpeechNet weights) over classroom audio from gen_classroom.py.
   usage: node tools/sim/run_classroom.js [outJson] [--sens=0.5] [--floor=auto|0.0015] [--only=name,name] */
'use strict';
var fs = require('fs');
var path = require('path');
var root = path.join(__dirname, '../..');
var TMAudio = require(path.join(root, 'js/audio.js'));
var TMDetector = require(path.join(root, 'js/detector.js'));
var SpeechNetMod = require(path.join(root, 'js/speechnet.js'));

var DIR = process.env.TMSIM_DIR || '/tmp/tmsim';
var args = process.argv.slice(2);
var outJson = args.filter(function (a) { return a.indexOf('--') !== 0; })[0] || path.join(DIR, 'results.json');
function opt(name, dflt) { var a = args.filter(function (x) { return x.indexOf('--' + name + '=') === 0; })[0]; return a ? a.split('=')[1] : dflt; }
var sens = parseFloat(opt('sens', '0.5'));
var only = opt('only', '') ? opt('only', '').split(',') : null;
var floorOpt = opt('floor', 'auto');
var careMin = parseFloat(opt('class', '30'));
var srIn = parseInt(opt('sr', '16000'), 10);   // e.g. 48000: scenarios resampled by tools/sim/to_sr.py, fed in 2048-sample chunks like the app's ScriptProcessor
var suffix = srIn === 16000 ? '' : ('_' + srIn);

function f32(p) { var b = fs.readFileSync(p); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); }
function npyMask(name) { // tiny reader: we saved with np.save int64
  var b = fs.readFileSync(path.join(DIR, name));
  var hl = b.readUInt16LE(8); var data = b.subarray(10 + hl);
  var n = data.length / 8, out = new Uint8Array(n);
  for (var i = 0; i < n; i++) out[i] = Number(data.readBigInt64LE(i * 8));
  return out;
}
var net = SpeechNetMod.load(JSON.parse(fs.readFileSync(path.join(root, 'assets/speechnet.json'), 'utf8')));
var crowdPath = path.join(root, 'assets/crowdnet.json');
var crowdNet = (!process.env.TMSIM_NOCROWD && fs.existsSync(crowdPath)) ? SpeechNetMod.load(JSON.parse(fs.readFileSync(crowdPath, 'utf8'))) : null;
var enroll = f32(path.join(DIR, 'enroll.f32'));
var calQuiet = f32(path.join(DIR, 'cal_quiet.f32'));
var calib = opt('calib', 'quiet');
var speechThOpt = null; var calFloorV042 = null;
if (calib === 'babble' || calib === 'quietbabble') {
  // "Learn my room" run while the kids were chattering (30 s of the kids-only scenario)
  var cs = JSON.parse(fs.readFileSync(path.join(DIR, 'scenarios.json'), 'utf8')).filter(function (q) { return q.name === (calib === 'babble' ? 'kids_only_mid' : 'talkover_kids_quiet'); })[0];
  var cx = f32(cs.file).subarray(16000 * 20, 16000 * 50);
  var ad = net.adaptFromRoom(cx, 16000, { baseTh: net.baseTH });
  calQuiet = cx; speechThOpt = ad.speechTh; calFloorV042 = Math.min(ad.noiseFloor, 0.008);
  console.log('calibration during chatter ->', JSON.stringify({ floor: +ad.noiseFloor.toFixed(5), speechTh: +ad.speechTh.toFixed(2), p95: +ad.p95Speech.toFixed(2) }));
}
var floor = floorOpt === 'auto' ? (speechThOpt != null ? Math.max(0.0003, TMAudio.noiseFloorFromSamples(calQuiet, 16000)) : TMAudio.noiseFloorFromSamples(calQuiet, 16000)) : parseFloat(floorOpt);
if (calFloorV042 != null && process.env.TMSIM_APPFLOOR !== '0' && fs.existsSync(path.join(root, 'assets/crowdnet.json'))) floor = calFloorV042;
var profile = TMAudio.buildProfile(enroll, 16000, floor, sens);
if (speechThOpt != null) net.setThreshold(speechThOpt);
var masks = { teacher: npyMask('mask_teacher.npy'), synth: npyMask('mask_babble.npy'), fsd: npyMask('mask_chatter.npy') };
var scenarios = JSON.parse(fs.readFileSync(path.join(DIR, 'scenarios.json'), 'utf8'));
var results = [];

scenarios.forEach(function (sc) {
  if (only && only.indexOf(sc.name) < 0) return;
  var x = f32(srIn === 16000 ? sc.file : sc.file.replace('.f32', suffix + '.f32'));
  var eng = new TMDetector.TalkMeterEngine({ profile: profile, sensitivity: sens, noiseFloor: floor, speechNet: net, crowdNet: crowdNet,
    care: { classMinutes: careMin } });
  eng.resetSession(0);
  var hop = srIn === 16000 ? 1600 : 2048, n = Math.floor(x.length / hop); var hopMs = hop / srIn * 1000;
  var kidMask = sc.kid_kind === 'fsd' ? masks.fsd : masks.synth;
  var A = { tk: 0, k: 0, both: 0, bothTeacherAct: 0, bothChat: 0, kOnly: 0, kOnlyGate: 0, kOnlyVoiced: 0, kOnlyOther: 0, kOnlyChat: 0, kOnlyTeacherAct: 0,
            kPSum: 0, kLevelSum: 0, tOnly: 0, tOnlyChat: 0, quiet: 0, quietChat: 0, bothVoiced: 0, bothCrowd: 0, kOnlyCrowd: 0, tOnlyCrowd: 0, quietCrowd: 0, bothGate: 0, bothKindOther: 0, bothKindTeacher: 0 };
  var stageAt = {}, series = []; var totCrowd = 0, totChat = 0, peak = 0, quarter = [0,0,0,0], qn = [0,0,0,0], qChat = [0,0,0,0];
  var stage = 0, timeToStage = {};
  for (var i = 0; i < n; i++) {
    var chunk = new Float32Array(hop); chunk.set(x.subarray(i * hop, (i + 1) * hop));
    eng.processSamples(chunk, srIn, i * hopMs);
    var st = eng.getState(), d = st.debug || {};
    var mi = Math.min(kidMask.length - 1, Math.floor(i * hopMs / 100));
    var tk = sc.teacher_rms ? masks.teacher[mi] : 0, kd = sc.kid_rms ? kidMask[mi] : 0;
    if (tk) A.tk++; if (kd) A.k++;
    if (tk && kd) { A.both++; if (st.teacherActive) A.bothTeacherAct++; if (st.chatterActive) A.bothChat++; if (st.crowdActive) A.bothCrowd++; if (d.voiced) A.bothVoiced++; if (st.speechGate) A.bothGate++; if (d.kind === 'other') A.bothKindOther++; if (d.kind === 'teacher') A.bothKindTeacher++; }
    else if (kd && !tk) { A.kOnly++; if (st.speechGate) A.kOnlyGate++; if (d.voiced) A.kOnlyVoiced++; if (d.kind === 'other') A.kOnlyOther++; if (st.chatterActive) A.kOnlyChat++; if (st.crowdActive) A.kOnlyCrowd++; if (st.teacherActive) A.kOnlyTeacherAct++; A.kPSum += st.pSpeech || 0; A.kLevelSum += d.rms || 0; }
    else if (tk && !kd) { A.tOnly++; if (st.chatterActive) A.tOnlyChat++; if (st.crowdActive) A.tOnlyCrowd++; }
    else { A.quiet++; if (st.chatterActive) A.quietChat++; if (st.crowdActive) A.quietCrowd++; }
    totCrowd += st.crowdActive ? 1 : 0; totChat += st.chatterActive ? 1 : 0; var qi = Math.min(3, Math.floor(i / (n / 4))); qn[qi]++; quarter[qi] += st.crowdActive ? 1 : 0; qChat[qi] += st.chatterActive ? 1 : 0;
    var cs = st.cat || {};
    var s = cs.stage != null ? cs.stage : (cs.illness != null ? Math.floor(cs.illness) : 0);
    if (s > stage) { stage = s; timeToStage[s] = +(i * hopMs / 1000).toFixed(1); }
    if (Math.floor(i * hopMs / 1000) !== Math.floor((i - 1) * hopMs / 1000)) series.push({ t: Math.floor(i * hopMs / 1000), stage: s, ill: cs.illness != null ? +cs.illness.toFixed(2) : null, chat: st.chatterActive ? 1 : 0, tAct: st.teacherActive ? 1 : 0 });
  }
  var pct = function (a, b) { return b ? +(100 * a / b).toFixed(1) : null; };
  var fin = eng.getState().cat || {};
  results.push({
    name: sc.name, note: sc.note, kid_rms: sc.kid_rms, teacher_rms: sc.teacher_rms, gain: sc.gain,
    secs: sc.secs,
    overlap_secs: A.both * hopMs / 1000, kidsOnly_secs: A.kOnly * hopMs / 1000,
    overlap_voiced_pct: pct(A.bothVoiced, A.both),
    overlap_speechGate_pct: pct(A.bothGate, A.both),
    overlap_kind_teacher_pct: pct(A.bothKindTeacher, A.both),
    overlap_kind_other_pct: pct(A.bothKindOther, A.both),
    overlap_teacherActive_pct: pct(A.bothTeacherAct, A.both),
    overlap_chatterActive_pct: pct(A.bothChat, A.both),
    overlap_crowd_pct: pct(A.bothCrowd, A.both), kidsOnly_crowd_pct: pct(A.kOnlyCrowd, A.kOnly), teacherOnly_crowd_pct: pct(A.tOnlyCrowd, A.tOnly), quiet_crowd_pct: pct(A.quietCrowd, A.quiet),
    kidsOnly_voiced_pct: pct(A.kOnlyVoiced, A.kOnly),
    kidsOnly_speechGate_pct: pct(A.kOnlyGate, A.kOnly),
    kidsOnly_kind_other_pct: pct(A.kOnlyOther, A.kOnly),
    kidsOnly_mean_pSpeech: A.kOnly ? +(A.kPSum / A.kOnly).toFixed(2) : null,
    kidsOnly_mean_rms: A.kOnly ? +(A.kLevelSum / A.kOnly).toFixed(4) : null,
    kidsOnly_teacherActive_pct: pct(A.kOnlyTeacherAct, A.kOnly),
    kidsOnly_chatterActive_pct: pct(A.kOnlyChat, A.kOnly),
    teacherOnly_falseChatter_pct: pct(A.tOnlyChat, A.tOnly),
    quiet_falseChatter_pct: pct(A.quietChat, A.quiet),
    total_crowd_pct: pct(totCrowd, n), total_counting_pct: pct(totChat, n), quarter_counting_pct: qn.map(function (c, k) { return pct(qChat[k], c); }), quarter_crowd_pct: qn.map(function (c, k) { return pct(quarter[k], c); }),
    chatterStarts: eng.getState().chatterStarts,
    peak_stage_seen: fin.peakStage,
    final_stage: fin.stage != null ? fin.stage : null, final_illness: fin.illness != null ? +(+fin.illness).toFixed(2) : null,
    peak_stage: fin.peak != null ? fin.peak : (fin.peakStage != null ? fin.peakStage : null),
    timeToStage: timeToStage,
    series: series
  });
});
fs.writeFileSync(outJson, JSON.stringify({ version: process.env.TMSIM_VERSION || 'current', sens: sens, floor: floor, results: results }, null, 1));
console.log('floor', floor.toFixed(5), 'sens', sens, 'class', careMin);
results.forEach(function (r) {
  if (process.env.TMSIM_BRIEF) { console.log(r.name.padEnd(32), 'counting%', r.total_counting_pct, 'crowd%', r.total_crowd_pct, 'q-count', JSON.stringify(r.quarter_counting_pct), 'stage final', r.final_stage, 'peak', r.peak_stage_seen, JSON.stringify(r.timeToStage)); return; }
  console.log([r.name.padEnd(30), 'ovl ' + r.overlap_secs + 's', 'voiced ' + r.overlap_voiced_pct, 'gate ' + r.overlap_speechGate_pct, 'kT ' + r.overlap_kind_teacher_pct, 'kO ' + r.overlap_kind_other_pct,
    'tAct ' + r.overlap_teacherActive_pct, 'CHAT ' + r.overlap_chatterActive_pct, 'crowd ' + r.overlap_crowd_pct, '| kidsOnly gate ' + r.kidsOnly_speechGate_pct, 'pS ' + r.kidsOnly_mean_pSpeech, 'rms ' + r.kidsOnly_mean_rms, 'chat ' + r.kidsOnly_chatterActive_pct, 'kcrowd ' + r.kidsOnly_crowd_pct, 'tOnlyFP ' + r.teacherOnly_falseChatter_pct + '/' + r.teacherOnly_crowd_pct, 'quietFP ' + r.quiet_falseChatter_pct,
    '| stage ' + r.final_stage, JSON.stringify(r.timeToStage)].join(' '));
});

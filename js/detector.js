/* Live talk / chatter detector. Operates on features only — no audio is kept. */
(function (root, factory) {
  var dep = function () {
    return typeof TMAudio !== 'undefined' ? TMAudio : require('./audio.js');
  };
  var dep2 = function () {
    return typeof CatCareMod !== 'undefined' ? CatCareMod : (typeof module === 'object' && module.exports ? require('./catcare.js') : root.CatCare);
  };
  if (typeof module === 'object' && module.exports) module.exports = factory(dep(), dep2());
  else root.TMDetector = factory(dep(), dep2());
})(typeof self !== 'undefined' ? self : this, function (TMAudio, CatMod) {
  'use strict';

  var RECENT_MAX = 120; // 1.2s at 10ms hop
  var TEACHER_HANG_MS = 800;
  var LEVEL_WINDOW = 100;

  function median(arr) {
    if (!arr || !arr.length) return null;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var mid = Math.floor(a.length / 2);
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  }

  function formatSummary(s) {
    var n = s.chatterStarts || 0;
    if (n === 0) {
      return 'Chatter never started while you were talking.';
    }
    var times = n === 1 ? '1 time' : n + ' times';
    if (s.usualDelaySec == null) {
      return 'Chatter started ' + times + ' while you were talking.';
    }
    var d = Math.round(s.usualDelaySec);
    var delay;
    if (d <= 1) delay = 'usually about 1 second after you began';
    else delay = 'usually about ' + d + ' seconds after you began';
    return 'Chatter started ' + times + ', ' + delay + '.';
  }

  function extraPitch(feat, teacherF0) {
    if (!feat.pitches || !feat.pitches.length || !teacherF0) return false;
    for (var i = 0; i < feat.pitches.length; i++) {
      var hz = feat.pitches[i];
      var ratio = hz / teacherF0;
      var near = Math.round(ratio);
      if (near < 1) near = 1;
      var harmonic = Math.abs(ratio - near) < 0.08 || Math.abs(teacherF0 / hz - Math.round(teacherF0 / hz)) < 0.08;
      if (!harmonic && Math.abs(hz - teacherF0) / teacherF0 > 0.12) return true;
    }
    return false;
  }

  function roughVoiceLevel(recent) {
    var i, f0s = [];
    var busy = 0, n = 0, harm = 0, harmN = 0;
    var start = Math.max(0, recent.length - LEVEL_WINDOW);
    for (i = start; i < recent.length; i++) {
      var f = recent[i];
      if (!f.voiced || f.music || f.kind === 'teacher' || f.kind === 'quiet') continue;
      n++;
      if (f.f0conf > 0.25 && f.f0 > 0) f0s.push(Math.round(12 * Math.log2(f.f0 / 110) * 2) / 2);
      if (f.f0conf < 0.35 && f.rms > 0) busy++;
      if (f.f0conf > 0) { harm += f.f0conf; harmN++; }
    }
    if (n < 4) return { label: '1–2 voices', tag: 'one-two', unique: 0, rough: true };
    var counts = {};
    for (i = 0; i < f0s.length; i++) {
      var k = String(f0s[i]);
      counts[k] = (counts[k] || 0) + 1;
    }
    var unique = 0;
    for (k in counts) {
      if (counts[k] >= 3) unique++;
    }
    var meanHarm = harmN ? harm / harmN : 1;
    var noisyCrowd = (busy / n > 0.55 && meanHarm < 0.4);
    var label, tag;
    if (noisyCrowd || unique >= 5) { label = 'lots'; tag = 'lots'; }
    else if (unique >= 3) { label = 'a few'; tag = 'a-few'; }
    else { label = '1–2 voices'; tag = 'one-two'; }
    return { label: label, tag: tag, unique: unique, rough: true };
  }

  function TalkMeterEngine(opts) {
    opts = opts || {};
    this.profile = opts.profile || null;
    this.sensitivity = opts.sensitivity == null ? 0.5 : +opts.sensitivity;
    this.noiseFloor = opts.noiseFloor == null ? 0.002 : +opts.noiseFloor;
    this.pusher = new TMAudio.FramePusher();
    this.prevMag = null;
    this.recent = [];
    this.nowMs = 0;
    this.teacherActive = false;
    this.teacherLastMs = -1e12;
    this.teacherStartMs = null;
    this.chatterActive = false;
    this.otherRunMs = 0;
    this.quietRunMs = 0;
    this.chatterStarts = 0;
    this.delays = [];
    this.utteranceHadChatter = false;
    this.gauge = 0;
    this.peakGauge = 0;
    this.voiceInfo = { label: 'quiet', tag: 'quiet', unique: 0, rough: true };
    this.sessionStartMs = null;
    this.teacherTalkMs = 0;
    this.lastTickMs = null;
    this.musicLikely = false;
    this.status = 'idle';
    this.debug = {};
    this.samplesProcessed = 0;
    this.speechNet = opts.speechNet || (typeof SpeechNet !== 'undefined' ? (SpeechNet.instance || null) : null);
    if (opts.speechTh != null && this.speechNet && this.speechNet.setThreshold) {
      this.speechNet.setThreshold(opts.speechTh);
    }
    this.speechBuf = new Float32Array(8192);
    this.speechFill = 0;
    this.speechHopAcc = 0;
    this.pSpeech = 0;
    this.pMusic = 0;
    this.pClap = 0;
    this.pOther = 0;
    this.speechLabel = 'quiet';
    this.speechHeard = 'Quiet';
    this.speechGate = false;
    this.speechRms = 0;
    this.speechMs = null;
    this.care = new CatMod.CatCare(opts.care || {});
    // v0.4.2 crowd detector (CrowdNet: none / single / multi talkers on the same 512 ms window)
    this.crowdNet = opts.crowdNet || null;
    this.paused = false;
    this.levelEma = 0;
    this._crowdReset();
    // slow minimum tracker so a calibration taken during chatter can never inflate the floor
    this.floorTrack = null;
    this.floorRms = [];
    this.floorAcc = 0;
    this.noiseFloorBase = this.noiseFloor;
    this.noiseFloorEff = this.noiseFloor;
  }

  TalkMeterEngine.prototype.setProfile = function (p) { this.profile = p; };
  TalkMeterEngine.prototype.setSensitivity = function (s) { this.sensitivity = +s; };
  TalkMeterEngine.prototype.setNoiseFloor = function (n) { this.noiseFloor = +n; this.noiseFloorBase = +n; this.noiseFloorEff = +n; this.floorTrack = null; this.floorRms = []; };
  TalkMeterEngine.prototype.setCrowdNet = function (net) { this.crowdNet = net; };
  // "Music time": keep listening for the display but do not count chatter or touch the cat.
  TalkMeterEngine.prototype.setPaused = function (b) { this.paused = !!b; };
  TalkMeterEngine.prototype._crowdReset = function () {
    this.pMulti = 0; this.pSingle = 0; this.pNone = 1;
    this.crowdActive = false; this.crowdOnMs = 0; this.crowdOffMs = 0;
    this.crowdStarts = 0; this.crowdRaw = 0; this.crowdMs = null;
  };
  // Crowd thresholds from the sensitivity slider: 0 => hard to trigger, 1 => easy.
  TalkMeterEngine.prototype._crowdOnTh = function () {
    return Math.max(0.3, Math.min(0.85, 0.60 - (this.sensitivity - 0.5) * 0.32));
  };
  // Live change of cat settings: { classMinutes, sickSpeed, healSpeed }
  TalkMeterEngine.prototype.setCare = function (o) { this.care.configure(o || {}); };
  TalkMeterEngine.prototype.reviveCat = function () { return this.care.revive(); };

  TalkMeterEngine.prototype.resetSession = function (nowMs) {
    this.nowMs = nowMs || 0;
    this.teacherActive = false;
    this.teacherLastMs = -1e12;
    this.teacherStartMs = null;
    this.chatterActive = false;
    this.otherRunMs = 0;
    this.quietRunMs = 0;
    this.chatterStarts = 0;
    this.delays = [];
    this.utteranceHadChatter = false;
    this.gauge = 0;
    this.peakGauge = 0;
    this.voiceInfo = { label: 'quiet', tag: 'quiet', unique: 0, rough: true };
    this.sessionStartMs = this.nowMs;
    this.teacherTalkMs = 0;
    this.lastTickMs = this.nowMs;
    this.musicLikely = false;
    this.status = 'listening';
    if (this.care) this.care.reset();
    this.recent = [];
    this.prevMag = null;
    this.pusher.reset();
    this.samplesProcessed = 0;
    this.embHist = [];
    this.teacherRunMs = 0;
    this.chatterOffMs = 0;
    this.speechFill = 0;
    this.speechHopAcc = 0;
    this.pSpeech = 0;
    this.pMusic = 0;
    this.pClap = 0;
    this.pOther = 0;
    this.speechLabel = 'quiet';
    this.speechHeard = 'Quiet';
    this.speechGate = false;
    this._crowdReset();
    this.floorRms = [];
    this.floorAcc = 0;
    this.floorTrack = null;
    this.levelEma = 0;
    this.noiseFloorEff = this.noiseFloorBase != null ? this.noiseFloorBase : this.noiseFloor;
  };

  // Slow minimum tracker. The calibrated floor is only ever lowered by it, never raised, so a
  // "Learn my room" taken while kids were chatting can't make the meter deaf to them.
  var FLOOR_WIN_FRAMES = 2000; // 20 s at 10 ms hop
  TalkMeterEngine.prototype._trackFloor = function (rms, dt) {
    this.floorRms.push(rms);
    if (this.floorRms.length > FLOOR_WIN_FRAMES) this.floorRms.shift();
    this.floorAcc += dt;
    if (this.floorAcc >= 1000 && this.floorRms.length >= 500) {
      this.floorAcc = 0;
      var a = this.floorRms.slice().sort(function (x, y) { return x - y; });
      var p10 = a[Math.floor(a.length * 0.10)];
      this.floorTrack = Math.max(0.0004, p10 * 1.3);
    }
    var base = this.noiseFloorBase != null ? this.noiseFloorBase : this.noiseFloor;
    this.noiseFloorEff = this.floorTrack != null ? Math.min(base, this.floorTrack) : base;
  };

  // Smoothed crowd probability -> on/off state (needs ~0.4 s to turn on, ~1.5 s of calm to turn off).
  TalkMeterEngine.prototype._crowdTick = function (dt) {
    var onTh = this._crowdOnTh();
    var offTh = Math.max(0.2, onTh - 0.2);
    var blocked = this.musicLikely || (this.speechLabel === 'music' && this.pMusic >= 0.6) || (this.speechLabel === 'clapping' && this.pClap >= 0.6);
    if (!this.crowdActive) {
      if (this.pMulti >= onTh && !blocked) {
        this.crowdOnMs += dt;
        if (this.crowdOnMs >= 400) { this.crowdActive = true; this.crowdOffMs = 0; this.crowdStarts += 1; }
      } else {
        this.crowdOnMs = Math.max(0, this.crowdOnMs - dt);
      }
    } else if (this.pMulti < offTh || blocked) {
      this.crowdOffMs += dt;
      if (this.crowdOffMs >= 1500) { this.crowdActive = false; this.crowdOnMs = 0; }
    } else {
      this.crowdOffMs = 0;
    }
  };

  TalkMeterEngine.prototype._runCrowdNet = function () {
    var net = this.crowdNet;
    if (!net || !net.ready) return;
    var buf = this.speechBuf;
    var e = 0, i;
    for (i = 0; i < buf.length; i++) e += buf[i] * buf[i];
    var rms = Math.sqrt(e / buf.length);
    // Loudness gate is relative to the (never-inflated) room floor, not the old fixed 0.004 cut.
    var quiet = Math.max(0.0012, (this.noiseFloorEff || 0.002) * 1.4);
    var a = 0.35, sMulti = 0, sSingle = 0, sNone = 1;
    if (rms >= quiet) {
      var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      var sc = net.forward(net.feat(buf));
      this.crowdMs = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0;
      sMulti = sc.multi || 0; sSingle = sc.single || 0; sNone = sc.none || 0;
    }
    this.crowdRaw = sMulti;
    this.crowdRms = rms;
    this.pMulti += (sMulti - this.pMulti) * a;
    this.pSingle += (sSingle - this.pSingle) * a;
    this.pNone += (sNone - this.pNone) * a;
  };

  TalkMeterEngine.prototype._debounceOn = function () {
    return 280 - this.sensitivity * 140; // 280ms … 140ms
  };
  TalkMeterEngine.prototype._debounceOff = function () {
    return 260 + (1 - this.sensitivity) * 80;
  };

  TalkMeterEngine.prototype.processSamples = function (samples, sr, nowMs) {
    var frames = this.pusher.push(samples, sr);
    var hopMs = (TMAudio.HOP / TMAudio.TARGET_SR) * 1000;
    var t = nowMs != null ? nowMs : this.nowMs;
    for (var i = 0; i < frames.length; i++) {
      t += hopMs;
      this._processFrame(frames[i], t);
    }
    this.nowMs = t;
    this.samplesProcessed += samples.length;
    return this.getState();
  };

  TalkMeterEngine.prototype._processFrame = function (frame, nowMs) {
    var dt = this.lastTickMs == null ? 10 : Math.max(1, nowMs - this.lastTickMs);
    this.lastTickMs = nowMs;
    this.nowMs = nowMs;

    var feat = TMAudio.extractFrame(frame, TMAudio.TARGET_SR, this.prevMag);
    this.prevMag = feat._mag;
    feat._mag = undefined;

    this._pushSpeechFrame(frame);

    this.levelEma += (feat.rms - this.levelEma) * 0.04;
    this._trackFloor(feat.rms, dt);
    var voiced = TMAudio.isVoiced(feat, this.noiseFloorEff, this.sensitivity);
    feat.voiced = voiced;
    this._crowdTick(dt);

    this.recent.push(feat);
    if (this.recent.length > RECENT_MAX) this.recent.shift();

    var mScore = TMAudio.musicScore(this.recent);
    this.musicLikely = mScore >= 0.62;
    feat.music = this.musicLikely && mScore >= 0.62;

    var dist = null;
    var kind = 'quiet';
    if (!voiced) {
      kind = 'quiet';
      this.embHist = [];
    } else if (this.crowdActive && !feat.music) {
      // A crowd of voices is never "the teacher", even though babble sits near the average voice
      // in MFCC space (v0.4.1 mistook it for the teacher, so nothing ever counted).
      kind = 'crowd';
      this.embHist = [];
    } else if (this.profile && this.profile.mean) {
      var emb = TMAudio.embed(feat);
      this.embHist = this.embHist || [];
      this.embHist.push(emb);
      if (this.embHist.length > 5) this.embHist.shift();
      var used = this.embHist.length >= 2 ? TMAudio.averageEmbeds(this.embHist) : emb;
      dist = TMAudio.speakerDistance(used, this.profile);
      var thr = this.profile.threshold != null ? this.profile.threshold : 2.6;
      var otherThr = thr * (1.15 + (0.5 - this.sensitivity) * 0.15);
      var f0ok = TMAudio.f0Compatible(feat, this.profile, 8);
      var tonalFrame = feat.flatness < 0.012;
      // Close timbre match wins even if F0 jumps an octave; pitch is used to reject far voices.
      if (dist <= thr) kind = 'teacher';
      else if (feat.music || tonalFrame) kind = 'music';
      else if (!f0ok || dist >= otherThr) kind = 'other';
      else kind = 'uncertain';
    } else if (feat.music || feat.flatness < 0.012) {
      kind = 'music';
    } else {
      kind = 'other';
    }
    kind = this._gateKind(kind);
    feat.kind = kind;
    feat.dist = dist;

    if (kind === 'teacher') {
      this.teacherRunMs = (this.teacherRunMs || 0) + dt;
      if (this.teacherRunMs >= 70) this.teacherLastMs = nowMs;
    } else {
      this.teacherRunMs = 0;
    }

    var wasTeacher = this.teacherActive;
    this.teacherActive = (nowMs - this.teacherLastMs) <= TEACHER_HANG_MS;
    if (this.teacherActive && !wasTeacher) {
      this.teacherStartMs = nowMs;
      this.utteranceHadChatter = false;
    }
    if (!this.teacherActive) {
      this.teacherStartMs = null;
      this.utteranceHadChatter = false;
    }
    if (this.teacherActive) this.teacherTalkMs += dt;

    var overlapCue = false;
    if (this.teacherActive && voiced && !feat.music) {
      var f0ref = (kind === 'teacher' && feat.f0) ? feat.f0 : (this.profile && this.profile.meanF0);
      if (f0ref && extraPitch(feat, f0ref)) overlapCue = true;
    }

    var otherNow = false;
    if (this.teacherActive && voiced && kind !== 'music') {
      // A teacher-matched frame is never chatter by itself, even if a second pitch slips through.
      if (kind === 'other' || kind === 'crowd') otherNow = true;
      else if (kind === 'uncertain' && (this.sensitivity >= 0.7 || overlapCue)) otherNow = true;
    }

    // Overlap often interleaves teacher + other frames, so count "other"
    // in a short window instead of requiring a long consecutive run.
    var win = 30;
    var otherCount = 0;
    var i0 = Math.max(0, this.recent.length - win);
    var ri;
    for (ri = i0; ri < this.recent.length; ri++) {
      var rk = this.recent[ri].kind;
      if (rk === 'other' || rk === 'crowd') otherCount += 1;
      else if (rk === 'uncertain' && (this.sensitivity >= 0.7 || this.recent[ri].overlap)) otherCount += 0.6;
    }
    var onCount = 8 - Math.round(this.sensitivity * 3); // 8 at 0, ~7 at 0.5, 5 at 1
    if (onCount < 5) onCount = 5;
    var offCount = 2;

    var wasChatter = this.chatterActive;
    var offHoldMs = 550 + (1 - this.sensitivity) * 200;
    if (this.crowdActive) {
      // Many voices at once count whether or not the teacher is mid-sentence: waiting for a
      // noisy room to settle is exactly when the cat should feel it.
      this.chatterActive = true;
      this.chatterOffMs = 0;
    } else if (!this.teacherActive) {
      this.chatterActive = false;
      this.otherRunMs = 0;
      this.quietRunMs = 0;
      this.chatterOffMs = 0;
    } else if (!wasChatter && otherCount >= onCount) {
      this.chatterActive = true;
      this.chatterOffMs = 0;
    } else if (wasChatter && otherCount <= offCount) {
      this.chatterOffMs = (this.chatterOffMs || 0) + dt;
      if (this.chatterOffMs >= offHoldMs) this.chatterActive = false;
    } else if (wasChatter) {
      this.chatterOffMs = 0;
    }
    this.otherRunMs = otherCount * 10;
    this.quietRunMs = otherNow ? 0 : this.quietRunMs + dt;

    if (this.chatterActive && !wasChatter && !this.paused) {
      this.chatterStarts += 1;
      if (!this.utteranceHadChatter && this.teacherStartMs != null) {
        var delay = (nowMs - this.teacherStartMs) / 1000;
        if (delay >= 0) this.delays.push(delay);
        this.utteranceHadChatter = true;
      }
    }

    if (this.chatterActive) {
      this.voiceInfo = roughVoiceLevel(this.recent);
      if (this.crowdActive) {
        // The crowd net's confidence is the better "how many" cue for babble than pitch counting.
        var rank = { 'one-two': 0, 'a-few': 1, 'lots': 2 };
        var ct = this.pMulti >= 0.82 ? 'lots' : (this.pMulti >= 0.6 ? 'a-few' : 'one-two');
        if (rank[ct] > rank[this.voiceInfo.tag]) {
          this.voiceInfo = { label: ct === 'lots' ? 'lots' : (ct === 'a-few' ? 'a few' : '1–2 voices'), tag: ct, unique: this.voiceInfo.unique, rough: true };
        }
      }
    } else if (!this.teacherActive) {
      this.voiceInfo = { label: 'quiet', tag: 'quiet', unique: 0, rough: true };
    } else {
      this.voiceInfo = { label: 'just you', tag: 'just-you', unique: 1, rough: true };
    }

    // Cat care: chatter seconds weighted by voice level; calm moments heal.
    if (!this.paused) this.care.tick(dt, this.chatterActive, this.voiceInfo.tag);

    var target = 0;
    if (this.chatterActive && !this.paused) {
      if (this.voiceInfo.tag === 'lots') target = 0.92;
      else if (this.voiceInfo.tag === 'a-few') target = 0.64;
      else target = 0.38;
      var boost = Math.min(0.15, Math.max(0, (feat.rms / 0.08) * 0.08));
      target = Math.min(1, target + boost);
    }
    var alpha = target > this.gauge ? 0.18 : 0.07;
    this.gauge += (target - this.gauge) * alpha;
    if (this.gauge < 0.008 && target === 0) this.gauge = 0;
    if (this.gauge > this.peakGauge) this.peakGauge = this.gauge;

    if (this.paused) this.status = 'paused';
    else if (!this.teacherActive && this.chatterActive) this.status = 'chatter';
    else if (!this.teacherActive) this.status = this.musicLikely ? 'music' : (voiced ? 'other-only' : 'listening');
    else if (this.chatterActive) this.status = 'chatter';
    else this.status = 'teacher';

    this.debug = {
      kind: kind,
      dist: dist,
      voiced: voiced,
      musicScore: mScore,
      music: feat.music,
      overlap: overlapCue,
      rms: feat.rms,
      f0: feat.f0,
      f0conf: feat.f0conf,
      speechGate: this.speechGate,
      speechLabel: this.speechLabel,
      pSpeech: this.pSpeech,
      heard: this.speechHeard,
      pMulti: this.pMulti,
      pSingle: this.pSingle,
      pNone: this.pNone,
      crowd: this.crowdActive,
      crowdOnTh: this._crowdOnTh(),
      floor: this.noiseFloorEff,
      floorBase: this.noiseFloorBase,
      speechTh: this.speechNet && this.speechNet.TH != null ? this.speechNet.TH : null,
      counting: this.chatterActive && !this.paused,
      level: this.levelEma,
      crowdMs: this.crowdMs,
      catTag: this.voiceInfo.tag
    };
  };

  TalkMeterEngine.prototype.getState = function () {
    return {
      gauge: this.gauge,
      peakGauge: this.peakGauge,
      teacherActive: this.teacherActive,
      chatterActive: this.chatterActive,
      chatterStarts: this.chatterStarts,
      delays: this.delays.slice(),
      usualDelaySec: median(this.delays),
      voiceLabel: this.voiceInfo.label,
      voiceTag: this.voiceInfo.tag,
      voiceRough: true,
      status: this.status,
      musicLikely: this.musicLikely,
      speechGate: this.speechGate,
      speechLabel: this.speechLabel,
      speechHeard: this.speechHeard,
      pSpeech: this.pSpeech,
      pMulti: this.pMulti,
      level: this.levelEma,
      paused: this.paused,
      crowdActive: this.crowdActive,
      crowdStarts: this.crowdStarts,
      sessionSec: this.sessionStartMs == null ? 0 : (this.nowMs - this.sessionStartMs) / 1000,
      teacherTalkSec: this.teacherTalkMs / 1000,
      cat: this.care.getState(),
      debug: this.debug
    };
  };

  TalkMeterEngine.prototype.endSession = function (endedAt) {
    var state = this.getState();
    var summary = {
      durationSec: state.sessionSec,
      chatterStarts: state.chatterStarts,
      delays: state.delays,
      usualDelaySec: state.usualDelaySec,
      peakGauge: state.peakGauge,
      peakLevel: state.peakGauge >= 0.75 ? 'lots' : state.peakGauge >= 0.5 ? 'a few' : state.peakGauge >= 0.2 ? '1–2 voices' : 'quiet',
      teacherTalkSec: state.teacherTalkSec,
      endedAt: endedAt || new Date().toISOString()
    };
    var cs = this.care.summary();
    for (var ck in cs) if (Object.prototype.hasOwnProperty.call(cs, ck)) summary[ck] = cs[ck];
    summary.text = formatSummary(summary);
    this.status = 'ended';
    return summary;
  };


  TalkMeterEngine.prototype.setSpeechNet = function (net) { this.speechNet = net; };
  TalkMeterEngine.prototype.setSpeechTh = function (th) {
    if (this.speechNet && this.speechNet.setThreshold) this.speechNet.setThreshold(th);
  };

  TalkMeterEngine.prototype._pushSpeechFrame = function (frame) {
    var hop = TMAudio.HOP;
    var start = frame.length - hop;
    var space = this.speechBuf.length - this.speechFill;
    var i;
    if (hop <= space) {
      for (i = 0; i < hop; i++) this.speechBuf[this.speechFill++] = frame[start + i];
    } else {
      // shift left by hop, then append
      this.speechBuf.copyWithin(0, hop);
      this.speechFill = this.speechBuf.length - hop;
      for (i = 0; i < hop; i++) this.speechBuf[this.speechFill++] = frame[start + i];
    }
    this.speechHopAcc += hop;
    if (this.speechFill >= this.speechBuf.length && this.speechHopAcc >= 1280) {
      this.speechHopAcc = 0;
      this._runSpeechNet();
      this._runCrowdNet();
    }
    if (this.speechFill < this.speechBuf.length) {
      var energy = 0;
      for (i = 0; i < this.speechFill; i++) energy += this.speechBuf[i] * this.speechBuf[i];
      this.speechRms = Math.sqrt(energy / Math.max(1, this.speechFill));
      if (this.speechRms < 0.004) {
        this.speechLabel = 'quiet';
        this.speechHeard = 'Quiet';
        this.speechGate = false;
      }
    }
  };

  TalkMeterEngine.prototype._runSpeechNet = function () {
    var net = this.speechNet;
    if (!net || !net.ready || net.off) return;
    var r = net.analyze16k(this.speechBuf);
    this.speechRms = r.rms;
    this.speechMs = r.ms;
    var a = 0.4;
    this.pSpeech += ((r.scores.speech || 0) - this.pSpeech) * a;
    this.pMusic += ((r.scores.music || 0) - this.pMusic) * a;
    this.pClap += ((r.scores.clapping || 0) - this.pClap) * a;
    this.pOther += ((r.scores.other || 0) - this.pOther) * a;
    if (r.label === 'quiet' || r.rms < (net.QUIET || 0.004)) {
      this.speechLabel = 'quiet';
      this.speechHeard = 'Quiet';
      this.speechGate = false;
      return;
    }
    var best = 'other', bestP = this.pOther, k, scores = { speech: this.pSpeech, music: this.pMusic, clapping: this.pClap, other: this.pOther };
    for (k in scores) {
      if (scores[k] > bestP) { bestP = scores[k]; best = k; }
    }
    this.speechLabel = best;
    var names = { speech: 'Voices', music: 'Music', clapping: 'Clapping', other: 'Other', quiet: 'Quiet' };
    this.speechHeard = names[best] || best;
    var th = net.TH != null ? net.TH : 0.40;
    var margin = net.MARGIN != null ? net.MARGIN : 0.05;
    this.speechGate = this.pSpeech >= th && this.pSpeech >= this.pMusic + margin && this.pSpeech >= this.pClap + margin;
  };

  TalkMeterEngine.prototype._gateKind = function (kind) {
    var net = this.speechNet;
    if (!net || !net.ready || net.off) return kind;
    if (kind === 'quiet') return kind;
    // Non-speech cannot be "other voices" or an uncertain second speaker.
    if ((kind === 'other' || kind === 'uncertain') && !this.speechGate) {
      if (this.speechLabel === 'music') return 'music';
      if (this.speechLabel === 'clapping') return 'clapping';
      return 'noise';
    }
    // Do not start/keep a teacher match on confident non-speech (claps, music, chair noise).
    if (kind === 'teacher' && !this.speechGate) {
      if (this.pMusic >= 0.5 || this.pClap >= 0.5 || (this.pOther >= 0.5 && this.pSpeech < 0.25)) {
        if (this.speechLabel === 'music') return 'music';
        if (this.speechLabel === 'clapping') return 'clapping';
        return 'noise';
      }
    }
    return kind;
  };

  return {
    TalkMeterEngine: TalkMeterEngine,
    formatSummary: formatSummary,
    median: median,
    roughVoiceLevel: roughVoiceLevel
  };
});

/* Talk Meter v0.4.2 — UI, mic, enrollment, SpeechNet + CrowdNet, live session. Audio never leaves the page. */
(function () {
  'use strict';

  var ENROLL_SEC = 10;
  var CAL_SEC = 3;
  var ROOM_SEC = 30;
  var SIZES = ['compact', 'medium', 'large', 'full'];
  var POSITIONS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];

  var state = {
    screen: 'setup',
    stream: null,
    ctx: null,
    processor: null,
    source: null,
    engine: null,
    sessionOrigin: 0,
    raf: 0,
    lastLive: null,
    lastSummary: null,
    collecting: null,
    demo: false,
    speechNet: null
  };

  function $(id) { return document.getElementById(id); }

  function sensLabel(v) {
    if (v < 0.25) return 'Low';
    if (v < 0.4) return 'Low–medium';
    if (v < 0.6) return 'Medium';
    if (v < 0.8) return 'Medium–high';
    return 'High';
  }

  function formatDelay(sec) {
    if (sec == null) return '—';
    var d = Math.round(sec);
    if (d <= 1) return 'about 1 s';
    return 'about ' + d + ' s';
  }

  function statusText(s) {
    if (!s) return 'Listening';
    if (s.status === 'paused') return 'Paused (music time)';
    if (s.status === 'chatter') return 'Chatter!';
    if (s.status === 'teacher') return "You're talking";
    if (s.status === 'music') return 'Steady sound ignored';
    if (s.status === 'other-only') return 'Voices (you’re quiet)';
    return 'Listening';
  }

  function applyChrome() {
    var data = TMStore.load();
    var size = data.settings.size || 'compact';
    var pos = data.settings.position || 'bottom-right';
    var character = TMCharacters.isAvailable(data.settings.character) ? data.settings.character : 'cat';
    var hideHear = data.settings.showHear === false;
    document.body.className = 'screen-' + state.screen + ' size-' + size + ' pos-' + pos + (hideHear ? ' hide-hear' : '');
    document.body.setAttribute('data-character', character);
    var stage = $('character-stage');
    if (stage) TMCharacters.mount(stage, character);
  }

  function showScreen(name) {
    state.screen = name;
    applyChrome();
  }

  function fillCharacterSelect() {
    var sel = $('character-select');
    if (!sel) return;
    var data = TMStore.load();
    sel.innerHTML = '';
    TMCharacters.catalog.forEach(function (c) {
      var opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.label;
      opt.disabled = !c.available;
      if (c.id === (data.settings.character || 'cat')) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function speedLabel(v) {
    if (v < 0.2) return 'Much slower';
    if (v < 0.4) return 'Slower';
    if (v <= 0.6) return 'Normal';
    if (v <= 0.8) return 'Faster';
    return 'Much faster';
  }

  function careOpts(settings) {
    settings = settings || TMStore.load().settings;
    return {
      classMinutes: settings.catClassMin == null ? 30 : settings.catClassMin,
      sickSpeed: settings.catSickSpeed == null ? 0.5 : settings.catSickSpeed,
      healSpeed: settings.catHealSpeed == null ? 0.5 : settings.catHealSpeed
    };
  }

  function updateCareLabels() {
    var st = TMStore.load().settings;
    var o = careOpts(st);
    $('cat-class-min').value = String(o.classMinutes);
    $('cat-class-min-label').textContent = o.classMinutes + ' min';
    $('cat-sick').value = String(Math.round(o.sickSpeed * 100));
    $('cat-sick-label').textContent = speedLabel(o.sickSpeed);
    $('cat-heal').value = String(Math.round(o.healSpeed * 100));
    $('cat-heal-label').textContent = speedLabel(o.healSpeed);
  }

  function reviveCat() {
    if (!state.engine) return;
    state.engine.reviveCat();
    paintLive(state.engine.getState());
  }

  function stageColor(n) {
    if (n >= 13) return '#6b7c8a';
    var f = Math.max(0, Math.min(12, n)) / 12;
    var hue = Math.round(150 - f * 150);
    return 'hsl(' + hue + ',70%,52%)';
  }

  function fmtMS(sec) {
    var m = Math.floor(sec / 60), r = Math.round(sec % 60);
    if (r === 60) { m += 1; r = 0; }
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function renderCatReport(summary) {
    var box = $('cat-report');
    if (!box) return;
    if (!summary || !summary.catShown) { box.hidden = true; return; }
    box.hidden = false;
    var names = CatCare.STAGES;
    var marks = summary.catMarks || 0;
    var peak = summary.catPeakStage || 0;
    var hero = $('cat-report-hero');
    var line1 = '<div class="cat-marks-big"><span>' + marks + '</span> class mark' + (marks === 1 ? '' : 's') + '</div>';
    var line2;
    if (peak >= 13) line2 = 'The cat needed a full rest ' + (marks === 1 ? 'once' : marks + ' times') + '. A fresh start each time.';
    else if (peak === 0) line2 = 'The cat felt great the whole class.';
    else line2 = 'The cat’s hardest moment was stage ' + peak + ' of 12: ' + names[peak].name + '.';
    hero.innerHTML = line1 + '<div class="status-line">' + line2 + '</div>';

    // Timeline strip: worst stage in each slice of the class
    var strip = $('cat-timeline');
    strip.innerHTML = '';
    var dur = Math.max(1, summary.durationSec || 1);
    var tl = (summary.catTimeline && summary.catTimeline.length) ? summary.catTimeline : [[0, 0]];
    var N = 60;
    for (var b = 0; b < N; b++) {
      var t0 = dur * b / N, t1 = dur * (b + 1) / N;
      var cur = 0, i;
      for (i = 0; i < tl.length; i++) { if (tl[i][0] <= t0) cur = tl[i][1]; else break; }
      var worst = cur;
      for (i = 0; i < tl.length; i++) { if (tl[i][0] > t0 && tl[i][0] < t1 && tl[i][1] > worst) worst = tl[i][1]; }
      var bar = document.createElement('i');
      bar.style.height = Math.max(6, worst / 13 * 100) + '%';
      bar.style.background = stageColor(worst);
      bar.title = fmtMS(t0) + ' · stage ' + worst;
      strip.appendChild(bar);
    }
    $('cat-tl-end').textContent = fmtMS(dur);

    // Time in each stage
    var sec = summary.catStageSec || [];
    var maxSec = 1, k;
    for (k = 0; k < sec.length; k++) if (sec[k] > maxSec) maxSec = sec[k];
    var list = $('cat-stage-times');
    list.innerHTML = '';
    for (k = 0; k < sec.length; k++) {
      if (!(sec[k] >= 1)) continue;
      var row = document.createElement('div');
      row.className = 'cst-row';
      row.innerHTML = '<span class="cst-n">' + (k >= 13 ? '✝' : k) + '</span><span class="cst-name">' + names[k].name +
        '</span><span class="cst-bar"><i style="width:' + Math.max(3, sec[k] / maxSec * 100) + '%;background:' + stageColor(k) + '"></i></span><span class="cst-t">' + fmtMS(sec[k]) + '</span>';
      list.appendChild(row);
    }
  }

  function applyCareToEngine() {
    if (state.engine && state.engine.setCare) state.engine.setCare(careOpts());
  }

  function updateEnrollPill() {
    var data = TMStore.load();
    var pill = $('enroll-pill');
    var re = $('btn-reenroll');
    var start = $('btn-start');
    if (data.profile && data.profile.mean) {
      pill.textContent = 'Voice profile saved on this browser';
      pill.classList.remove('off');
      if (re) re.hidden = false;
      if (start) start.disabled = false;
    } else {
      pill.textContent = 'Not enrolled yet';
      pill.classList.add('off');
      if (re) re.hidden = true;
      if (start) start.disabled = true;
    }
  }

  function updateSensLabels() {
    var data = TMStore.load();
    var v = data.settings.sensitivity;
    if (v == null) v = 0.5;
    $('sensitivity').value = String(Math.round(v * 100));
    $('sensitivity-live').value = String(Math.round(v * 100));
    $('sens-label').textContent = sensLabel(v);
  }

  function setStatus(id, msg, isErr) {
    var el = $(id);
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'status-line' + (isErr ? ' err' : '');
  }

  function setProgress(id, frac, show) {
    var el = $(id);
    if (!el) return;
    el.hidden = !show;
    var bar = el.querySelector('span');
    if (bar) bar.style.width = Math.max(0, Math.min(100, frac * 100)).toFixed(1) + '%';
  }

  async function listMics(selectedId) {
    var sel = $('mic-select');
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      setStatus('mic-status', 'This browser can’t list microphones.', true);
      return;
    }
    var devices = await navigator.mediaDevices.enumerateDevices();
    var mics = devices.filter(function (d) { return d.kind === 'audioinput'; });
    var current = selectedId != null ? selectedId : TMStore.load().settings.micId;
    sel.innerHTML = '';
    var def = document.createElement('option');
    def.value = '';
    def.textContent = 'Default microphone';
    sel.appendChild(def);
    mics.forEach(function (d, i) {
      var opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || ('Microphone ' + (i + 1));
      if (d.deviceId && d.deviceId === current) opt.selected = true;
      sel.appendChild(opt);
    });
    if (!current) sel.value = '';
    var named = mics.filter(function (d) { return d.label; }).length;
    if (!named && mics.length) {
      setStatus('mic-status', 'Allow the microphone once so this list can show names.');
    } else {
      setStatus('mic-status', mics.length ? (mics.length + ' microphone(s) found.') : 'No microphones found.');
    }
  }

  function audioConstraints(deviceId) {
    // v0.4.2: all three browser "voice call" filters off. Talk Meter plays no sound, so echo cancellation has
    // nothing to cancel, and it is the one filter that can duck distant talking. Mono is all we use.
    var audio = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1
    };
    if (deviceId) audio.deviceId = { exact: deviceId };
    return { audio: audio };
  }

  // What the browser actually gave us (so the debug readout can show whether AGC / noise suppression are really off).
  function readTrackInfo(stream) {
    var info = { agc: null, ns: null, ec: null, rate: null, label: '' };
    try {
      var tr = stream.getAudioTracks()[0];
      var st = tr.getSettings ? tr.getSettings() : {};
      info.agc = st.autoGainControl; info.ns = st.noiseSuppression; info.ec = st.echoCancellation; info.rate = st.sampleRate || null;
      info.label = tr.label || '';
    } catch (e) {}
    return info;
  }

  async function getMicStream(deviceId) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('This browser does not support microphones.');
    }
    return navigator.mediaDevices.getUserMedia(audioConstraints(deviceId));
  }

  function stopStream(stream) {
    if (!stream) return;
    stream.getTracks().forEach(function (t) { t.stop(); });
  }

  function closeCapture() {
    try { if (state.processor) state.processor.disconnect(); } catch (e) {}
    try { if (state.source) state.source.disconnect(); } catch (e) {}
    try { if (state.ctx && state.ctx.state !== 'closed') state.ctx.close(); } catch (e) {}
    stopStream(state.stream);
    state.processor = null;
    state.source = null;
    state.ctx = null;
    state.stream = null;
    state.collecting = null;
  }

  function attachProcessor(stream, onAudio) {
    var AC = window.AudioContext || window.webkitAudioContext;
    var ctx = new AC();
    var source = ctx.createMediaStreamSource(stream);
    var processor = ctx.createScriptProcessor(2048, 1, 1);
    var mute = ctx.createGain();
    mute.gain.value = 0;
    processor.onaudioprocess = function (ev) {
      var input = ev.inputBuffer.getChannelData(0);
      var copy = new Float32Array(input.length);
      copy.set(input);
      onAudio(copy, ctx.sampleRate);
    };
    source.connect(processor);
    processor.connect(mute);
    mute.connect(ctx.destination);
    state.ctx = ctx;
    state.source = source;
    state.processor = processor;
    state.stream = stream;
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    return ctx;
  }

  async function collectSeconds(seconds, progressId, deviceId) {
    var stream = await getMicStream(deviceId || TMStore.load().settings.micId || '');
    return new Promise(function (resolve, reject) {
      var chunks = [];
      var sr = 0;
      var started = performance.now();
      try {
        attachProcessor(stream, function (buf, sampleRate) {
          sr = sampleRate;
          chunks.push(buf);
          var t = (performance.now() - started) / 1000;
          setProgress(progressId, Math.min(1, t / seconds), true);
        });
      } catch (err) {
        stopStream(stream);
        reject(err);
        return;
      }
      setTimeout(function () {
        closeCapture();
        var n = 0, i;
        for (i = 0; i < chunks.length; i++) n += chunks[i].length;
        var samples = new Float32Array(n);
        var o = 0;
        for (i = 0; i < chunks.length; i++) {
          samples.set(chunks[i], o);
          o += chunks[i].length;
        }
        setProgress(progressId, 1, true);
        resolve({ samples: samples, sr: sr || 48000 });
      }, seconds * 1000 + 80);
    });
  }

  var FLOOR_CAP = 0.008; // a calibration taken during chatter can't push the floor above this

  async function onCalibrate() {
    setStatus('cal-status', 'Listening to the room… stay quiet.');
    setProgress('cal-progress', 0, true);
    try {
      var rec = await collectSeconds(CAL_SEC, 'cal-progress', $('mic-select').value);
      var floor = TMAudio.noiseFloorFromSamples(rec.samples, rec.sr);
      var capped = false;
      if (floor > FLOOR_CAP) { floor = FLOOR_CAP; capped = true; }
      TMStore.updateSettings({
        noiseFloor: floor,
        calibratedAt: new Date().toISOString()
      });
      setStatus('cal-status', capped
        ? 'That was loud — was someone talking? I saved a safe floor (' + floor.toFixed(4) + ') so the meter can still hear voices. Calibrate again when it’s quiet if you can.'
        : 'Room noise saved. Floor is ' + floor.toFixed(4) + '.');
    } catch (err) {
      setProgress('cal-progress', 0, false);
      setStatus('cal-status', (err && err.message) || 'Could not use the microphone.', true);
    }
  }

  async function onLearnRoom() {
    setStatus('room-status', 'Listening for 30 seconds… HVAC can stay on. Nobody talking, and keep board music off.');
    setProgress('room-progress', 0, true);
    try {
      var rec = await collectSeconds(ROOM_SEC, 'room-progress', $('mic-select').value);
      var floor = TMAudio.noiseFloorFromSamples(rec.samples, rec.sr);
      var adapted = { speechTh: 0.40, p95Speech: 0, noiseFloor: floor, windows: 0 };
      if (state.speechNet && state.speechNet.adaptFromRoom) {
        adapted = state.speechNet.adaptFromRoom(rec.samples, rec.sr, { baseTh: state.speechNet.baseTH || 0.40 });
        if (adapted.noiseFloor == null) adapted.noiseFloor = floor;
      }
      rec.samples = null;
      if (adapted.noiseFloor > FLOOR_CAP) adapted.noiseFloor = FLOOR_CAP;
      TMStore.updateSettings({
        noiseFloor: adapted.noiseFloor,
        calibratedAt: new Date().toISOString(),
        roomSpeechTh: adapted.speechTh,
        roomP95Speech: adapted.p95Speech,
        roomLearnedAt: new Date().toISOString(),
        roomWindows: adapted.windows
      });
      var msg = 'Room profile saved as numbers only (' + (adapted.windows || 0) + ' windows). Nothing was recorded. ';
      if (adapted.heardTalking) {
        msg += 'I heard talking during that, so I kept the normal voice threshold — otherwise the meter would learn to ignore chatter. For the best result, run this once when the room is quiet.';
      } else if ((adapted.speechTh || 0) <= 0.41) {
        msg += 'The room sounds quiet to the meter, so I’ll keep the usual voice threshold.';
      } else {
        msg += 'Voice threshold is now ' + Number(adapted.speechTh).toFixed(2) + ' so leftover room sound is less likely to count as voices.';
      }
      setStatus('room-status', msg);
      if (state.engine && state.engine.setSpeechTh) state.engine.setSpeechTh(adapted.speechTh);
      if (state.engine && state.engine.setNoiseFloor) state.engine.setNoiseFloor(adapted.noiseFloor);
    } catch (err) {
      setProgress('room-progress', 0, false);
      setStatus('room-status', (err && err.message) || 'Could not use the microphone.', true);
    }
  }

  async function onEnroll() {
    setStatus('enroll-status', 'Recording… read the script in your normal voice.');
    setProgress('enroll-progress', 0, true);
    try {
      var rec = await collectSeconds(ENROLL_SEC, 'enroll-progress', $('mic-select').value);
      var data = TMStore.load();
      var profile = TMAudio.buildProfile(rec.samples, rec.sr, data.settings.noiseFloor || 0.002, data.settings.sensitivity);
      // Drop any raw samples immediately.
      rec.samples = null;
      if (!profile.ok || profile.voiced < 80) {
        setStatus('enroll-status', 'I didn’t catch enough of your voice. Try again a bit closer to the mic, and talk for the full 10 seconds.', true);
        return;
      }
      profile.enrolledAt = new Date().toISOString();
      TMStore.setProfile(profile);
      updateEnrollPill();
      setStatus('enroll-status', 'Saved a numeric profile from ' + profile.voiced + ' voiced frames. Nothing was recorded.');
    } catch (err) {
      setProgress('enroll-progress', 0, false);
      setStatus('enroll-status', (err && err.message) || 'Could not use the microphone.', true);
    }
  }

  function paintLive(s) {
    state.lastLive = s;
    TMCharacters.update(s);
    $('stat-starts').textContent = String(s.chatterStarts || 0);
    var voice = s.chatterActive ? (s.voiceLabel || '1–2 voices') : (s.teacherActive ? 'just you' : 'quiet');
    $('stat-voices').textContent = voice;
    $('stat-delay').textContent = formatDelay(s.usualDelaySec);
    var pill = $('status-pill');
    pill.textContent = statusText(s);
    pill.setAttribute('data-status', s.status || 'listening');
    var hear = $('hear-pill');
    if (hear) {
      hear.textContent = s.speechHeard || 'Quiet';
      hear.setAttribute('data-hear', s.speechLabel || 'quiet');
    }
    paintDebug(s);
  }

  // Plain-words "what I hear" box for the teacher (and for me, when a class went oddly). Numbers only; no audio.
  function dbOver(level, floor) {
    if (!(level > 0) || !(floor > 0)) return '—';
    var db = 20 * Math.log10(level / floor);
    return (db >= 0 ? '+' : '') + db.toFixed(0) + ' dB over room';
  }
  function paintDebug(s) {
    var box = $('debug-panel');
    if (!box || box.hidden) return;
    var d = s.debug || {};
    var mi = state.micInfo || {};
    var yn = function (v) { return v === true ? 'ON' : (v === false ? 'off' : '?'); };
    var lvl = s.level != null ? s.level : (d.level || 0);
    var cs = s.cat || {};
    var catMode = document.body.getAttribute('data-character') || (state.catShown ? 'cat' : 'gauge');
    var why;
    if (s.paused) why = 'PAUSED (music time)';
    else if (s.chatterActive) why = 'YES — ' + (s.crowdActive ? 'many voices' : 'voices over you') + ' (' + (d.catTag || '?') + ')';
    else if (d.voiced && !s.crowdActive) why = 'no — I only hear one voice / you';
    else why = 'no — quiet enough';
    var rows = [
      ['Counting', why],
      ['Level', lvl.toFixed(4) + '  ' + dbOver(lvl, d.floor)],
      ['Many voices', 'P(crowd) ' + (s.pMulti != null ? s.pMulti.toFixed(2) : '—') + '  (turns on at ' + (d.crowdOnTh != null ? d.crowdOnTh.toFixed(2) : '—') + ')  ' + (s.crowdActive ? 'CROWD' : '')],
      ['Voice gate', 'P(speech) ' + (s.pSpeech != null ? s.pSpeech.toFixed(2) : '—') + ' vs ' + (d.speechTh != null ? Number(d.speechTh).toFixed(2) : '—') + '  → ' + (s.speechHeard || '—')],
      ['Room floor', (d.floor != null ? d.floor.toFixed(4) : '—') + (d.floorBase != null && d.floor != null && d.floor < d.floorBase * 0.95 ? '  (saved ' + d.floorBase.toFixed(4) + ', lowered)' : '')],
      ['Cat', (cs.stage != null ? 'stage ' + cs.stage : '—') + ' · display: ' + catMode],
      ['Mic', (mi.rate ? (mi.rate / 1000).toFixed(1) + ' kHz · ' : '') + 'AGC ' + yn(mi.agc) + ' · noise-suppress ' + yn(mi.ns) + ' · echo-cancel ' + yn(mi.ec)],
      ['Nets', 'SpeechNet ' + (state.speechNet && state.speechNet.ready ? 'ok' : 'MISSING') + ' · CrowdNet ' + (state.crowdNet && state.crowdNet.ready ? 'ok' : 'MISSING') + ' · v0.4.2']
    ];
    box.innerHTML = rows.map(function (r) { return '<div class="dbg-row"><span class="k">' + r[0] + '</span><span class="v">' + r[1] + '</span></div>'; }).join('');
  }

  function tickLive() {
    if (state.screen !== 'live' || !state.engine) return;
    paintLive(state.engine.getState());
    state.raf = requestAnimationFrame(tickLive);
  }

  async function startClass() {
    var data = TMStore.load();
    if (!data.profile || !data.profile.mean) {
      setStatus('setup-status', 'Record your voice first.', true);
      return;
    }
    state.paused = false;
    if ($('btn-pause')) { $('btn-pause').textContent = 'Music time'; $('btn-pause').setAttribute('aria-pressed', 'false'); }
    state.catShown = TMCharacters.isAvailable(data.settings.character) ? data.settings.character === 'cat' : true;
    if (state.demo) {
      state.engine = new TMDetector.TalkMeterEngine({
        profile: data.profile,
        sensitivity: data.settings.sensitivity,
        noiseFloor: data.settings.noiseFloor || 0.002,
        speechNet: state.speechNet,
        crowdNet: state.crowdNet,
        speechTh: data.settings.roomSpeechTh,
        care: careOpts(data.settings)
      });
      state.engine.resetSession(0);
      showScreen('live');
      paintLive(state.engine.getState());
      return;
    }
    try {
      var stream = await getMicStream($('mic-select').value || data.settings.micId || '');
      state.micInfo = readTrackInfo(stream);
      await listMics($('mic-select').value);
      state.engine = new TMDetector.TalkMeterEngine({
        profile: data.profile,
        sensitivity: data.settings.sensitivity,
        noiseFloor: data.settings.noiseFloor || 0.002,
        speechNet: state.speechNet,
        crowdNet: state.crowdNet,
        speechTh: data.settings.roomSpeechTh,
        care: careOpts(data.settings)
      });
      state.sessionOrigin = performance.now();
      state.engine.resetSession(0);
      attachProcessor(stream, function (buf, sr) {
        if (!state.engine || state.screen !== 'live') return;
        state.engine.processSamples(buf, sr, performance.now() - state.sessionOrigin);
      });
      showScreen('live');
      tickLive();
    } catch (err) {
      setStatus('setup-status', (err && err.message) || 'Could not open the microphone.', true);
    }
  }

  function endClass() {
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = 0;
    var summary;
    if (state.engine) summary = state.engine.endSession();
    else summary = TMDetector.formatSummary ? { text: TMDetector.formatSummary({ chatterStarts: 0 }), chatterStarts: 0, durationSec: 0 } : { text: '', chatterStarts: 0 };
    closeCapture();
    if (summary) summary.catShown = !!state.catShown;
    if (summary && !state.demo) TMStore.addHistory(summary);
    state.lastSummary = summary;
    renderSummary(summary, TMStore.load().history);
    showScreen('summary');
  }

  function renderSummary(summary, history) {
    $('summary-text').textContent = (summary && summary.text) || TMDetector.formatSummary(summary || { chatterStarts: 0 });
    var d = $('summary-details');
    var dur = summary ? summary.durationSec : 0;
    var mins = Math.floor(dur / 60);
    var secs = Math.round(dur % 60);
    var parts = [
      'Length: ' + mins + ' min ' + secs + ' s',
      'Chatter starts: ' + ((summary && summary.chatterStarts) || 0),
      'Usual delay: ' + (summary && summary.usualDelaySec != null ? formatDelay(summary.usualDelaySec) : '—'),
      'You were talking about ' + Math.round((summary && summary.teacherTalkSec) || 0) + ' s'
    ];
    d.innerHTML = parts.map(function (p) { return '<div class="status-line">' + p + '</div>'; }).join('');
    renderCatReport(summary);

    var rows = history || [];
    var tb = $('hist-table').querySelector('tbody');
    tb.innerHTML = '';
    var bars = $('trend-bars');
    bars.innerHTML = '';
    var max = 1;
    rows.forEach(function (r) { if (r.chatterStarts > max) max = r.chatterStarts; });
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      var when = '';
      try { when = new Date(r.endedAt).toLocaleString(); } catch (e) { when = r.endedAt || ''; }
      var delay = r.usualDelaySec == null ? '—' : formatDelay(r.usualDelaySec);
      var mm = Math.floor((r.durationSec || 0) / 60);
      var ss = Math.round((r.durationSec || 0) % 60);
      var ssT = (ss < 10 ? '0' : '') + ss;
      var mk = r.catShown ? String(r.catMarks || 0) : '—';
      tr.innerHTML = '<td>' + when + '</td><td>' + r.chatterStarts + '</td><td>' + delay + '</td><td>' + mm + ':' + ssT + '</td><td>' + mk + '</td>';
      tb.appendChild(tr);
      var i = document.createElement('i');
      i.style.height = (Math.max(4, (r.chatterStarts / max) * 64)) + 'px';
      i.title = r.chatterStarts + ' starts';
      bars.appendChild(i);
    });
    if (!rows.length) {
      var tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="5">No saved classes yet.</td>';
      tb.appendChild(tr);
    }
  }

  function exportCsv() {
    var csv = TMStore.historyCsv();
    var blob = new Blob([csv], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'talk-meter-history.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function cycle(arr, cur) {
    var i = arr.indexOf(cur);
    return arr[(i + 1) % arr.length];
  }

  function toggleFullscreen() {
    var d = document.documentElement;
    if (!document.fullscreenElement) {
      var req = d.requestFullscreen || d.webkitRequestFullscreen;
      if (req) req.call(d).catch(function () {});
    } else if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  }

  function bind() {
    $('btn-mic-test').addEventListener('click', function () {
      getMicStream($('mic-select').value).then(function (stream) {
        stopStream(stream);
        return listMics($('mic-select').value);
      }).catch(function (err) {
        setStatus('mic-status', (err && err.message) || 'Microphone permission was not granted.', true);
      });
    });
    $('mic-select').addEventListener('change', function () {
      TMStore.updateSettings({ micId: $('mic-select').value });
    });
    $('btn-calibrate').addEventListener('click', onCalibrate);
    $('btn-learn-room').addEventListener('click', onLearnRoom);
    $('btn-enroll').addEventListener('click', onEnroll);
    $('btn-reenroll').addEventListener('click', function () {
      if (confirm('Replace the voice profile saved on this browser? The old numbers will be deleted. No recordings are kept.')) {
        onEnroll();
      }
    });
    function onSens(ev) {
      var v = ev.target.value / 100;
      TMStore.updateSettings({ sensitivity: v });
      updateSensLabels();
      if (state.engine) state.engine.setSensitivity(v);
    }
    $('sensitivity').addEventListener('input', onSens);
    $('sensitivity-live').addEventListener('input', onSens);
    var hearBox = $('show-hear');
    if (hearBox) {
      hearBox.checked = TMStore.load().settings.showHear !== false;
      hearBox.addEventListener('change', function () {
        TMStore.updateSettings({ showHear: !!hearBox.checked });
        applyChrome();
      });
    }
    $('character-select').addEventListener('change', function () {
      var id = $('character-select').value;
      if (!TMCharacters.isAvailable(id)) {
        $('character-select').value = 'cat';
        return;
      }
      TMStore.updateSettings({ character: id, characterChosen: true });
      applyChrome();
    });
    function onCare() {
      TMStore.updateSettings({
        catClassMin: +$('cat-class-min').value,
        catSickSpeed: $('cat-sick').value / 100,
        catHealSpeed: $('cat-heal').value / 100
      });
      updateCareLabels();
      applyCareToEngine();
    }
    $('cat-class-min').addEventListener('input', onCare);
    $('cat-sick').addEventListener('input', onCare);
    $('cat-heal').addEventListener('input', onCare);
    TMCharacters.setHandlers({ revive: reviveCat, reset: reviveCat });
    var dbgBtn = $('btn-debug');
    if (dbgBtn) {
      var dbgOn = TMStore.load().settings.showDebug === true || /[?&]debug=1/.test(location.search);
      $('debug-panel').hidden = !dbgOn;
      dbgBtn.setAttribute('aria-pressed', dbgOn ? 'true' : 'false');
      dbgBtn.addEventListener('click', function () {
        var on = $('debug-panel').hidden;
        $('debug-panel').hidden = !on;
        dbgBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
        TMStore.updateSettings({ showDebug: on });
        if (on && state.lastLive) paintDebug(state.lastLive);
      });
    }
    var pauseBtn = $('btn-pause');
    if (pauseBtn) {
      pauseBtn.addEventListener('click', function () {
        state.paused = !state.paused;
        if (state.engine && state.engine.setPaused) state.engine.setPaused(state.paused);
        pauseBtn.textContent = state.paused ? 'Resume' : 'Music time';
        pauseBtn.setAttribute('aria-pressed', state.paused ? 'true' : 'false');
      });
    }
    $('btn-start').addEventListener('click', startClass);
    $('btn-end').addEventListener('click', endClass);
    $('btn-new-class').addEventListener('click', startClass);
    $('btn-export').addEventListener('click', exportCsv);
    $('btn-clear-hist').addEventListener('click', function () {
      if (confirm('Clear the saved class trend on this browser?')) {
        TMStore.clearHistory();
        renderSummary(state.lastSummary, []);
      }
    });
    $('btn-back-setup').addEventListener('click', function () {
      showScreen('setup');
    });
    $('btn-settings').addEventListener('click', function () {
      if (state.engine && !confirm('Leave this class and go back to setup? The current class will be ended and saved on this browser.')) return;
      if (state.engine) endClass();
      showScreen('setup');
    });
    $('btn-size').addEventListener('click', function () {
      var next = cycle(SIZES, TMStore.load().settings.size || 'compact');
      TMStore.updateSettings({ size: next });
      applyChrome();
    });
    $('btn-corner').addEventListener('click', function () {
      var next = cycle(POSITIONS, TMStore.load().settings.position || 'bottom-right');
      TMStore.updateSettings({ position: next });
      applyChrome();
    });
    $('btn-fullscreen').addEventListener('click', toggleFullscreen);
    $('btn-live-fs').addEventListener('click', toggleFullscreen);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'f' || e.key === 'F') {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.isContentEditable)) return;
        toggleFullscreen();
      }
    });
  }

  function demoProfile() {
    return {
      ok: true,
      mean: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      std: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      snapshots: [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
      dim: 12,
      frames: 200,
      voiced: 200,
      total: 200,
      durationSec: 10,
      threshold: 1.8,
      meanF0: 120,
      enrolledAt: '2026-11-18T13:00:00.000Z'
    };
  }

  /* URL shot/demo mode for screenshots and review — no microphone used. */
  function applyShot(name) {
    state.demo = true;
    var bd = $('backdrop');
    var hist = [
      { endedAt: '2026-11-12T14:05:00.000Z', durationSec: 1680, chatterStarts: 6, usualDelaySec: 7, peakGauge: 0.6, peakLevel: 'a few', teacherTalkSec: 500 },
      { endedAt: '2026-11-13T14:10:00.000Z', durationSec: 1740, chatterStarts: 9, usualDelaySec: 8, peakGauge: 0.82, peakLevel: 'lots', teacherTalkSec: 540 },
      { endedAt: '2026-11-17T14:00:00.000Z', durationSec: 1800, chatterStarts: 4, usualDelaySec: 11, peakGauge: 0.4, peakLevel: '1–2 voices', teacherTalkSec: 610 }
    ];
    if (name === 'setup') {
      TMStore.setProfile(null);
      TMStore.clearHistory();
      updateEnrollPill();
      showScreen('setup');
      return;
    }
    if (name === 'setup-enrolled') {
      TMStore.setProfile(demoProfile());
      updateEnrollPill();
      setStatus('enroll-status', 'Saved a numeric profile from 200 voiced frames. Nothing was recorded.');
      setStatus('cal-status', 'Room noise saved.');
      showScreen('setup');
      return;
    }
    TMStore.setProfile(demoProfile());
    var live = {
      gauge: 0,
      peakGauge: 0,
      teacherActive: false,
      chatterActive: false,
      chatterStarts: 0,
      delays: [],
      usualDelaySec: null,
      voiceLabel: 'quiet',
      voiceTag: 'quiet',
      status: 'listening'
    };
    if (name === 'compact-quiet') {
      bd.hidden = false;
      bd.className = 'board';
      TMStore.updateSettings({ size: 'compact', position: 'bottom-right', character: 'gauge' });
      showScreen('live');
      paintLive(live);
      return;
    }
    if (name === 'compact-few') {
      bd.hidden = false;
      bd.className = 'board';
      TMStore.updateSettings({ size: 'compact', position: 'bottom-right', character: 'gauge' });
      showScreen('live');
      paintLive({
        gauge: 0.58, peakGauge: 0.58, teacherActive: true, chatterActive: true,
        chatterStarts: 4, delays: [7, 8, 6, 9], usualDelaySec: 7.5,
        voiceLabel: 'a few', voiceTag: 'a-few', status: 'chatter',
        speechHeard: 'Voices', speechLabel: 'speech', speechGate: true
      });
      return;
    }
    if (name === 'compact-lots') {
      bd.hidden = false;
      bd.className = 'board';
      TMStore.updateSettings({ size: 'compact', position: 'bottom-right', character: 'gauge' });
      showScreen('live');
      paintLive({
        gauge: 0.92, peakGauge: 0.92, teacherActive: true, chatterActive: true,
        chatterStarts: 9, delays: [5, 8, 8, 10], usualDelaySec: 8,
        voiceLabel: 'lots', voiceTag: 'lots', status: 'chatter',
        speechHeard: 'Voices', speechLabel: 'speech', speechGate: true
      });
      return;
    }
    if (name === 'compact-music') {
      bd.hidden = false;
      bd.className = 'board';
      TMStore.updateSettings({ size: 'compact', position: 'bottom-right', showHear: true, character: 'gauge' });
      showScreen('live');
      paintLive({
        gauge: 0, peakGauge: 0, teacherActive: true, chatterActive: false,
        chatterStarts: 0, delays: [], usualDelaySec: null,
        voiceLabel: 'just you', voiceTag: 'just-you', status: 'teacher',
        speechHeard: 'Music', speechLabel: 'music', speechGate: false
      });
      return;
    }
    if (name === 'compact-clapping') {
      bd.hidden = false;
      bd.className = 'board';
      TMStore.updateSettings({ size: 'compact', position: 'bottom-right', showHear: true, character: 'gauge' });
      showScreen('live');
      paintLive({
        gauge: 0, peakGauge: 0, teacherActive: true, chatterActive: false,
        chatterStarts: 0, delays: [], usualDelaySec: null,
        voiceLabel: 'just you', voiceTag: 'just-you', status: 'teacher',
        speechHeard: 'Clapping', speechLabel: 'clapping', speechGate: false
      });
      return;
    }
    // ---- v0.4 cat fixtures (offline renders; the cat numbers come from the real CatCare model) ----
    var careO = { classMinutes: 30, sickSpeed: 0.5, healSpeed: 0.5 };
    function catLive(stage, extra) {
      var n = CatCare.STAGES[stage];
      var cs = {
        ill: stage, stage: stage, phase: n.phase, stageName: n.name, grave: stage === 13, marks: 0, pendingMark: stage === 13 ? 1 : 0,
        graveCount: stage === 13 ? 1 : 0, resets: 0, healTick: 0, sickTick: stage, peakStage: stage, sec: 0
      };
      var chat = stage >= 1 && stage !== 13;
      var o = {
        gauge: Math.min(1, stage / 12), peakGauge: Math.min(1, stage / 12),
        teacherActive: true, chatterActive: chat,
        chatterStarts: Math.min(9, 1 + Math.floor(stage / 2)), delays: [7, 8, 6], usualDelaySec: 7,
        voiceLabel: stage > 8 ? 'lots' : (stage > 3 ? 'a few' : '1–2 voices'),
        voiceTag: stage > 8 ? 'lots' : (stage > 3 ? 'a-few' : 'one-two'),
        status: chat ? 'chatter' : 'teacher',
        speechHeard: 'Voices', speechLabel: 'speech', speechGate: chat, cat: cs
      };
      if (extra) { for (var k in extra) o.cat[k] = extra[k]; }
      return o;
    }
    function boardShot(size, pos) {
      bd.hidden = false;
      bd.className = 'board';
      TMStore.updateSettings({ size: size || 'compact', position: pos || 'bottom-right', character: 'cat', showHear: true });
      applyChrome();
      showScreen('live');
    }
    var mc = /^cat-compact-(\d+)$/.exec(name);
    if (mc) {
      boardShot('compact');
      paintLive(catLive(Math.min(13, +mc[1])));
      return;
    }
    if (name === 'debug-crowd' || name === 'debug-quiet') {
      boardShot('compact');
      var crowd = name === 'debug-crowd';
      state.micInfo = { agc: false, ns: false, ec: false, rate: 48000, label: 'USB mic' };
      $('debug-panel').hidden = false; $('btn-debug').setAttribute('aria-pressed', 'true');
      var ls = catLive(crowd ? 6 : 0);
      ls.chatterActive = crowd; ls.crowdActive = crowd; ls.teacherActive = !crowd; ls.status = crowd ? 'chatter' : 'teacher';
      ls.pMulti = crowd ? 0.87 : 0.06; ls.pSpeech = crowd ? 0.46 : 0.91; ls.speechHeard = 'Voices'; ls.speechLabel = 'speech'; ls.level = crowd ? 0.0121 : 0.0215;
      ls.voiceLabel = crowd ? 'lots' : 'just you'; ls.voiceTag = crowd ? 'lots' : 'just-you'; ls.chatterStarts = crowd ? 3 : 0;
      ls.debug = { floor: 0.0017, floorBase: 0.0017, crowdOnTh: 0.6, speechTh: 0.5, voiced: true, counting: crowd, catTag: crowd ? 'lots' : 'just-you' };
      state.speechNet = state.speechNet || { ready: true }; state.crowdNet = state.crowdNet || { ready: true };
      paintLive(ls);
      return;
    }
    if (name === 'cat-sheet') {
      document.body.className = 'screen-sheet';
      var sh = document.createElement('div');
      sh.id = 'shot-sheet';
      sh.innerHTML = '<h1>Talk Meter v0.4.2 — the cat, stage by stage</h1><p>Original pixel art, 96×72 scaled ×2. Outside → waiting room → hospital bed → headstone. Offline fixture render (frames at fixed moments in the idle animation).</p><div class="sheet-grid"></div>';
      document.body.appendChild(sh);
      var grid = sh.querySelector('.sheet-grid');
      for (var g = 0; g <= 13; g++) {
        var tile = document.createElement('div');
        tile.className = 'sheet-tile';
        var cv = document.createElement('canvas');
        cv.width = 96; cv.height = 72;
        PixelCat.draw(cv.getContext('2d'), g, g === 3 ? 2600 : 1000, {});
        var cap = document.createElement('div');
        cap.className = 'sheet-cap';
        cap.innerHTML = '<b>' + (g === 13 ? 'Grave' : g) + '</b> ' + CatCare.STAGES[g].name + '<small>' + CatCare.STAGES[g].note + '</small>';
        tile.appendChild(cv); tile.appendChild(cap);
        grid.appendChild(tile);
      }
      return;
    }
    if (name === 'cat-grave') {
      boardShot('compact');
      paintLive(catLive(13));
      return;
    }
    if (name === 'cat-revived') {
      boardShot('compact');
      paintLive(catLive(13));
      paintLive(catLive(0, { marks: 1, graveCount: 1, peakStage: 13 }));
      return;
    }
    if (name === 'cat-healing') {
      boardShot('compact');
      paintLive(catLive(6, { healTick: 0 }));
      var heal = catLive(5, { healTick: 1, peakStage: 6 });
      heal.chatterActive = false; heal.status = 'teacher'; heal.voiceLabel = 'just you'; heal.voiceTag = 'just-you';
      paintLive(heal);
      return;
    }
    if (name === 'cat-full') {
      boardShot('full');
      paintLive(catLive(5));
      return;
    }
    if (name === 'cat-medium') {
      boardShot('medium');
      paintLive(catLive(9));
      return;
    }
    if (name === 'summary') {
      // Simulate a rough class with the real model: a loud stretch, a gravestone + revive, then calm
      var cc = new CatCare.CatCare(careO);
      var plan = [[0, 120, false, 'quiet'], [120, 520, true, 'lots'], [520, 560, false, 'quiet'], [560, 760, false, 'quiet'],
        [760, 940, true, 'a-few'], [940, 1180, false, 'quiet'], [1180, 1300, true, 'one-two'], [1300, 1800, false, 'quiet']];
      var gt;
      for (gt = 0; gt < 1800; gt += 0.1) {
        var seg = null;
        for (var q = 0; q < plan.length; q++) if (gt >= plan[q][0] && gt < plan[q][1]) { seg = plan[q]; break; }
        cc.tick(100, seg ? seg[2] : false, seg ? seg[3] : 'quiet');
        if (cc.grave && gt > 540) cc.revive();   // teacher presses Revive after the stretch
      }
      var csum = cc.summary();
      var summary = {
        durationSec: 1800,
        chatterStarts: 9,
        delays: [5, 8, 7, 10, 8, 9, 6, 8, 11],
        usualDelaySec: 8,
        peakGauge: 0.82,
        peakLevel: 'lots',
        teacherTalkSec: 612,
        endedAt: '2026-11-18T13:30:00.000Z',
        catShown: true,
        text: TMDetector.formatSummary({ chatterStarts: 9, usualDelaySec: 8 })
      };
      for (var ck in csum) summary[ck] = csum[ck];
      var hist2 = hist.concat([]);
      hist2[0].catShown = true; hist2[0].catMarks = 1;
      hist2[1].catShown = true; hist2[1].catMarks = 2;
      hist2[2].catShown = true; hist2[2].catMarks = 0;
      state.lastSummary = summary;
      renderSummary(summary, hist2.concat([summary]));
      showScreen('summary');
    }
  }

  function loadSpeechNet() {
    return fetch('assets/speechnet.json?v=0.4.2', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('SpeechNet missing');
      return r.json();
    }).then(function (M) {
      state.speechNet = SpeechNet.load(M);
      var roomTh = TMStore.load().settings.roomSpeechTh;
      if (roomTh != null && state.speechNet.setThreshold) state.speechNet.setThreshold(roomTh);
      if (state.engine) {
        state.engine.setSpeechNet(state.speechNet);
        if (roomTh != null && state.engine.setSpeechTh) state.engine.setSpeechTh(roomTh);
      }
    }).catch(function (err) {
      console.warn('SpeechNet failed to load', err);
    });
  }

  function loadCrowdNet() {
    return fetch('assets/crowdnet.json?v=0.4.2', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('CrowdNet missing');
      return r.json();
    }).then(function (M) {
      state.crowdNet = SpeechNet.load(M);
      if (state.engine && state.engine.setCrowdNet) state.engine.setCrowdNet(state.crowdNet);
    }).catch(function (err) {
      console.warn('CrowdNet failed to load', err);
    });
  }

  function init() {
    fillCharacterSelect();
    updateEnrollPill();
    updateSensLabels();
    updateCareLabels();
    applyChrome();
    bind();
    loadSpeechNet();
    loadCrowdNet();
    listMics().catch(function () {});
    var params = new URLSearchParams(location.search);
    var shot = params.get('shot');
    if (shot) {
      window.__tm = { state: state, paintLive: paintLive };   // review/test hook, only in ?shot= demo mode
      applyShot(shot);
    }
    var saved = TMStore.load().settings;
    if (saved.calibratedAt && !shot) setStatus('cal-status', 'Room noise was calibrated earlier on this browser.');
    if (saved.roomLearnedAt && !shot) {
      var th = saved.roomSpeechTh != null ? Number(saved.roomSpeechTh).toFixed(2) : 'default';
      setStatus('room-status', 'This browser already has a room profile (voice threshold ' + th + '). You can learn the room again if the space changed.');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
})();

/* Character display hook.
   Displays: 'gauge' (the riveted meter) and 'cat' (pixel-art cat in a hospital bed).
   An adapter has mount(el) and update(el, state); more can be registered later. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TMCharacters = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var adapters = {};
  var current = 'cat';
  var stage = null;

  var catalog = [
    { id: 'cat', label: 'Cat', available: true },
    { id: 'gauge', label: 'Gauge', available: true }
  ];
  var handlers = { revive: null, reset: null };

  function register(name, adapter) {
    adapters[name] = adapter;
  }

  register('gauge', {
    mount: function (el) {
      var gauge = el.querySelector('[data-character-panel="gauge"]');
      if (gauge) gauge.hidden = false;
      var others = el.querySelectorAll('[data-character-panel]');
      for (var i = 0; i < others.length; i++) {
        if (others[i].getAttribute('data-character-panel') !== 'gauge') others[i].hidden = true;
      }
    },
    update: function (el, state) {
      var fill = el.querySelector('#gauge-fill');
      var read = el.querySelector('#gauge-readout');
      var tube = el.querySelector('.gauge-tube');
      var g = Math.max(0, Math.min(1, state.gauge || 0));
      if (fill) fill.style.height = (g * 100).toFixed(1) + '%';
      if (read) read.textContent = Math.round(g * 100) + '%';
      var level = 'quiet';
      if (g >= 0.75) level = 'lots';
      else if (g >= 0.45) level = 'few';
      else if (g >= 0.15) level = 'some';
      if (tube) tube.setAttribute('data-level', level);
      if (el) el.setAttribute('data-gauge-level', level);
    }
  });

  // ---- Cat display: pixel-art cat in a hospital bed (see js/pixelcat.js, js/catcare.js) ----
  var catView = { stage: -1, healTick: 0, noteUntil: 0, heartAt: -1, timer: 0, t0: 0, last: null, wired: false,
    reduced: false, lastKey: '', ctx: null };

  function catSupported() {
    return typeof PixelCat !== 'undefined' && typeof document !== 'undefined';
  }
  function catNow() {
    return (typeof performance !== 'undefined' ? performance.now() : Date.now());
  }
  function buildDots(el, stage) {
    var dots = el.querySelector('#cat-dots');
    if (!dots) return;
    if (!dots.children.length) {
      for (var i = 1; i <= 12; i++) { var d = document.createElement('i'); dots.appendChild(d); }
    }
    for (var j = 0; j < dots.children.length; j++) {
      dots.children[j].className = (j + 1 <= stage && stage <= 12) ? 'on s' + (j + 1) : (stage >= 13 ? 'on grave' : '');
    }
  }
  function catPaint(el) {
    var cv = el.querySelector('#cat-canvas');
    if (!cv || !catSupported()) return;
    if (!catView.ctx) catView.ctx = cv.getContext('2d');
    var c = catView.last || { stage: 0 };
    var t = catNow() - catView.t0;
    var still = catView.reduced;
    var heart = null;
    if (catView.heartAt >= 0) {
      var p = (catNow() - catView.heartAt) / 2200;
      if (p >= 1) catView.heartAt = -1; else heart = p;
    }
    // Redraw only when something visible can change (about 10 fps).
    var tick = still ? 0 : Math.floor(t / 66);
    var key = c.stage + ':' + tick + ':' + (heart == null ? '-' : Math.round(heart * 30)) + ':' + (still ? 's' : 'a');
    if (key === catView.lastKey) return;
    catView.lastKey = key;
    PixelCat.draw(catView.ctx, c.stage, still ? 0 : t, { heart: heart, still: still });
  }
  function catStart(el) {
    if (catView.timer || !catSupported()) return;
    catView.t0 = catNow();
    try {
      catView.reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { catView.reduced = false; }
    catView.timer = setInterval(function () {
      if (typeof document !== 'undefined' && document.hidden) return;
      catPaint(el);
    }, 66);
  }
  function catStop() {
    if (catView.timer) { clearInterval(catView.timer); catView.timer = 0; }
  }

  register('cat', {
    mount: function (el) {
      var panels = el.querySelectorAll('[data-character-panel]');
      for (var i = 0; i < panels.length; i++) {
        panels[i].hidden = panels[i].getAttribute('data-character-panel') !== 'cat';
      }
      if (!catView.wired) {
        catView.wired = true;
        var rv = el.querySelector('#btn-revive');
        var rs = el.querySelector('#btn-cat-reset');
        if (rv) rv.addEventListener('click', function () { if (handlers.revive) handlers.revive(); });
        if (rs) rs.addEventListener('click', function () { if (handlers.reset) handlers.reset(); });
      }
      catView.lastKey = '';
      catStart(el);
      catPaint(el);
    },
    unmount: function () { catStop(); },
    update: function (el, state) {
      var c = state.cat || { stage: 0, phase: 'outside', stageName: 'Feeling great!', grave: false, marks: 0, healTick: 0 };
      var stageChanged = c.stage !== catView.stage;
      if (c.healTick > catView.healTick && catView.stage >= 0) {
        catView.heartAt = catNow();
        catView.noteUntil = catNow() + 2400;
      }
      catView.healTick = c.healTick || 0;
      catView.last = c;
      var name = el.querySelector('#cat-name');
      var stg = el.querySelector('#cat-stage');
      var note = el.querySelector('#cat-note');
      var grave = el.querySelector('#cat-grave');
      var marks = el.querySelector('#cat-marks');
      var rs = el.querySelector('#btn-cat-reset');
      if (stageChanged) {
        catView.stage = c.stage;
        if (name) name.textContent = c.grave ? 'Oh no…' : (c.stageName || '');
        var PH = { outside: 'Outside', waiting: 'Waiting room', bed: 'Hospital bed' };
        if (stg) stg.textContent = c.grave ? 'The cat needs a rest' : ('Stage ' + c.stage + ' of 12 · ' + (PH[c.phase] || ''));
        el.setAttribute('data-cat-phase', c.grave ? 'grave' : (c.phase || 'outside'));
        buildDots(el, c.stage);
        el.setAttribute('data-cat-stage', String(c.stage));
        catView.lastKey = '';
        catPaint(el);
      }
      if (grave) grave.hidden = !c.grave;
      if (rs) rs.hidden = !!c.grave;
      if (marks) marks.textContent = 'Class marks: ' + (c.marks || 0);
      if (note) {
        var txt = catNow() < catView.noteUntil && !c.grave ? 'getting better!' : '\u00a0';
        if (note.textContent !== txt) note.textContent = txt;
        note.className = 'cat-note' + (txt === 'getting better!' ? ' on' : '');
      }
    }
  });

  function mount(el, name) {
    stage = el || stage;
    var prev = current;
    current = name || current || 'gauge';
    if (!adapters[current] || !isAvailable(current)) current = 'gauge';
    if (prev !== current && adapters[prev] && adapters[prev].unmount) adapters[prev].unmount(stage);
    if (stage) {
      stage.setAttribute('data-character', current);
      if (adapters[current] && adapters[current].mount) adapters[current].mount(stage);
    }
    return current;
  }

  function update(state) {
    if (!stage) return;
    var ad = adapters[current];
    if (ad && ad.update) ad.update(stage, state || {});
  }

  function isAvailable(id) {
    for (var i = 0; i < catalog.length; i++) {
      if (catalog[i].id === id) return !!catalog[i].available;
    }
    return false;
  }

  function set(name) {
    return mount(stage, name);
  }

  return {
    defaultName: 'cat',
    setHandlers: function (h) { handlers.revive = (h && h.revive) || null; handlers.reset = (h && h.reset) || null; },
    catalog: catalog,
    register: register,
    mount: mount,
    set: set,
    update: update,
    current: function () { return current; },
    isAvailable: isAvailable
  };
});

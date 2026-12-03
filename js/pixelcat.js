/* PixelCat — original pixel-art cat in a cozy hospital bed, drawn in code.
   The scene is 96×72 pixels. render() returns an RGBA buffer (a pure function of
   stage + time + options) so it can be tested in node and shown crisply in the
   browser with putImageData and image-rendering: pixelated.

   Stages: 0 healthy, 1…12 sick (each a small visible change), 13 gravestone.
   Gentle on purpose: no gore, no celebration. Colors follow the Steady Bots palette. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PixelCat = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var W = 96, H = 72, GRAVE = 13;

  // ---------- tiny drawing kit ----------
  function hex(c) {
    if (typeof c !== 'string') return c;
    var n = parseInt(c.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mix(a, b, t) {
    a = hex(a); b = hex(b);
    return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
  }
  function Buf() { this.d = new Uint8ClampedArray(W * H * 4); }
  Buf.prototype.px = function (x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    c = hex(c);
    var i = (y * W + x) * 4, d = this.d;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  };
  Buf.prototype.rect = function (x, y, w, h, c) {
    for (var j = 0; j < h; j++) for (var i = 0; i < w; i++) this.px(x + i, y + j, c);
  };
  // spans: [[y, x0, x1], ...] inclusive
  Buf.prototype.spans = function (sp, c) {
    for (var k = 0; k < sp.length; k++) for (var x = sp[k][1]; x <= sp[k][2]; x++) this.px(x, sp[k][0], c);
  };
  Buf.prototype.shape = function (sp, fill, outline) {
    var set = {}, k, x;
    for (k = 0; k < sp.length; k++) for (x = sp[k][1]; x <= sp[k][2]; x++) set[sp[k][0] * 1000 + x] = 1;
    if (outline) {
      for (k = 0; k < sp.length; k++) {
        for (x = sp[k][1]; x <= sp[k][2]; x++) {
          var y = sp[k][0];
          if (!set[(y - 1) * 1000 + x]) this.px(x, y - 1, outline);
          if (!set[(y + 1) * 1000 + x]) this.px(x, y + 1, outline);
          if (!set[y * 1000 + x - 1]) this.px(x - 1, y, outline);
          if (!set[y * 1000 + x + 1]) this.px(x + 1, y, outline);
        }
      }
    }
    this.spans(sp, fill);
  };
  function mirror(sp, cx2) { return sp.map(function (s) { return [s[0], cx2 - s[2], cx2 - s[1]]; }); }
  function shift(sp, dx, dy) { return sp.map(function (s) { return [s[0] + dy, s[1] + dx, s[2] + dx]; }); }

  // ---------- palette ----------
  var OUT = '#4a2e22';
  var FUR = '#ee9a4e', FUR_L = '#f8c88e', FUR_D = '#cf6f2d', CREAM = '#fff1d6';
  var GREEN_TINT = '#9fc266';
  var PINK = '#f4a6a0', NOSE = '#e86a78', NOSE_HOT = '#f0474f';
  var TEAL = '#1f6f6a', TEAL_L = '#2f8f88', TEAL_D = '#175753', MINT = '#7fd8c4', COPPER = '#c8642a', GOLD = '#ffd84a';
  var WALL = '#cfeee4', WALL_D = '#b2dccf', FLOOR = '#e8d9b8', FLOOR_D = '#d6c49c';
  var METAL = '#a8bbb8', METAL_D = '#7e9794', METAL_L = '#d5e3e1';

  // thermometer mercury color by stage (green → yellow → orange → red)
  var MERC = ['#4fd39a', '#5fd68f', '#78d87f', '#9bd96e', '#c0d95d', '#e0d150',
    '#f2c142', '#f5a63a', '#f58a34', '#f06c30', '#e9502c', '#e23c2c', '#d62a2a'];
  // per-stage cat look
  var TINT = [0, 0, 0, 0, 0, 0, 0, 0, 0.14, 0.2, 0.26, 0.31, 0.36];
  var BLUSH = [0, 0, 1, 1, 1, 2, 2, 3, 3, 3, 3, 3, 3];
  var LID = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 5, 5];        // 5 = closed
  var DROOP = [0, 0, 0, 0, 0, 1, 1, 2, 2, 2, 3, 3, 3];
  var BPM = [60, 64, 68, 74, 80, 88, 96, 104, 114, 126, 138, 150, 162];

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ---------- room ----------
  function drawRoom(b, stage, t) {
    b.rect(0, 0, W, 54, WALL);
    b.rect(0, 40, W, 14, WALL_D);                  // wainscot
    b.rect(0, 40, W, 1, '#ffffff');
    b.rect(0, 54, W, 18, FLOOR);
    for (var fx = 0; fx < W; fx += 16) b.rect(fx + ((fx / 16) % 2 ? 6 : 0), 54, 1, 18, FLOOR_D);
    b.rect(0, 54, W, 1, FLOOR_D);

    // window: sunny → cloudy → rainy as the cat gets sicker
    var sky = stage < 4 ? '#bfe6f5' : (stage < 8 ? '#b4cddb' : '#9db1be');
    b.rect(6, 5, 24, 20, '#fff6e3');
    b.rect(8, 7, 20, 16, sky);
    if (stage < 4) {
      b.shape([[11, 21, 24], [12, 20, 25], [13, 20, 25], [14, 21, 24]], GOLD, null);
    }
    if (stage >= 2) {
      var cl = stage < 8 ? '#ffffff' : '#d3dce1';
      b.spans([[12, 11, 16], [13, 10, 18], [14, 10, 19], [15, 12, 18]], cl);
      if (stage >= 5) b.spans([[16, 17, 24], [17, 16, 25], [18, 18, 24]], cl);
    }
    if (stage >= 8) {
      var rp = Math.floor(t / 140) % 4;
      for (var r = 0; r < 4; r++) {
        var rx = 11 + r * 5 + (r % 2), ry = 15 + ((rp + r * 2) % 6) * 1;
        b.rect(rx, ry + 2, 1, 2, '#6da3c4');
      }
    }
    b.rect(17, 7, 1, 16, '#fff6e3');               // window bars
    b.rect(8, 14, 20, 1, '#fff6e3');
    b.rect(5, 25, 26, 2, '#e3d6b8');               // sill
    b.rect(5, 27, 26, 1, '#bfae88');

    // nightstand (right) with water cup, tissue box and get-well card
    b.rect(68, 38, 26, 3, '#c89a62');
    b.rect(68, 41, 26, 1, '#8a6238');
    b.rect(70, 42, 22, 12, '#b88650');
    b.rect(70, 42, 22, 1, '#d3a874');
    b.rect(76, 46, 10, 5, '#a2723f');
    b.rect(80, 48, 2, 1, GOLD);
    b.rect(70, 54, 2, 2, '#8a6238'); b.rect(90, 54, 2, 2, '#8a6238');
    // water cup
    b.rect(86, 32, 5, 6, '#e8f5f8'); b.rect(86, 34, 5, 3, '#a9dcec'); b.rect(86, 32, 5, 1, '#ffffff');
    if (stage >= 3) {                              // tissue box + a tissue
      b.shape([[33, 71, 82], [34, 71, 82], [35, 71, 82], [36, 71, 82], [37, 71, 82]], '#bfe6f5', '#5b7f90');
      b.rect(73, 34, 7, 1, '#ffffff'); b.rect(75, 31, 3, 3, '#ffffff'); b.rect(76, 30, 1, 1, '#ffffff');
    }
    if (stage >= 6) {                              // get-well card
      b.rect(83, 25, 7, 8, '#fff6e3'); b.rect(83, 25, 7, 1, '#d8cbb0'); b.rect(83, 32, 7, 1, '#d8cbb0');
      b.rect(86, 28, 1, 1, '#ee5a6a'); b.rect(85, 27, 1, 1, '#ee5a6a'); b.rect(87, 27, 1, 1, '#ee5a6a'); b.rect(86, 29, 1, 1, '#ee5a6a');
    }
  }

  // ---------- heart monitor ----------
  function drawMonitor(b, stage, t) {
    var bpm = BPM[stage], cycle = 60000 / bpm, ph = (t % cycle) / cycle;
    b.rect(68, 4, 26, 22, '#143230');
    b.rect(69, 5, 24, 20, '#1d4a45');
    b.rect(71, 7, 20, 12, '#07181a');
    // faint grid
    for (var gx = 0; gx < 20; gx += 5) b.rect(71 + gx, 7, 1, 12, '#0e2b2c');
    b.rect(71, 13, 20, 1, '#0e2b2c');
    // trace: flat line with a heartbeat blip that sweeps across, trailing a fading tail
    var col = stage < 4 ? '#6dffb2' : (stage < 9 ? '#d8ff6d' : '#ffb06d');
    var bx = Math.floor(ph * 26) - 3;
    for (var x = 0; x < 20; x++) {
      var dx = x - bx, y = 13;
      if (dx === -2) y = 12; else if (dx === -1) y = 14; else if (dx === 0) y = 8; else if (dx === 1) y = 17; else if (dx === 2) y = 12;
      b.px(71 + x, y, (dx >= -2 && dx <= 2) ? '#ffffff' : (dx < -2 && dx > -9 ? col : '#3fae8a'));
      if (dx === 0) { b.px(71 + x, 9, col); b.px(71 + x, 10, col); b.px(71 + x, 11, col); b.px(71 + x, 12, col); }
      if (dx === 1) { b.px(71 + x, 14, col); b.px(71 + x, 15, col); b.px(71 + x, 16, col); }
    }
    // beat heart + 3 status lights
    var beat = ph < 0.14;
    var hc = beat ? '#ff6f8f' : '#6b2b3b';
    b.px(72, 21, hc); b.px(74, 21, hc); b.rect(72, 22, 3, 1, hc); b.px(73, 23, hc);
    var lit = stage < 4 ? 1 : (stage < 9 ? 2 : 3);
    var lc = ['#4fd39a', '#f2c142', '#e23c2c'];
    for (var i = 0; i < 3; i++) b.rect(80 + i * 4, 21, 3, 2, i < lit ? lc[i] : '#12302d');
  }

  // ---------- bed ----------
  function drawBedBack(b) {
    // headboard
    b.rect(5, 28, 5, 34, METAL);
    b.rect(5, 28, 1, 34, METAL_L);
    b.rect(9, 28, 1, 34, METAL_D);
    b.shape([[25, 6, 8], [26, 5, 9], [27, 5, 9]], METAL_L, METAL_D);
    // pillow
    b.shape([[35, 13, 46], [36, 11, 48], [37, 10, 49], [38, 10, 50], [39, 10, 50], [40, 10, 50],
      [41, 10, 50], [42, 10, 50], [43, 10, 50], [44, 11, 49], [45, 12, 48], [46, 14, 46]], '#fff8ea', '#cdbf9f');
    b.rect(14, 38, 3, 1, '#ece0c4'); b.rect(44, 40, 3, 1, '#ece0c4');
  }

  function drawBedFront(b, stage, breath) {
    var top = stage >= 10 ? 44 : (stage >= 9 ? 45 : 47);
    var by = stage >= 9 ? 0 : breath;
    // mattress side + frame
    b.rect(10, 52, 52, 5, '#f4f0e6');
    b.rect(10, 56, 52, 1, '#d9d2c0');
    b.rect(10, 57, 54, 2, METAL);
    b.rect(10, 57, 54, 1, METAL_L);
    b.rect(60, 44, 5, 18, METAL);
    b.rect(60, 44, 1, 18, METAL_L);
    b.rect(64, 44, 1, 18, METAL_D);
    b.shape([[41, 61, 63], [42, 60, 64], [43, 60, 64]], METAL_L, METAL_D);
    b.rect(6, 59, 3, 3, '#4a5a58'); b.rect(61, 59, 3, 3, '#4a5a58');   // wheels
    // blanket: teal with a cream fold and a copper stripe; rises a notch when breathing
    var ty = top - by;
    var sp = [];
    for (var y = ty; y <= 55; y++) {
      var inset = y < ty + 2 ? (ty + 2 - y) * 2 : 0;
      sp.push([y, 12 + inset, 60 - inset]);
    }
    b.shape(sp, TEAL, TEAL_D);
    b.rect(14, ty, 44, 3, '#fff6e3');            // fold
    b.rect(14, ty + 3, 44, 1, COPPER);
    for (var py = ty + 6; py < 55; py += 4) {    // little hearts-ish dots
      for (var px = 16 + ((py - ty) % 8 === 2 ? 0 : 4); px < 58; px += 8) b.px(px, py, TEAL_L);
    }
    b.rect(12, 55, 49, 1, TEAL_D);
  }

  // ---------- the cat ----------
  var HEAD = [[22, 22, 38], [23, 20, 40], [24, 19, 41], [25, 18, 42],
    [26, 17, 43], [27, 17, 43], [28, 17, 43], [29, 17, 43], [30, 17, 43], [31, 17, 43], [32, 17, 43],
    [33, 17, 43], [34, 17, 43], [35, 17, 43], [36, 17, 43], [37, 17, 43],
    [38, 18, 42], [39, 19, 41], [40, 21, 39], [41, 24, 36]];

  function earSpans(d) {
    // left ear; right is mirrored. d = droop 0…3
    if (d >= 3) return [[22, 12, 22], [23, 11, 20], [24, 11, 18], [25, 12, 17], [26, 13, 16]];
    var ax = [19, 18, 15][d], ay = [12, 14, 17][d];
    var sp = [], y;
    for (y = ay; y <= 23; y++) {
      var f = (y - ay) / (23 - ay);
      var l = Math.round(ax + (17 - ax) * f), r = Math.round(ax + 1 + (27 - ax - 1) * f);
      if (d === 1 && y < ay + 3) l = Math.round(ax - 1 + (y - ay) * 0.4);
      sp.push([y, l, r]);
    }
    return sp;
  }
  function earInner(d) {
    if (d >= 3) return [[23, 13, 18], [24, 13, 16]];
    var ax = [20, 19, 17][d], ay = [16, 18, 20][d];
    var sp = [];
    for (var y = ay; y <= 22; y++) { var f = (y - ay) / Math.max(1, 22 - ay); sp.push([y, Math.round(ax + f * 0), Math.round(ax + 1 + f * 3)]); }
    return sp;
  }

  function drawCat(b, stage, t, v) {
    var hy = (v.breath ? 1 : 0) + (stage >= 12 ? 2 : (stage >= 11 ? 1 : 0)) - (v.sneeze ? 1 : 0);
    var hx = v.shiver;
    var tint = TINT[stage];
    var fur = mix(FUR, GREEN_TINT, tint), furL = mix(FUR_L, GREEN_TINT, tint * 0.7);
    var furD = mix(FUR_D, '#7f9a4a', tint), cream = mix(CREAM, '#e4ecc6', tint);
    var fo = function (sp) { return shift(sp, hx, hy); };

    // torso + paws (behind blanket)
    b.shape(shift([[42, 22, 38], [43, 20, 40], [44, 19, 41], [45, 19, 41], [46, 19, 41], [47, 19, 41]], hx, hy), fur, OUT);
    b.shape(shift([[43, 26, 34], [44, 25, 35], [45, 25, 35], [46, 25, 35]], hx, hy), cream, null);

    // ears
    var d = DROOP[stage];
    var le = earSpans(d), re = mirror(le, 60);
    b.shape(fo(le), fur, OUT); b.shape(fo(re), fur, OUT);
    b.spans(fo(earInner(d)), PINK); b.spans(fo(mirror(earInner(d), 60)), PINK);

    // head
    b.shape(fo(HEAD), fur, OUT);
    // forehead stripes, cheek light fur
    var P = function (x, y, c) { b.px(x + hx, y + hy, c); };
    var R = function (x, y, w, h, c) { b.rect(x + hx, y + hy, w, h, c); };
    R(29, 23, 2, 3, furD); R(25, 24, 2, 2, furD); R(33, 24, 2, 2, furD);
    R(26, 33, 9, 1, cream); b.spans(fo([[34, 25, 35], [35, 25, 35], [36, 26, 34], [37, 27, 33], [38, 28, 32]]), cream);

    // eyes
    var lid = LID[stage];
    var blink = v.blink || v.sneeze;
    var eyes = [23, 34];
    for (var e = 0; e < 2; e++) {
      var ex = eyes[e], ey = 28;
      if (lid >= 5 || blink) {
        // closed: a small happy/sleepy arc
        if (lid >= 5) { P(ex, ey + 2, OUT); P(ex + 1, ey + 3, OUT); P(ex + 2, ey + 3, OUT); P(ex + 3, ey + 2, OUT); }
        else { R(ex, ey + 3, 4, 1, OUT); }
      } else {
        R(ex, ey, 4, 5, '#2a1d17'); P(ex, ey, fur); P(ex + 3, ey, fur); P(ex, ey + 4, fur); P(ex + 3, ey + 4, fur);
        R(ex + 1, ey + 1, 1, 2, '#ffffff'); P(ex + 2, ey + 3, '#ffffff');
        if (lid > 0) {
          R(ex - 1, ey - 1, 6, lid + 1, fur);
          R(ex - 1, ey + lid, 6, 1, OUT);
        }
      }
    }
    // cheeks
    var bl = BLUSH[stage];
    if (bl === 1) { R(20, 33, 2, 1, '#f4a0a8'); R(39, 33, 2, 1, '#f4a0a8'); }
    if (bl === 2) { R(19, 33, 3, 2, '#f2808f'); R(39, 33, 3, 2, '#f2808f'); }
    if (bl === 3) {
      var hot = stage >= 9 ? '#e94a4a' : '#ee6070';
      R(19, 32, 4, 3, hot); R(38, 32, 4, 3, hot);
      P(19, 32, fur); P(41, 32, fur);
    }
    // nose + mouth
    var nose = stage >= 1 ? NOSE_HOT : NOSE;
    R(29, 33, 3, 1, nose); R(30, 34, 1, 1, nose);
    if (stage >= 1 && stage < 12) P(29, 33, '#ff9aa0');          // shiny red nose
    if (stage >= 1) { P(31, 35, '#bfe6f5'); if (stage >= 5 && stage < 12) P(31, 36, '#bfe6f5'); }
    P(28, 35, OUT); P(29, 36, OUT); P(30, 35, OUT);
    // whiskers
    var wc = '#7a5642';
    R(11, 33, 6, 1, wc); R(12, 36, 5, 1, wc); R(44, 31, 5, 1, wc); R(44, 34, 4, 1, wc);

    // ice pack on the forehead (stage 6+)
    if (stage >= 6) {
      var iy = 18 + (v.wiggle ? 1 : 0) * 0;
      b.shape(shift([[19, 25, 36], [20, 24, 37], [21, 24, 37], [22, 25, 36]], hx, hy), '#a9dcec', '#4b7f95');
      b.px(27 + hx, 20 + hy, '#ffffff'); b.px(31 + hx, 21 + hy, '#ffffff'); b.px(33 + hx, 20 + hy, '#ffffff');
      b.rect(26 + hx, 21 + hy, 10, 1, '#d6f1fa');
    }

    // paws on the blanket (hidden once the blanket is pulled up)
    if (stage < 9) {
      var py = 46 - (v.breath ? 1 : 0);
      b.shape([[py, 19, 25], [py + 1, 18, 26], [py + 2, 19, 25]], cream, OUT);
      b.shape([[py, 35, 41], [py + 1, 34, 42], [py + 2, 35, 41]], cream, OUT);
      b.px(21, py + 1, furD); b.px(23, py + 1, furD); b.px(37, py + 1, furD); b.px(39, py + 1, furD);
    }

    // sweat drops
    var wiggleDrop = Math.floor(t / 420) % 3;
    function drop(x, y) {
      y += wiggleDrop === 2 ? 1 : 0;
      b.px(x + hx, y + hy - 1, '#d9f3fb');
      b.rect(x + hx - 1, y + hy, 3, 2, '#8fd4f2'); b.px(x + hx, y + hy + 2, '#8fd4f2');
      b.px(x + hx - 1, y + hy, '#ffffff');
    }
    if (stage >= 4) drop(36, 25);
    if (stage >= 7) drop(21, 28);
    if (stage >= 10) { drop(39, 30); drop(18, 33); }
  }

  function drawThermometer(b, stage, t, v) {
    // sticks out of the mouth to the right; mercury grows one notch per stage
    var y = 36 + (v.wiggle ? -1 : 0) + (v.breath ? 1 : 0) + (stage >= 12 ? 2 : (stage >= 11 ? 1 : 0)) - (v.sneeze ? 1 : 0);
    var x0 = 33 + v.shiver;
    b.rect(x0, y - 1, 28, 1, '#4a2e22');
    b.rect(x0, y + 2, 28, 1, '#4a2e22');
    b.rect(x0 - 1, y, 1, 2, '#4a2e22'); b.rect(x0 + 28, y, 1, 2, '#4a2e22');
    b.rect(x0, y, 28, 2, '#eaf6f8');
    b.rect(x0 + 1, y + 1, 26, 1, '#cfe6ea');            // glass shading
    b.rect(x0 + 21, y, 6, 1, '#fde0dc');                // fever zone
    // scale ticks above the glass (every other notch)
    for (var k = 0; k <= 12; k += 2) b.px(x0 + 12 + k, y - 2, k >= 8 ? '#e23c2c' : '#5b7f90');
    // bulb inside the mouth is hidden; mercury column
    var mc = MERC[stage];
    var top = x0 + 12 + stage;
    b.rect(x0 + 1, y, Math.max(1, top - x0), 1, mc);
    b.px(top, y + 1, mc);
    b.rect(x0 + 1, y + 1, 11, 1, mc);
    b.px(top + 1, y, mc);
    // little glint
    b.px(x0 + 3, y, '#ffffff');
  }

  // ---------- effects ----------
  function drawEffects(b, stage, t, v) {
    // sneeze puff to the left of the face
    if (stage >= 3 && v.sneeze) {
      var s = v.sneezeP;
      var ox = -Math.round(s * 4);
      b.shape([[28, 5 + ox, 10 + ox], [29, 3 + ox, 12 + ox], [30, 3 + ox, 12 + ox], [31, 4 + ox, 11 + ox]], '#ffffff', '#9bb6c0');
      b.px(2 + ox, 26, '#9bb6c0'); b.px(1 + ox, 29, '#9bb6c0'); b.px(2 + ox, 32, '#9bb6c0');
    }
    // sleepy z's
    if (stage >= 11) {
      var zp = Math.floor(t / 700) % 3;
      drawZ(b, 47, 24 - zp, 3, '#7a9aa6');
      drawZ(b, 52, 17 - zp, stage >= 12 ? 5 : 4, '#5f8392');
    }
    // "getting better" heart rises
    if (v.heart != null && v.heart >= 0 && v.heart < 1) {
      var hp = v.heart, hy = Math.round(22 - hp * 16), hx = 47 + Math.round(Math.sin(hp * 6) * 2);
      var hc = '#ff6f8f', ho = '#9a2f4a';
      b.px(hx - 1, hy - 1, ho); b.px(hx + 1, hy - 1, ho);
      b.px(hx - 2, hy, ho); b.px(hx + 2, hy, ho); b.px(hx - 2, hy + 1, ho); b.px(hx + 2, hy + 1, ho);
      b.px(hx - 1, hy + 2, ho); b.px(hx + 1, hy + 2, ho); b.px(hx, hy + 3, ho); b.px(hx, hy - 0, ho);
      b.rect(hx - 1, hy, 1, 2, hc); b.rect(hx + 1, hy, 1, 2, hc); b.px(hx, hy + 1, hc); b.px(hx, hy + 2, hc);
      b.px(hx - 1, hy, '#ffd0dc');
      if (hp < 0.8) { b.px(hx + 5, hy + 2, GOLD); b.px(hx - 6, hy - 2, GOLD); }
    }
  }
  function drawZ(b, x, y, n, c) {
    b.rect(x, y, n, 1, c);
    for (var i = 1; i < n - 1; i++) b.px(x + n - 1 - i, y + i, c);
    b.rect(x, y + n - 1, n, 1, c);
  }

  // ---------- gravestone ----------
  function drawGrave(b, t) {
    // twilight sky, soft bands
    var bands = ['#2c3f5c', '#34496a', '#3f5878', '#4d6a88', '#5c7b95', '#6d8ca2'];
    for (var i = 0; i < bands.length; i++) b.rect(0, i * 9, W, 9, bands[i]);
    // moon and gently twinkling stars
    b.shape([[7, 76, 80], [8, 75, 81], [9, 75, 81], [10, 75, 81], [11, 75, 81], [12, 76, 80]], '#fff3cf', null);
    b.px(79, 8, '#e9d9a8'); b.px(78, 10, '#e9d9a8');
    var tw = Math.floor(t / 900) % 3;
    var stars = [[10, 6], [24, 12], [40, 5], [58, 10], [14, 22], [88, 22], [66, 18]];
    for (var s = 0; s < stars.length; s++) b.px(stars[s][0], stars[s][1], (s + tw) % 3 === 0 ? '#ffffff' : '#9fb3cc');
    // slow cloud
    var cx = Math.floor((t / 400) % 130) - 25;
    b.spans([[17, cx + 4, cx + 14], [18, cx + 2, cx + 17], [19, cx + 2, cx + 18], [20, cx + 5, cx + 16]], '#8aa3b8');
    // hill + grass
    b.rect(0, 50, W, 22, '#3f7a52');
    b.spans([[48, 20, 76], [49, 8, 90]], '#3f7a52');
    b.rect(0, 52, W, 2, '#4e8e61');
    for (var gx = 2; gx < W; gx += 5) { b.px(gx, 51 + (gx % 3 === 0 ? 1 : 0), '#6bb27a'); b.px(gx + 1, 52, '#6bb27a'); }
    b.rect(0, 60, W, 12, '#356b48');
    // gravestone with little cat ears
    var st = [[22, 38, 41], [23, 37, 42], [24, 37, 42],
      [25, 36, 43], [26, 36, 43]];
    var body = [];
    var y;
    for (y = 27; y <= 52; y++) body.push([y, 30, 49]);
    b.shape([[20, 31, 34], [21, 31, 35], [22, 31, 36], [23, 32, 36], [24, 33, 38]].concat([[20, 45, 48], [21, 44, 48], [22, 43, 48], [23, 43, 47], [24, 41, 46]]), '#c9d1d6', '#46525d');
    b.shape([[24, 31, 48], [25, 30, 49], [26, 30, 49]].concat(body), '#c9d1d6', '#46525d');
    b.rect(31, 27, 2, 25, '#e3e9ec');            // highlight
    b.rect(47, 28, 2, 24, '#aab4bb');            // shade
    b.rect(28, 52, 24, 3, '#9aa5ad'); b.rect(28, 52, 24, 1, '#46525d');
    // engraved paw print + one tally mark (the class mark)
    var eg = '#8693a0';
    b.rect(37, 33, 6, 5, eg); b.rect(36, 34, 8, 3, eg);
    b.px(35, 32, eg); b.px(38, 30, eg); b.px(41, 30, eg); b.px(44, 32, eg);
    b.rect(35, 31, 2, 2, eg); b.rect(37, 29, 2, 2, eg); b.rect(41, 29, 2, 2, eg); b.rect(43, 31, 2, 2, eg);
    b.rect(39, 43, 2, 6, eg);
    // flowers + sprout
    var fl = [[24, 54, '#ff9ab0'], [27, 56, '#ffd84a'], [54, 55, '#ffffff'], [57, 53, '#ff9ab0']];
    for (var f = 0; f < fl.length; f++) {
      var fx = fl[f][0], fy = fl[f][1];
      b.px(fx, fy + 2, '#2f6a3f'); b.px(fx, fy + 1, '#2f6a3f');
      b.px(fx, fy, fl[f][2]); b.px(fx - 1, fy, fl[f][2]); b.px(fx + 1, fy, fl[f][2]); b.px(fx, fy - 1, fl[f][2]);
      b.px(fx, fy, '#ffd84a');
    }
    // small teal ribbon at the base (Steady Bots teal)
    b.rect(36, 54, 8, 2, TEAL); b.px(35, 55, TEAL_D); b.px(44, 55, TEAL_D);
  }

  // ---------- public ----------
  function variantAt(stage, t, opts) {
    t = t || 0;
    var anim = !(opts && opts.still);
    if (!anim) return { breath: 0, blink: 0, wiggle: 0, shiver: 0, sneeze: 0, sneezeP: 0, heart: opts && opts.heart != null ? opts.heart : null };
    var breathPeriod = stage >= 8 ? 1500 : 2600;
    var breath = (t % breathPeriod) > breathPeriod / 2 ? 1 : 0;
    var blink = ((t + 400) % 3800) < 140 ? 1 : 0;
    var wigglePeriod = stage >= 9 ? 260 : 800;
    var wiggle = (Math.floor(t / wigglePeriod) % 2) === 1 ? 1 : 0;
    var shiver = stage >= 9 ? ((Math.floor(t / 150) % 2) === 0 ? 0 : (stage >= 11 ? -1 : 1)) : 0;
    var sneezeCycle = 6500, sc = (t + 2500) % sneezeCycle;
    var sneeze = (stage >= 3 && stage <= 9 && sc < 520) ? 1 : 0;
    return {
      breath: breath, blink: blink, wiggle: wiggle, shiver: shiver, sneeze: sneeze,
      sneezeP: sneeze ? sc / 520 : 0,
      heart: opts && opts.heart != null ? opts.heart : null
    };
  }

  // Returns an RGBA buffer of W*H*4 bytes.
  function render(stage, t, opts) {
    stage = clamp(Math.round(stage || 0), 0, GRAVE);
    t = t || 0;
    var b = new Buf();
    if (stage === GRAVE) { drawGrave(b, opts && opts.still ? 0 : t); return b.d; }
    var v = variantAt(stage, t, opts);
    drawRoom(b, stage, opts && opts.still ? 0 : t);
    drawMonitor(b, stage, opts && opts.still ? 0 : t);
    drawBedBack(b);
    drawCat(b, stage, opts && opts.still ? 0 : t, v);
    drawBedFront(b, stage, v.breath);
    drawThermometer(b, stage, t, v);
    drawEffects(b, stage, opts && opts.still ? 0 : t, v);
    return b.d;
  }

  // Draw into a 2D canvas context (96×72 canvas, scaled up with CSS).
  function draw(ctx, stage, t, opts) {
    var data = render(stage, t, opts);
    var img;
    if (typeof ImageData !== 'undefined') img = new ImageData(data, W, H);
    else { img = ctx.createImageData(W, H); img.data.set(data); }
    ctx.putImageData(img, 0, 0);
  }

  return { W: W, H: H, GRAVE: GRAVE, render: render, draw: draw, MERC: MERC, BPM: BPM };
});

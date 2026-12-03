/* PixelCat v0.4.1 — original pixel-art cat, drawn in code, four scenes:
     stages 0–3   OUTSIDE   a high-energy cat: sprinting → jogging → standing → yawning
     stages 4–7   WAITING   a queasy, greener cat in a doctor's-office waiting-room chair
     stages 8–12  BED       a hospital bed: sicker and sicker (thermometer, ice pack, monitor…)
     stage 13     GRAVE     a stormy skull-and-crossbones headstone (cartoony, not gory)
   The scene is 96×72 pixels. render() returns an RGBA buffer (a pure function of
   stage + time + options) so it can be tested in node and shown crisply in the
   browser with putImageData and image-rendering: pixelated. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PixelCat = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var W = 96, H = 72, GRAVE = 13;

  // ---------- drawing kit ----------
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
  // blend the whole scene toward a color (mood shifts per phase)
  Buf.prototype.tint = function (c, amt) {
    if (!(amt > 0)) return;
    c = hex(c);
    var d = this.d;
    for (var i = 0; i < d.length; i += 4) {
      d[i] = Math.round(d[i] + (c[0] - d[i]) * amt);
      d[i + 1] = Math.round(d[i + 1] + (c[1] - d[i + 1]) * amt);
      d[i + 2] = Math.round(d[i + 2] + (c[2] - d[i + 2]) * amt);
    }
  };
  function mirror(sp, cx2) { return sp.map(function (s) { return [s[0], cx2 - s[2], cx2 - s[1]]; }); }
  function shift(sp, dx, dy) { return sp.map(function (s) { return [s[0] + dy, s[1] + dx, s[2] + dx]; }); }
  function ellipse(cx, cy, rx, ry) {
    var sp = [];
    for (var y = Math.ceil(cy - ry); y <= Math.floor(cy + ry); y++) {
      var f = (y - cy) / ry;
      var dx = Math.round(rx * Math.sqrt(Math.max(0, 1 - f * f)));
      sp.push([y, Math.round(cx) - dx, Math.round(cx) + dx]);
    }
    return sp;
  }
  function triangle(ax, ay, bl, br, by) {
    var sp = [];
    for (var y = ay; y <= by; y++) {
      var f = by === ay ? 1 : (y - ay) / (by - ay);
      sp.push([y, Math.round(ax + (bl - ax) * f), Math.round(ax + (br - ax) * f)]);
    }
    return sp;
  }
  function mapToSpans(map) {
    var rows = {}, k;
    for (k in map) { var y = Math.floor(k / 1000), x = k - y * 1000; (rows[y] = rows[y] || []).push(x); }
    var sp = [];
    for (var yy in rows) {
      var xs = rows[yy].sort(function (a, b) { return a - b; }), s0 = xs[0], prev = xs[0];
      for (var i = 1; i <= xs.length; i++) {
        if (i === xs.length || xs[i] !== prev + 1) { sp.push([+yy, s0, prev]); s0 = xs[i]; }
        prev = xs[i];
      }
    }
    return sp;
  }
  // a thick line as spans (th = thickness 2 or 3)
  function line(x0, y0, x1, y1, th) {
    var map = {}, n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1), off = th >= 3 ? 1 : 0, i, a, c;
    for (i = 0; i <= n; i++) {
      var x = Math.round(x0 + (x1 - x0) * i / n), y = Math.round(y0 + (y1 - y0) * i / n);
      for (a = 0; a < th; a++) for (c = 0; c < th; c++) map[(y - off + a) * 1000 + (x - off + c)] = 1;
    }
    return mapToSpans(map);
  }
  function plot(b, x0, y0, x1, y1, c) {   // 1px line
    var n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (var i = 0; i <= n; i++) b.px(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, c);
  }
  function wrap(v, m) { return ((v % m) + m) % m; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // tiny 3×5 pixel font (enough for the waiting-room signs)
  var FONT = {
    '0': ['111', '101', '101', '101', '111'], '1': ['010', '110', '010', '010', '111'],
    '2': ['111', '001', '111', '100', '111'], '3': ['111', '001', '111', '001', '111'],
    '4': ['101', '101', '111', '001', '001'], '5': ['111', '100', '111', '001', '111'],
    '6': ['111', '100', '111', '101', '111'], '7': ['111', '001', '001', '010', '010'],
    '8': ['111', '101', '111', '101', '111'], '9': ['111', '101', '111', '001', '111'],
    'P': ['111', '101', '111', '100', '100'], 'L': ['100', '100', '100', '100', '111'],
    'E': ['111', '100', '111', '100', '111'], 'A': ['010', '101', '111', '101', '101'],
    'S': ['111', '100', '111', '001', '111'], 'W': ['101', '101', '101', '111', '101'],
    'I': ['111', '010', '010', '010', '111'], 'T': ['111', '010', '010', '010', '010']
  };
  function text(b, x, y, str, c, sc) {
    sc = sc || 1;
    for (var i = 0; i < str.length; i++) {
      var g = FONT[str.charAt(i)];
      if (!g) continue;
      for (var r = 0; r < 5; r++) for (var q = 0; q < 3; q++) if (g[r].charAt(q) === '1') b.rect(x + (i * 4 + q) * sc, y + r * sc, sc, sc, c);
    }
  }

  // ---------- palette ----------
  var OUT = '#4a2e22';
  var FUR = '#ee9a4e', FUR_L = '#f8c88e', FUR_D = '#cf6f2d', CREAM = '#fff1d6';
  var GREEN = '#4fcf6a';                    // sickness tint target — reads green from the back of the room
  var PINK = '#f4a6a0', NOSE = '#e86a78', NOSE_HOT = '#f0474f';
  var TEAL = '#1f6f6a', TEAL_L = '#2f8f88', TEAL_D = '#175753', COPPER = '#c8642a', GOLD = '#ffd84a';
  var METAL = '#a8bbb8', METAL_D = '#7e9794', METAL_L = '#d5e3e1';
  var MERC = ['#4fd39a', '#5fd68f', '#78d87f', '#9bd96e', '#c0d95d', '#e0d150',
    '#f2c142', '#f5a63a', '#f58a34', '#f06c30', '#e9502c', '#e23c2c', '#d62a2a'];

  // per-stage look (index = stage 0…12; the front-facing cat is used for 4…12)
  var TINT =   [0, 0, 0, 0,   0.12, 0.24, 0.36, 0.46,   0.48, 0.50, 0.53, 0.56, 0.60];
  var LID =    [0, 0, 0, 0,   1, 1, 2, 3,   2, 3, 4, 5, 5];           // 5 = closed
  var DROOP =  [0, 0, 0, 0,   0, 1, 1, 2,   2, 2, 3, 3, 3];
  var BLUSH =  [0, 0, 0, 0,   0, 0, 0, 0,   1, 2, 3, 3, 3];
  var SWEAT =  [0, 0, 0, 0,   1, 1, 2, 2,   1, 2, 3, 3, 4];
  var BPM =    [60, 70, 80, 90,   96, 100, 104, 108,   104, 118, 132, 148, 164];
  var PHASE_OF = ['outside', 'outside', 'outside', 'outside', 'waiting', 'waiting', 'waiting', 'waiting', 'bed', 'bed', 'bed', 'bed', 'bed', 'grave'];

  // ====================================================================
  //  OUTSIDE (stages 0–3): side-view cat
  // ====================================================================
  var SKY = [
    ['#3f9cff', '#62b4ff', '#8ccbff', '#3fa65a', '#4fcf5c', '#8fe874'],
    ['#5cb2ff', '#80c8ff', '#a6dbff', '#4aa95e', '#58c458', '#8ad878'],
    ['#8ccbee', '#a9d9f2', '#c4e6f4', '#5fa66a', '#6ab866', '#92cc80'],
    ['#e8a67e', '#f1be94', '#f6d6b0', '#76925e', '#8aa65e', '#a8be78']
  ];
  var SCROLL = [78, 34, 0, 0];

  function drawOutsideBg(b, stage, t) {
    var P = SKY[stage], sp = SCROLL[stage], off = t * sp / 1000;
    b.rect(0, 0, W, 18, P[0]); b.rect(0, 18, W, 16, P[1]); b.rect(0, 34, W, 20, P[2]);
    // sun
    if (stage === 0) {
      b.shape(ellipse(80, 11, 6, 6), '#ffe35a', null);
      b.shape(ellipse(80, 11, 4, 4), '#fff6b0', null);
      var rot = Math.floor(t / 160) % 2;
      for (var r = 0; r < 8; r++) {
        var an = r * Math.PI / 4 + (rot ? Math.PI / 8 : 0);
        b.px(80 + Math.cos(an) * 9, 11 + Math.sin(an) * 9, '#fff2a0');
        b.px(80 + Math.cos(an) * 10, 11 + Math.sin(an) * 10, '#ffe35a');
      }
    } else if (stage === 1) {
      b.shape(ellipse(80, 12, 5, 5), '#ffe66a', null);
    } else if (stage === 2) {
      b.shape(ellipse(80, 13, 4, 4), '#fff1a8', null);
    } else {
      b.shape(ellipse(78, 42, 7, 7), '#ff9a4a', null);
      b.shape(ellipse(78, 42, 4, 4), '#ffc070', null);
    }
    // clouds (slow drift)
    var cs = [10, 8, 5, 3][stage], cloud = stage >= 2 ? '#ffffff' : '#f4fbff';
    var cx = [wrap(20 - t * cs / 1000, 130) - 20, wrap(70 - t * cs / 1000, 130) - 20, wrap(110 - t * cs / 1000, 130) - 20];
    for (var c = 0; c < 3; c++) {
      var x = Math.round(cx[c]), y = 9 + c * 7;
      b.spans([[y, x + 3, x + 11], [y + 1, x + 1, x + 14], [y + 2, x, x + 15], [y + 3, x + 2, x + 13]], cloud);
      if (stage === 3) b.spans([[y + 3, x + 2, x + 13]], '#f3c9a8');
    }
    // far hills
    var hoff = off * 0.25;
    for (var hx = 0; hx < W; hx++) {
      var h = 43 + Math.round(3 * Math.sin((hx + hoff) / 11) + 2 * Math.sin((hx + hoff) / 4.7));
      b.rect(hx, h, 1, 54 - h, mix(P[3], '#ffffff', 0.12));
    }
    // trees
    var toff = off * 0.55;
    for (var t0 = 0; t0 < 3; t0++) {
      var tx = Math.round(wrap(14 + t0 * 38 - toff, 114) - 14);
      b.rect(tx - 1, 44, 3, 9, '#7a4a28');
      b.shape(ellipse(tx, 40, 7, 6), mix(P[3], '#103a20', 0.25), null);
      b.shape(ellipse(tx - 2, 38, 3, 3), mix(P[3], '#ffffff', 0.15), null);
    }
    // grass
    b.rect(0, 52, W, 20, P[4]);
    b.rect(0, 52, W, 2, P[5]);
    b.rect(0, 62, W, 1, mix(P[4], '#000000', 0.08));
    b.rect(0, 68, W, 1, mix(P[4], '#000000', 0.08));
    for (var i = 0; i < 12; i++) {
      var gx = Math.round(wrap(i * 9 + 5 - off, W)), gy = 56 + (i % 4) * 4;
      b.px(gx, gy, P[5]); b.px(gx - 1, gy - 1, P[5]); b.px(gx + 1, gy - 1, P[5]);
      if (i % 3 === 0 && stage <= 2) { b.px(gx + 4, gy + 1, i % 2 ? '#ff8fb0' : '#fff06a'); }
    }
  }

  function sparkle(b, x, y, big, c) {
    b.px(x, y, c);
    if (big) { b.px(x - 1, y, c); b.px(x + 1, y, c); b.px(x, y - 1, c); b.px(x, y + 1, c); }
  }

  // thick limb with outline
  function limb(b, x0, y0, x1, y1, fill, outline) { b.shape(line(x0, y0, x1, y1, 3), fill, outline); }

  function drawSideCat(b, stage, t, anim) {
    var bob = 0, bodyY, rx, ry, headX, headY, legs, tail, ears, eye = 'open', mouth = 'smile', furC = FUR, shadowR = 14;
    var blink = anim && ((t + 600) % 3600) < 130;
    var sway = Math.round(Math.sin(t / 480) * 1.5);
    var dust = false;
    if (stage === 0) {                                   // SPRINT: gallop, airborne, tail streaming
      var ph = anim ? Math.floor(t / 105) % 2 : 0;
      if (ph === 0) {
        bodyY = 33; rx = 15; ry = 6; shadowR = 8;
        legs = { bf: [35, 38, 20, 41], bn: [32, 38, 15, 45], ff: [52, 38, 65, 41], fn: [55, 38, 70, 45] };
      } else {
        bodyY = 39; rx = 14; ry = 6; shadowR = 13; dust = true;
        legs = { bf: [36, 43, 40, 51], bn: [33, 43, 35, 52], ff: [51, 43, 47, 51], fn: [54, 43, 53, 52] };
      }
      headX = 60; headY = bodyY - 4;
      var tw = anim ? Math.round(Math.sin(t / 90) * 1.5) : 0;
      tail = [[30, bodyY - 1], [25, bodyY - 2 + tw], [20, bodyY - 3 - tw], [15, bodyY - 2 + tw]];
      ears = 'back'; eye = 'happy'; mouth = 'grin';
    } else if (stage === 1) {                            // JOG
      var pj = anim ? Math.floor(t / 170) % 2 : 0;
      bodyY = pj ? 39 : 40; rx = 13; ry = 7;
      if (pj === 0) legs = { bf: [38, 44, 40, 54], bn: [33, 44, 27, 52], ff: [50, 44, 48, 54], fn: [53, 44, 59, 52] };
      else legs = { bf: [38, 44, 33, 52], bn: [33, 44, 34, 54], ff: [50, 44, 56, 52], fn: [53, 44, 53, 54] };
      headX = 58; headY = bodyY - 8;
      tail = [[31, bodyY - 2], [27, bodyY - 5], [23, bodyY - 8], [20, bodyY - 12 + (pj ? 1 : 0)]];
      ears = 'up'; eye = blink ? 'closed' : 'open'; mouth = 'smile';
    } else if (stage === 2) {                            // STAND
      var br = anim && (t % 2600) > 1300 ? 1 : 0;
      bodyY = 40; rx = 13; ry = 7; headX = 57; headY = 31 + br;
      legs = { bf: [38, 44, 38, 54], bn: [33, 44, 33, 54], ff: [50, 44, 50, 54], fn: [53, 44, 54, 54] };
      tail = [[31, 38], [28 + sway, 35], [27 + sway, 30], [29 + sway, 26], [32 + sway, 24]];
      ears = 'up'; eye = blink ? 'closed' : 'open'; mouth = 'smile';
    } else {                                             // SLOUCH + YAWN
      var yc = anim ? (t % 4200) / 4200 : 0, yawn = yc > 0.5 && yc < 0.82;
      bodyY = 42; rx = 13; ry = 6; headX = 56; headY = 37 - (yawn ? 2 : 0);
      legs = { bf: [38, 46, 38, 54], bn: [33, 46, 32, 54], ff: [49, 46, 52, 54], fn: [52, 46, 55, 54] };
      tail = [[31, 41], [27, 44], [25, 49], [26, 53]];
      ears = 'down'; eye = yawn ? 'squint' : 'half'; mouth = yawn ? 'yawn' : 'flat';
    }
    var fur = furC, furD = FUR_D;
    if (stage === 0) {                                   // bold zoom lines streaming behind
      for (var z = 0; z < 7; z++) {
        var zy = 27 + z * 4, zl = 10 + (z % 3) * 6;
        var zx = Math.round(26 - wrap(t * 0.35 + z * 13, 46));
        var zw = Math.min(zl, 26 - zx);
        if (zw > 0 && zx + zw > 0) b.rect(Math.max(0, zx), zy, zw + Math.min(0, zx), z % 2 ? 1 : 2, z % 2 ? '#ffffff' : '#d4efff');
      }
    }
    // ground shadow
    b.shape(ellipse(44, 55, shadowR, 2), mix(SKY[stage][4], '#000000', 0.22), null);
    // far legs + tail first
    limb(b, legs.bf[0], legs.bf[1], legs.bf[2], legs.bf[3], furD, OUT);
    limb(b, legs.ff[0], legs.ff[1], legs.ff[2], legs.ff[3], furD, OUT);
    var ts = [];
    for (var i = 0; i < tail.length - 1; i++) ts = ts.concat(line(tail[i][0], tail[i][1], tail[i + 1][0], tail[i + 1][1], 3));
    b.shape(ts, fur, OUT);
    var tip = tail[tail.length - 1];
    b.rect(tip[0] - 1, tip[1] - 1, 3, 3, CREAM);
    // body
    var body = ellipse(44, bodyY, rx, ry);
    b.shape(body, fur, OUT);
    b.shape(ellipse(46, bodyY + ry - 2, rx - 5, 2), CREAM, null);          // belly
    for (var s = 0; s < 4; s++) {                                          // back stripes
      var sx = 36 + s * 5;
      b.rect(sx, bodyY - ry + 1, 2, 3, furD);
    }
    // near legs
    limb(b, legs.bn[0], legs.bn[1], legs.bn[2], legs.bn[3], fur, OUT);
    limb(b, legs.fn[0], legs.fn[1], legs.fn[2], legs.fn[3], fur, OUT);
    b.rect(legs.bn[2] - 1, legs.bn[3] - 1, 4, 2, CREAM);
    b.rect(legs.fn[2] - 1, legs.fn[3] - 1, 4, 2, CREAM);
    // ears (behind head)
    var hx = headX, hy = headY;
    var eA, eB;
    if (ears === 'up') { eA = triangle(hx - 5, hy - 14, hx - 8, hx - 1, hy - 4); eB = triangle(hx + 5, hy - 14, hx, hx + 7, hy - 4); }
    else if (ears === 'back') { eA = triangle(hx - 11, hy - 9, hx - 7, hx - 1, hy - 4); eB = triangle(hx - 5, hy - 11, hx - 1, hx + 6, hy - 4); }
    else { eA = triangle(hx - 11, hy - 6, hx - 7, hx - 1, hy - 4); eB = triangle(hx - 4, hy - 8, hx, hx + 7, hy - 4); }
    b.shape(eA, fur, OUT); b.shape(eB, fur, OUT);
    if (ears === 'up') { b.spans(triangle(hx - 5, hy - 11, hx - 6, hx - 3, hy - 5), PINK); b.spans(triangle(hx + 5, hy - 11, hx + 2, hx + 5, hy - 5), PINK); }
    // head
    b.shape(ellipse(hx, hy, 8, 7), fur, OUT);
    b.rect(hx - 2, hy - 6, 2, 3, furD);                                   // forehead stripes
    b.rect(hx + 1, hy - 6, 2, 2, furD);
    b.shape([[hy + 1, hx + 2, hx + 8], [hy + 2, hx + 2, hx + 8], [hy + 3, hx + 3, hx + 8], [hy + 4, hx + 3, hx + 7], [hy + 5, hx + 4, hx + 6]], CREAM, null);
    // eye
    var ex = hx + 3, ey = hy - 3;
    if (eye === 'open') { b.rect(ex, ey, 2, 4, '#2a1d17'); b.px(ex, ey, '#ffffff'); }
    else if (eye === 'happy') { b.px(ex - 1, ey + 2, OUT); b.px(ex, ey + 1, OUT); b.px(ex + 1, ey + 1, OUT); b.px(ex + 2, ey + 2, OUT); }
    else if (eye === 'closed') { b.rect(ex - 1, ey + 2, 4, 1, OUT); }
    else if (eye === 'half') { b.rect(ex, ey + 2, 2, 2, '#2a1d17'); b.rect(ex - 1, ey + 1, 4, 1, OUT); b.rect(ex - 1, ey, 4, 1, fur); }
    else { b.rect(ex - 1, ey + 1, 4, 1, OUT); b.px(ex - 1, ey + 2, OUT); b.px(ex + 2, ey + 2, OUT); }
    // nose, mouth, cheek, whiskers
    b.rect(hx + 8, hy + 1, 2, 2, NOSE);
    if (eye === 'open' || eye === 'happy') b.px(hx + 1, hy + 3, '#f48a94');
    if (stage <= 1) b.rect(hx, hy + 2, 3, 2, '#f48a94');
    if (mouth === 'smile') { b.px(hx + 4, hy + 4, OUT); b.px(hx + 5, hy + 5, OUT); b.px(hx + 6, hy + 5, OUT); b.px(hx + 7, hy + 4, OUT); b.px(hx + 8, hy + 3, OUT); }
    else if (mouth === 'grin') {
      b.rect(hx + 3, hy + 3, 6, 3, '#7a1f2a'); b.rect(hx + 5, hy + 5, 3, 1, '#ff8fa0');
      b.px(hx + 4, hy + 3, '#ffffff'); b.px(hx + 7, hy + 3, '#ffffff'); b.px(hx + 9, hy + 3, OUT);
    } else if (mouth === 'yawn') {
      b.shape(ellipse(hx + 6, hy + 4, 3, 3), '#7a1f2a', OUT); b.rect(hx + 5, hy + 5, 3, 2, '#ff8fa0'); b.px(hx + 4, hy + 2, '#ffffff'); b.px(hx + 8, hy + 2, '#ffffff');
    } else { b.rect(hx + 4, hy + 4, 4, 1, OUT); }
    if (mouth !== 'yawn') { b.rect(hx + 9, hy + 2, 5, 1, '#7a5642'); b.rect(hx + 9, hy + 4, 4, 1, '#7a5642'); }

    // vitality extras
    var sc = '#ffffff', sg = '#ffe35a';
    if (stage === 0) {
      if (dust) { b.shape(ellipse(11, 52, 4, 3), '#e8f5d8', null); b.shape(ellipse(5, 50, 3, 2), '#e8f5d8', null); }
      var sp0 = [[28, 16], [70, 22], [50, 14], [12, 30], [84, 36], [64, 12], [34, 20]];
      for (var q = 0; q < sp0.length; q++) {
        var v = wrap(Math.floor(t / 140) + q * 3, 8);
        if (v < 5) sparkle(b, sp0[q][0], sp0[q][1], v % 2 === 0, q % 2 ? sg : sc);
      }
    } else if (stage === 1) {
      var sp1 = [[30, 20], [72, 24], [14, 28]];
      for (var q1 = 0; q1 < sp1.length; q1++) {
        var v1 = wrap(Math.floor(t / 260) + q1 * 3, 9);
        if (v1 < 4) sparkle(b, sp1[q1][0], sp1[q1][1], v1 % 2 === 0, sg);
      }
      for (var z1 = 0; z1 < 3; z1++) {
        var zx1 = Math.round(22 - wrap(t * 0.12 + z1 * 11, 24));
        if (zx1 > -8) b.rect(Math.max(0, zx1), 38 + z1 * 5, 6, 1, '#e6f6ff');
      }
    } else if (stage === 2) {
      var v2 = wrap(Math.floor(t / 520), 5);
      if (v2 < 2) sparkle(b, 68, 24, v2 === 0, sg);
    } else {
      // tired sweat drop and a drifting "z…"
      b.px(hx + 4, hy - 8, '#9fd8f0'); b.rect(hx + 3, hy - 7, 3, 2, '#8fd4f2');
    }
  }

  // ====================================================================
  //  front-facing head (waiting room + bed)
  // ====================================================================
  var HEAD = [[22, 22, 38], [23, 20, 40], [24, 19, 41], [25, 18, 42],
    [26, 17, 43], [27, 17, 43], [28, 17, 43], [29, 17, 43], [30, 17, 43], [31, 17, 43], [32, 17, 43],
    [33, 17, 43], [34, 17, 43], [35, 17, 43], [36, 17, 43], [37, 17, 43],
    [38, 18, 42], [39, 19, 41], [40, 21, 39], [41, 24, 36]];

  function earSpans(d) {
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
    for (var y = ay; y <= 22; y++) { var f = (y - ay) / Math.max(1, 22 - ay); sp.push([y, Math.round(ax), Math.round(ax + 1 + f * 3)]); }
    return sp;
  }

  // o: { hx, hy, mouth: 'wavy'|'frown', sneeze }
  function drawFrontHead(b, stage, t, v, o) {
    var hx = o.hx, hy = o.hy;
    var tint = TINT[stage];
    var fur = mix(FUR, GREEN, tint), furD = mix(FUR_D, '#2f8f4a', tint), cream = mix(CREAM, '#d6f2c8', tint);
    var fo = function (sp) { return shift(sp, hx, hy); };
    var d = DROOP[stage];
    var le = earSpans(d), re = mirror(le, 60);
    b.shape(fo(le), fur, OUT); b.shape(fo(re), fur, OUT);
    b.spans(fo(earInner(d)), mix(PINK, '#bfe8a8', tint * 0.6)); b.spans(fo(mirror(earInner(d), 60)), mix(PINK, '#bfe8a8', tint * 0.6));
    b.shape(fo(HEAD), fur, OUT);
    var P = function (x, y, c) { b.px(x + hx, y + hy, c); };
    var R = function (x, y, w, h, c) { b.rect(x + hx, y + hy, w, h, c); };
    R(29, 23, 2, 3, furD); R(25, 24, 2, 2, furD); R(33, 24, 2, 2, furD);
    R(26, 33, 9, 1, cream); b.spans(fo([[34, 25, 35], [35, 25, 35], [36, 26, 34], [37, 27, 33], [38, 28, 32]]), cream);
    // eyes
    var lid = LID[stage], blink = v.blink || o.sneeze, eyes = [23, 34];
    for (var e = 0; e < 2; e++) {
      var ex = eyes[e], ey = 28;
      if (lid >= 5 || blink) {
        if (lid >= 5) { P(ex, ey + 2, OUT); P(ex + 1, ey + 3, OUT); P(ex + 2, ey + 3, OUT); P(ex + 3, ey + 2, OUT); }
        else { R(ex, ey + 3, 4, 1, OUT); }
      } else {
        R(ex, ey, 4, 5, '#2a1d17'); P(ex, ey, fur); P(ex + 3, ey, fur); P(ex, ey + 4, fur); P(ex + 3, ey + 4, fur);
        R(ex + 1, ey + 1, 1, 2, '#ffffff'); P(ex + 2, ey + 3, '#ffffff');
        if (lid > 0) { R(ex - 1, ey - 1, 6, lid + 1, fur); R(ex - 1, ey + lid, 6, 1, OUT); }
      }
    }
    var bl = BLUSH[stage];
    if (bl === 1) { R(20, 33, 2, 1, '#f4a0a8'); R(39, 33, 2, 1, '#f4a0a8'); }
    if (bl === 2) { R(19, 33, 3, 2, '#f2808f'); R(39, 33, 3, 2, '#f2808f'); }
    if (bl === 3) { var hot = '#e94a4a'; R(19, 32, 4, 3, hot); R(38, 32, 4, 3, hot); P(19, 32, fur); P(41, 32, fur); }
    R(29, 33, 3, 1, NOSE_HOT); R(30, 34, 1, 1, NOSE_HOT);
    P(29, 33, '#ff9aa0');
    if (stage >= 5) { P(31, 35, '#bfe6f5'); if (stage >= 6 && stage < 12) P(31, 36, '#bfe6f5'); }
    var m = o.mouth;
    if (m === 'wavy') { P(27, 36, OUT); P(28, 35, OUT); P(29, 36, OUT); P(30, 35, OUT); P(31, 36, OUT); P(32, 35, OUT); P(33, 36, OUT); }
    else { P(28, 36, OUT); P(29, 35, OUT); P(30, 35, OUT); P(31, 35, OUT); P(32, 36, OUT); }
    var wc = '#7a5642';
    R(11, 33, 6, 1, wc); R(12, 36, 5, 1, wc); R(44, 31, 5, 1, wc); R(44, 34, 4, 1, wc);
    if (stage >= 9) {                                                       // ice pack
      b.shape(shift([[19, 25, 36], [20, 24, 37], [21, 24, 37], [22, 25, 36]], hx, hy), '#a9dcec', '#4b7f95');
      P(27, 20, '#ffffff'); P(31, 21, '#ffffff'); P(33, 20, '#ffffff'); R(26, 21, 10, 1, '#d6f1fa');
    }
    // sweat drops
    var wd = Math.floor(t / 420) % 3;
    function drop(x, y) {
      y += wd === 2 ? 1 : 0;
      P(x, y - 1, '#d9f3fb'); R(x - 1, y, 3, 2, '#8fd4f2'); P(x, y + 2, '#8fd4f2'); P(x - 1, y, '#ffffff');
    }
    var sw = SWEAT[stage];
    if (sw >= 1) drop(36, 25);
    if (sw >= 2) drop(21, 28);
    if (sw >= 3) drop(39, 30);
    if (sw >= 4) drop(18, 33);
  }

  function drawThermometer(b, stage, t, v, ox, oy, extraY) {
    var y = 36 + oy + (v.wiggle ? -1 : 0) + (extraY || 0);
    var x0 = 33 + ox;
    b.rect(x0, y - 1, 28, 1, '#4a2e22'); b.rect(x0, y + 2, 28, 1, '#4a2e22');
    b.rect(x0 - 1, y, 1, 2, '#4a2e22'); b.rect(x0 + 28, y, 1, 2, '#4a2e22');
    b.rect(x0, y, 28, 2, '#eaf6f8'); b.rect(x0 + 1, y + 1, 26, 1, '#cfe6ea');
    b.rect(x0 + 21, y, 6, 1, '#fde0dc');
    for (var k = 0; k <= 12; k += 2) b.px(x0 + 12 + k, y - 2, k >= 8 ? '#e23c2c' : '#5b7f90');
    var mc = MERC[stage], top = x0 + 12 + stage;
    b.rect(x0 + 1, y, Math.max(1, top - x0), 1, mc); b.px(top, y + 1, mc);
    b.rect(x0 + 1, y + 1, 11, 1, mc); b.px(top + 1, y, mc);
    b.px(x0 + 3, y, '#ffffff');
  }

  // ====================================================================
  //  WAITING ROOM (stages 4–7)
  // ====================================================================
  function chairSpans(x) {
    return {
      back: [[36, x + 1, x + 21], [37, x, x + 22], [38, x, x + 22], [39, x, x + 22], [40, x, x + 22], [41, x, x + 22], [42, x, x + 22], [43, x, x + 22], [44, x, x + 22], [45, x, x + 22], [46, x, x + 22], [47, x, x + 22], [48, x, x + 22], [49, x, x + 22]],
      seat: [[50, x - 1, x + 23], [51, x - 1, x + 23], [52, x - 1, x + 23], [53, x, x + 22]]
    };
  }
  function drawChair(b, x, lit) {
    var c = chairSpans(x);
    b.shape(c.back, '#4a86d8', '#243f73');
    b.rect(x + 3, 38, 16, 1, '#7aa8ee'); b.rect(x + 3, 41, 1, 7, '#3a70bf'); b.rect(x + 18, 41, 1, 7, '#3a70bf');
    b.shape(c.seat, '#5c96e6', '#243f73');
    b.rect(x + 1, 51, 20, 1, '#86b2f2');
    b.rect(x + 2, 54, 2, 7, '#5a6572'); b.rect(x + 19, 54, 2, 7, '#5a6572');
    b.rect(x + 1, 61, 4, 1, '#3a4450'); b.rect(x + 18, 61, 4, 1, '#3a4450');
  }

  function drawWaitingBg(b, stage, t) {
    var wall = mix('#f1ecc8', '#cfe6a8', (stage - 4) / 3 * 0.5);
    b.rect(0, 0, W, 46, wall);
    b.rect(0, 40, W, 8, mix(wall, '#7a9a6a', 0.35));        // dado
    b.rect(0, 40, W, 1, '#ffffff');
    // checker floor
    for (var y = 48; y < H; y += 6) for (var x = 0; x < W; x += 8) {
      var odd = (((y - 48) / 6 | 0) + (x / 8 | 0)) % 2;
      b.rect(x, y, 8, 6, odd ? '#d9d2bc' : '#c3bba3');
    }
    b.rect(0, 47, W, 1, '#8b8470');
    // wall clock
    b.shape(ellipse(14, 12, 7, 7), '#fffdf2', '#3b2a20');
    for (var h = 0; h < 12; h++) { var an = h * Math.PI / 6; b.px(14 + Math.sin(an) * 5, 12 - Math.cos(an) * 5, '#3b2a20'); }
    var hour = (stage - 4) * 0.9 + 2;
    var ha = hour * Math.PI / 6, ma = (t / 1000 / 8) * Math.PI * 2;   // minute hand sweeps: time is dragging
    plot(b, 14, 12, 14 + Math.sin(ha) * 3, 12 - Math.cos(ha) * 3, '#3b2a20');
    plot(b, 14, 12, 14 + Math.sin(ma) * 5, 12 - Math.cos(ma) * 5, '#c8442a');
    b.px(14, 12, '#3b2a20');
    // "now serving" LED number (the cat's ticket is 42; the board says 41)
    var led = []; for (var ly = 21; ly <= 33; ly++) led.push([ly, 3, 25]);
    b.shape(led, '#1a1210', '#5a5048');
    text(b, 5, 23, '41', '#ff3a2a', 2);
    b.px(21, 24, '#ff3a2a'); b.px(21, 26, '#ffb0a0');
    // PLEASE WAIT sign
    b.shape([[5, 58, 90], [6, 58, 90], [7, 58, 90], [8, 58, 90], [9, 58, 90], [10, 58, 90], [11, 58, 90], [12, 58, 90], [13, 58, 90], [14, 58, 90], [15, 58, 90], [16, 58, 90], [17, 58, 90], [18, 58, 90], [19, 58, 90]], '#fffdf2', '#2a5aa8');
    text(b, 64, 7, 'PLEASE', '#2a5aa8', 1);
    text(b, 68, 13, 'WAIT', '#2a5aa8', 1);
    b.rect(59, 5, 31, 1, '#e6483a');
    // plant
    b.rect(83, 52, 10, 9, '#b86a3a'); b.rect(83, 52, 10, 2, '#d8864e');
    b.shape(ellipse(88, 44, 5, 5), '#3fa65a', '#1f5f35'); b.shape(ellipse(84, 48, 3, 3), '#4fc66a', null); b.shape(ellipse(92, 47, 3, 3), '#3a9a52', null);
    b.rect(87, 47, 2, 6, '#2a7a42');
    // chairs
    drawChair(b, 3); drawChair(b, 57);
    drawChair(b, 30);
    // magazine on the left chair seat
    b.rect(6, 48, 8, 2, '#f06a6a');
  }

  function drawWaitingCat(b, stage, t, v) {
    var sway = anim2(t, stage);
    var hx = 11 + sway.dx, hy = [0, 0, 0, 0, -6, -5, -3, -1][stage] + (v.breath ? 1 : 0);
    var tint = TINT[stage];
    var fur = mix(FUR, GREEN, tint), furD = mix(FUR_D, '#2f8f4a', tint), cream = mix(CREAM, '#d6f2c8', tint);
    var cx = 41;
    // tail peeking out on the left
    b.shape(line(31, 50, 26, 52, 3).concat(line(26, 52, 25, 47, 3)), fur, OUT);
    // dangling legs + paws
    b.shape([[52, 34, 39], [53, 34, 39], [54, 34, 39], [55, 34, 39], [56, 34, 39], [57, 34, 39]], fur, OUT);
    b.shape([[52, 43, 48], [53, 43, 48], [54, 43, 48], [55, 43, 48], [56, 43, 48], [57, 43, 48]], fur, OUT);
    b.shape([[58, 33, 40], [59, 33, 40]], cream, OUT); b.shape([[58, 42, 49], [59, 42, 49]], cream, OUT);
    // torso (slumps lower in later stages)
    var slump = stage - 4;
    b.shape(ellipse(cx, 44 + (slump > 1 ? 1 : 0), 11, 9 - (slump > 2 ? 1 : 0)), fur, OUT);
    b.shape(ellipse(cx, 47, 6, 5), cream, null);
    for (var s = 0; s < 3; s++) b.rect(cx - 6 + s * 5, 36 + (slump > 1 ? 1 : 0), 2, 3, furD);
    // paws: holding a number ticket (4), then clutching the tummy (5–7)
    if (stage === 4) {
      b.shape([[47, 33, 38], [48, 32, 38], [49, 33, 37]], cream, OUT);
      b.shape([[46, 47, 52], [47, 46, 53], [48, 47, 52]], cream, OUT);
      b.rect(51, 41, 8, 7, '#fffdf2'); b.rect(51, 41, 8, 1, '#e6483a'); text(b, 52, 43, '42', '#2a5aa8', 1);
      b.rect(51, 41, 1, 7, '#cfc8b0');
    } else {
      var ty = 45 + (stage >= 7 ? 1 : 0) + (v.breath ? 1 : 0) * 0;
      b.shape([[ty, 34, 40], [ty + 1, 33, 41], [ty + 2, 34, 40]], cream, OUT);
      b.shape([[ty, 42, 48], [ty + 1, 41, 49], [ty + 2, 42, 48]], cream, OUT);
      // little queasy swirl lines on the tummy
      b.px(cx - 1, ty - 3, '#2f8f4a'); b.px(cx, ty - 4, '#2f8f4a'); b.px(cx + 1, ty - 3, '#2f8f4a'); b.px(cx + 2, ty - 4, '#2f8f4a');
    }
    drawFrontHead(b, stage, t, v, { hx: hx, hy: hy, mouth: 'wavy', sneeze: v.sneeze });
    if (stage >= 6) drawThermometer(b, stage, t, v, hx, hy, 0);
    // green queasy squiggles floating above the head
    for (var i = 0; i < 3; i++) {
      var qx = 30 + hx - 9 + i * 9, qy = hy + 12 - (Math.floor(t / 230 + i * 2) % 3);
      var gc = '#3fbf5a';
      b.px(qx, qy, gc); b.px(qx + 1, qy - 1, gc); b.px(qx + 2, qy, gc); b.px(qx + 3, qy - 1, gc);
    }
    return { hx: hx, hy: hy };
  }
  function anim2(t, stage) {
    return { dx: stage >= 5 ? (Math.floor(t / 640) % 2 ? 1 : 0) : 0 };
  }

  // ====================================================================
  //  HOSPITAL (stages 8–12)
  // ====================================================================
  function drawHospitalRoom(b, stage, t) {
    var WALL = '#cfeee4', WALL_D = '#b2dccf', FLOOR = '#e8d9b8', FLOOR_D = '#d6c49c';
    b.rect(0, 0, W, 54, WALL);
    b.rect(0, 40, W, 14, WALL_D);
    b.rect(0, 40, W, 1, '#ffffff');
    b.rect(0, 54, W, 18, FLOOR);
    for (var fx = 0; fx < W; fx += 16) b.rect(fx + ((fx / 16) % 2 ? 6 : 0), 54, 1, 18, FLOOR_D);
    b.rect(0, 54, W, 1, FLOOR_D);
    // window: cloudy → rain → dusk
    var sky = stage < 9 ? '#b4cddb' : (stage < 11 ? '#8fa3b2' : '#6a7d92');
    b.rect(6, 5, 24, 20, '#fff6e3'); b.rect(8, 7, 20, 16, sky);
    b.spans([[12, 11, 16], [13, 10, 18], [14, 10, 19], [15, 12, 18]], stage < 11 ? '#d3dce1' : '#8a99a8');
    b.spans([[16, 17, 24], [17, 16, 25], [18, 18, 24]], stage < 11 ? '#d3dce1' : '#8a99a8');
    if (stage >= 9) {
      var rp = Math.floor(t / 130) % 4;
      for (var r = 0; r < 5; r++) b.rect(11 + r * 4 + (r % 2), 15 + ((rp + r * 2) % 6), 1, 3, '#6da3c4');
    }
    b.rect(17, 7, 1, 16, '#fff6e3'); b.rect(8, 14, 20, 1, '#fff6e3');
    b.rect(5, 25, 26, 2, '#e3d6b8'); b.rect(5, 27, 26, 1, '#bfae88');
    // nightstand, cup, tissue box (+ pile later), card
    b.rect(68, 38, 26, 3, '#c89a62'); b.rect(68, 41, 26, 1, '#8a6238');
    b.rect(70, 42, 22, 12, '#b88650'); b.rect(70, 42, 22, 1, '#d3a874');
    b.rect(76, 46, 10, 5, '#a2723f'); b.rect(80, 48, 2, 1, GOLD);
    b.rect(70, 54, 2, 2, '#8a6238'); b.rect(90, 54, 2, 2, '#8a6238');
    b.rect(86, 32, 5, 6, '#e8f5f8'); b.rect(86, 34, 5, 3, '#a9dcec'); b.rect(86, 32, 5, 1, '#ffffff');
    b.shape([[33, 71, 82], [34, 71, 82], [35, 71, 82], [36, 71, 82], [37, 71, 82]], '#bfe6f5', '#5b7f90');
    b.rect(73, 34, 7, 1, '#ffffff'); b.rect(75, 31, 3, 3, '#ffffff'); b.rect(76, 30, 1, 1, '#ffffff');
    if (stage >= 10) { b.shape(ellipse(66, 52, 3, 2), '#ffffff', '#9bb6c0'); b.shape(ellipse(70, 56, 3, 2), '#ffffff', '#9bb6c0'); b.shape(ellipse(63, 56, 2, 1), '#ffffff', '#9bb6c0'); }
    if (stage >= 9) {
      b.rect(83, 25, 7, 8, '#fff6e3'); b.rect(83, 25, 7, 1, '#d8cbb0'); b.rect(83, 32, 7, 1, '#d8cbb0');
      b.rect(86, 28, 1, 1, '#ee5a6a'); b.rect(85, 27, 1, 1, '#ee5a6a'); b.rect(87, 27, 1, 1, '#ee5a6a'); b.rect(86, 29, 1, 1, '#ee5a6a');
    }
  }

  function drawMonitor(b, stage, t) {
    var bpm = BPM[stage], cycle = 60000 / bpm, ph = (t % cycle) / cycle;
    b.rect(68, 4, 26, 22, '#143230'); b.rect(69, 5, 24, 20, '#1d4a45'); b.rect(71, 7, 20, 12, '#07181a');
    for (var gx = 0; gx < 20; gx += 5) b.rect(71 + gx, 7, 1, 12, '#0e2b2c');
    b.rect(71, 13, 20, 1, '#0e2b2c');
    var col = stage < 9 ? '#d8ff6d' : '#ffb06d';
    var bx = Math.floor(ph * 26) - 3;
    for (var x = 0; x < 20; x++) {
      var dx = x - bx, y = 13;
      if (dx === -2) y = 12; else if (dx === -1) y = 14; else if (dx === 0) y = 8; else if (dx === 1) y = 17; else if (dx === 2) y = 12;
      b.px(71 + x, y, (dx >= -2 && dx <= 2) ? '#ffffff' : (dx < -2 && dx > -9 ? col : '#3fae8a'));
      if (dx === 0) { b.px(71 + x, 9, col); b.px(71 + x, 10, col); b.px(71 + x, 11, col); b.px(71 + x, 12, col); }
      if (dx === 1) { b.px(71 + x, 14, col); b.px(71 + x, 15, col); b.px(71 + x, 16, col); }
    }
    var beat = ph < 0.14, hc = beat ? '#ff6f8f' : '#6b2b3b';
    b.px(72, 21, hc); b.px(74, 21, hc); b.rect(72, 22, 3, 1, hc); b.px(73, 23, hc);
    var lit = stage < 9 ? 1 : (stage < 11 ? 2 : 3), lc = ['#4fd39a', '#f2c142', '#e23c2c'];
    for (var i = 0; i < 3; i++) b.rect(80 + i * 4, 21, 3, 2, i < lit ? lc[i] : '#12302d');
  }

  function drawBedBack(b) {
    b.rect(5, 28, 5, 34, METAL); b.rect(5, 28, 1, 34, METAL_L); b.rect(9, 28, 1, 34, METAL_D);
    b.shape([[25, 6, 8], [26, 5, 9], [27, 5, 9]], METAL_L, METAL_D);
    b.shape([[35, 13, 46], [36, 11, 48], [37, 10, 49], [38, 10, 50], [39, 10, 50], [40, 10, 50],
      [41, 10, 50], [42, 10, 50], [43, 10, 50], [44, 11, 49], [45, 12, 48], [46, 14, 46]], '#fff8ea', '#cdbf9f');
    b.rect(14, 38, 3, 1, '#ece0c4'); b.rect(44, 40, 3, 1, '#ece0c4');
  }

  function drawBedFront(b, stage, breath) {
    var top = [0, 0, 0, 0, 0, 0, 0, 0, 47, 46, 45, 44, 44][stage];
    var by = stage >= 10 ? 0 : breath;
    b.rect(10, 52, 52, 5, '#f4f0e6'); b.rect(10, 56, 52, 1, '#d9d2c0');
    b.rect(10, 57, 54, 2, METAL); b.rect(10, 57, 54, 1, METAL_L);
    b.rect(60, 44, 5, 18, METAL); b.rect(60, 44, 1, 18, METAL_L); b.rect(64, 44, 1, 18, METAL_D);
    b.shape([[41, 61, 63], [42, 60, 64], [43, 60, 64]], METAL_L, METAL_D);
    b.rect(6, 59, 3, 3, '#4a5a58'); b.rect(61, 59, 3, 3, '#4a5a58');
    var ty = top - by, sp = [];
    for (var y = ty; y <= 55; y++) { var inset = y < ty + 2 ? (ty + 2 - y) * 2 : 0; sp.push([y, 12 + inset, 60 - inset]); }
    b.shape(sp, TEAL, TEAL_D);
    b.rect(14, ty, 44, 3, '#fff6e3'); b.rect(14, ty + 3, 44, 1, COPPER);
    for (var py = ty + 6; py < 55; py += 4) for (var px = 16 + ((py - ty) % 8 === 2 ? 0 : 4); px < 58; px += 8) b.px(px, py, TEAL_L);
    b.rect(12, 55, 49, 1, TEAL_D);
  }

  function drawBedCat(b, stage, t, v) {
    var hy = (v.breath ? 1 : 0) + (stage >= 12 ? 2 : (stage >= 11 ? 1 : 0)) - (v.sneeze ? 1 : 0);
    var hx = v.shiver;
    var tint = TINT[stage];
    var fur = mix(FUR, GREEN, tint), furD = mix(FUR_D, '#2f8f4a', tint), cream = mix(CREAM, '#d6f2c8', tint);
    b.shape(shift([[42, 22, 38], [43, 20, 40], [44, 19, 41], [45, 19, 41], [46, 19, 41], [47, 19, 41]], hx, hy), fur, OUT);
    b.shape(shift([[43, 26, 34], [44, 25, 35], [45, 25, 35], [46, 25, 35]], hx, hy), cream, null);
    drawFrontHead(b, stage, t, v, { hx: hx, hy: hy, mouth: 'frown', sneeze: v.sneeze });
    if (stage < 10) {
      var py = 46 - (v.breath ? 1 : 0);
      b.shape([[py, 19, 25], [py + 1, 18, 26], [py + 2, 19, 25]], cream, OUT);
      b.shape([[py, 35, 41], [py + 1, 34, 42], [py + 2, 35, 41]], cream, OUT);
      b.px(21, py + 1, furD); b.px(23, py + 1, furD); b.px(37, py + 1, furD); b.px(39, py + 1, furD);
    }
    return { hx: hx, hy: hy };
  }

  function drawZ(b, x, y, n, c) {
    b.rect(x, y, n, 1, c);
    for (var i = 1; i < n - 1; i++) b.px(x + n - 1 - i, y + i, c);
    b.rect(x, y + n - 1, n, 1, c);
  }

  function drawHeart(b, hx, hy, hp) {
    var hc = '#ff6f8f', ho = '#9a2f4a';
    b.px(hx - 1, hy - 1, ho); b.px(hx + 1, hy - 1, ho);
    b.px(hx - 2, hy, ho); b.px(hx + 2, hy, ho); b.px(hx - 2, hy + 1, ho); b.px(hx + 2, hy + 1, ho);
    b.px(hx - 1, hy + 2, ho); b.px(hx + 1, hy + 2, ho); b.px(hx, hy + 3, ho); b.px(hx, hy, ho);
    b.rect(hx - 1, hy, 1, 2, hc); b.rect(hx + 1, hy, 1, 2, hc); b.px(hx, hy + 1, hc); b.px(hx, hy + 2, hc);
    b.px(hx - 1, hy, '#ffd0dc');
    if (hp < 0.8) { b.px(hx + 5, hy + 2, GOLD); b.px(hx - 6, hy - 2, GOLD); }
  }

  // ====================================================================
  //  GRAVE (stage 13): stormy skull-and-crossbones headstone
  // ====================================================================
  var SKULL = [
    '...OOOOOOO...',
    '..OWWWWWWWO..',
    '.OWWWWWWWWWO.',
    '.OWWWWWWWWWO.',
    '.OWEEEWEEEWO.',
    '.OWEEEWEEEWO.',
    '.OWEEEWEEEWO.',
    '..OWWWNWWWO..',
    '..OWWWNWWWO..',
    '...OWWWWWO...',
    '...OWOWOWO...',
    '...OOOOOOO...'
  ];
  function drawGrave(b, t) {
    var bands = ['#1b1a2e', '#24233c', '#2e2d4a', '#3a3a58', '#474765', '#55556f'];
    for (var i = 0; i < bands.length; i++) b.rect(0, i * 9, W, 9, bands[i]);
    // moon peeking through
    b.shape(ellipse(80, 12, 5, 5), '#d8d6c0', null);
    // storm clouds drifting
    var drift = t / 500;
    for (var c = 0; c < 4; c++) {
      var cx = Math.round(wrap(c * 34 - drift, 140) - 22), cy = 5 + (c % 2) * 6;
      b.spans([[cy, cx + 5, cx + 25], [cy + 1, cx + 2, cx + 29], [cy + 2, cx, cx + 31], [cy + 3, cx + 1, cx + 30], [cy + 4, cx + 6, cx + 24]], c % 2 ? '#2a2a40' : '#34344c');
    }
    // one slow lightning bolt (never a full-screen flash)
    var lt = t % 7000;
    if (lt > 6400 && lt < 6700) {
      var bolt = [[70, 14], [68, 19], [71, 20], [66, 28], [69, 29], [63, 38]];
      for (var k = 0; k < bolt.length - 1; k++) plot(b, bolt[k][0], bolt[k][1], bolt[k + 1][0], bolt[k + 1][1], '#fff6a8');
      for (var k2 = 0; k2 < bolt.length - 1; k2++) plot(b, bolt[k2][0] + 1, bolt[k2][1], bolt[k2 + 1][0] + 1, bolt[k2 + 1][1], '#ffe35a');
    }
    // hill + dark grass
    b.rect(0, 50, W, 22, '#2b4a43');
    b.spans([[48, 16, 80], [49, 6, 92]], '#2b4a43');
    b.rect(0, 52, W, 2, '#3a5f55');
    for (var gx = 2; gx < W; gx += 5) { b.px(gx, 51 + (gx % 3 === 0 ? 1 : 0), '#4b7a6c'); b.px(gx + 1, 52, '#4b7a6c'); }
    b.rect(0, 60, W, 12, '#22403a');
    // bare tree
    b.rect(10, 38, 3, 16, '#1a1420'); plot(b, 11, 40, 5, 33, '#1a1420'); plot(b, 11, 38, 17, 31, '#1a1420'); plot(b, 11, 44, 4, 41, '#1a1420'); plot(b, 17, 31, 20, 30, '#1a1420'); plot(b, 5, 33, 3, 30, '#1a1420');
    // headstone: gray, rounded top
    var stone = [];
    for (var y = 20; y <= 53; y++) {
      var inset = y < 24 ? [6, 4, 2, 1][y - 20] : 0;
      stone.push([y, 33 + inset, 63 - inset]);
    }
    b.shape(stone, '#8b97a3', '#232c38');
    b.rect(36, 24, 3, 28, '#a9b4be'); b.rect(60, 25, 3, 27, '#6f7b88');
    b.rect(30, 53, 36, 4, '#6f7b88'); b.rect(30, 53, 36, 1, '#232c38');
    b.rect(34, 40, 28, 1, '#7a8693');                      // engraved line
    // skull with little cat ears (cute, not gory)
    var sx = 41, sy = 29;
    b.shape(triangle(sx + 1, sy - 5, sx, sx + 3, sy), '#f4f1e6', '#232c38');
    b.shape(triangle(sx + 11, sy - 5, sx + 9, sx + 12, sy), '#f4f1e6', '#232c38');
    for (var r = 0; r < SKULL.length; r++) for (var q = 0; q < 13; q++) {
      var ch = SKULL[r].charAt(q);
      if (ch === 'O') b.px(sx + q, sy + r, '#232c38');
      else if (ch === 'W') b.px(sx + q, sy + r, '#f4f1e6');
      else if (ch === 'E') b.px(sx + q, sy + r, '#151a22');
      else if (ch === 'N') b.px(sx + q, sy + r, '#8a8f98');
    }
    b.px(sx + 4, sy + 5, '#ffffff');
    // crossbones
    var bone = function (x0, y0, x1, y1) {
      b.shape(line(x0, y0, x1, y1, 2), '#f4f1e6', '#232c38');
      b.shape(ellipse(x0, y0, 1, 1), '#f4f1e6', '#232c38'); b.shape(ellipse(x1, y1, 1, 1), '#f4f1e6', '#232c38');
    };
    bone(38, 44, 58, 52); bone(58, 44, 38, 52);
    b.rect(46, 47, 4, 2, '#8b97a3');
    // rain + puddle
    var rt = Math.floor(t / 70);
    for (var rr = 0; rr < 26; rr++) {
      var rx = wrap(rr * 13 + rt * 2, W), ry = wrap(rr * 29 + rt * 5, H - 10);
      b.px(rx, ry, '#8fb0d0'); b.px(rx - 1, ry + 1, '#8fb0d0');
    }
    b.shape(ellipse(20, 63, 8, 2), '#34506a', null); b.shape(ellipse(76, 66, 7, 2), '#34506a', null);
    // wilted flower (still gentle)
    b.px(26, 55, '#4b7a6c'); b.px(26, 54, '#4b7a6c'); b.px(25, 53, '#b06a8a'); b.px(27, 53, '#b06a8a'); b.px(26, 53, '#d8b04a');
  }

  // ====================================================================
  //  public
  // ====================================================================
  function variantAt(stage, t, opts) {
    var heart = opts && opts.heart != null ? opts.heart : null;
    var anim = !(opts && opts.still);
    if (!anim) return { breath: 0, blink: 0, wiggle: 0, shiver: 0, sneeze: 0, sneezeP: 0, heart: heart };
    var breathPeriod = stage >= 8 ? 1500 : 2600;
    var breath = (t % breathPeriod) > breathPeriod / 2 ? 1 : 0;
    var blink = ((t + 400) % 3800) < 140 ? 1 : 0;
    var wigglePeriod = stage >= 9 ? 260 : 800;
    var wiggle = (Math.floor(t / wigglePeriod) % 2) === 1 ? 1 : 0;
    var shiver = (stage >= 9 && stage <= 11) ? ((Math.floor(t / 150) % 2) === 0 ? 0 : (stage >= 11 ? -1 : 1)) : 0;
    var sc = (t + 2500) % 6500;
    var sneeze = (stage >= 5 && stage <= 9 && sc < 520) ? 1 : 0;
    return { breath: breath, blink: blink, wiggle: wiggle, shiver: shiver, sneeze: sneeze, sneezeP: sneeze ? sc / 520 : 0, heart: heart };
  }

  function drawSneeze(b, v, hx, hy) {
    var ox = -Math.round(v.sneezeP * 4);
    b.shape(shift([[28, 5 + ox, 10 + ox], [29, 3 + ox, 12 + ox], [30, 3 + ox, 12 + ox], [31, 4 + ox, 11 + ox]], hx, hy), '#ffffff', '#9bb6c0');
  }

  function render(stage, t, opts) {
    stage = clamp(Math.round(stage || 0), 0, GRAVE);
    t = t || 0;
    var still = !!(opts && opts.still);
    var tt = still ? 0 : t;
    var b = new Buf();
    var v = variantAt(stage, t, opts);
    var hp = v.heart, anchor = [47, 20];
    if (stage === GRAVE) {
      drawGrave(b, tt);
      return b.d;
    }
    if (stage <= 3) {
      drawOutsideBg(b, stage, tt);
      drawSideCat(b, stage, tt, !still);
      anchor = [62, 8 + (stage >= 3 ? 8 : 0)];
    } else if (stage <= 7) {
      drawWaitingBg(b, stage, tt);
      b.tint('#78c070', (stage - 3) * 0.045);
      var pos = drawWaitingCat(b, stage, tt, v);
      if (v.sneeze) drawSneeze(b, v, pos.hx, pos.hy);
      anchor = [pos.hx + 36, pos.hy + 14];
    } else {
      drawHospitalRoom(b, stage, tt);
      drawMonitor(b, stage, tt);
      drawBedBack(b);
      b.tint('#14223a', [0, 0.02, 0.07, 0.13, 0.19][stage - 8]);
      var pb = drawBedCat(b, stage, tt, v);
      drawBedFront(b, stage, v.breath);
      var extra = (stage >= 12 ? 2 : (stage >= 11 ? 1 : 0)) + (v.breath ? 1 : 0) - (v.sneeze ? 1 : 0);
      drawThermometer(b, stage, tt, v, pb.hx, 0, extra - (v.breath ? 1 : 0) * 0);
      if (v.sneeze) drawSneeze(b, v, pb.hx, pb.hy);
      if (stage >= 11) {
        var zp = Math.floor(tt / 700) % 3;
        drawZ(b, 47, 24 - zp, 3, '#7a9aa6');
        drawZ(b, 52, 17 - zp, stage >= 12 ? 5 : 4, '#5f8392');
      }
    }
    if (hp != null && hp >= 0 && hp < 1) {
      drawHeart(b, anchor[0] + Math.round(Math.sin(hp * 6) * 2), Math.round(anchor[1] + 14 - hp * 16), hp);
    }
    return b.d;
  }

  function draw(ctx, stage, t, opts) {
    var data = render(stage, t, opts);
    var img;
    if (typeof ImageData !== 'undefined') img = new ImageData(data, W, H);
    else { img = ctx.createImageData(W, H); img.data.set(data); }
    ctx.putImageData(img, 0, 0);
  }

  return { W: W, H: H, GRAVE: GRAVE, render: render, draw: draw, MERC: MERC, BPM: BPM, TINT: TINT, PHASE_OF: PHASE_OF };
});

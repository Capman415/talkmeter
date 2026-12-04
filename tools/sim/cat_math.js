#!/usr/bin/env node
/* Cat model alone: how far does the cat get for a given pattern of "counted chatter" seconds?
   node tools/sim/cat_math.js [path-to-catcare.js]   (pass /tmp/tm041/js/catcare.js to compare with v0.4.1) */
'use strict';
var path = require('path');
var CC = require(process.argv[2] || path.join(__dirname, '../../js/catcare.js')).CatCare;
function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function run(pattern, tag, minutes) {
  var c = new CC(), out = {};
  var r = rng(5), on = false, until = 0;
  for (var t = 0; t < minutes * 600; t++) {   // 100 ms ticks
    var sec = t / 10, cur;
    if (pattern.type === 'cycle') cur = (sec % (pattern.on + pattern.off)) < pattern.on;
    else if (pattern.type === 'flicker') { if (sec >= until) { on = r() < pattern.p; until = sec + pattern.seg; } cur = on; }
    else cur = true;
    c.tick(100, cur, tag);
    if (t % 600 === 599) out[(t + 1) / 600] = c.grave ? 13 : c.stage;
  }
  return out;
}
var pats = [
  ['continuous chatter', { type: 'cont' }],
  ['75% counted (random 2 s bits)', { type: 'flicker', p: 0.75, seg: 2 }],
  ['50% counted (random 2 s bits)', { type: 'flicker', p: 0.5, seg: 2 }],
  ['30 s chatter / 10 s calm', { type: 'cycle', on: 30, off: 10 }],
  ['20 s chatter / 20 s calm', { type: 'cycle', on: 20, off: 20 }],
  ['60 s chatter / 60 s calm', { type: 'cycle', on: 60, off: 60 }],
  ['10 s chatter / 30 s calm', { type: 'cycle', on: 10, off: 30 }]
];
console.log('stage after N minutes (weight "a few"), model:', process.argv[2] || 'js/catcare.js');
console.log('pattern'.padEnd(34) + ' 1m  2m  3m  5m  10m  15m');
pats.forEach(function (p) {
  var o = run(p[1], 'a-few', 15);
  console.log(p[0].padEnd(34) + [1, 2, 3, 5, 10, 15].map(function (m) { return String(o[m]).padStart(3); }).join('  '));
});

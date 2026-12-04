/* Talk Meter service worker — caches the app so it keeps working offline after the first load. */
var CACHE = 'talkmeter-v0.4.2';
var ASSETS = [
  './',
  './index.html',
  './version.json',
  './css/style.css',
  './js/audio.js',
  './js/speechnet.js',
  './js/catcare.js',
  './js/detector.js',
  './js/store.js',
  './js/pixelcat.js',
  './js/characters.js',
  './js/app.js',
  './assets/favicon.svg',
  './assets/speechnet.json',
  './assets/crowdnet.json',
  './assets/fonts/LilitaOne-Regular.ttf',
  './assets/fonts/RammettoOne-Regular.ttf'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

// v0.4.2: network-first (3 s), cache as the offline fallback. v0.4.1 was cache-first, so a classroom browser that
// had an older build kept running it on the first load after an update. Now a connected browser always gets the
// newest files and still works offline from the cache.
self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        caches.match(req, { ignoreSearch: true }).then(function (hit) { if (hit && !done) { done = true; resolve(hit); } });
      }, 3000);
      fetch(req).then(function (res) {
        clearTimeout(timer);
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        if (!done) { done = true; resolve(res); }
      }).catch(function () {
        clearTimeout(timer);
        caches.match(req, { ignoreSearch: true }).then(function (hit) {
          if (hit) { if (!done) { done = true; resolve(hit); } }
          else if (req.mode === 'navigate') caches.match('./index.html').then(function (h) { if (!done) { done = true; h ? resolve(h) : reject(new Error('offline')); } });
          else if (!done) { done = true; reject(new Error('offline')); }
        });
      });
    })
  );
});

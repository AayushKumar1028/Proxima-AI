/* Proxima service worker: fresh network first, cached shell when offline. */
var CACHE = 'proxima-v3';
var SHELL = ['/', '/manifest.json', '/icon-192.png', '/icon-512.png'];
var RUNTIME_HOSTS = ['cdn.jsdelivr.net', 'unpkg.com'];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(SHELL);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== CACHE;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function networkFirst(request) {
  return fetch(request).then(function (response) {
    if (response && response.status === 200) {
      var copy = response.clone();
      caches.open(CACHE).then(function (cache) {
        cache.put(request, copy);
      });
    }
    return response;
  }).catch(function () {
    return caches.match(request).then(function (hit) {
      if (hit) return hit;
      if (request.mode === 'navigate') return caches.match('/');
      return undefined;
    });
  });
}

function cacheFirst(request) {
  return caches.match(request).then(function (hit) {
    if (hit) return hit;
    return fetch(request).then(function (response) {
      if (response && response.ok) {
        var copy = response.clone();
        caches.open(CACHE).then(function (cache) {
          cache.put(request, copy);
        });
      }
      return response;
    });
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.indexOf('/api/') === 0) return;
    event.respondWith(networkFirst(request));
    return;
  }
  if (RUNTIME_HOSTS.indexOf(url.hostname) !== -1 && url.pathname.indexOf('/three@') !== -1) {
    event.respondWith(cacheFirst(request));
  }
});

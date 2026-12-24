/* Proxima service worker: fresh network first, cached shell when offline. */
var CACHE = 'proxima-v9';
var SHELL = [
  '/',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/vendor/three.module.min.js',
  '/vendor/OrbitControls.js',
  '/vendor/STLLoader.js',
  '/vendor/pptxgen/pptxgen.bundle.js',
  '/js/local-pptx.js',
  '/js/pptx-studio.js',
  '/js/site-template-defs.js',
  '/js/site-templates.js',
  '/js/site-studio.js',
  '/js/stem-renderer.js',
  '/js/prompt-library.js',
  '/js/mission-mode.js',
  '/js/mission-review.js',
  '/js/voice-wake.js',
  '/js/context-buffer.js',
  '/vendor/katex/katex.min.css',
  '/vendor/katex/katex.min.js',
  '/vendor/katex/fonts/KaTeX_AMS-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2',
  '/vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2',
  '/vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Main-Bold.woff2',
  '/vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2',
  '/vendor/katex/fonts/KaTeX_Main-Italic.woff2',
  '/vendor/katex/fonts/KaTeX_Main-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2',
  '/vendor/katex/fonts/KaTeX_Math-Italic.woff2',
  '/vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2',
  '/vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2',
  '/vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Script-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Size1-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Size2-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Size3-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Size4-Regular.woff2',
  '/vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2',
  '/vendor/mermaid/mermaid.min.js',
  '/vendor/chartjs/chart.umd.min.js',
  '/js/local-stl.js',
  '/js/stl-inspector.js',
  '/js/openscad-worker.js',
  '/vendor/openscad/openscad.mjs',
  '/vendor/openscad/openscad-factory.mjs',
  '/vendor/openscad/core.mjs',
  '/vendor/openscad/openscad-core.wasm'
];
var RUNTIME_HOSTS = ['cdn.jsdelivr.net', 'unpkg.com'];
var OFFLINE_HTML = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Proxima is offline</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e0e0e;color:#f4f4f0;font-family:system-ui,sans-serif;text-align:center;padding:24px}main{max-width:34rem}h1{font-size:1.5rem;letter-spacing:-.02em;margin:0 0 10px}p{margin:0;color:#9a9a94;line-height:1.6}code{color:#D97757}</style></head><body><main><h1>Proxima is offline</h1><p>This page is not cached yet. Reconnect to your home Wi-Fi and start the Proxima backend at <code>http://&lt;LAN-IP&gt;:8000</code>, then reload.</p></main></body></html>';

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

function offlineResponse(isNavigate) {
  if (!isNavigate) {
    return new Response('Proxima is offline.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }
  return new Response(OFFLINE_HTML, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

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
      if (request.mode === 'navigate') {
        return caches.match('/').then(function (shell) {
          return shell || offlineResponse(true);
        });
      }
      return offlineResponse(false);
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

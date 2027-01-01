// Lightweight network-first Service Worker for ICSE Class 10 Resources & Student Hub.
// Never intercepts Firestore/Auth/cross-origin requests, /sw.js, firebase-config.js, or /pdfs/.
const CACHE = 'icse-hub-shell-v1';
const SHELL = [
  '/',
  '/acc/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/assets/icons/icon-192.png',
  '/assets/icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL).catch(() => {})));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const shouldCache = (pathname) => (
  pathname === '/'
  || pathname === '/acc/'
  || pathname === '/manifest.webmanifest'
  || pathname === '/favicon.svg'
  || pathname.startsWith('/assets/icons/')
  || pathname.startsWith('/assets/css/')
  || pathname.startsWith('/assets/js/')
  || pathname.startsWith('/assets/vendor/')
  || pathname === '/data/resources.json'
  || pathname === '/data/exams.json'
);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname === '/sw.js'
    || url.pathname.includes('firebase-config.js')
    || url.pathname === '/data/banner.json'
    || url.pathname.startsWith('/pdfs/')
  ) return;

  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && shouldCache(url.pathname)) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('/') : undefined)))
  );
});

// Registers the lightweight Service Worker for PWA installability & offline shell.
(() => {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  const host = location.hostname;
  if (location.protocol !== 'https:' && host !== 'localhost' && host !== '127.0.0.1') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }, { once: true });
})();

// Public announcement banner driven by /data/banner.json (edited in https://admin.shekharjha.tech/?board=icse&tab=config).
(() => {
  'use strict';
  const KEY_PREFIX = 'icse:banner:dismissed:';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^\//.test(s) && !/^\/\//.test(s)) return s;
    try { const p = new URL(s); return (p.protocol === 'https:' || p.protocol === 'http:') ? p.href : ''; } catch { return ''; }
  };
  const inWindow = (b) => {
    const today = new Date().toLocaleDateString('en-CA');
    if (b.startDate && today < String(b.startDate)) return false;
    if (b.endDate && today > String(b.endDate)) return false;
    return true;
  };
  fetch('/data/banner.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((b) => {
      if (!b || !b.enabled || !String(b.message || '').trim() || !inWindow(b)) return;
      const id = String(b.id || 'default');
      try { if (b.dismissible !== false && localStorage.getItem(KEY_PREFIX + id) === '1') return; } catch { /* ignore */ }
      const tone = ['info', 'success', 'warn', 'urgent'].includes(b.tone) ? b.tone : 'info';
      const href = safeUrl(b.linkUrl);
      const wrap = document.createElement('div');
      wrap.className = 'wrap site-banner-wrap';
      wrap.innerHTML = `<div class="site-banner sb-${tone}" role="note">
        <span class="sb-msg">${esc(b.message)}</span>
        ${href && b.linkText ? `<a class="sb-link" href="${esc(href)}"${/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : ''}>${esc(b.linkText)}</a>` : ''}
        ${b.dismissible !== false ? '<button class="sb-close" type="button" aria-label="Dismiss announcement">&times;</button>' : ''}
      </div>`;
      const nav = document.querySelector('header.nav');
      if (nav && nav.parentNode) nav.parentNode.insertBefore(wrap, nav.nextSibling);
      else document.body.prepend(wrap);
      const btn = wrap.querySelector('.sb-close');
      if (btn) btn.addEventListener('click', () => {
        wrap.remove();
        try { localStorage.setItem(KEY_PREFIX + id, '1'); } catch { /* ignore */ }
      });
    })
    .catch(() => { /* no banner */ });
})();

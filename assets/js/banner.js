// Public announcement banner driven by /data/banner.json (edited in https://admin.shekharjha.tech/?board=icse&tab=config).
(() => {
  'use strict';
  if (document.querySelector('.site-banner-wrap')) return;

  const KEY_PREFIX = 'icse:banner:dismissed:';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^\//.test(s) && !/^\/\//.test(s)) return s;
    try { const p = new URL(s); return (p.protocol === 'https:' || p.protocol === 'http:') ? p.href : ''; } catch { return ''; }
  };
  const normDate = (v) => {
    const s = String(v || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };
  const todayIST = () => {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    } catch {
      return new Date().toLocaleDateString('en-CA');
    }
  };
  const inWindow = (b) => {
    const start = normDate(b.startDate);
    const end = normDate(b.endDate);
    if (start && end && start > end) return false;
    const today = todayIST();
    if (start && today < start) return false;
    if (end && today > end) return false;
    return true;
  };
  const hashStr = (str) => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  };
  const dismissKey = (b) => {
    const id = String(b.id || 'default').trim() || 'default';
    const fp = [id, String(b.message || '').trim(), String(b.linkText || '').trim(), String(b.linkUrl || '').trim(), String(b.tone || 'info')].join('|');
    return KEY_PREFIX + id + ':' + hashStr(fp);
  };

  fetch('/data/banner.json?v=' + Math.floor(Date.now() / 60000), { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((b) => {
      if (!b || !b.enabled || !String(b.message || '').trim() || !inWindow(b)) return;
      const key = dismissKey(b);
      try { if (b.dismissible !== false && localStorage.getItem(key) === '1') return; } catch { /* ignore */ }
      const tone = ['info', 'success', 'warn', 'urgent'].includes(b.tone) ? b.tone : 'info';
      const href = safeUrl(b.linkUrl);
      const linkLabel = String(b.linkText || '').trim() || 'Open link';
      const wrap = document.createElement('div');
      wrap.className = 'wrap site-banner-wrap';
      wrap.innerHTML = `<div class="site-banner sb-${tone}" role="note">
        <span class="sb-msg">${esc(String(b.message).trim())}</span>
        ${href ? `<a class="sb-link" href="${esc(href)}"${/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : ''}>${esc(linkLabel)}</a>` : ''}
        ${b.dismissible !== false ? '<button class="sb-close" type="button" aria-label="Dismiss announcement">&times;</button>' : ''}
      </div>`;
      const nav = document.querySelector('header.nav');
      if (nav && nav.parentNode) nav.parentNode.insertBefore(wrap, nav.nextSibling);
      else document.body.prepend(wrap);
      const btn = wrap.querySelector('.sb-close');
      if (btn) btn.addEventListener('click', () => {
        wrap.remove();
        try { localStorage.setItem(key, '1'); } catch { /* ignore */ }
      });
    })
    .catch(() => { /* no banner */ });
})();

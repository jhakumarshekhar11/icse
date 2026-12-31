// Public announcement banner driven by /data/banner.json (edited in https://admin.shekharjha.tech/?board=icse&tab=config).
(() => {
  'use strict';
  if (document.querySelector('.site-banner-wrap')) return;

  const KEY_PREFIX = 'icse:banner:dismissed:';
  const MAX_TIMEOUT_MS = 2147483647; // ~24.8 days (32-bit setTimeout cap)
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
  const normTime = (v) => {
    const s = String(v || '').trim();
    return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : '';
  };
  const nowISTParts = (ts) => {
    const d = new Date(ts == null ? Date.now() : ts);
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(d);
      const get = (t) => (parts.find((x) => x.type === t) || {}).value || '';
      const hh = get('hour') === '24' ? '00' : get('hour');
      return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${hh}:${get('minute')}` };
    } catch {
      const shifted = new Date(d.getTime() + 330 * 60000);
      return { date: shifted.toISOString().slice(0, 10), time: shifted.toISOString().slice(11, 16) };
    }
  };
  const addIstDays = (dateStr, days) => {
    const ms = Date.parse(`${dateStr}T00:00:00.000+05:30`) + days * 86400000;
    return nowISTParts(ms).date;
  };
  const istMs = (dateStr, timeStr, endOfDay) => Date.parse(
    `${dateStr}T${timeStr || (endOfDay ? '23:59' : '00:00')}:${timeStr ? '00.000' : (endOfDay ? '59.999' : '00.000')}+05:30`
  );
  const parseBounds = (b) => {
    const startDate = normDate(b.startDate);
    const startTime = normTime(b.startTime);
    const endDate = normDate(b.endDate);
    const endTime = normTime(b.endTime);
    const startMs = startDate ? istMs(startDate, startTime, false) : NaN;
    const endMs = endDate ? istMs(endDate, endTime, true) : NaN;
    return { startDate, startTime, endDate, endTime, startMs, endMs };
  };
  // Evaluates whether banner should be visible at nowMs, plus the next transition timestamp (for auto-show / auto-hide).
  const evalWindow = (b, nowMs) => {
    const { startDate, startTime, endDate, endTime, startMs, endMs } = parseBounds(b);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && startMs >= endMs) {
      return { show: false, nextMs: NaN };
    }
    if (Number.isFinite(startMs) && nowMs < startMs) {
      return { show: false, nextMs: startMs };
    }
    if (Number.isFinite(endMs) && nowMs >= endMs) {
      return { show: false, nextMs: NaN };
    }
    // Daily IST time-only window (when date is omitted on start or end)
    const dailyStart = !startDate && startTime ? startTime : '';
    const dailyEnd = !endDate && endTime ? endTime : '';
    if (dailyStart || dailyEnd) {
      const now = nowISTParts(nowMs);
      const inDaily = (dailyStart && dailyEnd)
        ? (dailyStart <= dailyEnd ? (now.time >= dailyStart && now.time < dailyEnd) : (now.time >= dailyStart || now.time < dailyEnd))
        : (dailyStart ? now.time >= dailyStart : now.time < dailyEnd);
      const nextOccurrence = (hhmm) => {
        const todayAt = istMs(now.date, hhmm, false);
        return todayAt > nowMs ? todayAt : istMs(addIstDays(now.date, 1), hhmm, false);
      };
      if (!inDaily) {
        const nextShow = dailyStart ? nextOccurrence(dailyStart) : istMs(addIstDays(now.date, 1), '00:00', false);
        return { show: false, nextMs: Number.isFinite(endMs) && nextShow >= endMs ? NaN : nextShow };
      }
      const dailyStop = dailyEnd ? nextOccurrence(dailyEnd) : istMs(addIstDays(now.date, 1), '00:00', false);
      const nextHide = Number.isFinite(endMs) ? Math.min(endMs, dailyStop) : dailyStop;
      return { show: true, nextMs: nextHide };
    }
    return { show: true, nextMs: Number.isFinite(endMs) ? endMs : NaN };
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
      if (!b || !b.enabled || !String(b.message || '').trim()) return;
      const key = dismissKey(b);
      const isDismissed = () => {
        try { return b.dismissible !== false && localStorage.getItem(key) === '1'; } catch { return false; }
      };
      let wrap = null;
      let timer = 0;
      let dismissedNow = isDismissed();

      const mount = () => {
        if (wrap || dismissedNow) return;
        const tone = ['info', 'success', 'warn', 'urgent'].includes(b.tone) ? b.tone : 'info';
        const href = safeUrl(b.linkUrl);
        const linkLabel = String(b.linkText || '').trim() || 'Open link';
        wrap = document.createElement('div');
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
          dismissedNow = true;
          clearTimeout(timer); timer = 0;
          if (wrap) { wrap.remove(); wrap = null; }
          try { localStorage.setItem(key, '1'); } catch { /* ignore */ }
        });
      };
      const unmount = () => {
        if (wrap) { wrap.remove(); wrap = null; }
      };
      const sync = () => {
        clearTimeout(timer); timer = 0;
        if (dismissedNow) { unmount(); return; }
        const nowMs = Date.now();
        const st = evalWindow(b, nowMs);
        if (st.show) mount();
        else unmount();
        if (Number.isFinite(st.nextMs)) {
          const delay = Math.max(250, st.nextMs - nowMs);
          timer = setTimeout(sync, Math.min(delay, MAX_TIMEOUT_MS));
        }
      };
      sync();
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !dismissedNow) sync();
      });
    })
    .catch(() => { /* no banner */ });
})();

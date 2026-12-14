// PDF reader built on PDF.js: continuous scroll, lazy page rendering,
// zoom (buttons, keys, ctrl+wheel, pinch), fit-to-width, page jump,
// swipe between pages, fullscreen, and last-page memory.
(() => {
  'use strict';
  let lib = window.pdfjsLib || null;

  const $ = (id) => document.getElementById(id);
  const el = {
    root: $('viewer'), scroll: $('vScroll'), pages: $('vPages'), status: $('vStatus'),
    title: $('vTitle'), sub: $('vSub'), page: $('vPage'), total: $('vTotal'), zoom: $('vZoom'),
    prev: $('vPrev'), next: $('vNext'), zin: $('vZin'), zout: $('vZout'), fit: $('vFit'),
    full: $('vFull'), close: $('vClose'), save: $('vSave'), share: $('vShare'),
    report: $('vReport'), dl: $('vDl'), prog: $('vProg'),
    outlineBtn: $('vOutline'), outlinePanel: $('vOutlinePanel'), outlineClose: $('vOutlineClose'),
    outlineList: $('vOutlineList'), outlineScrim: $('vOutlineScrim')
  };

  const MIN_SCALE = 0.3, MAX_SCALE = 6;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* storage unavailable */ } }
  };

  const S = {
    res: null, doc: null, task: null, pages: [], n: 0, cur: 1, scale: 1, base: 1,
    pw: 595, ratio: 1.414, io: null, open: false, token: 0, fitMode: true,
    total: 0, locked: false, readyP: null, resolveReady: null,
    lastFocus: null, raf: 0, rerender: 0, saveTimer: 0, hideTimer: 0,
    noSave: false,  // set by dropProgress() when this paper was just removed from Continue, see flushPage()
    outline: [],    // chapter/section headings found in this PDF's own text, see scanOutline()
    queue: new Set(), activeRenders: 0, fastScroll: false, scrollTimer: 0, lastScrollY: 0, lastScrollT: 0
  };
  const MAX_CONCURRENT = 2;
  const App = () => window.App;
  // Pages an exam in progress allows on this paper (0 = all of them). The marking scheme stays out of reach.
  const lockPages = (res) => (window.Exam && window.Exam.lockPages ? window.Exam.lockPages(res) : 0);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ---------- open / close ---------- */
  async function open(res, page) {
    if (S.open && S.res && S.res.id === res.id) { if (page) goTo(page, false); return; }
    clearTimeout(S.hideTimer);
    if (S.resolveReady) S.resolveReady(false);
    teardown();
    S.res = res; S.open = true; S.lastFocus = document.activeElement; S.noSave = false;
    S.readyP = new Promise((r) => { S.resolveReady = r; });
    window.dispatchEvent(new CustomEvent('viewer:open', { detail: res }));
    el.root.hidden = false;
    document.documentElement.classList.add('no-scroll');
    requestAnimationFrame(() => el.root.classList.add('on'));

    el.title.textContent = res.title;
    el.sub.textContent = [res.subject_name, res.type, res.year].filter(Boolean).join(', ');
    el.dl.href = res.file;
    el.dl.setAttribute('download', App().fileName(res));
    el.report.href = App().reportHref(res);
    el.page.value = '1'; el.total.textContent = '–'; el.prog.style.width = '0';
    S.outline = []; if (el.outlineList) el.outlineList.innerHTML = ''; if (el.outlineBtn) el.outlineBtn.hidden = true; closeOutlinePanel(true);
    syncSave();
    setStatus('loading', 'Loading');
    el.close.focus({ preventScroll: true });
    document.addEventListener('keydown', onKey, true);

    const token = ++S.token;
    try {
      // verbosity: ERRORS only. PDF.js otherwise logs a "Warning: TT: ..." line for every PDF whose
      // embedded font hinting uses instructions it doesn't implement (common from many PDF producers);
      // harmless \u2014 it just skips that hint and draws the glyph outline directly \u2014 but noisy.
      lib = await window.ICSE_LOAD.pdfjs();
      if (token !== S.token) return;
      const pdfOpts = { url: res.file, verbosity: lib.VerbosityLevel.ERRORS };
      if (res.file && !res.file.startsWith('blob:') && !res.file.startsWith('data:')) pdfOpts.httpHeaders = { 'X-Requested-By': 'icse-ui' };
      const task = lib.getDocument(pdfOpts);
      S.task = task;
      task.onProgress = (p) => { if (token === S.token && p.total) setStatus('loading', 'Loading ' + Math.round((p.loaded / p.total) * 100) + '%'); };
      const doc = await task.promise;
      if (token !== S.token) { doc.destroy(); return; }
      S.doc = doc; S.total = doc.numPages;
      const lim = lockPages(res);
      S.n = lim > 0 && lim < S.total ? lim : S.total; S.locked = S.n < S.total;
      const p1 = await doc.getPage(1);
      const v = p1.getViewport({ scale: 1 });
      S.pw = v.width; S.ratio = v.height / v.width;
      el.total.textContent = S.n; el.page.max = S.n;
      S.fitMode = true;
      S.scale = fitScale(false); S.base = S.scale;
      build();
      if (S.locked) addNote();
      setStatus('');
      const saved = store.get('icse:page:' + res.id, 1);
      const start = clamp(parseInt(page || saved, 10) || 1, 1, S.n);
      el.scroll.scrollTop = S.pages[start - 1].offsetTop - 8;
      S.cur = 0; setCur(start, true);
      // Put focus on the page area so arrows, PageUp/PageDown, Space and Home/End scroll right away (Close is no longer the focus)
      if (!el.root.contains(document.activeElement) || document.activeElement === el.close) el.scroll.focus({ preventScroll: true });
      S.resolveReady(true);
      scanOutline(token);   // background; populates the chapters sidebar if this PDF has one, no-ops otherwise
    } catch (err) {
      if (token !== S.token) return;
      if (S.resolveReady) S.resolveReady(false);
      console.warn('PDF load failed', err);
      setStatus('error');
    }
  }

  function close() {
    if (!S.open) return;
    S.open = false;
    if (S.resolveReady) S.resolveReady(false);
    flushPage();
    document.removeEventListener('keydown', onKey, true);
    if (document.fullscreenElement) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); }
    el.root.classList.remove('on');
    document.documentElement.classList.remove('no-scroll');
    teardown();
    S.hideTimer = setTimeout(() => { el.root.hidden = true; }, reduced ? 0 : 200);
    if (S.lastFocus && S.lastFocus.focus) S.lastFocus.focus({ preventScroll: true });
    S.res = null;
    window.dispatchEvent(new CustomEvent('viewer:close'));
  }

  function teardown() {
    S.token++;
    clearTimeout(S.rerender); clearTimeout(S.scrollTimer);
    S.queue.clear(); S.activeRenders = 0; S.fastScroll = false;
    S.pages.forEach((p) => {
      p._vis = false;
      clearTimeout(p._tlTimer);
      try { p._task && p._task.cancel(); } catch { /* already done */ }
      try { p._tl && p._tl.cancel(); } catch { /* already done */ }
    });
    if (S.io) { S.io.disconnect(); S.io = null; }
    if (S.task) { try { S.task.destroy(); } catch { /* ignore */ } S.task = null; }
    S.doc = null; S.pages = []; S.n = 0; S.total = 0; S.locked = false;
    el.pages.textContent = '';
    el.pages.style.transform = '';
  }

  function setStatus(kind, text) {
    el.status.textContent = '';
    if (!kind) return;
    if (kind === 'loading') {
      const s = document.createElement('div'); s.className = 'spin';
      const p = document.createElement('p'); p.textContent = text || 'Loading';
      el.status.append(s, p);
    } else {
      const p = document.createElement('p');
      p.textContent = 'This PDF could not be loaded. Check your connection, or download it instead.';
      const a = document.createElement('a');
      a.className = 'btn btn-primary'; a.href = S.res.file; a.setAttribute('download', App().fileName(S.res));
      a.textContent = 'Download PDF';
      a.addEventListener('click', (e) => { e.preventDefault(); App().download(S.res); });
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'btn'; retry.textContent = 'Try again';
      retry.addEventListener('click', () => { const r = S.res, pg = S.cur, lf = S.lastFocus; if (!r) return; S.open = false; open(r, pg > 1 ? pg : 0); S.lastFocus = lf; });
      const row = document.createElement('div'); row.className = 'v-retry';
      row.append(retry, a);
      el.status.append(p, row);
    }
  }

  /* ---------- layout + rendering ---------- */
  function fitScale(full) {
    const pad = innerWidth < 760 ? 12 : 32;
    const avail = Math.max(120, el.scroll.clientWidth - pad * 2);
    return (full ? avail : Math.min(avail, 880)) / S.pw;
  }

  function build() {
    el.pages.textContent = '';
    S.pages = [];
    for (let i = 1; i <= S.n; i++) {
      const d = document.createElement('div');
      d.className = 'pg'; d.dataset.n = i;
      el.pages.appendChild(d); S.pages.push(d);
    }
    layout();
    S.io = new IntersectionObserver(onIntersect, { root: el.scroll, rootMargin: '50% 0px 50% 0px' });
    S.pages.forEach((p) => S.io.observe(p));
  }

  function layout() {
    const w = S.pw * S.scale;
    for (const p of S.pages) {
      p.style.width = w + 'px';
      p.style.height = w * (p._ratio || S.ratio) + 'px';
    }
    el.zoom.textContent = Math.round((S.scale / S.base) * 100) + '%';
  }

  function onIntersect(entries) {
    let added = false;
    for (const e of entries) {
      const pg = e.target;
      pg._vis = e.isIntersecting;
      if (e.isIntersecting) {
        if (pg._rs !== S.scale && pg._busy !== S.scale) { S.queue.add(pg); added = true; }
      } else {
        S.queue.delete(pg);
        release(pg);
      }
    }
    if (added && !S.fastScroll) drainQueue();
  }

  function drainQueue() {
    if (S.fastScroll || !S.doc) return;
    while (S.activeRenders < MAX_CONCURRENT && S.queue.size) {
      // Pick the queued visible page closest to the current viewport page
      let best = null, bestDist = Infinity;
      for (const pg of S.queue) {
        if (!pg._vis || pg._rs === S.scale || pg._busy === S.scale) { S.queue.delete(pg); continue; }
        const d = Math.abs(+pg.dataset.n - S.cur);
        if (d < bestDist) { bestDist = d; best = pg; }
      }
      if (!best) break;
      S.queue.delete(best);
      renderPage(best);
    }
  }

  function release(pg) {
    clearTimeout(pg._tlTimer);
    try { pg._task && pg._task.cancel(); } catch { /* ignore */ }
    pg._task = null;
    pg._busy = 0; pg._rs = 0;
    try { pg._tl && pg._tl.cancel(); } catch { /* ignore */ }
    pg._tl = null;
    const tl = pg.querySelector('.textLayer'); if (tl) tl.remove();
    const c = pg.querySelector('canvas');
    if (c) { c.width = c.height = 0; c.remove(); }
    pg.classList.remove('ready');
  }

  async function renderPage(pg) {
    const scale = S.scale, token = S.token;
    if (!pg._vis || pg._rs === scale || pg._busy === scale) return;
    pg._busy = scale;
    S.activeRenders++;
    let c = null;
    try { pg._task && pg._task.cancel(); } catch { /* ignore */ }
    try {
      const page = await S.doc.getPage(+pg.dataset.n);
      if (token !== S.token || !pg._vis || scale !== S.scale) return;
      const v1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale });
      let dpr = Math.min(window.devicePixelRatio || 1, 2);
      const px = vp.width * vp.height * dpr * dpr;
      if (px > 6e6) dpr *= Math.sqrt(6e6 / px);
      c = document.createElement('canvas');
      c.width = Math.floor(vp.width * dpr); c.height = Math.floor(vp.height * dpr);
      const task = page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp, transform: [dpr, 0, 0, dpr, 0, 0] });
      pg._task = task;
      await task.promise;
      if (token !== S.token || !pg._vis || scale !== S.scale) {
        c.width = c.height = 0; c = null; return;
      }
      pg.querySelectorAll('canvas').forEach((o) => { o.width = o.height = 0; o.remove(); });
      pg.appendChild(c); c = null;
      pg._rs = scale; pg.classList.add('ready');
      const r = v1.height / v1.width;
      if (Math.abs(r - (pg._ratio || S.ratio)) > 0.002) { pg._ratio = r; pg.style.height = vp.width * r + 'px'; }
      // Defer textLayer build slightly so rapid scrolling never stalls on DOM span creation
      clearTimeout(pg._tlTimer);
      pg._tlTimer = setTimeout(() => {
        if (token === S.token && pg._vis && pg._rs === scale && !S.fastScroll) addText(pg, page, vp);
      }, 90);
    } catch (e) {
      if (c) { c.width = c.height = 0; }
      if (!e || e.name !== 'RenderingCancelledException') console.warn('Render failed', e);
    } finally {
      if (pg._busy === scale) pg._busy = 0;
      if (token === S.token) {
        S.activeRenders = Math.max(0, S.activeRenders - 1);
        drainQueue();
      }
    }
  }

  // Invisible, selectable text laid over the page image: lets students select, copy and search (Ctrl+F) the text
  function addText(pg, page, vp) {
    try { pg._tl && pg._tl.cancel(); } catch { /* ignore */ }
    const old = pg.querySelector('.textLayer'); if (old) old.remove();
    if (!lib.renderTextLayer || !pg._vis) return;
    const box = document.createElement('div');
    box.className = 'textLayer';
    box.style.setProperty('--scale-factor', vp.scale);
    pg.appendChild(box);
    try {
      pg._tl = lib.renderTextLayer({ textContentSource: page.streamTextContent(), container: box, viewport: vp });
      pg._tl.promise.catch(() => {});   // a cancelled or failed text layer must never break the page image
    } catch { box.remove(); }
  }

  function rerenderSoon() {
    clearTimeout(S.rerender);
    S.rerender = setTimeout(() => {
      if (!S.io) return;
      S.queue.clear();
      S.pages.forEach((p) => { clearTimeout(p._tlTimer); try { p._task && p._task.cancel(); } catch { /* ignore */ } p._busy = 0; });
      S.io.disconnect();
      S.pages.forEach((p) => S.io.observe(p));
    }, 150);
  }

  /* ---------- page limit (marking scheme lock during an exam) ---------- */
  function addNote() {
    removeNote();
    const d = document.createElement('div');
    d.className = 'v-lock'; d.setAttribute('role', 'note');
    const t = document.createElement('strong'); t.textContent = 'Marking scheme locked';
    d.append(t, 'It opens when your exam ends.');
    el.pages.appendChild(d);
  }
  function removeNote() { const n = el.pages.querySelector('.v-lock'); if (n) n.remove(); }

  // Show only the first n pages of the document (n = S.total shows everything again)
  function resize(n) {
    if (!S.doc || !S.pages.length || n === S.n) return;
    removeNote();
    const from = S.n;
    if (n < from) {
      for (let i = from - 1; i >= n; i--) {
        const p = S.pages[i];
        if (S.io) S.io.unobserve(p);
        release(p); p.remove();
      }
      S.pages.length = n;
    } else {
      for (let i = from + 1; i <= n; i++) {
        const d = document.createElement('div');
        d.className = 'pg'; d.dataset.n = i;
        el.pages.appendChild(d); S.pages.push(d);
      }
    }
    S.n = n; S.locked = n < S.total;
    layout();
    if (n > from && S.io) S.pages.slice(from).forEach((p) => S.io.observe(p));
    if (S.locked) addNote();
    el.total.textContent = S.n; el.page.max = S.n;
    if (S.cur > S.n) goTo(S.n, false); else setCur(S.cur, true);
  }

  /* ---------- zoom / navigation ---------- */
  function setScale(next, fx, fy) {
    next = clamp(next, MIN_SCALE, MAX_SCALE);
    if (!S.doc || Math.abs(next - S.scale) < 1e-4) return;
    const sc = el.scroll;
    if (fx == null) fx = sc.clientWidth / 2;
    if (fy == null) fy = sc.clientHeight / 2;
    const cx = sc.scrollLeft + fx, cy = sc.scrollTop + fy, k = next / S.scale;
    S.scale = next; layout();
    sc.scrollLeft = cx * k - fx; sc.scrollTop = cy * k - fy;
    rerenderSoon();
  }
  const zoomBy = (f, fx, fy) => { S.fitMode = false; setScale(S.scale * f, fx, fy); };
  function fitWidth() { S.fitMode = true; setScale(fitScale(true)); el.scroll.scrollLeft = 0; }

  function goTo(n, smooth = true) {
    if (!S.pages.length) return;
    n = clamp(Math.round(n) || 1, 1, S.n);
    el.scroll.scrollTo({ top: S.pages[n - 1].offsetTop - 8, behavior: smooth && !reduced ? 'smooth' : 'auto' });
    setCur(n);
  }

  function setCur(n, force) {
    if (n === S.cur && !force) return;
    S.cur = n;
    if (document.activeElement !== el.page) el.page.value = n;
    el.prev.disabled = n <= 1; el.next.disabled = n >= S.n;
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(flushPage, 350);
    updateOutlineActive();
  }
  function flushPage() {
    if (!S.res || !S.n) return;
    if (!S.noSave) store.set('icse:page:' + S.res.id, S.cur);
    window.dispatchEvent(new CustomEvent('icse:progress', { detail: { rid: S.res.id, p: S.cur, n: S.n } }));   // account sync + "Continue"
    App().pageChanged && App().pageChanged(S.cur);
  }
  // Called by Account when this exact paper is removed from "Continue where you left off", so the reader
  // stops persisting (and immediately clears) its resume position for the rest of this time it's open \u2014
  // otherwise the reader's own later flushes (its close-time one included) would just save the last page
  // straight back, and reopening the paper would silently resume right where "Remove" said to forget.
  function dropProgress(rid) {
    if (S.res && S.res.id === rid) S.noSave = true;
    store.del('icse:page:' + rid);
  }

  function updateCur() {
    const sc = el.scroll;
    const y = sc.scrollTop + sc.clientHeight * 0.3;
    let lo = 0, hi = S.pages.length - 1, c = 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (S.pages[mid].offsetTop <= y) { c = mid + 1; lo = mid + 1; }
      else hi = mid - 1;
    }
    if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) c = S.n;
    setCur(c);
    const max = sc.scrollHeight - sc.clientHeight;
    el.prog.style.width = (max > 0 ? (sc.scrollTop / max) * 100 : 0) + '%';
  }
  el.scroll.addEventListener('scroll', () => {
    if (!S.pages.length) return;
    const now = performance.now(), top = el.scroll.scrollTop;
    const dt = Math.max(1, now - S.lastScrollT);
    const speed = Math.abs(top - S.lastScrollY) / dt; // px per ms
    S.lastScrollY = top; S.lastScrollT = now;
    if (speed > 2.5) {
      S.fastScroll = true;
      clearTimeout(S.scrollTimer);
      S.scrollTimer = setTimeout(() => { S.fastScroll = false; drainQueue(); }, 90);
    } else if (S.fastScroll) {
      clearTimeout(S.scrollTimer);
      S.scrollTimer = setTimeout(() => { S.fastScroll = false; drainQueue(); }, 60);
    }
    if (S.raf) return;
    S.raf = requestAnimationFrame(() => { S.raf = 0; updateCur(); });
  }, { passive: true });

  /* ---------- fullscreen ---------- */
  const canFS = !!(el.root.requestFullscreen || el.root.webkitRequestFullscreen);
  if (!canFS) el.full.hidden = true;
  function toggleFS() {
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (el.root.requestFullscreen || el.root.webkitRequestFullscreen).call(el.root);
  }
  function onFS() {
    const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    el.full.querySelector('use').setAttribute('href', on ? '#i-exit' : '#i-full');
    el.full.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Fullscreen');
    if (S.open && S.fitMode) setTimeout(() => setScale(fitScale(false)), 60);
  }
  document.addEventListener('fullscreenchange', onFS);
  document.addEventListener('webkitfullscreenchange', onFS);

  /* ---------- keyboard ---------- */
  function onKey(e) {
    if (!S.open || App().shareOpen()) return;
    // Any text field (the page-number box, or the compare pane's search box) gets to type
    // freely — letters and symbols like n/p/+/-/0/f/g must not double as viewer shortcuts.
    const typing = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA';
    if (e.key === 'Escape') { if (document.fullscreenElement) return; e.preventDefault(); App().closeReader(); return; }
    if (e.key === 'Tab') { trap(e); return; }
    if (typing) { if (e.target === el.page && e.key === 'Enter') { goTo(parseInt(el.page.value, 10)); el.page.blur(); } return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case 'ArrowRight': case 'n': e.preventDefault(); goTo(S.cur + 1); break;
      case 'ArrowLeft': case 'p': e.preventDefault(); goTo(S.cur - 1); break;
      case 'Home': e.preventDefault(); goTo(1); break;
      case 'End': e.preventDefault(); goTo(S.n); break;
      case '+': case '=': e.preventDefault(); zoomBy(1.2); break;
      case '-': case '_': e.preventDefault(); zoomBy(1 / 1.2); break;
      case '0': e.preventDefault(); fitWidth(); break;
      case 'f': e.preventDefault(); toggleFS(); break;
      case 'g': e.preventDefault(); el.page.focus(); el.page.select(); break;
    }
  }
  function trap(e) {
    const f = [...el.root.querySelectorAll('button:not([disabled]),a[href],input')].filter((n) => n.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!el.root.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  }

  /* ---------- pointer gestures: ctrl+wheel, pinch, swipe ---------- */
  el.scroll.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const r = el.scroll.getBoundingClientRect();
    zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  let pinch = null, swipe = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  el.scroll.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const r = el.scroll.getBoundingClientRect();
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left;
      const my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
      pinch = { d: dist(e.touches), k: 1, mx, my };
      el.pages.style.transformOrigin = (el.scroll.scrollLeft + mx) + 'px ' + (el.scroll.scrollTop + my) + 'px';
      swipe = null;
    } else if (e.touches.length === 1 && !pinch) {
      swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    } else swipe = null;
  }, { passive: true });

  el.scroll.addEventListener('touchmove', (e) => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const lo = MIN_SCALE / S.scale, hi = MAX_SCALE / S.scale;
      pinch.k = clamp(dist(e.touches) / pinch.d, lo, hi);
      el.pages.style.transform = 'scale(' + pinch.k + ')';
    }
  }, { passive: false });

  const endTouch = (e) => {
    if (pinch && e.touches.length < 2) {
      const { k, mx, my } = pinch;
      pinch = null;
      el.pages.style.transform = ''; el.pages.style.transformOrigin = '';
      zoomBy(k, mx, my);
      swipe = null;
      return;
    }
    if (swipe && e.touches.length === 0 && e.changedTouches.length === 1) {
      const t = e.changedTouches[0];
      const dx = t.clientX - swipe.x, dy = t.clientY - swipe.y, dt = Date.now() - swipe.t;
      const wide = el.scroll.scrollWidth > el.scroll.clientWidth + 2;
      if (!wide && !String(window.getSelection() || '') && dt < 450 && Math.abs(dx) > 70 && Math.abs(dy) < 45) goTo(S.cur + (dx < 0 ? 1 : -1));
    }
    swipe = null;
  };
  el.scroll.addEventListener('touchend', endTouch, { passive: true });
  el.scroll.addEventListener('touchcancel', () => { if (pinch) { el.pages.style.transform = ''; pinch = null; } swipe = null; }, { passive: true });

  /* ---------- chapters/sections sidebar ----------
     Many chapterwise question banks print "Chapter N: Title" at the top of each chapter and
     "A. Multiple Choice Questions" / "B. Short Questions" / "C. Long Questions" at the top of each part,
     right in the page text \u2014 the same text a reader sees, not hidden metadata. There's no PDF bookmark
     panel backing this, so the sidebar is built by reading each page's own text for those lines instead.
     This means it needs no admin setup per resource: any PDF with that structure gets the sidebar, anything
     else (a normal single paper) finds nothing and never shows the toggle at all. */
  // A real table-of-contents page lists these same headings again with a dotted leader and a page number
  // ("Section 1: Composition ...................... 4") \u2014 never seen in a real in-body heading, so this
  // is a reliable way to ignore the TOC page without having to guess it apart any other way.
  const DOT_LEADER_RE = /\.{4,}\s*\d+\s*$/;
  // Top-level ("chapter") headings seen across banks so far: "Chapter N: Title" and "Section N: Title
  // (Question N)". Add another alternative here for any other bank that titles its top level differently.
  const CH_RE = /^(?:Chapter|Section)\s+\d+\s*[:.]\s*\S.*$/i;
  // Sub-headings come in two shapes: a fixed, short vocabulary ("A. Multiple Choice Questions" / "B. Short
  // Questions" / "C. Long Questions", where the label is just that exact phrase), and free text numbered
  // "N.M Title" (e.g. "1.1 ICSE 2026 Board Examination"), where a trailing paper code and mark allocation
  // printed on the same line ("T26 011 \u00b7 [20 Marks]") is stripped back off for the sidebar label.
  const FIXED_SEC_RE = /^[ABC]\.\s*(Multiple Choice Questions|Short Questions|Long Questions)\b/i;
  const NUMBERED_SEC_RE = /^\d+\.\d+\s+\S.*$/;
  const trimTrailingCode = (s) => s.replace(/\s*T\d{2}\s*\d{3}(?:\s*[\u2013-]\s*SPECIMEN)?\s*(?:\u00b7.*)?$/i, '').trim();

  // pdf.js reports text as individual positioned runs, not lines. Group runs that share a y-position (a
  // visual line) and put them back in left-to-right order, so the heading patterns above can match normally.
  function groupLines(items) {
    const rows = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const y = it.transform[5];
      let row = null;
      for (let i = rows.length - 1; i >= 0; i--) { if (Math.abs(rows[i].y - y) < 2) { row = rows[i]; break; } }
      if (!row) { row = { y, parts: [] }; rows.push(row); }
      row.parts.push({ x: it.transform[4], s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);   // PDF space: y increases upward, so top of page first
    return rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join('').replace(/\s+/g, ' ').trim());
  }

  async function scanOutline(token) {
    if (!S.doc || !S.n) return;
    const flat = [];
    for (let p = 1; p <= S.n; p++) {
      if (token !== S.token) return;   // a different document was opened meanwhile; drop this scan
      while ((S.fastScroll || S.activeRenders > 0) && token === S.token) {
        await new Promise((r) => setTimeout(r, 80));
      }
      if (token !== S.token) return;
      let tc;
      try { tc = await (await S.doc.getPage(p)).getTextContent(); } catch { continue; }
      for (const line of groupLines(tc.items)) {
        if (!line || DOT_LEADER_RE.test(line)) continue;
        if (CH_RE.test(line)) { flat.push({ type: 'chapter', page: p, label: line }); continue; }
        const m = FIXED_SEC_RE.exec(line);
        if (m) { flat.push({ type: 'section', page: p, label: m[1] }); continue; }
        if (NUMBERED_SEC_RE.test(line)) flat.push({ type: 'section', page: p, label: trimTrailingCode(line) });
      }
    }
    if (token !== S.token) return;
    // Some banks list all their chapters again on a cover/intro page (e.g. "Chapters Covered"), in the same
    // "Chapter N: Title" wording as the real heading \u2014 which would otherwise show up as duplicate entries
    // all pointing at page 1. A real chapter heading stands alone at the top of its own page; a summary
    // list produces several chapter matches on one page. So: drop chapter matches from any page that
    // produced more than one, keeping the once-per-page real headings.
    const perPage = new Map();
    flat.forEach((item) => { if (item.type === 'chapter') perPage.set(item.page, (perPage.get(item.page) || 0) + 1); });
    S.outline = flat.filter((item) => item.type !== 'chapter' || perPage.get(item.page) === 1);
    renderOutline();
  }

  function renderOutline() {
    if (!el.outlineList || !el.outlineBtn) return;
    const list = el.outlineList;
    list.innerHTML = '';
    el.outlineBtn.hidden = !S.outline.length;
    if (!S.outline.length) { closeOutlinePanel(true); return; }
    let group = null;
    S.outline.forEach((item) => {
      if (item.type === 'chapter') {
        const row = document.createElement('div'); row.className = 'vo-ch'; row.dataset.page = item.page;

        const chRow = document.createElement('div'); chRow.className = 'vo-ch-row';
        const main = document.createElement('button'); main.type = 'button'; main.className = 'vo-ch-main';
        const span = document.createElement('span'); span.textContent = item.label; main.appendChild(span);
        main.addEventListener('click', () => { goTo(item.page); closeOnNarrow(); });

        const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'vo-ch-toggle'; toggle.setAttribute('aria-label', 'Expand');
        toggle.innerHTML = '<svg class="ic"><use href="#i-right"/></svg>';
        toggle.addEventListener('click', (e) => { e.stopPropagation(); row.classList.toggle('open'); });

        chRow.append(main, toggle);
        group = document.createElement('div'); group.className = 'vo-sub';
        row.append(chRow, group);
        list.appendChild(row);
      } else if (group) {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = item.label; b.dataset.page = item.page;
        b.addEventListener('click', () => { goTo(item.page); closeOnNarrow(); });
        group.appendChild(b);
      }
    });
    updateOutlineActive();
  }

  function updateOutlineActive(reveal) {
    if (!S.outline.length || !el.outlineList) return;
    let chPage = null, secPage = null;
    for (const item of S.outline) {
      if (item.page > S.cur) break;
      if (item.type === 'chapter') { chPage = item.page; secPage = null; } else secPage = item.page;
    }
    el.outlineList.querySelectorAll('.cur').forEach((n) => n.classList.remove('cur'));
    if (chPage == null) return;
    const chEl = [...el.outlineList.children].find((n) => Number(n.dataset.page) === chPage);
    if (!chEl) return;
    chEl.querySelector('.vo-ch-row').classList.add('cur');
    chEl.classList.add('open');
    let active = chEl;
    if (secPage != null) {
      const secEl = [...chEl.querySelectorAll('.vo-sub button')].find((b) => Number(b.dataset.page) === secPage);
      if (secEl) { secEl.classList.add('cur'); active = secEl; }
    }
    if (reveal) active.scrollIntoView({ block: 'center' });
  }

  const narrow = () => matchMedia('(max-width: 760px)').matches;
  function closeOnNarrow() { if (narrow()) closeOutlinePanel(); }
  function openOutlinePanel() {
    if (!el.outlinePanel || !el.outlineScrim || !el.outlineBtn) return;
    el.outlinePanel.hidden = false; el.outlineScrim.hidden = false;
    requestAnimationFrame(() => { el.outlinePanel.classList.add('on'); el.outlineScrim.classList.add('on'); });
    el.outlineBtn.setAttribute('aria-pressed', 'true');
    updateOutlineActive(true);
  }
  function closeOutlinePanel(instant) {
    if (!el.outlinePanel || !el.outlineScrim || !el.outlineBtn) return;
    el.outlineBtn.setAttribute('aria-pressed', 'false');
    el.outlinePanel.classList.remove('on'); el.outlineScrim.classList.remove('on');
    const hide = () => { el.outlinePanel.hidden = true; el.outlineScrim.hidden = true; };
    if (instant || reduced) hide(); else setTimeout(hide, 220);
  }
  if (el.outlineBtn && el.outlinePanel) el.outlineBtn.addEventListener('click', () => (el.outlinePanel.hidden ? openOutlinePanel() : closeOutlinePanel()));
  if (el.outlineClose) el.outlineClose.addEventListener('click', () => closeOutlinePanel());
  if (el.outlineScrim) el.outlineScrim.addEventListener('click', () => closeOutlinePanel());

  /* ---------- toolbar wiring ---------- */
  el.close.addEventListener('click', () => App().closeReader());
  el.prev.addEventListener('click', () => goTo(S.cur - 1));
  el.next.addEventListener('click', () => goTo(S.cur + 1));
  el.zin.addEventListener('click', () => zoomBy(1.2));
  el.zout.addEventListener('click', () => zoomBy(1 / 1.2));
  el.fit.addEventListener('click', fitWidth);
  el.full.addEventListener('click', toggleFS);
  el.page.addEventListener('focus', () => el.page.select());
  el.page.addEventListener('change', () => goTo(parseInt(el.page.value, 10)));
  el.save.addEventListener('click', () => { if (S.res) { App().toggleSave(S.res.id); syncSave(); } });
  el.share.addEventListener('click', () => S.res && App().share(S.res));
  el.dl.addEventListener('click', (e) => { e.preventDefault(); S.res && App().download(S.res); });
  el.report.addEventListener('click', () => { /* mailto opens in a new tab */ });

  let rz = 0;
  addEventListener('resize', () => {
    clearTimeout(rz);
    rz = setTimeout(() => { if (S.open && S.doc && S.fitMode) setScale(fitScale(false)); }, 120);
  });

  function syncSave() {
    if (!S.res) return;
    const on = App().isSaved(S.res.id);
    el.save.classList.toggle('saved', on);
    el.save.setAttribute('aria-pressed', on);
    el.save.setAttribute('aria-label', on ? 'Remove bookmark' : 'Save to bookmarks');
  }

  window.Viewer = {
    open, close, goTo, syncSave, isOpen: () => S.open, current: () => S.res,
    // Flush the current page immediately rather than waiting for the normal debounce. closeReader() in
    // app.js calls this before Viewer.close() so Account has already seen "reached the last page" (and can
    // hold the close for the finished-paper question) even if the student closes within a page or two of it.
    flush: flushPage,
    dropProgress,
    fullscreenHost: () => document.fullscreenElement || document.body,
    // for the exam timer: wait for the document, read it, and limit or restore the visible pages
    ready: (id) => (S.res && S.res.id === id && S.readyP ? S.readyP : Promise.resolve(false)),
    pdf: () => S.doc,
    setLimit: (n) => { if (S.doc) resize(clamp(Math.round(n) || 1, 1, S.total)); },
    unlock: () => { if (S.doc && S.n < S.total) resize(S.total); },
    limited: () => S.locked
  };
})();

// Admin console: sign in with a GitHub token, upload and manage resources.
// Every change is one commit to the repository, made through admin-gh.js.
(() => {
  'use strict';
  const AC = window.ADMIN_CONFIG, GH = window.GH, CFG = window.ICSE_CONFIG;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* ---------- helpers ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const icon = (n) => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const today = () => new Date().toLocaleDateString('en-CA');
  const fmtDate = (d) => { const x = new Date(String(d).length === 10 ? d + 'T00:00:00' : d); return isNaN(x) ? '–' : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); };
  const fmtSize = (kb) => (kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : Math.round(kb) + ' KB');
  const fmtCount = (n) => Number(n || 0).toLocaleString('en-IN');
  function ago(iso) {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    if (s < 86400 * 30) return Math.floor(s / 86400) + ' d ago';
    return fmtDate(iso);
  }
  const PALETTE = ['#7aa2ff', '#5eead4', '#f0abfc', '#86efac', '#fcd34d', '#fdba74', '#67e8f9', '#fda4af', '#c4b5fd', '#f9a8d4'];

  const state = {
    user: null, data: { subjects: [], types: [], resources: [] }, live: {}, opens: {}, exams: {}, watching: {}, headMsg: '',
    sort: { key: 'updated', dir: -1 }, filters: { q: '', subject: '', type: '', year: '', status: '', quick: '' },
    selected: new Set(), tab: 'upload', uploadMode: 'single', last: Date.now(), tax: null, tiers: null, editor: null, urls: []
  };
  const subj = (id) => state.data.subjects.find((s) => s.id === id);
  // Timed exam helpers. The reading logic is shared with the public site (exam.js exposes it as ExamCore).
  const X = () => window.ExamCore || null;
  const examCfg = () => (X() ? X().mergeConfig(CFG.exam || {}, state.data.examDefaults) : (CFG.exam || {}));
  const isPaperType = (t) => !!t && Array.isArray((CFG.exam || {}).types) && CFG.exam.types.includes(t);
  // Types that never have a marking scheme (config exam.noSchemeTypes, default: Previous Year Papers)
  const noSchemeType = (t) => !!t && !!X() && X().noScheme({ type: t }, examCfg());
  const MIN_OK = (n) => Number.isInteger(n) && n >= 20 && n <= 300;
  const MARKS_OK = (n) => Number.isInteger(n) && n >= 10 && n <= 200;
  const fmtMins = (m) => (m >= 60 ? Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '') : m + 'm');
  const codeText = (s) => [s.code, s.altCode].filter(Boolean).join(', ');
  const tierOpts = (autoLabel) => `<option value="">${autoLabel}</option>` + (CFG.tiers || []).map((t) => `<option value="${esc(t.id)}">${esc(t.name)} (${t.min}+ views)</option>`).join('');
  const dlTotal = (r) => (r.downloads || 0) + (state.live[r.id] || 0);
  const openTotal = (r) => (r.opens || 0) + (state.opens[r.id] || 0);
  const examTotal = (r) => (r.exams || 0) + (state.exams[r.id] || 0);
  const watchTotal = (r) => state.watching[r.id] || 0;

  /* ---------- toasts, dialogs ---------- */
  // Problems stay on screen longer than confirmations, and any toast goes away when tapped.
  function toast(msg, opts = {}) {
    const host = $('#toasts');
    const err = opts.error !== undefined ? opts.error : /(could not|cannot|can\u2019t|failed|refus|enter |pick |choose |every |two |needs |must |fix |nothing to|no longer)/i.test(msg);
    const t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg;
    t.setAttribute('role', err ? 'alert' : 'status'); t.title = 'Tap to dismiss';
    t.addEventListener('click', () => t.remove());
    host.appendChild(t); setTimeout(() => t.remove(), err ? 9000 : 4000);
  }

  const modals = [];
  function syncModalLock() {
    if (modals.length) document.documentElement.classList.add('no-scroll');
    else if (!(window.Viewer && Viewer.isOpen && Viewer.isOpen())) document.documentElement.classList.remove('no-scroll');
  }
  function modal(html, { cls = '', closable = true, scroll = false, guardClose = null } = {}) {
    const dlg = document.createElement('div');
    dlg.className = 'dlg' + (scroll ? ' scroll' : ''); dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true');
    dlg.innerHTML = `<div class="dlg-card glass ${cls}">${html}</div>`;
    document.body.appendChild(dlg);
    const m = { el: dlg, card: dlg.firstElementChild, closable, onClose: null };
    m.close = () => {
      const i = modals.indexOf(m); if (i < 0) return;
      modals.splice(i, 1); dlg.remove();
      syncModalLock();
      if (m.onClose) m.onClose();
      if (m.prev && m.prev.focus && document.contains(m.prev)) m.prev.focus({ preventScroll: true });
    };
    // A dismiss attempt via the backdrop or Escape, as opposed to calling m.close() directly. With no guard
    // this just closes, same as before. A guard (e.g. "discard unsaved changes?") runs first and decides
    // for itself whether, and when, to call the proceed function it's given.
    m.requestClose = guardClose ? () => guardClose(m.close) : m.close;
    m.prev = document.activeElement;
    if (closable) dlg.addEventListener('click', (e) => { if (e.target === dlg) m.requestClose(); });
    modals.push(m);
    syncModalLock();
    const f = dlg.querySelector('[autofocus],input,select,textarea,button,a[href]');
    if (f && !(matchMedia && matchMedia('(pointer: coarse)').matches && /^(input|textarea|select)$/i.test(f.tagName))) f.focus({ preventScroll: true });
    return m;
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !modals.length || (window.Viewer && Viewer.isOpen())) return;
    const top = modals[modals.length - 1];
    if (top.closable) { e.preventDefault(); top.requestClose(); }
  });

  function confirmDialog({ title, body, ok = 'Confirm', danger = false, cancel = 'Cancel', setup = null }) {
    return new Promise((resolve) => {
      let answer = false;
      const m = modal(`<h3>${esc(title)}</h3><div class="body">${body || ''}</div>
        <div class="row-acts"><button class="btn" data-no type="button">${esc(cancel)}</button><button class="btn ${danger ? 'danger' : 'btn-primary'}" data-yes type="button" autofocus>${esc(ok)}</button></div>`, { cls: 'mid' });
      m.onClose = () => resolve(answer);
      m.card.querySelector('[data-no]').onclick = () => m.close();
      m.card.querySelector('[data-yes]').onclick = () => { answer = true; m.close(); };
      if (setup) setup(m);
    });
  }
  function showError(err) {
    console.error(err);
    const msg = err && err.message ? err.message : String(err);
    const m = modal(`<h3>That did not work</h3><p>${esc(msg)}</p><div class="row-acts"><button class="btn btn-primary" type="button" autofocus>OK</button></div>`, { cls: 'mid' });
    m.card.querySelector('button').onclick = () => m.close();
  }
  // cancel: true adds a Cancel button for work that only reads (a preview). Saving to GitHub is never cancellable.
  async function withBusy(title, fn, { cancel = false } = {}) {
    const m = modal(`<div class="busy"><div class="spin"></div><div><b>${esc(title)}</b><span data-step>Starting</span><span class="slow" data-slow hidden>Still working. Large PDFs can take a minute, so please keep this tab open.</span></div></div>${cancel ? '<div class="row-acts"><button class="btn" type="button" data-cancel>Cancel</button></div>' : ''}`, { cls: 'mid', closable: false });
    const step = (t) => { const s = m.card.querySelector('[data-step]'); if (s) s.textContent = t; };
    const CANCELLED = {};
    const stop = new Promise((res) => { const b = m.card.querySelector('[data-cancel]'); if (b) b.onclick = () => res(CANCELLED); });
    const slow = setTimeout(() => { const s = m.card.querySelector('[data-slow]'); if (s) s.hidden = false; }, 15000);
    try { const r = await Promise.race([fn(step), stop]); return r === CANCELLED ? undefined : r; } finally { clearTimeout(slow); m.close(); }
  }
  function doneDialog({ title, body, url, again }) {
    const m = modal(`<div class="done">${icon('check')}</div><h3 style="margin-top:8px">${esc(title)}</h3><p>${body}</p>
      <div class="row-acts">${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">View commit</a>` : ''}${again ? `<button class="btn btn-primary" data-again type="button">${esc(again)}</button>` : '<button class="btn btn-primary" data-ok type="button">Done</button>'}</div>`, { cls: 'mid' });
    const b = m.card.querySelector('[data-again],[data-ok]'); b.onclick = () => m.close(); b.focus();
    return m;
  }

  // True while there's a draft that only lives in this tab: subjects/types, tiers or exam defaults with
  // unsaved edits, the Upload tab's in-progress new resource, or an open Edit-resource sheet. Used before
  // anything that would otherwise throw that work away without asking (signing out, idle timeout).
  function hasUnsavedWork() {
    return !!((state.tax && state.tax.dirty) || (state.tiers && state.tiers.dirty) || (state.xd && state.xd.dirty) ||
      (window.ADM_TOOLS && window.ADM_TOOLS.isDirty && window.ADM_TOOLS.isDirty()) ||
      (state.editor && state.editor.isDirty && state.editor.isDirty()) ||
      modals.some((m) => m.editor && m.editor.isDirty && m.editor.isDirty()));
  }

  /* ---------- session ---------- */
  const SS = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } },
    del(k) { try { sessionStorage.removeItem(k); } catch { /* ignore */ } }
  };
  let lastSaved = 0;
  const touch = () => { state.last = Date.now(); if (state.last - lastSaved > 5000) { lastSaved = state.last; SS.set('icse:adm:last', String(state.last)); } };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => document.addEventListener(ev, touch, { passive: true, capture: true }));
  // Idle timeout. With nothing unsaved this signs out immediately, same as before. With unsaved work it
  // warns first and counts down, so inactivity can still force a sign-out (the whole point of this timer)
  // without silently discarding a draft the moment it's noticed.
  let idleWarnShowing = false;
  function idleWarn(unsaved) {
    idleWarnShowing = true;
    let left = 30;
    const m = modal(`<h3>Still there?</h3><div class="body"><p>${unsaved ? 'You have unsaved changes that will be lost if you\u2019re signed out.' : 'For safety you are signed out after ' + AC.idleMinutes + ' minutes of inactivity. You will come back to the same tab.'} Signing out in <b data-el="secs">${left}</b>s.</p></div>
      <div class="row-acts"><button class="btn btn-primary" type="button" data-stay autofocus>Stay signed in</button></div>`, { cls: 'mid', closable: false });
    const secs = m.card.querySelector('[data-el="secs"]');
    const timer = setInterval(() => {
      left--; if (secs) secs.textContent = left;
      if (left <= 0) { clearInterval(timer); idleWarnShowing = false; m.close(); signOut('Signed out after inactivity.'); }
    }, 1000);
    m.card.querySelector('[data-stay]').onclick = () => { clearInterval(timer); idleWarnShowing = false; touch(); m.close(); };
  }
  setInterval(() => {
    if (!state.user || idleWarnShowing) return;
    if (Date.now() - state.last > AC.idleMinutes * 60000) idleWarn(hasUnsavedWork());
  }, 10000);

  function showLogin(msg) {
    $('#console').hidden = true; $('#login').hidden = false;
    const e = $('#loginErr'); e.hidden = !msg; e.textContent = msg || '';
    $('#tokenIn').value = ''; $('#tokenIn').focus();
  }
  function signOut(msg) {
    GH.signOut(); SS.del('icse:adm:t'); SS.del('icse:adm:last');
    window.dispatchEvent(new Event('adm:signout'));   // the Analytics tab drops its Google access
    state.user = null; state.selected.clear();
    while (modals.length) modals[modals.length - 1].close();
    if (window.Viewer && Viewer.isOpen()) Viewer.close();
    if (state.editor) { state.editor.destroy(); state.editor = null; }
    state.urls.forEach((u) => URL.revokeObjectURL(u)); state.urls = [];
    showLogin(msg);
  }

  async function signIn(token) {
    const { user } = await GH.verify(token);
    state.user = user; SS.set('icse:adm:t', token); touch();
    $('#who').textContent = 'Signed in as ' + user.login;
    $('#login').hidden = true; $('#console').hidden = false;
    await reload();
    show(tabFromHash() || SS.get('icse:adm:tab') || 'upload', { replace: true });
    loadCounts(); refreshHead();
  }

  let examDates = new Map(), examsRaw = null, examsLoaded = false;
  function indexExamDates(d) {
    examsRaw = d || null;
    const tz = (d && d.timezone) || '+05:30', nowMs = Date.now(), m = new Map();
    (d && Array.isArray(d.papers) ? d.papers : []).forEach((p) => {
      if (!p || !p.date || !Array.isArray(p.siteSubjects)) return;
      const startMs = Date.parse(`${p.date}T${p.time || '10:15'}:00${tz}`);
      if (isNaN(startMs)) return;
      const rank = startMs > nowMs ? startMs : 9e15 + startMs;
      p.siteSubjects.forEach((sid) => {
        const prev = m.get(sid);
        if (prev === undefined || rank < prev) m.set(sid, rank);
      });
    });
    examDates = m;
  }
  async function loadExamDates(force = false) {
    if (examsLoaded && !force) return;
    examsLoaded = true;
    try {
      const r = await fetch('/data/exams.json?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return;
      indexExamDates(await r.json());
      if (state.sort.key === 'soonest') renderLibrary();
    } catch { /* offline or missing exams.json */ }
  }

  /* ---------- data ---------- */
  async function reload() {
    const { data } = await GH.readJson();
    state.data = data; if (CFG.applyTiers) CFG.applyTiers(data);
    loadExamDates();
    renderAll();
  }
  async function loadCounts(force = false) {
    const c = CFG.counter, C = window.ICSE_COUNTER; if (!c || !c.enabled || !C || !C.ready()) return;
    const ttl = (c.cacheMinutes || 10) * 6e4;
    let cDl = null, cAct = null;
    try { cDl = JSON.parse(localStorage.getItem('icse:counts2')); } catch { /* none */ }
    try { cAct = JSON.parse(localStorage.getItem('icse:counts3')); } catch { /* none */ }
    const dlFresh = !force && cDl && Date.now() - cDl.t < ttl;
    const actFresh = !force && cAct && Date.now() - cAct.t < ttl;
    if (dlFresh) state.live = cDl.v || {};
    if (actFresh) { state.opens = cAct.o || {}; state.exams = cAct.e || {}; }
    const soft = (p) => Promise.resolve(p).catch(() => null);   // one failing counter must not block the others
    const [v, a, w] = await Promise.all([
      dlFresh ? Promise.resolve(null) : soft(C.fetchAll()),
      actFresh ? Promise.resolve(null) : (C.fetchActivity ? soft(C.fetchActivity()) : Promise.resolve(null)),
      C.fetchWatching ? soft(C.fetchWatching(force)) : Promise.resolve(null)
    ]);
    if (v) { state.live = v; try { localStorage.setItem('icse:counts2', JSON.stringify({ t: Date.now(), v })); } catch { /* ignore */ } }
    else if (!dlFresh && cDl) state.live = cDl.v || {};
    if (a) { state.opens = a.opens || {}; state.exams = a.exams || {}; try { localStorage.setItem('icse:counts3', JSON.stringify({ t: Date.now(), o: state.opens, e: state.exams })); } catch { /* ignore */ } }
    else if (!actFresh && cAct) { state.opens = cAct.o || {}; state.exams = cAct.e || {}; }
    if (w && w.counts) { state.watching = w.counts; if (w.stale && w.stale.length && C.pruneWatching) C.pruneWatching(w.stale); }
    renderLibrary();
  }
  async function refreshWatching(force = false) {
    const c = CFG.counter, C = window.ICSE_COUNTER;
    if (!state.user || !c || !c.enabled || !C || !C.ready() || !C.fetchWatching) return;
    const w = await C.fetchWatching(force);
    if (w && w.counts) { state.watching = w.counts; if (w.stale && w.stale.length && C.pruneWatching) C.pruneWatching(w.stale); if (state.tab === 'library') renderLibrary(); }
  }
  setInterval(() => { if (state.user && state.tab === 'library' && !document.hidden) refreshWatching(true); }, 45000);
  async function refreshHead() {
    try {
      const h = await GH.history(1);
      state.headMsg = h[0] ? h[0].message.split('\n')[0] : '';
    } catch { state.headMsg = ''; }
    const b = $('#undoBtn'), ok = state.headMsg.startsWith(AC.commitPrefix);
    b.disabled = !ok;
    b.title = ok ? 'Undo: ' + state.headMsg.replace(AC.commitPrefix, '').trim() : 'The latest commit was not made by this page';
  }

  const ORDER = ['id', 'title', 'subject', 'class', 'type', 'year', 'file', 'pages', 'size_kb', 'added', 'updated', 'downloads', 'tier', 'draft', 'rev', 'description', 'tags', 'minutes', 'marks', 'msFrom'];
  function tidy(r) {
    const o = {};
    ORDER.forEach((k) => {
      let v = r[k];
      if (k === 'tier') { v = r.tier || (r.popular === true ? (CFG.tiers[0] || {}).id : ''); if (!v) return; }   // the old "popular" flag becomes the lowest tier
      if (k === 'draft' && !v) return;
      if ((k === 'pages' || k === 'size_kb' || k === 'updated') && !v) return;
      if (k === 'rev' && !(v > 1)) return;
      if (k === 'downloads') v = v || 0;
      if (k === 'description') v = v || '';
      if (k === 'tags') v = v || [];
      if (k === 'class') v = v || 'X';
      if (v === undefined) return;
      o[k] = v;
    });
    Object.keys(r).forEach((k) => { if (!(k in o) && !ORDER.includes(k) && !k.startsWith('_') && k !== 'subject_name' && k !== 'accent' && k !== 'popular') o[k] = r[k]; });
    return o;
  }

  // Re-reads the newest list from GitHub, applies the change to it, and commits.
  // After a save, check the public site until it serves the new list, so you can see when a change is live.
  let deployTimer = 0;
  function watchDeploy(expected) {
    const chip = $('#deployChip'); if (!chip) return;
    clearTimeout(deployTimer);
    const want = JSON.stringify(expected), t0 = Date.now();
    const set = (cls, txt, title) => { chip.hidden = false; chip.className = 'chip dep ' + cls; chip.textContent = txt; chip.title = title || ''; };
    set('busy', 'Deploying\u2026', 'Waiting for the site to show your change. This usually takes 1 to 2 minutes.');
    const tick = async () => {
      if (!state.user) return;
      try {
        const r = await fetch('/' + AC.dataPath + '?cb=' + Date.now(), { cache: 'no-store' });
        if (r.ok && JSON.stringify(await r.json()) === want) { set('ok', 'Live on the site \u2713', 'The public site now shows your change.'); deployTimer = setTimeout(() => { chip.hidden = true; }, 90000); return; }
      } catch { /* offline or not deployed yet: keep checking */ }
      if (Date.now() - t0 > 8 * 60000) { set('warn', 'Not live yet', 'Still not showing after 8 minutes. Check the deployment in Cloudflare Pages.'); return; }
      deployTimer = setTimeout(tick, 15000);
    };
    deployTimer = setTimeout(tick, 8000);
  }
  async function commitMutation(message, mutate, { upserts = [], deletes = [] } = {}, step = () => {}) {
    step('Reading the latest list');
    const { data } = await GH.readJson();
    const next = mutate(structuredClone(data));
    next.resources = next.resources.map(tidy);
    const text = JSON.stringify(next, null, 2) + '\n';
    const c = await GH.commit({
      message: `${AC.commitPrefix} ${message}`,
      upserts: upserts.concat([{ path: GH.repoPath(AC.dataPath), text }]),
      deletes, onStep: step
    });
    state.data = next; state.headMsg = `${AC.commitPrefix} ${message}`;
    if (CFG.applyTiers) CFG.applyTiers(next);
    renderAll(); refreshHead(); watchDeploy(next);
    return c;
  }
  const pdfUrl = (id) => `/${AC.pdfDir}/${id}.pdf`;
  const fileOwner = (path) => state.data.resources.find((r) => r.file === path);   // who already uses this PDF path
  const filePath = (r) => GH.repoPath(String(r.file).replace(/^\//, ''));

  /* ---------- guess from file name ---------- */
  // Words that point to a subject. Subject ids and name words are always tried as well.
  const ALIAS = {
    maths: ['math', 'maths', 'mathematics'], physics: ['phy', 'physics'], chemistry: ['chem', 'chemistry'], biology: ['bio', 'biology'],
    englishlang: ['eng', 'english', 'lang', 'language'], englishlit: ['eng', 'english', 'lit', 'literature'],
    history: ['hist', 'history', 'civics'], geography: ['geo', 'geography'], computer: ['comp', 'computer', 'java', 'cs'],
    hindi: ['hindi'], commercialstudies: ['commercial', 'commerce'], economics: ['eco', 'economic', 'economics']
  };
  // Most specific rules first, so "specimen" is never mistaken for "sample".
  // Each rule lists the type names it can map to; the first one that exists in your list is used.
  const TYPE_RULES = [
    [/specimen/, ['Specimen Papers']],
    [/question[ -]?bank|\bqb\b/, ['Question Banks']],
    [/sample|mock|practice/, ['Sample Papers']],
    [/solution|answers?\b|answer key/, ['Solutions']],
    [/previous[ -]?year|pyqs?\b|\bboard\b|past paper/, ['Previous Year Papers', 'Question Papers']],
    [/notes?\b|summary|revision|chapter/, ['Notes']],
    [/\bqp\b|question|papers?\b/, ['Previous Year Papers', 'Question Papers']]
  ];
  function guess(filename) {
    const base = filename.replace(/\.pdf$/i, '');
    const text = base.toLowerCase().replace(/[_\-.]+/g, ' ');
    const tokens = text.split(/[^a-z0-9]+/).filter(Boolean);

    // Subject: the one that matches the most words wins (so "English Literature" beats "English Language").
    let subject = '', best = 0;
    for (const s of state.data.subjects) {
      const keys = new Set([s.id, ...s.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3), ...(ALIAS[s.id] || [])]);
      const codes = [s.code, s.altCode].filter(Boolean).map((c) => String(c).toLowerCase());
      // an exact subject code (011, ENG1, 861, CTA ...) in the file name is the strongest signal
      const hits = new Set(tokens.filter((t) => keys.has(t))).size + (tokens.some((t) => codes.includes(t)) ? 5 : 0);
      if (hits > best) { best = hits; subject = s.id; }
    }

    // Type: a type the file name spells out in full (including types you added) wins, then the rules above.
    const types = state.data.types;
    let type = types.filter((t) => text.includes(t.toLowerCase().replace(/s$/, ''))).sort((x, y) => y.length - x.length)[0] || '';
    if (!type) {
      for (const [rx, names] of TYPE_RULES) {
        if (!rx.test(text)) continue;
        const hit = names.find((n) => types.includes(n));
        if (hit) { type = hit; break; }
      }
    }

    const years = text.match(/\b(19|20)\d{2}\b/g);
    const year = years ? Number(years[years.length - 1]) : '';
    const title = base.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b([a-z])([a-z]*)/g, (m, a, b) => a.toUpperCase() + b);
    return { title, subject, type, year };
  }

  async function inspectPdf(file) {
    if (file.size > AC.maxPdfMB * 1048576) throw new Error(`This file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${AC.maxPdfMB} MB. Compress it, or raise maxPdfMB in admin-config.js (GitHub allows up to 100 MB).`);
    if (file.size < 100) throw new Error('This file is empty.');
    const magic = String.fromCharCode(...new Uint8Array(await file.slice(0, 5).arrayBuffer()));
    if (magic !== '%PDF-') throw new Error('This is not a real PDF. A file can end in .pdf without being one.');
    const buf = new Uint8Array(await file.arrayBuffer());
    const pdfjsLib = await window.ICSE_LOAD.pdfjs();
    let doc;
    try { doc = await pdfjsLib.getDocument({ data: buf }).promise; }
    catch (e) { throw new Error(e && e.name === 'PasswordException' ? 'This PDF is password protected. Remove the password first.' : 'This PDF could not be opened. It may be damaged.'); }
    const pages = doc.numPages;
    const text = await pagesText(doc);
    doc.destroy();
    let exam = null;
    try { if (X()) exam = X().infoFromPages(text, (CFG.exam || {}).schemeWords); } catch { exam = null; }
    return { pages, text, exam, size_kb: Math.max(1, Math.round(file.size / 1024)) };
  }
  // Reads the text of up to 60 pages. Scanned PDFs come back (almost) empty.
  async function pagesText(doc, max = 60) {
    const out = [];
    for (let i = 1; i <= Math.min(doc.numPages, max); i++) {
      try { const tc = await (await doc.getPage(i)).getTextContent(); out.push(tc.items.map((it) => it.str).join(' ')); }
      catch { out.push(''); }
    }
    return out;
  }
  async function loadPdfText(blob) {
    const pdfjsLib = await window.ICSE_LOAD.pdfjs();
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    const t = await pagesText(doc); doc.destroy(); return t;
  }

  /* ---------- shared upload helpers ---------- */
  function patternedTitle(subjectId, type, year, fallback) {
    const sj = subj(subjectId);
    if (sj && year && /^(Specimen Papers|Previous Year Papers)$/.test(type)) {
      return `ICSE ${type === 'Specimen Papers' ? 'SPECIMEN ' : ''}${year} ${sj.name}`;
    }
    return fallback || '';
  }
  function makeBaseId({ subject, year, type, title }) {
    const parts = [subject, isNaN(year) || !year ? '' : year].filter(Boolean);
    if (parts.length === 2) {
      const t = type && type !== 'Question Papers' ? slug(type.replace(/s$/, '')) : '';
      return slug(parts.join('-') + (t ? '-' + t : ''));
    }
    return slug(title).slice(0, 48) || 'resource';
  }
  function typePillLabel(t) {
    return t === 'Previous Year Papers' ? 'Previous Year Papers (PYQ)' : t;
  }

  /* ---------- editor (used for new uploads and for editing) ---------- */
  function createEditor(host, { mode, res, onSaved, onSwitchBulk }) {
    const edit = mode === 'edit';
    const st = { file: null, pdf: null, url: null, autoId: !edit, guessed: false };
    host.innerHTML = `
    <div class="ed">
      <div class="ed-main">
        <div class="drop${edit ? ' compact' : ''}" tabindex="0" role="button" data-el="drop" aria-label="${edit ? 'Replace the PDF' : 'Choose a PDF'}">
          ${icon('upload')}<b>${edit ? 'Replace the PDF' : 'Drop a PDF here, or click to choose'}</b>
          <span>${edit ? 'Optional. One PDF, up to ' + AC.maxPdfMB + ' MB' : 'Drop one PDF, or multiple PDFs to switch to bulk upload (up to ' + AC.maxPdfMB + ' MB each)'}</span>
          <input type="file" accept="application/pdf,.pdf" ${edit ? '' : 'multiple'} hidden data-el="file">
        </div>
        <div class="fileinfo glass" data-el="info" ${edit ? '' : 'hidden'}>
          ${icon('file')}<div class="nm"><b data-el="fname"></b><span data-el="fmeta"></span></div>
          <button class="btn sm" type="button" data-el="suggest" ${edit ? '' : 'hidden'}>Suggest from PDF</button>
          <button class="btn sm" type="button" data-el="clear" hidden>Remove</button>
        </div>
        <p class="note" data-el="guessNote" hidden>Fields marked \u201cfrom file name\u201d were guessed. Check each one; the mark goes away when you edit it.</p>
        <form class="fields glass" data-el="form" novalidate>
          <div class="field full"><label for="${'t' + uid}">Title</label><input type="text" id="${'t' + uid}" data-f="title" maxlength="120"></div>
          <div class="field"><label>Subject</label><select data-f="subject"></select></div>
          <div class="field"><label>Type</label><select data-f="type"></select></div>
          <div class="field"><label>Year</label><input type="number" data-f="year" min="1990" max="2100" inputmode="numeric"></div>
          <div class="field"><label>Class</label><input type="text" data-f="cls" maxlength="6" value="X"></div>
          <div class="field"><label>Added on</label><input type="date" data-f="added"></div>
          <div class="field"><label>Badge</label><select data-f="tier">${tierOpts('Automatic (by views)')}</select><div class="sub">A paper shows only its highest tier. This sets the lowest it can show.</div></div>
          <div class="field full"><label>Link name (share link)</label><input type="text" data-f="id" maxlength="80" spellcheck="false" ${edit ? 'disabled' : ''}><div class="sub" data-el="idSub"></div></div>
          <div class="field full"><label>Description</label><textarea data-f="desc" maxlength="240" placeholder="One line about what is inside."></textarea><div class="sub" data-el="descSub"></div></div>
          <div class="field full xbox" data-el="xbox" hidden>
            <label>Timed exam</label>
            <div class="xgrid">
              <label class="xf"><span>Writing time (minutes)</span><input type="number" data-f="xmin" min="20" max="300" inputmode="numeric" placeholder="Auto"></label>
              <label class="xf"><span>Total marks</span><input type="number" data-f="xmarks" min="10" max="200" inputmode="numeric" placeholder="Auto"></label>
              <label class="xf"><span>Marking scheme</span><select data-f="xms"><option value="auto">Auto, the site finds it</option><option value="page">Starts on page</option><option value="none">This paper has none</option></select></label>
              <label class="xf" data-el="xpg" hidden><span>Scheme starts on page</span><input type="number" data-f="xpage" min="2" inputmode="numeric" placeholder="e.g. 13"></label>
            </div>
            <div class="sub" data-el="xnos" hidden></div>
            <div class="xrow"><button class="btn sm" type="button" data-el="xscan">${icon('timer')}Read from the PDF</button><span class="sub" data-el="xnote"></span></div>
            <div class="sub">Filled boxes are fixed for students. Empty boxes are worked out when they start the exam: the site reads the PDF, then uses the subject defaults.</div>
          </div>
          <div class="field full"><label>Tags</label><input type="text" data-f="tags" placeholder="board, paper, algebra"><div class="kw" data-el="kw"></div><div class="sub">Separate with commas. Tags make search find this resource.</div></div>
        </form>
        <ul class="issues" data-el="issues" aria-live="polite"></ul>
        <div class="ed-actions" data-el="actions"></div>
      </div>
      <aside class="ed-side prev">
        <h3>How it looks on the site</h3>
        <div data-el="preview"></div>
        <p class="hint">${edit ? 'Saving creates one commit on GitHub. The site updates after Cloudflare Pages redeploys.' : 'Publishing creates one commit on GitHub. The site updates after Cloudflare Pages redeploys, usually in 1 to 2 minutes.'}</p>
      </aside>
    </div>`;
    const el = (n) => host.querySelector(`[data-el="${n}"]`);
    const f = {}; $$('[data-f]', host).forEach((n) => { f[n.dataset.f] = n; });
    const draftNow = () => !!(res && res.draft);

    // selects
    f.subject.innerHTML = '<option value="">Choose a subject</option>' + state.data.subjects.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    f.type.innerHTML = '<option value="">Choose a type</option>' + state.data.types.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    if (edit) {
      if (res.subject && !subj(res.subject)) f.subject.insertAdjacentHTML('beforeend', `<option value="${esc(res.subject)}">${esc(res.subject)} (missing)</option>`);
      if (res.type && !state.data.types.includes(res.type)) f.type.insertAdjacentHTML('beforeend', `<option value="${esc(res.type)}">${esc(res.type)} (missing)</option>`);
      f.title.value = res.title || ''; f.subject.value = res.subject || ''; f.type.value = res.type || '';
      f.year.value = res.year || ''; f.cls.value = res['class'] || 'X'; f.added.value = res.added || today();
      f.xmin.value = res.minutes > 0 ? res.minutes : ''; f.xmarks.value = res.marks > 0 ? res.marks : '';
      if (Number.isInteger(res.msFrom)) { f.xms.value = res.msFrom === 0 ? 'none' : 'page'; f.xpage.value = res.msFrom > 0 ? res.msFrom : ''; }
      f.tier.value = res.tier || (res.popular === true ? (CFG.tiers[0] || {}).id : '') || ''; f.id.value = res.id; f.desc.value = res.description || ''; f.tags.value = (res.tags || []).join(', ');
      el('fname').textContent = res.file.split('/').pop();
      el('fmeta').textContent = [res.pages && plural(res.pages, 'page'), res.size_kb && fmtSize(res.size_kb)].filter(Boolean).join(', ');
    } else { f.added.value = today(); }

    const val = () => ({
      title: f.title.value.trim(), subject: f.subject.value, type: f.type.value, year: parseInt(f.year.value, 10),
      cls: f.cls.value.trim() || 'X', added: f.added.value, tier: f.tier.value, id: f.id.value.trim(),
      description: f.desc.value.trim(), tags: f.tags.value.split(',').map((s) => s.trim()).filter(Boolean),
      xmin: parseInt(f.xmin.value, 10), xmarks: parseInt(f.xmarks.value, 10), xms: f.xms.value, xpage: parseInt(f.xpage.value, 10)
    });
    // What gets stored on the resource. Anything left empty is simply not stored, so the site works it out itself.
    const examFields = (v) => {
      if (!isPaperType(v.type)) return { minutes: undefined, marks: undefined, msFrom: undefined };
      return {
        minutes: MIN_OK(v.xmin) ? v.xmin : undefined,
        marks: MARKS_OK(v.xmarks) ? v.xmarks : undefined,
        msFrom: noSchemeType(v.type) ? undefined : v.xms === 'none' ? 0 : v.xms === 'page' && v.xpage >= 2 ? v.xpage : undefined
      };
    };

    function baseId(v) {
      const parts = [v.subject, isNaN(v.year) ? '' : v.year].filter(Boolean);
      if (parts.length === 2) { const t = v.type && v.type !== 'Question Papers' ? slug(v.type.replace(/s$/, '')) : ''; return slug(parts.join('-') + (t ? '-' + t : '')); }
      return slug(v.title).slice(0, 48) || 'resource';
    }
    const taken = (id) => state.data.resources.some((r) => r.id === id && (!edit || r.id !== res.id)) || (!edit && !!fileOwner(pdfUrl(id)));
    function uniqueId(base) { let id = base, n = 2; while (taken(id)) id = base + '-' + n++; return id; }

    function check(forLive) {
      const v = val(), errors = [], warnings = [];
      const miss = (msg) => (forLive ? errors : warnings).push(forLive ? msg : msg + ' (needed to publish)');
      if (!edit && !st.file) errors.push('Choose a PDF file.');
      if (!v.title) errors.push('Add a title.');
      if (!v.subject) miss('Pick a subject.');
      else if (!subj(v.subject)) errors.push(`The subject “${v.subject}” does not exist. Add it under Subjects and types, or pick another.`);
      if (!v.type) miss('Pick a type.');
      else if (!state.data.types.includes(v.type)) errors.push(`The type “${v.type}” does not exist. Add it under Subjects and types, or pick another.`);
      if (isNaN(v.year)) miss('Enter the year.');
      else if (v.year < 1990 || v.year > 2100) errors.push('Enter a year between 1990 and 2100.');
      else if (v.year > new Date().getFullYear() + 1) warnings.push(`The year ${v.year} is in the future.`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.added)) errors.push('Pick the date this was added.');
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.id)) errors.push('The link name can use lowercase letters, numbers and single hyphens.');
      else if (taken(v.id)) errors.push(`The link name “${v.id}” is already used by another resource.`);
      if (v.title && state.data.resources.some((r) => r.title.trim().toLowerCase() === v.title.toLowerCase() && (!edit || r.id !== res.id))) warnings.push('Another resource already has this title.');
      if (isPaperType(v.type)) {
        if (!isNaN(v.xmin) && !MIN_OK(v.xmin)) errors.push('Writing time must be a whole number of minutes from 20 to 300.');
        if (!isNaN(v.xmarks) && !MARKS_OK(v.xmarks)) errors.push('Total marks must be a whole number from 10 to 200.');
        if (v.xms === 'page' && !noSchemeType(v.type)) {
          const last = st.pdf ? st.pdf.pages : res && res.pages;
          if (!(v.xpage >= 2)) errors.push('Enter the page where the marking scheme starts (page 2 or later), or pick another option.');
          else if (last && v.xpage > last) errors.push(`The marking scheme cannot start on page ${v.xpage}. The PDF has ${last} pages.`);
        }
      }
      if (!v.description) warnings.push('There is no description. Cards look better with one line.');
      if (!v.tags.length) warnings.push('There are no tags, so search will rely on the title only.');
      return { v, errors, warnings };
    }

    function previewHtml(v) {
      const s = subj(v.subject), accent = s ? s.accent : '#ffffff';
      const isNewB = v.added && (Date.now() - new Date(v.added + 'T00:00:00')) / 864e5 <= CFG.newDays;
      const pages = st.pdf ? st.pdf.pages : res && res.pages, size = st.pdf ? st.pdf.size_kb : res && res.size_kb;
      return `<article class="card glass gh" style="--accent:${esc(accent)}">
        <div class="tags"><span class="sj"><i class="dot"></i>${esc(s ? s.name : 'Subject')}</span><span class="ty">${esc(v.type || 'Type')}</span>${isNewB ? '<span class="badge new">New</span>' : ''}${(() => { const t = CFG.tierOf({ tier: v.tier }, (res && openTotal(res)) || 0); return t ? `<span class="badge pop t-${esc(t.id)}">${esc(t.name)}</span>` : ''; })()}</div>
        <h3><a>${esc(v.title || 'Untitled resource')}</a></h3>
        <p class="desc">${esc(v.description || 'Your description appears here.')}</p>
        <div class="facts"><span>Class ${esc(v.cls)}, ${isNaN(v.year) ? 'year' : v.year}</span>${s && codeText(s) ? `<span>Code ${esc(codeText(s))}</span>` : ''}${pages ? `<span>${plural(pages, 'page')}</span>` : ''}${size ? `<span>${fmtSize(size)}</span>` : ''}<span>${fmtCount(res ? dlTotal(res) : 0)} downloads</span><span>${fmtCount(res ? openTotal(res) : 0)} opens</span>${isPaperType(v.type) || (res && examTotal(res) > 0) ? `<span>${fmtCount(res ? examTotal(res) : 0)} exams</span>` : ''}</div>
        <div class="acts"><span class="btn">${icon('read')}Read</span><span class="btn btn-primary">${icon('download')}Download</span></div>
      </article>`;
    }

    let touched = false;
    // Mark the fields that block saving, next to where you type, not only in the list below the form
    function markInvalid(forLive) {
      const v = val(), idv = f.id.value.trim();
      const bad = (n, on) => n.setAttribute('aria-invalid', on && touched ? 'true' : 'false');
      bad(f.title, !v.title);
      bad(f.subject, !v.subject ? forLive : !subj(v.subject));
      bad(f.type, !v.type ? forLive : !state.data.types.includes(v.type));
      bad(f.year, isNaN(v.year) ? forLive : (v.year < 1990 || v.year > 2100));
      bad(f.added, !/^\d{4}-\d{2}-\d{2}$/.test(v.added));
      bad(f.id, !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(idv) || taken(idv));
      bad(f.xmin, !isNaN(v.xmin) && !MIN_OK(v.xmin));
      bad(f.xmarks, !isNaN(v.xmarks) && !MARKS_OK(v.xmarks));
      bad(f.xpage, v.xms === 'page' && !noSchemeType(v.type) && !(v.xpage >= 2));
      el('drop').classList.toggle('bad', touched && !edit && !st.file && forLive);
    }
    function render() {
      const v = val();
      if (st.autoId && !edit) { f.id.value = uniqueId(baseId(v)); }
      const { errors, warnings } = check(edit && !draftNow());
      const idv = f.id.value.trim();
      const sub = el('idSub');
      if (!idv) { sub.className = 'sub'; sub.textContent = ''; }
      else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(idv)) { sub.className = 'sub bad'; sub.textContent = 'Use lowercase letters, numbers and single hyphens.'; }
      else if (taken(idv)) { sub.className = 'sub bad'; sub.textContent = 'Already used. Pick another.'; }
      else { sub.className = 'sub ok'; sub.textContent = edit ? 'The link name cannot change, so shared links keep working.' : (st.autoId ? 'Made from subject, year and type; type here to use your own. ' : '') + 'It cannot change after publishing. Link: ' + location.origin + CFG.basePath + '?file=' + idv; }
      const paper = isPaperType(v.type), cfg = examCfg();
      el('xbox').hidden = !paper;
      const nos = noSchemeType(v.type);
      el('xpg').hidden = nos || f.xms.value !== 'page';
      f.xms.disabled = nos;
      el('xnos').hidden = !nos;
      if (nos) el('xnos').textContent = v.type + ' have no marking scheme, so nothing is hidden during the exam. The marking scheme setting does not apply.';
      if (paper && X()) {
        f.xmin.placeholder = 'Auto, default ' + X().defaultMinutes({ subject: v.subject }, cfg);
        f.xmarks.placeholder = 'Auto, default ' + X().defaultTotal(v.subject, cfg);
      }
      el('preview').innerHTML = previewHtml(val());
      markInvalid(edit && !draftNow());
      // only show messages after the user has started typing or chose a file
      const list = touched ? errors.map((m) => `<li class="e">${icon('alert')}<span>${esc(m)}</span></li>`).concat(warnings.map((m) => `<li class="w">${icon('alert')}<span>${esc(m)}</span></li>`)) : [];
      el('issues').innerHTML = list.join('');
    }
    const onInput = (e) => {
      touched = true;
      if (e.target === f.id) st.autoId = false;
      const fld = e.target.closest && e.target.closest('.field'); if (fld) fld.classList.remove('guessed');
      render();
    };
    host.addEventListener('input', onInput); host.addEventListener('change', onInput);

    // ----- keyword and description suggestions, worked out locally from the PDF text -----
    st.result = null; st.lastDesc = ''; st.suggest = [];
    const kwBox = el('kw'), descSub = el('descSub');
    const curTags = () => f.tags.value.split(',').map((x) => x.trim()).filter(Boolean);
    const kwOpts = () => { const v = val(); return { subject: subj(v.subject) || null, type: v.type, year: isNaN(v.year) ? '' : v.year, title: v.title }; };
    function drawChips() {
      const have = new Set(curTags().map((x) => x.toLowerCase()));
      const left = st.suggest.filter((x) => !have.has(x.toLowerCase()) && !(noSchemeType(val().type) && /marking scheme|answer key/i.test(x)));
      kwBox.innerHTML = left.length
        ? '<span class="kw-l">Suggested from the PDF</span>' + left.map((x) => `<button type="button" class="chip" data-kw="${esc(x)}">${icon('plus')}${esc(x)}</button>`).join('') + (left.length > 1 ? '<button type="button" class="chip" data-kwall>Add all</button>' : '')
        : '';
    }
    function writeDesc(force) {
      if (!st.result || !st.result.hasText) return;
      const o = kwOpts();
      const nos = noSchemeType(o.type);
      const d = KW.describe({ subjectName: o.subject ? o.subject.name : '', type: o.type, year: o.year, topics: st.result.topics, marking: st.result.marking && !nos, answerKey: st.result.answerKey && !nos });
      if (force || !f.desc.value.trim() || f.desc.value === st.lastDesc) { f.desc.value = d; st.lastDesc = d; descSub.textContent = 'Written from the PDF. Edit it if you like.'; }
    }
    function analyze(pages, force, keepDesc) {
      const r = st.result = KW.analyze(pages, kwOpts());
      if (noSchemeType(kwOpts().type)) { r.marking = false; r.answerKey = false; r.tags = r.tags.filter((t) => !/marking scheme|answer key/i.test(t)); }
      if (!r.hasText) {
        st.suggest = []; kwBox.innerHTML = '<span class="sub bad">This PDF has no readable text, so it looks scanned. Keywords and a description cannot be suggested. Add tags by hand.</span>';
        descSub.textContent = ''; return;
      }
      st.suggest = r.tags;
      if (force) { const have = new Set(curTags().map((x) => x.toLowerCase())); f.tags.value = curTags().concat(r.tags.slice(0, 6).filter((x) => !have.has(x))).join(', '); }
      else if (!curTags().length) f.tags.value = r.tags.slice(0, 6).join(', ');
      writeDesc(force && !keepDesc); drawChips(); touched = true; render();
    }
    kwBox.addEventListener('click', (e) => {
      const one = e.target.closest('[data-kw]'), all = e.target.closest('[data-kwall]');
      if (!one && !all) return;
      const have = new Set(curTags().map((x) => x.toLowerCase()));
      const add = one ? [one.dataset.kw] : st.suggest.filter((x) => !have.has(x.toLowerCase()));
      f.tags.value = curTags().concat(add).join(', '); drawChips(); touched = true; render();
    });
    f.tags.addEventListener('input', drawChips);
    ['subject', 'type', 'year', 'title'].forEach((k) => f[k].addEventListener('input', () => { if (f.desc.value === st.lastDesc) writeDesc(false); }));
    f.subject.addEventListener('change', () => { if (f.desc.value === st.lastDesc) writeDesc(false); });
    f.type.addEventListener('change', () => { if (f.desc.value === st.lastDesc) writeDesc(false); });
    el('suggest').addEventListener('click', async () => {
      try {
        let pages = st.pdf && st.pdf.text;
        if (!pages) {
          pages = await withBusy('Reading the PDF', async (step) => { step('Fetching it from GitHub'); return loadPdfText(await GH.fetchBlob(res.file)); });
        }
        let keepDesc = false;
        if (f.desc.value.trim() && f.desc.value !== st.lastDesc) {
          keepDesc = !(await confirmDialog({ title: 'Replace your description?', body: '<p>You wrote this description yourself. Suggest from PDF can write a new one over it. Tags are only ever added, never removed.</p>', ok: 'Replace description', cancel: 'Keep mine' }));
        }
        analyze(pages, true, keepDesc);
        toast(st.result.hasText ? 'Suggestions added' : 'No readable text in this PDF');
      } catch (e) { showError(e); }
    });

    // ----- time allowed, total marks and marking scheme page, read from the PDF text -----
    // Same reading as the public site, so what you see here is what a student's exam will use.
    const xnote = el('xnote');
    function applyExam(info, force) {
      st.examInfo = info;
      if (!info) { xnote.className = 'sub'; xnote.textContent = ''; return; }
      const v = val(), cfg = examCfg();
      const lockable = X() && X().hasScheme({ type: v.type, year: v.year }, cfg);
      if (info.minutes && (force || !f.xmin.value)) f.xmin.value = info.minutes;
      if (info.marks && (force || !f.xmarks.value)) f.xmarks.value = info.marks;
      const nos = noSchemeType(v.type);
      if (info.scheme && lockable && !nos && (force || f.xms.value === 'auto')) { f.xms.value = 'page'; f.xpage.value = info.scheme; }
      const found = [], missing = [];
      (info.minutes ? found : missing).push(info.minutes ? 'time ' + fmtMins(info.minutes) : 'time');
      (info.marks ? found : missing).push(info.marks ? info.marks + ' marks' : 'marks');
      if (nos) { /* no marking scheme for this type: nothing to report */ }
      else if (info.scheme) found.push('marking scheme from page ' + info.scheme + (lockable ? '' : ' (not hidden: only specimen papers from ' + (cfg.schemeFromYear || 2025) + ' are)'));
      else if (lockable && !nos) missing.push('marking scheme');
      xnote.className = 'sub ' + (missing.length ? 'bad' : 'ok');
      xnote.textContent = (found.length ? 'Read from the PDF: ' + found.join(', ') + '. ' : '') + (missing.length ? 'Not found: ' + missing.join(', ') + '. Fill in by hand, or leave empty for the site to try.' : 'Check them against the paper.');
      touched = true; render();
    }
    el('xscan').addEventListener('click', async () => {
      try {
        let pages = st.pdf && st.pdf.text;
        if (!pages && !edit) { toast('Choose a PDF first.'); return; }
        if (!pages) pages = await withBusy('Reading the PDF', async (step) => { step('Fetching it from GitHub'); return loadPdfText(await GH.fetchBlob(res.file)); });
        const info = X() ? X().infoFromPages(pages, (CFG.exam || {}).schemeWords) : null;
        const hasOwn = f.xmin.value || f.xmarks.value || f.xms.value !== 'auto' || f.xpage.value;
        const replace = !hasOwn || await confirmDialog({ title: 'Replace your exam settings?', body: '<p>You already set a writing time, total marks or marking scheme page. Reading the PDF can replace them with what it finds.</p>', ok: 'Replace with the PDF values', cancel: 'Keep mine, fill only empty boxes' });
        applyExam(info, !!replace);
      } catch (e) { showError(e); }
    });
    f.xms.addEventListener('change', render);
    ['type', 'year'].forEach((k) => f[k].addEventListener('change', () => { if (st.examInfo) applyExam(st.examInfo, false); }));

    el('form').addEventListener('submit', (e) => e.preventDefault());

    // file handling
    const drop = el('drop'), input = el('file');
    drop.addEventListener('click', () => input.click());
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => {
      const files = [...e.dataTransfer.files];
      if (!edit && files.length > 1 && onSwitchBulk) { switchToBulk(files); return; }
      if (files.length > 1) toast('One PDF at a time. Using the first file.');
      if (files[0]) takeFile(files[0]);
    });
    input.addEventListener('change', () => {
      const files = [...input.files];
      input.value = '';
      if (!edit && files.length > 1 && onSwitchBulk) { switchToBulk(files); return; }
      if (files[0]) takeFile(files[0]);
    });

    // choosing several files means bulk upload; don't throw away a form someone has started filling in
    async function switchToBulk(files) {
      if (touched && !(await confirmDialog({ title: 'Switch to bulk upload?', body: '<p>You chose more than one PDF, which opens bulk upload. The details you typed in this form will be discarded.</p>', ok: 'Switch and discard', danger: true, cancel: 'Keep editing' }))) return;
      onSwitchBulk(files);
    }
    let takeSeq = 0;
    async function takeFile(file) {
      const mine = ++takeSeq;
      try {
        const info = await inspectPdf(file);
        if (mine !== takeSeq) return;   // a newer file was chosen while this one was being read
        if (st.url) URL.revokeObjectURL(st.url);
        st.file = file; st.pdf = info; st.url = URL.createObjectURL(file);
        el('info').hidden = false; el('clear').hidden = false;
        el('fname').textContent = file.name;
        el('fmeta').textContent = `${plural(info.pages, 'page')}, ${fmtSize(info.size_kb)}${edit ? ', replaces the current file' : ''}`;
        if (!edit) {
          const g = guess(file.name);
          // Titles follow your existing pattern, e.g. "ICSE SPECIMEN 2025 Computer Applications"
          const sj = subj(g.subject);
          const patterned = sj && g.year && /^(Specimen Papers|Previous Year Papers)$/.test(g.type)
            ? `ICSE ${g.type === 'Specimen Papers' ? 'SPECIMEN ' : ''}${g.year} ${sj.name}` : '';
          const guessedIn = (n) => { const fld = n.closest('.field'); if (fld) fld.classList.add('guessed'); };
          if (!f.title.value.trim()) { f.title.value = patterned || g.title; guessedIn(f.title); }
          if (!f.subject.value && g.subject) { f.subject.value = g.subject; guessedIn(f.subject); }
          if (!f.type.value && g.type) { f.type.value = g.type; guessedIn(f.type); }
          if (!f.year.value && g.year) { f.year.value = g.year; guessedIn(f.year); }
          st.guessed = true; el('guessNote').hidden = false;
        }
        el('suggest').hidden = false;
        touched = true; render();
        analyze(info.text, false);
        applyExam(info.exam, false);   // autoread: time, total marks and marking scheme page
      } catch (e) { showError(e); }
    }
    el('clear').addEventListener('click', () => {
      if (st.url) URL.revokeObjectURL(st.url);
      st.file = st.pdf = st.url = null;
      if (edit) { el('fname').textContent = res.file.split('/').pop(); el('fmeta').textContent = [res.pages && plural(res.pages, 'page'), res.size_kb && fmtSize(res.size_kb)].filter(Boolean).join(', '); el('clear').hidden = true; }
      else { el('info').hidden = true; el('suggest').hidden = true; }
      st.result = null; st.suggest = []; kwBox.innerHTML = '';
      if (!edit) { st.examInfo = null; xnote.textContent = ''; }
      render();
    });

    // actions
    const acts = el('actions');
    acts.innerHTML = edit
      ? `<button class="btn btn-primary" type="button" data-a="save">Save changes</button>
         <button class="btn" type="button" data-a="${draftNow() ? 'publish' : 'unpublish'}">${draftNow() ? 'Publish' : 'Move to drafts'}</button>
         <button class="btn" type="button" data-a="preview">${icon('read')}Preview in reader</button>`
      : `<button class="btn" type="button" data-a="draft">Save as draft</button>
         <button class="btn btn-primary" type="button" data-a="publish">Publish</button>
         <button class="btn" type="button" data-a="preview">${icon('read')}Preview in reader</button>`;
    acts.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b) run(b.dataset.a); });

    async function run(action) {
      touched = true;
      if (action === 'preview') return preview();
      const toLive = action === 'publish' || (action === 'save' && !draftNow());
      const toDraft = action === 'draft' || action === 'unpublish' || (action === 'save' && draftNow());
      const { v, errors, warnings } = check(toLive);
      render();
      markInvalid(toLive);
      if (errors.length) {
        const n = host.querySelector('[aria-invalid="true"]') || host.querySelector('.drop.bad');
        if (n) { n.scrollIntoView({ block: 'center', behavior: 'smooth' }); if (n.focus) n.focus({ preventScroll: true }); }
        else host.querySelector('[data-el="issues"]').scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      if (toLive && warnings.length) {
        const fieldFor = (w) => (/description/i.test(w) ? 'desc' : /tags/i.test(w) ? 'tags' : /title/i.test(w) ? 'title' : /year/i.test(w) ? 'year' : '');
        const ok = await confirmDialog({
          title: 'Publish with warnings?', cancel: 'Go back and fix', ok: 'Publish anyway',
          body: '<ul style="margin:10px 0 0;padding-left:18px;color:var(--muted)">' + warnings.map((w) => `<li>${esc(w)}${fieldFor(w) ? ` <button class="btn sm" type="button" data-goto="${fieldFor(w)}">Fix</button>` : ''}</li>`).join('') + '</ul>',
          setup: (m) => m.card.querySelectorAll('[data-goto]').forEach((b) => { b.onclick = () => { m.close(); const n = f[b.dataset.goto]; if (n) { n.scrollIntoView({ block: 'center', behavior: 'smooth' }); n.focus({ preventScroll: true }); } }; })
        });
        if (!ok) return;
      }
      try {
        if (!edit) await saveNew(v, toDraft);
        else await saveEdit(v, toDraft ? true : false);
      } catch (e) { showError(e); }
    }

    function preview() {
      const v = val();
      const r = Object.assign({}, res || {}, { id: '__preview__', title: v.title || 'Preview', subject_name: (subj(v.subject) || {}).name, type: v.type, year: v.year });
      if (st.url) { r.file = st.url; return Viewer.open(r); }
      if (edit) return previewRes(res);
      toast('Choose a PDF first.');
    }

    async function saveNew(v, asDraft) {
      const r = tidy(Object.assign({ id: v.id, title: v.title, subject: v.subject, class: v.cls, type: v.type, year: v.year, file: `/${AC.pdfDir}/${v.id}.pdf`, pages: st.pdf.pages, size_kb: st.pdf.size_kb, added: v.added, updated: today(), downloads: 0, tier: v.tier || undefined, draft: asDraft, description: v.description, tags: v.tags }, examFields(v)));
      const c = await withBusy(asDraft ? 'Saving draft' : 'Publishing', async (step) => {
        step('Reading the PDF');
        const b64 = await GH.fileToBase64(st.file);
        return commitMutation(`Add: ${v.title}${asDraft ? ' (draft)' : ''}`, (data) => {
          if (data.resources.some((x) => x.id === v.id || x.file === r.file)) throw new Error('This link name was just taken by another change. Pick a different one.');
          data.resources.push(r); return data;
        }, { upserts: [{ path: filePath(r), base64: b64 }] }, step);
      });
      doneDialog({
        title: asDraft ? 'Draft saved' : 'Published',
        body: `${esc(v.title)} is saved to GitHub. ${asDraft ? 'It stays hidden from the site until you publish it.' : 'It appears on the site after Cloudflare Pages redeploys, usually in 1 to 2 minutes.'}`,
        url: c.url, again: 'Upload another'
      });
      onSaved && onSaved('new');
    }

    async function saveEdit(v, makeDraft) {
      const rev = st.file ? (res.rev || 1) + 1 : res.rev;
      const newFile = st.file ? `/${AC.pdfDir}/${res.id}-v${rev}.pdf` : res.file;
      const c = await withBusy('Saving changes', async (step) => {
        const upserts = [], deletes = [];
        if (st.file) { step('Reading the PDF'); upserts.push({ path: filePath({ file: newFile }), base64: await GH.fileToBase64(st.file) }); deletes.push(filePath(res)); }
        const verb = makeDraft !== !!res.draft ? (makeDraft ? 'Unpublish' : 'Publish') : 'Update';
        return commitMutation(`${verb}: ${v.title}`, (data) => {
          const i = data.resources.findIndex((x) => x.id === res.id);
          if (i < 0) throw new Error('This resource no longer exists. Reload the page.');
          const cur = data.resources[i];
          data.resources[i] = Object.assign({}, cur, { title: v.title, subject: v.subject, type: v.type, year: isNaN(v.year) ? '' : v.year, class: v.cls, added: v.added, tier: v.tier || undefined, popular: undefined, description: v.description, tags: v.tags, updated: today(), draft: makeDraft }, examFields(v),
            st.file ? { file: newFile, pages: st.pdf.pages, size_kb: st.pdf.size_kb, rev } : {});
          return data;
        }, { upserts, deletes }, step);
      });
      toast('Saved. The header shows when it is live on the site.');
      onSaved && onSaved('edit', c);
    }

    render();
    return {
      destroy() { if (st.url) URL.revokeObjectURL(st.url); host.removeEventListener('input', onInput); host.removeEventListener('change', onInput); host.innerHTML = ''; },
      reset() { /* fresh editor is mounted instead */ },
      // Fill subject, type and year from something like a student's request or the Coverage Matrix.
      prefill(o) {
        const want = String(o.subject || '').trim().toLowerCase();
        const s = want && state.data.subjects.find((x) => x.id === want || x.name.toLowerCase() === want || x.name.toLowerCase().includes(want) || want.includes(x.name.toLowerCase()));
        if (s) f.subject.value = s.id;
        if (o.type && state.data.types.includes(o.type)) f.type.value = o.type;
        const y = parseInt(o.year, 10); if (y >= 1990 && y <= 2100) f.year.value = y;
        touched = true; render(); (f.title).focus({ preventScroll: true });
      },
      isDirty: () => touched   // the admin has typed, chosen a file, or clicked an action in this form
    };
  }
  let uid = 0;

  /* ---------- bulk uploader (any number of PDFs of the same type) ---------- */
  function createBulkUploader(host, { initialFiles = null, onSaved } = {}) {
    let nextKey = 1;
    const st = {
      type: '',
      year: '',
      cls: 'X',
      added: today(),
      tier: '',
      items: [],
      reading: 0,
      readTotal: 0,
      readDone: 0
    };

    host.innerHTML = `
    <div class="bulk-up">
      <div class="bulk-setup glass">
        <div class="bulk-step">
          <div class="bulk-step-h">
            <h3>1. Choose paper type <span class="req">required</span></h3>
            <span class="hint">Applies to every PDF in this batch. Upload all PYQs together, then switch to Specimen and upload all Specimens.</span>
          </div>
          <div class="type-pills" data-el="typePills" role="radiogroup" aria-label="Paper type for this batch"></div>
        </div>
        <div class="bulk-shared">
          <div class="field">
            <label>Year (optional default)</label>
            <div class="yr-row">
              <input type="number" data-sf="year" min="1990" max="2100" inputmode="numeric" placeholder="e.g. 2025">
              <button class="btn sm" type="button" data-el="applyYear" title="Set this year on every queued paper">Apply to all</button>
            </div>
          </div>
          <div class="field"><label>Class</label><input type="text" data-sf="cls" maxlength="6" value="X"></div>
          <div class="field"><label>Added on</label><input type="date" data-sf="added" value="${esc(st.added)}"></div>
          <div class="field"><label>Badge</label><select data-sf="tier">${tierOpts('Automatic (by views)')}</select></div>
        </div>
      </div>

      <div class="drop bulk-drop" tabindex="0" role="button" data-el="drop" aria-label="Choose multiple PDF files">
        ${icon('upload')}<b>Drop any number of PDFs here, or click to choose</b>
        <span data-el="dropHint">Pick a paper type above, then drop as many PDFs as you like (up to ${AC.maxPdfMB} MB each).</span>
        <input type="file" accept="application/pdf,.pdf" multiple hidden data-el="file">
      </div>

      <div class="bulk-prog glass" data-el="prog" hidden>
        <div class="bulk-prog-top"><b data-el="progText">Reading PDFs</b><span data-el="progPct">0%</span></div>
        <div class="bulk-prog-bar"><i data-el="progBar"></i></div>
      </div>

      <div class="bulk-list-head" data-el="listHead" hidden>
        <div class="bulk-summary" data-el="summary"></div>
        <div class="bulk-head-btns">
          <button class="btn sm" type="button" data-el="toggleAll">Expand all</button>
          <button class="btn sm danger" type="button" data-el="removeErrs" hidden>Remove failed</button>
          <button class="btn sm" type="button" data-el="jump" hidden>Go to first issue</button>
          <button class="btn sm" type="button" data-el="clearAll">Clear all</button>
        </div>
      </div>

      <div class="bulk-list" data-el="list"></div>

      <div class="bulk-actions glass" data-el="actions" hidden>
        <div class="bulk-act-btns">
          <button class="btn" type="button" data-ba="draft">Save all as drafts</button>
          <button class="btn btn-primary" type="button" data-ba="publish">Publish all</button>
        </div>
        <p class="hint" data-el="actHint">All papers are uploaded in a single GitHub commit. You can undo the whole batch with one click.</p>
      </div>
    </div>`;

    const el = (n) => host.querySelector(`[data-el="${n}"]`);
    const sf = {}; $$('[data-sf]', host).forEach((n) => { sf[n.dataset.sf] = n; });

    function renderTypePills() {
      const box = el('typePills');
      box.innerHTML = state.data.types.map((t) =>
        `<button type="button" class="tpill" role="radio" aria-checked="${st.type === t}" data-tp="${esc(t)}">${esc(typePillLabel(t))}</button>`
      ).join('') || '<span class="hint">No types found. Add types under Subjects and types.</span>';
      el('dropHint').textContent = st.type
        ? `Every PDF added here will be uploaded as ${st.type}. Up to ${AC.maxPdfMB} MB each.`
        : `Pick a paper type above, then drop as many PDFs as you like (up to ${AC.maxPdfMB} MB each).`;
    }

    function idTakenElsewhere(id, excludeKey) {
      if (!id) return false;
      if (state.data.resources.some((r) => r.id === id) || fileOwner(pdfUrl(id))) return true;
      return st.items.some((it) => it.key !== excludeKey && it.status === 'ready' && it.id === id);
    }

    function uniqueBatchId(base, excludeKey) {
      const clean = base || 'resource';
      let id = clean, n = 2;
      while (idTakenElsewhere(id, excludeKey)) id = clean + '-' + n++;
      return id;
    }

    function itemExamFields(it) {
      if (!isPaperType(st.type)) return { minutes: undefined, marks: undefined, msFrom: undefined };
      const xmin = parseInt(it.xmin, 10), xmarks = parseInt(it.xmarks, 10), xpage = parseInt(it.xpage, 10);
      return {
        minutes: MIN_OK(xmin) ? xmin : undefined,
        marks: MARKS_OK(xmarks) ? xmarks : undefined,
        msFrom: noSchemeType(st.type) ? undefined : it.xms === 'none' ? 0 : it.xms === 'page' && xpage >= 2 ? xpage : undefined
      };
    }

    function applyTypeToItem(it) {
      if (it.status !== 'ready') return;
      const yr = parseInt(it.year, 10);
      if (it.autoTitle) {
        it.title = patternedTitle(it.subject, st.type, isNaN(yr) ? '' : yr, it.fallbackTitle) || it.fallbackTitle;
      }
      if (it.autoId) {
        it.id = uniqueBatchId(makeBaseId({ subject: it.subject, year: yr, type: st.type, title: it.title }), it.key);
      }
      // Update tags & description from cached PDF analysis
      if (it.kwResult && it.kwResult.hasText) {
        const nos = noSchemeType(st.type);
        const filteredTags = nos ? it.kwResult.tags.filter((t) => !/marking scheme|answer key/i.test(t)) : it.kwResult.tags;
        if (it.autoTags) it.tags = filteredTags.slice(0, 6);
        else if (nos) it.tags = it.tags.filter((t) => !/marking scheme|answer key/i.test(t));
        if (it.autoDesc) {
          const sj = subj(it.subject);
          it.description = KW.describe({
            subjectName: sj ? sj.name : '',
            type: st.type,
            year: isNaN(yr) ? '' : yr,
            topics: it.kwResult.topics,
            marking: it.kwResult.marking && !nos,
            answerKey: it.kwResult.answerKey && !nos
          });
        }
      }
      // Update timed exam marking scheme default from cached PDF exam info
      if (it.pdf && it.pdf.exam && isPaperType(st.type)) {
        const info = it.pdf.exam, cfg = examCfg();
        const lockable = X() && X().hasScheme({ type: st.type, year: yr }, cfg);
        const nos = noSchemeType(st.type);
        if (info.minutes && !it.xmin) it.xmin = String(info.minutes);
        if (info.marks && !it.xmarks) it.xmarks = String(info.marks);
        if (it.autoMs) {
          if (info.scheme && lockable && !nos) { it.xms = 'page'; it.xpage = String(info.scheme); }
          else { it.xms = 'auto'; it.xpage = ''; }
        }
      }
    }

    function checkItem(it, forLive) {
      const errors = [], warnings = [];
      if (it.status === 'error') { errors.push(it.readError || 'File could not be read.'); return { errors, warnings }; }
      if (it.status !== 'ready') return { errors, warnings };
      const miss = (msg) => (forLive ? errors : warnings).push(forLive ? msg : msg + ' (needed to publish)');
      const title = (it.title || '').trim();
      const id = (it.id || '').trim();
      const yr = parseInt(it.year, 10);
      if (!title) errors.push('Add a title.');
      if (!it.subject) miss('Pick a subject.');
      else if (!subj(it.subject)) errors.push(`Subject “${it.subject}” does not exist.`);
      if (!st.type) miss('Pick a paper type at the top.');
      else if (!state.data.types.includes(st.type)) errors.push(`Type “${st.type}” does not exist.`);
      if (isNaN(yr)) miss('Enter the year.');
      else if (yr < 1990 || yr > 2100) errors.push('Year must be between 1990 and 2100.');
      else if (yr > new Date().getFullYear() + 1) warnings.push(`Year ${yr} is in the future.`);
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) errors.push('Link name: lowercase letters, numbers and single hyphens only.');
      else if (state.data.resources.some((r) => r.id === id) || fileOwner(pdfUrl(id))) errors.push(`Link name “${id}” is already used on the site.`);
      else if (st.items.some((o) => o.key !== it.key && o.status === 'ready' && o.id === id)) errors.push(`Link name “${id}” is duplicated in this batch.`);
      if (title && state.data.resources.some((r) => r.title.trim().toLowerCase() === title.toLowerCase())) warnings.push('Another resource on the site already has this title.');
      if (isPaperType(st.type)) {
        const xmin = parseInt(it.xmin, 10), xmarks = parseInt(it.xmarks, 10), xpage = parseInt(it.xpage, 10);
        if (String(it.xmin || '').trim() && !MIN_OK(xmin)) errors.push('Writing time must be 20 to 300 minutes.');
        if (String(it.xmarks || '').trim() && !MARKS_OK(xmarks)) errors.push('Total marks must be 10 to 200.');
        if (it.xms === 'page' && !noSchemeType(st.type)) {
          if (!(xpage >= 2)) errors.push('Enter the marking scheme start page (2 or later).');
          else if (it.pdf && xpage > it.pdf.pages) errors.push(`Marking scheme page ${xpage} exceeds ${it.pdf.pages} pages.`);
        }
      }
      if (!(it.description || '').trim()) warnings.push('No description.');
      if (!it.tags || !it.tags.length) warnings.push('No tags.');
      return { errors, warnings };
    }

    function subjectOptions(selected) {
      return '<option value="">Choose a subject</option>' + state.data.subjects.map((s) =>
        `<option value="${esc(s.id)}"${selected === s.id ? ' selected' : ''}>${esc(s.name)}</option>`
      ).join('');
    }

    function renderRowHtml(it, idx) {
      if (it.status === 'error') {
        return `<div class="bitem bitem-err glass" data-bkey="${it.key}">
          <div class="bitem-top">
            <span class="bitem-idx">#${idx + 1}</span>
            <div class="bitem-file"><b>${esc(it.file.name)}</b><span class="sub bad">${esc(it.readError || 'Could not read PDF')}</span></div>
            <button class="ib del" type="button" data-ba-row="remove" aria-label="Remove ${esc(it.file.name)}" title="Remove">${icon('trash')}</button>
          </div>
        </div>`;
      }
      const paper = isPaperType(st.type), nos = noSchemeType(st.type), cfg = examCfg();
      const defMin = paper && X() ? 'Auto (' + X().defaultMinutes({ subject: it.subject }, cfg) + ')' : 'Auto';
      const defMarks = paper && X() ? 'Auto (' + X().defaultTotal(it.subject, cfg) + ')' : 'Auto';
      return `<div class="bitem glass${it.expanded ? ' open' : ''}" data-bkey="${it.key}">
        <div class="bitem-top">
          <span class="bitem-idx">#${idx + 1}</span>
          <div class="bitem-file">
            <b>${esc(it.file.name)}</b>
            <span>${it.pdf ? `${plural(it.pdf.pages, 'page')}, ${fmtSize(it.pdf.size_kb)}` : 'Reading…'}</span>
          </div>
          <span class="badge bitem-st" data-bst></span>
          <div class="bitem-row-acts">
            <button class="ib" type="button" data-ba-row="preview" aria-label="Preview ${esc(it.file.name)}" title="Preview PDF">${icon('read')}</button>
            <button class="btn sm" type="button" data-ba-row="toggle">${it.expanded ? 'Less' : 'More'}</button>
            <button class="ib del" type="button" data-ba-row="remove" aria-label="Remove ${esc(it.file.name)}" title="Remove">${icon('trash')}</button>
          </div>
        </div>
        <div class="bitem-grid">
          <div class="field bitem-title"><label>Title</label><input type="text" data-bf="title" maxlength="120" value="${esc(it.title)}"></div>
          <div class="field"><label>Subject</label><select data-bf="subject">${subjectOptions(it.subject)}</select></div>
          <div class="field"><label>Year</label><input type="number" data-bf="year" min="1990" max="2100" inputmode="numeric" value="${esc(it.year)}"></div>
          <div class="field"><label>Link name</label><input type="text" data-bf="id" maxlength="80" spellcheck="false" value="${esc(it.id)}"><div class="sub" data-bid-sub></div></div>
        </div>
        <div class="bitem-more" ${it.expanded ? '' : 'hidden'}>
          <div class="bitem-more-grid">
            <div class="field"><label>Description</label><textarea data-bf="description" maxlength="240" rows="2" placeholder="One line about what is inside.">${esc(it.description)}</textarea></div>
            <div class="field"><label>Tags</label><input type="text" data-bf="tags" placeholder="board, paper, algebra" value="${esc((it.tags || []).join(', '))}"><div class="sub">Separate with commas.</div></div>
          </div>
          <div class="bitem-exam" data-bexam ${paper ? '' : 'hidden'}>
            <div class="xgrid">
              <label class="xf"><span>Writing time (min)</span><input type="number" data-bf="xmin" min="20" max="300" inputmode="numeric" placeholder="${esc(defMin)}" value="${esc(it.xmin)}"></label>
              <label class="xf"><span>Total marks</span><input type="number" data-bf="xmarks" min="10" max="200" inputmode="numeric" placeholder="${esc(defMarks)}" value="${esc(it.xmarks)}"></label>
              <label class="xf"><span>Marking scheme</span><select data-bf="xms" ${nos ? 'disabled' : ''}>
                <option value="auto"${it.xms === 'auto' ? ' selected' : ''}>Auto, the site finds it</option>
                <option value="page"${it.xms === 'page' ? ' selected' : ''}>Starts on page</option>
                <option value="none"${it.xms === 'none' ? ' selected' : ''}>This paper has none</option>
              </select></label>
              <label class="xf" data-bxpg ${nos || it.xms !== 'page' ? 'hidden' : ''}><span>Scheme starts on page</span><input type="number" data-bf="xpage" min="2" inputmode="numeric" placeholder="e.g. 13" value="${esc(it.xpage)}"></label>
            </div>
            ${nos ? `<div class="sub">${esc(st.type)} have no marking scheme, so nothing is hidden during the exam.</div>` : ''}
          </div>
        </div>
        <div class="bitem-issues" data-bissues></div>
      </div>`;
    }

    function refreshValidation() {
      let readyCount = 0, errRows = 0, readErrCount = 0, totalKb = 0;
      const readyItems = st.items.filter((it) => it.status === 'ready');
      st.items.forEach((it) => {
        if (it.pdf) totalKb += it.pdf.size_kb;
        if (it.status === 'error') { readErrCount++; return; }
        const row = host.querySelector(`[data-bkey="${it.key}"]`);
        if (!row) return;
        const { errors, warnings } = checkItem(it, true);
        const stEl = row.querySelector('[data-bst]');
        const idSub = row.querySelector('[data-bid-sub]');
        const issEl = row.querySelector('[data-bissues]');
        if (errors.length) {
          errRows++;
          if (stEl) { stEl.className = 'badge bitem-st bad'; stEl.textContent = plural(errors.length, 'issue'); }
        } else {
          readyCount++;
          if (stEl) { stEl.className = 'badge bitem-st live'; stEl.textContent = warnings.length ? 'Ready (warnings)' : 'Ready'; }
        }
        const idv = (it.id || '').trim();
        if (idSub) {
          if (!idv) { idSub.className = 'sub'; idSub.textContent = ''; }
          else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(idv)) { idSub.className = 'sub bad'; idSub.textContent = 'Lowercase, numbers & hyphens only.'; }
          else if (idTakenElsewhere(idv, it.key)) { idSub.className = 'sub bad'; idSub.textContent = 'Already used.'; }
          else { idSub.className = 'sub ok'; idSub.textContent = '?file=' + idv; }
        }
        const hiddenBad = errors.some((m) => /writing time|total marks|marking scheme/i.test(m));
        if (hiddenBad && !it.expanded) {   // the problem is in the part that was folded away: open it
          it.expanded = true; row.classList.add('open');
          const more = row.querySelector('.bitem-more'); if (more) more.hidden = false;
          const tg = row.querySelector('[data-ba-row="toggle"]'); if (tg) tg.textContent = 'Less';
        }
        const markX = (k, on) => { const n = row.querySelector(`[data-bf="${k}"]`); if (n) n.setAttribute('aria-invalid', on ? 'true' : 'false'); };
        markX('xmin', !!(it.xmin && !MIN_OK(parseInt(it.xmin, 10)))); markX('xmarks', !!(it.xmarks && !MARKS_OK(parseInt(it.xmarks, 10))));
        markX('xpage', errors.some((m) => /marking scheme/i.test(m)));
        if (issEl) {
          issEl.innerHTML = errors.map((m) => `<span class="bi-e">${icon('alert')}${esc(m)}</span>`).join('');
        }
        // Highlight missing required fields
        const sSel = row.querySelector('[data-bf="subject"]');
        const yInp = row.querySelector('[data-bf="year"]');
        const tInp = row.querySelector('[data-bf="title"]');
        if (sSel) sSel.setAttribute('aria-invalid', !it.subject ? 'true' : 'false');
        if (yInp) { const y = parseInt(it.year, 10); yInp.setAttribute('aria-invalid', isNaN(y) || y < 1990 || y > 2100 ? 'true' : 'false'); }
        if (tInp) tInp.setAttribute('aria-invalid', !(it.title || '').trim() ? 'true' : 'false');
      });

      const hasItems = st.items.length > 0;
      el('listHead').hidden = !hasItems;
      el('actions').hidden = !hasItems;
      el('removeErrs').hidden = !readErrCount;
      el('jump').hidden = !errRows;
      const allOpen = readyItems.length > 0 && readyItems.every((it) => it.expanded);
      el('toggleAll').textContent = allOpen ? 'Collapse all' : 'Expand all';
      el('toggleAll').hidden = !readyItems.length;

      const parts = [plural(st.items.length, 'file')];
      if (readyCount) parts.push(`${readyCount} ready`);
      if (errRows) parts.push(`${errRows} need attention`);
      if (readErrCount) parts.push(`${readErrCount} failed`);
      if (totalKb) parts.push(fmtSize(totalKb) + ' total');
      el('summary').textContent = parts.join(' · ');

      const pubBtn = host.querySelector('[data-ba="publish"]');
      const dftBtn = host.querySelector('[data-ba="draft"]');
      if (pubBtn) {
        pubBtn.textContent = readyItems.length ? `Publish all (${readyItems.length})` : 'Publish all';
        pubBtn.disabled = st.reading > 0 || !readyItems.length;
      }
      if (dftBtn) {
        dftBtn.textContent = readyItems.length ? `Save all as drafts (${readyItems.length})` : 'Save all as drafts';
        dftBtn.disabled = st.reading > 0 || !readyItems.length;
      }
    }

    function renderList() {
      el('list').innerHTML = st.items.map((it, idx) => renderRowHtml(it, idx)).join('');
      refreshValidation();
    }

    function updateProgress() {
      const p = el('prog');
      if (st.reading <= 0) { p.hidden = true; return; }
      p.hidden = false;
      const pct = st.readTotal ? Math.round((st.readDone / st.readTotal) * 100) : 0;
      el('progText').textContent = `Reading PDF ${Math.min(st.readDone + 1, st.readTotal)} of ${st.readTotal}…`;
      el('progPct').textContent = pct + '%';
      el('progBar').style.width = pct + '%';
    }

    async function addFiles(fileList) {
      const files = [...fileList].filter(Boolean);
      if (!files.length) return;

      // Auto-detect batch type if none is selected yet and all guessed files agree
      if (!st.type) {
        const guessedTypes = [...new Set(files.map((f) => guess(f.name).type).filter(Boolean))];
        if (guessedTypes.length === 1 && state.data.types.includes(guessedTypes[0])) {
          st.type = guessedTypes[0];
          renderTypePills();
          toast('Type set to ' + st.type + ' (from file names)');
        }
      }

      st.reading += files.length;
      st.readTotal += files.length;
      updateProgress();

      for (const file of files) {
        const key = nextKey++;
        const item = {
          key, file, url: null, status: 'reading', readError: '', pdf: null, kwResult: null,
          title: '', subject: '', year: '', id: '', description: '', tags: [],
          xmin: '', xmarks: '', xms: 'auto', xpage: '',
          autoTitle: true, autoId: true, autoDesc: true, autoTags: true, autoMs: true,
          expanded: false, fallbackTitle: ''
        };
        try {
          const info = await inspectPdf(file);
          item.url = URL.createObjectURL(file);
          item.pdf = info;
          item.status = 'ready';

          const g = guess(file.name);
          item.fallbackTitle = g.title;
          item.subject = g.subject || '';
          item.year = g.year ? String(g.year) : (st.year || '');
          const yr = parseInt(item.year, 10);
          item.title = patternedTitle(item.subject, st.type, isNaN(yr) ? '' : yr, g.title) || g.title;
          item.id = uniqueBatchId(makeBaseId({ subject: item.subject, year: yr, type: st.type, title: item.title }), key);

          // Analyze PDF text for tags & description
          try {
            const kwRes = KW.analyze(info.text, { subject: subj(item.subject) || null, type: st.type, year: isNaN(yr) ? '' : yr, title: item.title });
            item.kwResult = kwRes;
          } catch { item.kwResult = null; }

          applyTypeToItem(item);
        } catch (e) {
          item.status = 'error';
          item.readError = (e && e.message) ? e.message : String(e);
        }
        st.items.push(item);
        st.reading--;
        st.readDone++;
        updateProgress();
        renderList();
      }
      if (st.reading <= 0) { st.readTotal = 0; st.readDone = 0; updateProgress(); }
    }

    // Type pill selection
    el('typePills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tp]'); if (!btn) return;
      const nextType = btn.dataset.tp;
      if (st.type === nextType) return;
      st.type = nextType;
      renderTypePills();
      st.items.forEach((it) => applyTypeToItem(it));
      if (st.items.length) renderList();
    });

    // Shared settings events
    sf.year.addEventListener('input', () => { st.year = sf.year.value.trim(); });
    sf.cls.addEventListener('input', () => { st.cls = sf.cls.value.trim() || 'X'; });
    sf.added.addEventListener('change', () => { st.added = sf.added.value; });
    sf.tier.addEventListener('change', () => { st.tier = sf.tier.value; });
    el('applyYear').addEventListener('click', () => {
      const y = parseInt(sf.year.value, 10);
      if (isNaN(y) || y < 1990 || y > 2100) { toast('Enter a valid year between 1990 and 2100 first.'); sf.year.focus(); return; }
      st.year = String(y);
      if (!st.items.length) { toast('Year ' + y + ' will be used for any files without a year in their name.'); return; }
      st.items.forEach((it) => {
        if (it.status !== 'ready') return;
        it.year = String(y);
        applyTypeToItem(it);
      });
      renderList();
      toast(`Set year ${y} on all ${plural(st.items.filter((i) => i.status === 'ready').length, 'paper')}`);
    });

    // Dropzone events
    const drop = el('drop'), input = el('file');
    drop.addEventListener('click', () => input.click());
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => { addFiles(e.dataTransfer.files); });
    input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });

    // List header actions
    el('jump').addEventListener('click', () => {
      const bad = host.querySelector('.bitem-st.bad'); const row = bad && bad.closest('[data-bkey]');
      if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); const n = row.querySelector('[aria-invalid="true"]'); if (n) n.focus({ preventScroll: true }); }
    });
    el('toggleAll').addEventListener('click', () => {
      const ready = st.items.filter((it) => it.status === 'ready');
      const open = !ready.every((it) => it.expanded);
      ready.forEach((it) => { it.expanded = open; });
      renderList();
    });
    el('removeErrs').addEventListener('click', () => {
      st.items = st.items.filter((it) => it.status !== 'error');
      renderList();
    });
    el('clearAll').addEventListener('click', async () => {
      if (st.items.length > 1 && !(await confirmDialog({ title: 'Clear all queued files?', body: `<p>Remove all ${st.items.length} files from this upload queue?</p>`, ok: 'Clear all', danger: true }))) return;
      st.items.forEach((it) => { if (it.url) URL.revokeObjectURL(it.url); });
      st.items = [];
      renderList();
    });

    // Per-row input & click handlers (no full re-render on typing to preserve focus)
    function onRowChange(e) {
      const row = e.target.closest('[data-bkey]'); if (!row) return;
      const it = st.items.find((x) => x.key === Number(row.dataset.bkey)); if (!it) return;
      const field = e.target.dataset.bf; if (!field) return;
      const val = e.target.value;

      if (field === 'title') {
        it.title = val;
        it.autoTitle = false;
        if (it.autoId) {
          it.id = uniqueBatchId(makeBaseId({ subject: it.subject, year: parseInt(it.year, 10), type: st.type, title: it.title }), it.key);
          const idInp = row.querySelector('[data-bf="id"]'); if (idInp) idInp.value = it.id;
        }
      } else if (field === 'subject') {
        it.subject = val;
        applyTypeToItem(it);
        const tInp = row.querySelector('[data-bf="title"]'); if (tInp && it.autoTitle) tInp.value = it.title;
        const idInp = row.querySelector('[data-bf="id"]'); if (idInp && it.autoId) idInp.value = it.id;
        const dInp = row.querySelector('[data-bf="description"]'); if (dInp && it.autoDesc) dInp.value = it.description;
      } else if (field === 'year') {
        it.year = val;
        applyTypeToItem(it);
        const tInp = row.querySelector('[data-bf="title"]'); if (tInp && it.autoTitle) tInp.value = it.title;
        const idInp = row.querySelector('[data-bf="id"]'); if (idInp && it.autoId) idInp.value = it.id;
        const dInp = row.querySelector('[data-bf="description"]'); if (dInp && it.autoDesc) dInp.value = it.description;
      } else if (field === 'id') {
        it.id = val.trim();
        it.autoId = false;
      } else if (field === 'description') {
        it.description = val;
        it.autoDesc = false;
      } else if (field === 'tags') {
        it.tags = val.split(',').map((s) => s.trim()).filter(Boolean);
        it.autoTags = false;
      } else if (field === 'xmin') {
        it.xmin = val;
      } else if (field === 'xmarks') {
        it.xmarks = val;
      } else if (field === 'xms') {
        it.xms = val;
        it.autoMs = false;
        const xpg = row.querySelector('[data-bxpg]');
        if (xpg) xpg.hidden = noSchemeType(st.type) || val !== 'page';
      } else if (field === 'xpage') {
        it.xpage = val;
        it.autoMs = false;
      }
      refreshValidation();
    }
    el('list').addEventListener('input', onRowChange);
    el('list').addEventListener('change', onRowChange);

    el('list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ba-row]'); if (!btn) return;
      const row = btn.closest('[data-bkey]'); if (!row) return;
      const idx = st.items.findIndex((x) => x.key === Number(row.dataset.bkey)); if (idx < 0) return;
      const it = st.items[idx];
      const act = btn.dataset.baRow;
      if (act === 'remove') {
        if (it.url) URL.revokeObjectURL(it.url);
        st.items.splice(idx, 1);
        renderList();
      } else if (act === 'toggle') {
        it.expanded = !it.expanded;
        renderList();
      } else if (act === 'preview') {
        if (it.url) {
          Viewer.open({ id: '__preview__', title: it.title || it.file.name, subject_name: (subj(it.subject) || {}).name, type: st.type, year: parseInt(it.year, 10) || '', file: it.url });
        }
      }
    });

    // Publish / Save all as drafts
    el('actions').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-ba]'); if (!btn) return;
      const asDraft = btn.dataset.ba === 'draft';
      if (st.reading > 0) { toast('Wait for all PDFs to finish reading.'); return; }
      if (!st.type) {
        toast('Pick a paper type at the top first (e.g. Previous Year Papers or Specimen Papers).');
        el('typePills').scrollIntoView({ block: 'center', behavior: 'smooth' });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(st.added)) { toast('Pick a valid "Added on" date.'); sf.added.focus(); return; }
      const errFiles = st.items.filter((it) => it.status === 'error');
      if (errFiles.length) {
        toast(`Remove the ${plural(errFiles.length, 'failed file')} first (click "Remove failed").`);
        return;
      }
      const ready = st.items.filter((it) => it.status === 'ready');
      if (!ready.length) { toast('Add at least one PDF first.'); return; }

      let firstBadKey = null;
      const allWarnings = [];
      for (const it of ready) {
        const { errors, warnings } = checkItem(it, !asDraft);
        if (errors.length && !firstBadKey) firstBadKey = it.key;
        warnings.forEach((w) => allWarnings.push(`${it.title || it.file.name}: ${w}`));
      }
      refreshValidation();
      if (firstBadKey) {
        const badRow = host.querySelector(`[data-bkey="${firstBadKey}"]`);
        if (badRow) badRow.scrollIntoView({ block: 'center', behavior: 'smooth' });
        toast('Fix the highlighted issues before continuing.');
        return;
      }
      if (!asDraft && allWarnings.length) {
        const sample = allWarnings.slice(0, 6).map((w) => `<li>${esc(w)}</li>`).join('') + (allWarnings.length > 6 ? `<li>…and ${allWarnings.length - 6} more</li>` : '');
        const ok = await confirmDialog({
          title: `Publish ${plural(ready.length, 'paper')} with warnings?`,
          body: '<ul style="margin:10px 0 0;padding-left:18px;color:var(--muted)">' + sample + '</ul>',
          ok: 'Publish anyway'
        });
        if (!ok) return;
      }

      const newResources = ready.map((it) => {
        const yr = parseInt(it.year, 10);
        return tidy(Object.assign({
          id: it.id.trim(),
          title: it.title.trim(),
          subject: it.subject,
          class: st.cls || 'X',
          type: st.type,
          year: isNaN(yr) ? '' : yr,
          file: `/${AC.pdfDir}/${it.id.trim()}.pdf`,
          pages: it.pdf.pages,
          size_kb: it.pdf.size_kb,
          added: st.added,
          updated: today(),
          downloads: 0,
          tier: st.tier || undefined,
          draft: asDraft,
          description: (it.description || '').trim(),
          tags: it.tags || []
        }, itemExamFields(it)));
      });
      const upserts = ready.map((it, i) => ({ path: filePath(newResources[i]), file: it.file }));
      const label = `${ready.length} ${st.type}`;
      try {
        const c = await withBusy(asDraft ? `Saving ${plural(ready.length, 'draft')}` : `Publishing ${plural(ready.length, 'paper')}`, (step) =>
          commitMutation(`Bulk add: ${label}${asDraft ? ' (draft)' : ''}`, (data) => {
            const existing = new Set(data.resources.map((x) => x.id)), files = new Set(data.resources.map((x) => x.file));
            const clash = newResources.find((r) => existing.has(r.id) || files.has(r.file));
            if (clash) throw new Error(`The link name “${clash.id}” was just taken by another change. Edit it and try again.`);
            newResources.forEach((r) => data.resources.push(r));
            return data;
          }, { upserts }, step)
        );
        doneDialog({
          title: asDraft ? `Saved ${plural(ready.length, 'draft')}` : `Published ${plural(ready.length, 'paper')}`,
          body: `${esc(label)} ${ready.length === 1 ? 'is' : 'are'} saved to GitHub in one commit. ${asDraft ? 'They stay hidden from the site until you publish them.' : 'They appear on the site after Cloudflare Pages redeploys, usually in 1 to 2 minutes.'}`,
          url: c.url,
          again: 'Upload another batch'
        });
        onSaved && onSaved('bulk');
      } catch (e) { showError(e); }
    });

    renderTypePills();
    if (initialFiles && initialFiles.length) addFiles(initialFiles);

    return {
      destroy() {
        st.items.forEach((it) => { if (it.url) URL.revokeObjectURL(it.url); });
        st.items = [];
        host.innerHTML = '';
      },
      isDirty: () => st.items.length > 0 || st.reading > 0
    };
  }

  function mountUpload(mode = state.uploadMode, initialFiles = null) {
    if (state.editor) state.editor.destroy();
    state.uploadMode = mode === 'bulk' ? 'bulk' : 'single';
    uid++;
    const host = $('#uploadHost');
    host.innerHTML = `
      <div class="up-mode" role="tablist" aria-label="Upload mode">
        <button type="button" role="tab" data-upmode="single" aria-selected="${state.uploadMode === 'single'}">Single PDF</button>
        <button type="button" role="tab" data-upmode="bulk" aria-selected="${state.uploadMode === 'bulk'}">Bulk upload (same type)</button>
      </div>
      <div data-upbody></div>`;
    const body = host.querySelector('[data-upbody]');
    let inner = null;
    if (state.uploadMode === 'bulk') {
      inner = createBulkUploader(body, { initialFiles, onSaved: () => mountUpload('bulk') });
    } else {
      inner = createEditor(body, {
        mode: 'new',
        onSaved: () => mountUpload('single'),
        onSwitchBulk: (files) => mountUpload('bulk', files)
      });
    }
    const bar = host.querySelector('.up-mode');
    bar.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-upmode]');
      if (!b || b.dataset.upmode === state.uploadMode) return;
      if (inner && inner.isDirty()) {
        const ok = await confirmDialog({
          title: 'Switch upload mode?',
          body: '<p>Switching will clear your current unsaved upload form.</p>',
          ok: 'Switch', danger: true, cancel: 'Stay here'
        });
        if (!ok) return;
      }
      mountUpload(b.dataset.upmode);
    });
    state.editor = {
      destroy() { if (inner) inner.destroy(); host.innerHTML = ''; },
      prefill: (o) => inner && inner.prefill && inner.prefill(o),
      isDirty: () => !!(inner && inner.isDirty())
    };
  }

  /* ---------- library ---------- */
  function quickMatch(r, q) {
    if (q === 'no-timer') return isPaperType(r.type) && !(r.minutes > 0 && r.marks > 0);
    if (q === 'no-ms') return isPaperType(r.type) && !noSchemeType(r.type) && !Number.isInteger(r.msFrom);
    if (q === 'no-code') { const s = subj(r.subject); return !s || (!s.code && !s.altCode); }
    if (q === 'no-desc') return !String(r.description || '').trim();
    if (q === 'low-tags') return !Array.isArray(r.tags) || r.tags.length < 3;
    if (q === 'large-pdf') return (Number(r.size_kb) || 0) >= 8192;
    if (q === 'zero-opens') return !r.draft && openTotal(r) === 0;
    if (q === 'draft') return !!r.draft;
    return true;
  }
  function filtered() {
    const f = state.filters, tokens = f.q.toLowerCase().split(/\s+/).filter(Boolean);
    const sub = (r) => (subj(r.subject) || {}).name || '';
    let list = state.data.resources.filter((r) => {
      if (f.subject && r.subject !== f.subject) return false;
      if (f.type && r.type !== f.type) return false;
      if (f.year && String(r.year) !== f.year) return false;
      if (f.status === 'draft' && !r.draft) return false;
      if (f.status === 'live' && r.draft) return false;
      if (f.status === 'timer' && !isPaperType(r.type)) return false;
      if (f.quick && !quickMatch(r, f.quick)) return false;
      const hay = [r.title, r.id, sub(r), r.type, r.year, (r.tags || []).join(' ')].join(' ').toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
    const { key, dir } = state.sort;
    if (key === 'upload' || key === 'site' || key === 'recent' || key === 'soonest') {
      // Upload order = position in resources.json (new uploads are appended, so this is the true sequence).
      // Site order = subjects in the order set in config.js, then newest upload first, as on the public page.
      // Recently added = r.added descending (flat list), breaking ties by newest upload position.
      // Soonest exam = upcoming board exam date from data/exams.json first, then past, then unmapped.
      const pos = new Map(state.data.resources.map((r, i) => [r.id, i]));
      if (key === 'recent') {
        const ts = (r) => Date.parse(r.added || '') || 0;
        list.sort((a, b) => (ts(a) - ts(b) || pos.get(a.id) - pos.get(b.id)) * dir);
        return list;
      }
      if (key === 'soonest') {
        const ex = (r) => (examDates.has(r.subject) ? examDates.get(r.subject) : Infinity);
        list.sort((a, b) => (ex(a) - ex(b)) * dir || (Number(b.year) || 0) - (Number(a.year) || 0) || a.title.localeCompare(b.title));
        return list;
      }
      const order = CFG.subjectOrder || [];
      const rank = (r) => { const i = order.indexOf(r.subject); return i < 0 ? order.length : i; };
      list.sort(key === 'upload'
        ? (a, b) => pos.get(a.id) - pos.get(b.id)
        : (a, b) => rank(a) - rank(b) || pos.get(b.id) - pos.get(a.id));
      return list;
    }
    const get = { title: (r) => r.title.toLowerCase(), subject: (r) => sub(r).toLowerCase(), type: (r) => String(r.type), year: (r) => Number(r.year) || 0, downloads: dlTotal, opens: openTotal, exams: examTotal, watching: watchTotal, updated: (r) => r.updated || r.added || '' }[key];
    list.sort((a, b) => { const x = get(a), y = get(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
    return list;
  }

  function renderFilters() {
    const R = state.data.resources, f = state.filters;
    const opt = (v, l, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`;
    $('#fSubject').innerHTML = opt('', 'All subjects', f.subject) + state.data.subjects.map((s) => opt(s.id, s.name, f.subject)).join('');
    $('#fType').innerHTML = opt('', 'All types', f.type) + state.data.types.map((t) => opt(t, t, f.type)).join('');
    const years = [...new Set(R.map((r) => String(r.year)).filter((y) => y && y !== 'NaN'))].sort().reverse();
    $('#fYear').innerHTML = opt('', 'All years', f.year) + years.map((y) => opt(y, y, f.year)).join('');
    $('#fStatus').value = f.status;
  }

  // Shows which resources get the "Timed exam" button, and what a student's exam will use for each setting
  function timerBadge(r) {
    if (!isPaperType(r.type)) return '';
    const cfg = examCfg(), core = X();
    const time = r.minutes > 0 ? `${r.minutes} min (set here)` : `read from the PDF, else ${core ? core.defaultMinutes(r, cfg) : 120} min`;
    const marks = r.marks > 0 ? `${r.marks} (set here)` : `read from the PDF, else ${core ? core.defaultTotal(r.subject, cfg) : 80}`;
    const lock = core && core.hasScheme(r, cfg);
    const scheme = noSchemeType(r.type) ? 'none (' + r.type + ' have no marking scheme)' : Number.isInteger(r.msFrom) ? (r.msFrom === 0 ? 'none, nothing hidden' : `from page ${r.msFrom} (set here)`) : lock ? 'found in the PDF when the exam starts' : 'not hidden (only specimen papers from ' + (cfg.schemeFromYear || 2025) + ' are)';
    const fixed = r.minutes > 0 && r.marks > 0;
    return `<span class="badge xt${fixed ? ' fixed' : ''}" title="${esc(`Timed exam. Time: ${time}. Total marks: ${marks}. Marking scheme: ${scheme}.`)}">${icon('timer')}Timer${fixed ? ' · fixed' : ' · auto'}</span>`;
  }

  const PAGE = 60;
  const filtersOn = () => { const f = state.filters; return !!(f.q || f.subject || f.type || f.year || f.status || f.quick); };
  function clearFilters() { state.filters.q = state.filters.subject = state.filters.type = state.filters.year = state.filters.status = state.filters.quick = ''; $('#lq').value = ''; renderFilters(); renderLibrary(); }
  function renderQuickChips() {
    const box = $('#libChips'); if (!box) return;
    const R = state.data.resources;
    ['no-timer', 'no-ms', 'no-code', 'no-desc', 'low-tags', 'large-pdf', 'zero-opens', 'draft'].forEach((k) => {
      const btn = box.querySelector(`[data-quick="${k}"]`), n = box.querySelector(`[data-qn="${k}"]`);
      if (n) n.textContent = R.filter((r) => quickMatch(r, k)).length;
      const on = k === 'draft' ? state.filters.status === 'draft' : state.filters.quick === k;
      if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function renderLibrary() {
    const list = filtered();
    // show the first rows only, so a long list stays quick to scroll; a filter or sort change starts over
    const sig = JSON.stringify([state.filters, state.sort]);
    if (sig !== state.libSig) { state.libSig = sig; state.libLimit = PAGE; }
    const shown = list.slice(0, state.libLimit || PAGE);
    $('#fClear').hidden = !filtersOn();
    $('#libCount').textContent = state.data.resources.length;
    renderQuickChips();
    $$('.th').forEach((b) => {
      const on = b.dataset.sort === state.sort.key;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('data-dir', state.sort.dir < 0 ? 'desc' : 'asc');
      else b.removeAttribute('data-dir');
      const th = b.closest('th');
      if (th) th.setAttribute('aria-sort', on ? (state.sort.dir < 0 ? 'descending' : 'ascending') : 'none');
    });
    const rows = shown.map((r) => {
      const s = subj(r.subject), sel = state.selected.has(r.id);
      const isNew = r.added && (Date.now() - new Date(r.added + 'T00:00:00')) / 864e5 <= CFG.newDays;
      const tier = CFG.tierOf(r, openTotal(r));
      return `<tr data-id="${esc(r.id)}" class="${sel ? 'sel' : ''}">
        <td class="c-sel"><input type="checkbox" data-sel ${sel ? 'checked' : ''} aria-label="Select ${esc(r.title)}"></td>
        <td class="c-title"><button class="ttl" data-act="edit" type="button">${esc(r.title)}</button><span class="id">${esc(r.id)}</span></td>
        <td class="c-sub">${s ? `<span class="sj" style="--accent:${esc(s.accent)}"><i class="dot"></i>${esc(s.name)}</span>${codeText(s) ? `<span class="id">${esc(codeText(s))}</span>` : ''}` : '<span class="dim">Not set</span>'}</td>
        <td class="c-type dim">${esc(r.type || 'Not set')}</td>
        <td class="c-year dim">${esc(r.year || '–')}</td>
        <td class="c-st"><div class="st"><span class="badge ${r.draft ? 'draft' : 'live'}">${r.draft ? 'Draft' : 'Live'}</span>${isNew && !r.draft ? '<span class="badge new">New</span>' : ''}${tier && !r.draft ? `<span class="badge pop t-${esc(tier.id)}">${esc(tier.name)}</span>` : ''}${timerBadge(r)}</div></td>
        <td class="c-dl dim" data-l="Downloads" title="${esc((r.downloads || 0) + ' starting + ' + (state.live[r.id] || 0) + ' live')}">${fmtCount(dlTotal(r))}</td>
        <td class="c-open dim" data-l="Opens" title="${esc((r.opens || 0) + ' starting + ' + (state.opens[r.id] || 0) + ' live')}">${fmtCount(openTotal(r))}</td>
        <td class="c-exam dim" data-l="Exams" title="${esc((r.exams || 0) + ' starting + ' + (state.exams[r.id] || 0) + ' live')}">${isPaperType(r.type) || examTotal(r) > 0 ? fmtCount(examTotal(r)) : '–'}</td>
        <td class="c-live dim" data-l="Watching">${watchTotal(r) > 0 ? `<span class="badge watching" title="${esc(plural(watchTotal(r), 'student') + ' watching right now')}"><i class="live-dot" aria-hidden="true"></i>${fmtCount(watchTotal(r))}</span>` : '–'}</td>
        <td class="c-up dim" data-l="Updated">${esc(fmtDate(r.updated || r.added))}</td>
        <td class="c-act">
          <button class="ib" data-act="preview" type="button" aria-label="Preview ${esc(r.title)}" title="Preview">${icon('read')}</button>
          <button class="ib" data-act="edit" type="button" aria-label="Edit ${esc(r.title)}" title="Edit">${icon('edit')}</button>
          <button class="ib del" data-act="delete" type="button" aria-label="Delete ${esc(r.title)}" title="Delete">${icon('trash')}</button>
        </td></tr>`;
    });
    const more = list.length - shown.length;
    $('#rows').innerHTML = rows.join('') + (more > 0 ? `<tr class="empty-row more-row"><td colspan="12"><button class="btn" type="button" data-more>Show ${Math.min(PAGE, more)} more</button> <button class="btn" type="button" data-all>Show all ${list.length}</button> <span class="dim">${more} not shown</span></td></tr>` : '')
      || `<tr class="empty-row"><td colspan="12">${state.data.resources.length ? 'No resources match these filters. <button class="btn sm" type="button" data-clearf>Clear filters</button>' : 'No resources yet. Upload your first PDF.'}</td></tr>`;
    const totDl = list.reduce((a, r) => a + dlTotal(r), 0);
    const totOpen = list.reduce((a, r) => a + openTotal(r), 0);
    const totExam = list.reduce((a, r) => a + examTotal(r), 0);
    const totLive = list.reduce((a, r) => a + watchTotal(r), 0);
    const setStat = (sel, n) => { const el = $(sel); if (el) { el.textContent = fmtCount(n); el.title = n.toLocaleString('en-IN'); } };
    setStat('#stDl', totDl); setStat('#stOpen', totOpen); setStat('#stExam', totExam); setStat('#stLive', totLive);
    const lw = $('#stLiveWrap'); if (lw) lw.classList.toggle('on', totLive > 0);
    $('#libHint').textContent = list.length ? `${plural(list.length, 'resource')} match. Totals above reflect the current filter (starting counts plus live Firestore counts). Timer badge: the exam button is on; \u201cauto\u201d means time, marks and marking scheme are read from the PDF when a student starts, and \u201cfixed\u201d means you set them.` : '';
    const n = state.selected.size;
    const selDrafts = n ? state.data.resources.filter((r) => state.selected.has(r.id) && r.draft).length : 0;
    $('#bulkBar').hidden = !n; $('#bulkN').textContent = n + ' selected';
    const bp = $('#bulkPublish');
    if (bp) { bp.hidden = !selDrafts; bp.textContent = `Publish ${plural(selDrafts, 'draft')}`; }
    const all = $('#selAll'); all.checked = list.length > 0 && list.every((r) => state.selected.has(r.id));
    all.indeterminate = !all.checked && list.some((r) => state.selected.has(r.id));
  }

  let previewing = null;
  async function previewRes(r) {
    try {
      let url = r.file;
      try {
        const blob = await withBusy('Opening preview', async (step) => { step('Fetching the PDF from GitHub'); return GH.fetchBlob(r.file); }, { cancel: true });
        if (!blob) return;   // cancelled
        if (previewing) URL.revokeObjectURL(previewing);
        previewing = url = URL.createObjectURL(blob);
      } catch (e) { /* fall back to the public URL */ }
      Viewer.open(Object.assign({}, r, { id: '__preview__', file: url, subject_name: (subj(r.subject) || {}).name }));
    } catch (e) { showError(e); }
  }

  function openEdit(r) {
    uid++;
    let ed; // assigned below; referenced here only once guardClose actually runs, so the order is fine
    const m = modal('<div class="sheet-head"><h3>Edit resource</h3><button class="ib" type="button" aria-label="Close" data-x><svg class="ic"><use href="#i-close"/></svg></button></div><div data-host></div>', {
      cls: 'wide', scroll: true,
      guardClose: async (proceed) => {
        if (ed && ed.isDirty() && !(await confirmDialog({ title: 'Discard unsaved changes?', body: '<p>Your edits to this resource have not been saved.</p>', ok: 'Discard', danger: true, cancel: 'Keep editing' }))) return;
        proceed();
      }
    });
    m.card.querySelector('[data-x]').onclick = () => m.requestClose();
    ed = createEditor(m.card.querySelector('[data-host]'), { mode: 'edit', res: r, onSaved: () => m.close() });
    m.editor = ed; // so hasUnsavedWork() (used by sign-out) can see this sheet too
    m.onClose = () => ed.destroy();
  }

  async function deleteResources(ids) {
    const items = ids.map((id) => state.data.resources.find((r) => r.id === id)).filter(Boolean);
    if (!items.length) return;
    const totKb = items.reduce((a, r) => a + (Number(r.size_kb) || 0), 0);
    // three ways out: delete for good, hide it safely as a draft, or cancel
    const choice = await new Promise((resolve) => {
      let ans = 'cancel';
      const m = modal(`<h3>${items.length === 1 ? 'Delete this resource?' : `Delete ${items.length} resources?`}</h3><div class="body">
        <p>${items.slice(0, 5).map((r) => esc(r.title)).join('<br>')}${items.length > 5 ? `<br>and ${items.length - 5} more` : ''}${totKb ? `<br><span class="dim">Total PDF size: ${esc(fmtSize(totKb))}</span>` : ''}</p>
        <p><b>Deleting removes the PDF for good.</b> Links people have shared stop working, and the paper disappears from students\u2019 saved papers, history and Continue lists.</p>
        <p>If you only want it off the site for now, <b>move it to drafts</b> instead. It stays safe and you can publish it again.</p></div>
        <div class="row-acts"><button class="btn" data-c="cancel" type="button">Cancel</button><button class="btn btn-primary" data-c="draft" type="button">Move to drafts</button><button class="btn danger" data-c="delete" type="button">Delete for good</button></div>`, { cls: 'mid' });
      m.onClose = () => resolve(ans);
      m.card.querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => { ans = b.dataset.c; m.close(); }; });
    });
    if (choice === 'cancel') return;
    if (choice === 'draft') {
      try {
        await withBusy('Moving to drafts', (step) => commitMutation(items.length === 1 ? `Unpublish: ${items[0].title}` : `Unpublish ${items.length} resources`, (data) => {
          data.resources.forEach((r) => { if (ids.includes(r.id)) { r.draft = true; r.updated = today(); } }); return data;
        }, {}, step));
        ids.forEach((id) => state.selected.delete(id)); renderLibrary();
        toast(items.length === 1 ? 'Moved to drafts' : `Moved ${items.length} resources to drafts`);
      } catch (e) { showError(e); }
      return;
    }
    try {
      const c = await withBusy('Deleting', (step) => commitMutation(items.length === 1 ? `Delete: ${items[0].title}` : `Delete ${items.length} resources`, (data) => {
        data.resources = data.resources.filter((r) => !ids.includes(r.id)); return data;
      }, { deletes: [...new Set(items.map(filePath))] }, step));
      ids.forEach((id) => state.selected.delete(id));
      renderLibrary();
      toast(items.length === 1 ? 'Deleted' : `Deleted ${items.length} resources`);
    } catch (e) { showError(e); }
  }

  async function bulkPublish() {
    const items = [...state.selected].map((id) => state.data.resources.find((r) => r.id === id)).filter((r) => r && r.draft);
    if (!items.length) { toast('No drafts selected.'); return; }
    const ids = items.map((r) => r.id);
    const preview = items.slice(0, 8).map((r) => `<li><b>${esc(r.title)}</b> <span class="dim">(${esc(r.year || '–')})</span></li>`).join('') + (items.length > 8 ? `<li class="dim">…and ${items.length - 8} more</li>` : '');
    const ok = await confirmDialog({
      title: `Publish ${plural(items.length, 'draft')}?`,
      body: `<p>These resources will go live in one commit:</p><ul class="diff-list">${preview}</ul>`,
      ok: `Publish ${items.length}`
    });
    if (!ok) return;
    try {
      await withBusy('Publishing drafts', (step) => commitMutation(`Publish ${plural(items.length, 'draft')}`, (data) => {
        data.resources.forEach((r) => { if (ids.includes(r.id)) { delete r.draft; r.updated = today(); } });
        return data;
      }, {}, step));
      ids.forEach((id) => state.selected.delete(id));
      renderLibrary();
      toast(`Published ${plural(items.length, 'draft')}`);
    } catch (e) { showError(e); }
  }

  function bulkEdit() {
    const ids = [...state.selected]; if (!ids.length) return;
    const sOpts = '<option value="">No change</option>' + state.data.subjects.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    const tOpts = '<option value="">No change</option>' + state.data.types.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    const m = modal(`<h3>Edit ${plural(ids.length, 'resource')}</h3><p>Leave a field on “No change” to keep it as it is.</p>
      <div class="bulk-form">
        <div class="field"><label>Subject</label><select data-b="subject">${sOpts}</select></div>
        <div class="field"><label>Type</label><select data-b="type">${tOpts}</select></div>
        <div class="field"><label>Year</label><input type="number" data-b="year" min="1990" max="2100" placeholder="No change"></div>
        <div class="field"><label>Badge</label><select data-b="tier"><option value="">No change</option>${(CFG.tiers || []).map((t) => `<option value="${esc(t.id)}">Set to ${esc(t.name)}</option>`).join('')}<option value="auto">Automatic (by views)</option></select></div>
        <div class="field"><label>Status</label><select data-b="status"><option value="">No change</option><option value="live">Publish</option><option value="draft">Move to drafts</option></select></div>
      </div>
      <div class="row-acts"><button class="btn" data-no type="button">Cancel</button><button class="btn btn-primary" data-yes type="button">Review &amp; apply to ${ids.length}</button></div>`, { cls: 'mid' });
    m.card.querySelector('[data-no]').onclick = () => m.close();
    m.card.querySelector('[data-yes]').onclick = async () => {
      const g = (k) => m.card.querySelector(`[data-b="${k}"]`).value;
      const p = { subject: g('subject'), type: g('type'), year: g('year') ? parseInt(g('year'), 10) : '', tier: g('tier'), status: g('status') };
      if (p.year && (p.year < 1990 || p.year > 2100)) { toast('Enter a year between 1990 and 2100.'); return; }
      if (!p.subject && !p.type && !p.year && !p.tier && !p.status) { toast('Nothing to change.'); return; }
      const changes = [];
      if (p.subject) changes.push(`Subject → <b>${esc((subj(p.subject) || {}).name || p.subject)}</b>`);
      if (p.type) changes.push(`Type → <b>${esc(p.type)}</b>${!isPaperType(p.type) ? ' <span class="dim">(removes timer &amp; msFrom)</span>' : noSchemeType(p.type) ? ' <span class="dim">(removes msFrom)</span>' : ''}`);
      if (p.year) changes.push(`Year → <b>${p.year}</b>`);
      if (p.tier) changes.push(`Badge → <b>${esc(p.tier === 'auto' ? 'Automatic (by views)' : ((CFG.tiers || []).find((t) => t.id === p.tier) || {}).name || p.tier)}</b>`);
      if (p.status) changes.push(`Status → <b>${p.status === 'draft' ? 'Draft' : 'Live'}</b>`);
      const items = ids.map((id) => state.data.resources.find((r) => r.id === id)).filter(Boolean);
      const sample = items.slice(0, 6).map((r) => `<li>${esc(r.title)}</li>`).join('') + (items.length > 6 ? `<li class="dim">…and ${items.length - 6} more</li>` : '');
      m.close();
      const ok = await confirmDialog({
        title: `Confirm bulk edit (${plural(items.length, 'resource')})`,
        body: `<p><b>Changes to commit:</b></p><ul class="diff-list">${changes.map((c) => `<li>${c}</li>`).join('')}</ul><p class="dim" style="margin-top:8px">Affected resources:</p><ul class="diff-list">${sample}</ul>`,
        ok: `Commit to ${items.length}`
      });
      if (!ok) return;
      try {
        await withBusy('Applying changes', (step) => commitMutation(`Bulk edit: ${plural(ids.length, 'resource')}`, (data) => {
          data.resources.forEach((r) => {
            if (!ids.includes(r.id)) return;
            if (p.subject) r.subject = p.subject; if (p.type) r.type = p.type; if (p.year) r.year = p.year;
            if (p.type) {   // exam settings only make sense on paper types, and a marking-scheme page only on types that have one
              if (!isPaperType(r.type)) { delete r.minutes; delete r.marks; delete r.msFrom; } else if (noSchemeType(r.type)) delete r.msFrom;
            }
            if (p.tier) { r.tier = p.tier === 'auto' ? undefined : p.tier; delete r.popular; }
            if (p.status) r.draft = p.status === 'draft';
            r.updated = today();
          });
          return data;
        }, {}, step));
        toast(`Updated ${plural(ids.length, 'resource')}`);
      } catch (e) { showError(e); }
    };
  }

  // library events
  $('#fClear').addEventListener('click', clearFilters);
  if ($('#libChips')) $('#libChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-quick]'); if (!b) return;
    const k = b.dataset.quick;
    if (k === 'draft') { state.filters.status = state.filters.status === 'draft' ? '' : 'draft'; $('#fStatus').value = state.filters.status; }
    else state.filters.quick = state.filters.quick === k ? '' : k;
    renderLibrary();
  });
  function applyDensity(on) {
    const w = $('#tblWrap'), b = $('#densityBtn');
    if (w) w.classList.toggle('compact', on);
    if (b) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.textContent = on ? 'Comfortable view' : 'Compact view'; }
  }
  try { applyDensity(localStorage.getItem('icse:adm:compact') === '1'); } catch { /* ignore */ }
  if ($('#densityBtn')) $('#densityBtn').addEventListener('click', () => {
    const on = !($('#tblWrap') && $('#tblWrap').classList.contains('compact'));
    applyDensity(on);
    try { localStorage.setItem('icse:adm:compact', on ? '1' : '0'); } catch { /* ignore */ }
  });
  $('#rows').addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) { state.libLimit = (state.libLimit || PAGE) + PAGE; renderLibrary(); }
    else if (e.target.closest('[data-all]')) { state.libLimit = 1e9; renderLibrary(); }
    else if (e.target.closest('[data-clearf]')) clearFilters();
  });
  $('#lq').addEventListener('input', (e) => { state.filters.q = e.target.value; renderLibrary(); });
  [['#fSubject', 'subject'], ['#fType', 'type'], ['#fYear', 'year'], ['#fStatus', 'status']].forEach(([s, k]) => $(s).addEventListener('change', (e) => { state.filters[k] = e.target.value; renderLibrary(); }));
  $('.tbl thead').addEventListener('click', (e) => {
    const b = e.target.closest('.th'); if (!b) return;
    const k = b.dataset.sort; state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : (k === 'title' || k === 'subject' || k === 'type' ? 1 : -1) };
    renderLibrary();
  });
  const SORTS = { upload: { key: 'upload', dir: 1 }, site: { key: 'site', dir: 1 }, updated: { key: 'updated', dir: -1 }, recent: { key: 'recent', dir: -1 }, soonest: { key: 'soonest', dir: 1 }, title: { key: 'title', dir: 1 }, year: { key: 'year', dir: -1 }, downloads: { key: 'downloads', dir: -1 }, opens: { key: 'opens', dir: -1 }, exams: { key: 'exams', dir: -1 }, watching: { key: 'watching', dir: -1 } };
  $('#refreshCountsBtn').addEventListener('click', async () => {
    const b = $('#refreshCountsBtn'); b.disabled = true;
    try { await loadCounts(true); toast('Counts refreshed from Firestore'); }
    finally { b.disabled = false; }
  });
  $('#fSort').addEventListener('change', (e) => { state.sort = Object.assign({}, SORTS[e.target.value]); renderLibrary(); });
  $('#selAll').addEventListener('change', (e) => { filtered().forEach((r) => (e.target.checked ? state.selected.add(r.id) : state.selected.delete(r.id))); renderLibrary(); });
  $('#rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const r = state.data.resources.find((x) => x.id === tr.dataset.id); if (!r) return;
    if (e.target.matches('[data-sel]')) { e.target.checked ? state.selected.add(r.id) : state.selected.delete(r.id); renderLibrary(); return; }
    const a = e.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'edit') openEdit(r);
    else if (a.dataset.act === 'preview') previewRes(r);
    else if (a.dataset.act === 'delete') deleteResources([r.id]);
  });
  $('#bulkEdit').addEventListener('click', bulkEdit);
  if ($('#bulkPublish')) $('#bulkPublish').addEventListener('click', bulkPublish);
  $('#bulkDel').addEventListener('click', () => deleteResources([...state.selected]));
  $('#bulkClear').addEventListener('click', () => { state.selected.clear(); renderLibrary(); });

  /* ---------- subjects and types ---------- */
  // WCAG contrast helpers for live subject accent preview chips
  function hexLum(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return 0.5;
    const n = parseInt(m[1], 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrastRatio(a, b) {
    const l1 = hexLum(a), l2 = hexLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function swatchMeta(hex, label) {
    const d = contrastRatio(hex, '#141414'), l = contrastRatio(hex, '#f5f5f7');
    const lowD = d < 3, lowL = l < 3;
    return {
      text: (label || 'Aa').slice(0, 4).toUpperCase(),
      low: lowD || lowL,
      lowD, lowL,
      title: `Contrast preview · Dark: ${d.toFixed(1)}:1${lowD ? ' (low)' : ''} · Light: ${l.toFixed(1)}:1${lowL ? ' (low)' : ''}`
    };
  }
  function swatchChipHtml(hex, label) {
    const m = swatchMeta(hex, label);
    return `<span class="swatch-prev${m.low ? ' low' : ''}${m.lowD ? ' low-d' : ''}${m.lowL ? ' low-l' : ''}" style="--accent:${esc(hex)}" title="${esc(m.title)}" aria-label="${esc(m.title)}"><i class="dot"></i><span class="sp-tx">${esc(m.text)}</span>${m.low ? '<em class="sp-warn" aria-hidden="true">!</em>' : ''}</span>`;
  }
  function updateSwatchChip(row, hex, label) {
    const chip = row && row.querySelector('.swatch-prev'); if (!chip) return;
    const m = swatchMeta(hex, label);
    chip.style.setProperty('--accent', hex);
    chip.className = `swatch-prev${m.low ? ' low' : ''}${m.lowD ? ' low-d' : ''}${m.lowL ? ' low-l' : ''}`;
    chip.title = m.title; chip.setAttribute('aria-label', m.title);
    const tx = chip.querySelector('.sp-tx'); if (tx) tx.textContent = m.text;
    let w = chip.querySelector('.sp-warn');
    if (m.low && !w) { w = document.createElement('em'); w.className = 'sp-warn'; w.setAttribute('aria-hidden', 'true'); w.textContent = '!'; chip.appendChild(w); }
    else if (!m.low && w) w.remove();
  }
  function enableDragReorder(listSel, getArr, onReorder) {
    const list = $(listSel); if (!list) return;
    let fromIdx = -1, overRow = null;
    const clear = () => {
      list.querySelectorAll('.dragging,.drop-before,.drop-after').forEach((el) => el.classList.remove('dragging', 'drop-before', 'drop-after'));
      fromIdx = -1; overRow = null;
    };
    list.addEventListener('dragstart', (e) => {
      const h = e.target.closest('.drag-h');
      const row = h && h.closest('.trow:not(.head)');
      if (!row) { e.preventDefault(); return; }
      fromIdx = Number(row.dataset.i);
      row.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', String(fromIdx)); } catch { /* ignore */ }
      }
    });
    list.addEventListener('dragover', (e) => {
      if (fromIdx < 0) return;
      const row = e.target.closest('.trow:not(.head)');
      if (!row || !list.contains(row)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const rect = row.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      if (overRow && overRow !== row) overRow.classList.remove('drop-before', 'drop-after');
      overRow = row;
      row.classList.toggle('drop-before', before);
      row.classList.toggle('drop-after', !before);
    });
    list.addEventListener('drop', (e) => {
      if (fromIdx < 0) return;
      const row = e.target.closest('.trow:not(.head)');
      if (!row || !list.contains(row)) return clear();
      e.preventDefault();
      const toRaw = Number(row.dataset.i), before = row.classList.contains('drop-before');
      const arr = getArr(); if (!arr) return clear();
      let dest = before ? toRaw : toRaw + 1;
      if (dest > fromIdx) dest--;
      if (dest !== fromIdx && dest >= 0 && dest < arr.length) {
        const [item] = arr.splice(fromIdx, 1);
        arr.splice(dest, 0, item);
        clear();
        onReorder();
      } else clear();
    });
    list.addEventListener('dragend', clear);
  }

  function resetTax() {
    state.tax = {
      subjects: state.data.subjects.map((s) => ({ id: s.id, name: s.name, accent: s.accent, code: s.code || '', altCode: s.altCode || '', isNew: false })),
      types: state.data.types.map((t) => ({ orig: t, name: t })), dirty: false,
      removedNames: [],   // names of subjects/types removed from this draft so far, for the confirm on Save
      removedTypes: [],   // original names of removed types
      base: JSON.stringify([state.data.subjects, state.data.types])   // what this draft started from
    };
    renderTax();
  }
  const dragHandle = (label) => `<span class="drag-h" draggable="true" title="Drag to reorder ${esc(label)}" aria-hidden="true">${icon('grip')}</span>`;
  const taxActs = (i, total, n, label, delAttrs, name, kind) => `<span class="acts">
        <span class="mv-grp">
          <button class="ib mv" type="button" data-k="up" aria-label="Move ${esc(label)} up" title="Move up" ${i === 0 ? 'disabled' : ''}>${icon('up')}</button>
          <button class="ib mv" type="button" data-k="down" aria-label="Move ${esc(label)} down" title="Move down" ${i === total - 1 ? 'disabled' : ''}>${icon('down')}</button>
        </span>
        <span class="act-grp">
          ${n ? `<button class="btn sm reassign" type="button" data-k="move" title="Reassign these resources to another ${kind}, then remove this one">Reassign ${n}</button>` : '<span class="reassign-sp" aria-hidden="true"></span>'}
          <button class="ib del" type="button" data-k="del" ${delAttrs} aria-label="Remove ${esc(name)}">${icon('trash')}</button>
        </span></span>`;
  function syncTaxSaveBar() {
    const t = state.tax; if (!t) return;
    $('#taxSave').disabled = !t.dirty; $('#taxReset').disabled = !t.dirty;
    $('#taxHint').textContent = t.dirty ? 'Unsaved changes. Renaming a type updates every resource that uses it.' : 'Subject colours appear on cards, chips and the subject grid.';
    const bar = $('#taxSaveBar'); if (bar) bar.classList.toggle('is-dirty', !!t.dirty);
  }
  function renderTax() {
    const t = state.tax; if (!t) return;
    const count = (id) => state.data.resources.filter((r) => r.subject === id).length;
    const tcount = (name) => state.data.resources.filter((r) => r.type === name).length;
    $('#subjList').innerHTML = (t.subjects.length ? '<div class="trow head" aria-hidden="true"><span></span><span></span><span>Preview</span><span>Subject</span><span>Numeric code</span><span>Alpha code</span><span>Resources</span><span></span></div>' : '') + t.subjects.map((s, i) => {
      const n = s.isNew ? 0 : count(s.id);
      return `<div class="trow" data-i="${i}">
        ${dragHandle(s.name || 'subject')}
        <input type="color" value="${esc(s.accent)}" data-k="accent" aria-label="Accent colour for ${esc(s.name)}">
        ${swatchChipHtml(s.accent, s.altCode || s.name)}
        <label class="fld f-name"><span>Subject</span><input type="text" value="${esc(s.name)}" data-k="name" maxlength="40" aria-label="Subject name"></label>
        <label class="fld f-code"><span>Numeric code</span><input type="text" value="${esc(s.code)}" data-k="code" maxlength="3" placeholder="Code" spellcheck="false" aria-label="Numeric subject code for ${esc(s.name)}"></label>
        <label class="fld f-alt"><span>Alpha code</span><input type="text" value="${esc(s.altCode)}" data-k="altCode" maxlength="4" placeholder="Alt code" spellcheck="false" aria-label="Alphanumeric subject code for ${esc(s.name)}"></label>
        <span class="cnt">${n ? plural(n, 'resource') : 'unused'}</span>
        ${taxActs(i, t.subjects.length, n, s.name || 'subject', n ? 'disabled title="In use: use Reassign to put its resources elsewhere first"' : 'title="Remove subject"', s.name, 'subject')}
      </div>`;
    }).join('') || '<p class="hint">No subjects yet.</p>';
    $('#typeList').innerHTML = (t.types.length ? '<div class="trow type head" aria-hidden="true"><span></span><span>Type</span><span>Resources</span><span></span></div>' : '') + t.types.map((x, i) => {
      const n = x.orig ? tcount(x.orig) : 0;
      return `<div class="trow type" data-i="${i}">
        ${dragHandle(x.name || 'type')}
        <input type="text" value="${esc(x.name)}" data-k="name" maxlength="40" aria-label="Type name">
        <span class="cnt">${n ? plural(n, 'resource') : 'unused'}</span>
        ${taxActs(i, t.types.length, n, x.name || 'type', n ? 'disabled title="In use: use Reassign to put its resources elsewhere first"' : 'title="Remove type"', x.name, 'type')}
      </div>`;
    }).join('') || '<p class="hint">No types yet.</p>';
    syncTaxSaveBar();
  }
  const dirty = () => { state.tax.dirty = true; syncTaxSaveBar(); };
  $('#subjList').addEventListener('input', (e) => {
    const row = e.target.closest('.trow'); if (!row) return; const s = state.tax.subjects[row.dataset.i];
    const k = e.target.dataset.k; if (k === 'name' || k === 'accent' || k === 'code' || k === 'altCode') s[k] = e.target.value;
    if (k === 'accent' || k === 'altCode' || k === 'name') updateSwatchChip(row, s.accent, s.altCode || s.name);
    dirty();
  });
  $('#subjList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k="del"]'); if (!b || b.disabled) return;
    const removed = state.tax.subjects.splice(b.closest('.trow').dataset.i, 1)[0];
    if (removed && !removed.isNew) state.tax.removedNames.push(removed.name || '(unnamed subject)');
    dirty(); renderTax();
  });
  $('#typeList').addEventListener('input', (e) => { const row = e.target.closest('.trow'); if (!row) return; state.tax.types[row.dataset.i].name = e.target.value; dirty(); });
  $('#typeList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k="del"]'); if (!b || b.disabled) return;
    const removed = state.tax.types.splice(b.closest('.trow').dataset.i, 1)[0];
    if (removed && removed.orig) { state.tax.removedNames.push(removed.name || '(unnamed type)'); state.tax.removedTypes.push(removed.orig); }
    dirty(); renderTax();
  });
  enableDragReorder('#subjList', () => state.tax && state.tax.subjects, () => { dirty(); renderTax(); });
  enableDragReorder('#typeList', () => state.tax && state.tax.types, () => { dirty(); renderTax(); });
  function taxRowActions(listSel, key, kind) {
    $(listSel).addEventListener('click', (e) => {
      const b = e.target.closest('[data-k="up"],[data-k="down"],[data-k="move"]'); if (!b || b.disabled) return;
      const arr = state.tax[key], i = Number(b.closest('.trow').dataset.i);
      if (b.dataset.k === 'move') return moveResources(kind, arr[i]);
      const j = b.dataset.k === 'up' ? i - 1 : i + 1; if (j < 0 || j >= arr.length) return;
      [arr[i], arr[j]] = [arr[j], arr[i]]; dirty(); renderTax();
      const rows = $$(listSel + ' .trow:not(.head)'), nb = rows[j] && rows[j].querySelector(`[data-k="${b.dataset.k}"]`);
      if (nb && !nb.disabled) nb.focus();   // keep your place after the list redraws
    });
  }
  // Moves every resource out of a subject or type, so it can then be removed. Saved straight away as one commit.
  function moveResources(kind, item) {
    const isS = kind === 'subject', from = isS ? item.id : item.orig, label = isS ? item.name : item.orig;
    const n = state.data.resources.filter((r) => (isS ? r.subject === from : r.type === from)).length;
    const targets = isS ? state.data.subjects.filter((s) => s.id !== from).map((s) => [s.id, s.name]) : state.data.types.filter((x) => x !== from).map((x) => [x, x]);
    if (!targets.length) return toast('There is nowhere to move them. Add another first.', { error: true });
    const m = modal(`<h3>Reassign ${plural(n, 'resource')} from \u201c${esc(label)}\u201d</h3><p>They are changed on the site right away. After that you can remove \u201c${esc(label)}\u201d.</p>
      <div class="field"><label>Reassign to</label><select data-to>${targets.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></div>
      <div class="row-acts"><button class="btn" data-no type="button">Cancel</button><button class="btn btn-primary" data-yes type="button">Reassign ${n}</button></div>`, { cls: 'mid' });
    m.card.querySelector('[data-no]').onclick = () => m.close();
    m.card.querySelector('[data-yes]').onclick = async () => {
      const to = m.card.querySelector('[data-to]').value; m.close();
      try {
        await withBusy('Reassigning resources', (step) => commitMutation(`Reassign ${plural(n, 'resource')} from ${label}`, (data) => {
          data.resources.forEach((r) => {
            if (isS ? r.subject !== from : r.type !== from) return;
            if (isS) r.subject = to;
            else { r.type = to; if (!isPaperType(to)) { delete r.minutes; delete r.marks; delete r.msFrom; } else if (noSchemeType(to)) delete r.msFrom; }
          });
          return data;
        }, {}, step));
        renderTax(); toast(`Reassigned ${plural(n, 'resource')}. You can remove \u201c${label}\u201d now.`);
      } catch (e) { showError(e); }
    };
  }
  taxRowActions('#subjList', 'subjects', 'subject'); taxRowActions('#typeList', 'types', 'type');
  $('#addSubject').addEventListener('click', () => {
    const used = state.tax.subjects.length;
    state.tax.subjects.push({ id: '', name: '', accent: PALETTE[used % PALETTE.length], code: '', altCode: '', isNew: true }); dirty(); renderTax();
    const rows = $$('#subjList .trow'); rows[rows.length - 1].querySelector('[data-k="name"]').focus();
  });
  $('#addType').addEventListener('click', () => { state.tax.types.push({ orig: '', name: '' }); dirty(); renderTax(); const rows = $$('#typeList .trow'); rows[rows.length - 1].querySelector('input').focus(); });
  $('#taxReset').addEventListener('click', resetTax);
  $('#taxSave').addEventListener('click', async () => {
    const t = state.tax, names = t.subjects.map((s) => s.name.trim()), tn = t.types.map((x) => x.name.trim());
    // say what is wrong AND show where: the box is outlined, scrolled to and focused
    const flag = (listSel, i, k, msg) => {
      const n = $$(listSel + ' .trow:not(.head)')[i] && $$(listSel + ' .trow:not(.head)')[i].querySelector(`[data-k="${k}"]`);
      if (n) { n.setAttribute('aria-invalid', 'true'); n.scrollIntoView({ block: 'center', behavior: 'smooth' }); n.focus({ preventScroll: true }); n.addEventListener('input', () => n.removeAttribute('aria-invalid'), { once: true }); }
      toast(msg, { error: true });
    };
    const dupAt = (arr) => { const seen = new Set(); for (let i = 0; i < arr.length; i++) { const k = arr[i].toLowerCase(); if (k && seen.has(k)) return i; seen.add(k); } return -1; };
    let at = names.findIndex((n) => !n); if (at >= 0) return flag('#subjList', at, 'name', 'This subject needs a name.');
    at = tn.findIndex((n) => !n); if (at >= 0) return flag('#typeList', at, 'name', 'This type needs a name.');
    at = dupAt(names); if (at >= 0) return flag('#subjList', at, 'name', 'Two subjects have the same name.');
    at = dupAt(tn); if (at >= 0) return flag('#typeList', at, 'name', 'Two types have the same name.');
    const codeOk = (c) => !c || /^[A-Za-z0-9]{1,8}$/.test(c.trim());
    at = t.subjects.findIndex((s) => !codeOk(s.code)); if (at >= 0) return flag('#subjList', at, 'code', 'Subject codes can use letters and numbers only, up to 8 characters.');
    at = t.subjects.findIndex((s) => !codeOk(s.altCode)); if (at >= 0) return flag('#subjList', at, 'altCode', 'Subject codes can use letters and numbers only, up to 8 characters.');
    for (const key of ['code', 'altCode']) {
      at = dupAt(t.subjects.map((s) => s[key].trim())); if (at >= 0) return flag('#subjList', at, key, 'Two subjects share the same ' + (key === 'code' ? 'code' : 'alt code') + '.');
    }
    const taken = new Set(t.subjects.filter((s) => !s.isNew).map((s) => s.id));
    t.subjects.forEach((s) => { if (s.isNew) { let b = slug(s.name) || 'subject', id = b, n = 2; while (taken.has(id)) id = b + '-' + n++; s.id = id; taken.add(id); } });
    if (t.removedNames.length) {
      const ok = await confirmDialog({
        title: t.removedNames.length === 1 ? 'Remove this for good?' : `Remove ${t.removedNames.length} items for good?`,
        body: `<p>${t.removedNames.map((n) => esc(n)).join('<br>')}</p><p>Saving removes ${t.removedNames.length === 1 ? 'this' : 'these'} from the site for every student. This can\u2019t be undone here \u2014 use "Undo last change" or GitHub history if you need it back.</p>`,
        ok: 'Save and remove', danger: true
      });
      if (!ok) return;
    }
    // Timed exams, the no-marking-scheme rule and the title pattern are tied to these type names in config.js
    const special = new Set([].concat((CFG.exam || {}).types || [], (CFG.exam || {}).noSchemeTypes || [], ['Specimen Papers', 'Previous Year Papers']));
    const hit = t.types.filter((x) => x.orig && special.has(x.orig) && x.name.trim() !== x.orig).map((x) => `${x.orig} → ${x.name.trim()} (renamed)`)
      .concat(t.removedTypes.filter((n) => special.has(n)).map((n) => `${n} (removed)`));
    if (hit.length) {
      const ok = await confirmDialog({ title: 'This changes how timed exams work', body: `<p>${hit.map(esc).join('<br>')}</p><p>The Timed exam button, the “no marking scheme” rule and automatic titles are tied to these exact names in <b>config.js</b>. After this change, papers of the renamed type lose their timer until config.js is updated to match.</p>`, ok: 'Save anyway', danger: true });
      if (!ok) return;
    }
    try {
      await withBusy('Saving subjects and types', (step) => commitMutation('Update subjects and types', (data) => {
        // someone else (another tab or admin) changed subjects or types since this draft was opened: don't overwrite it
        if (JSON.stringify([data.subjects, data.types]) !== t.base) throw new Error('Subjects or types were changed somewhere else since you opened this tab. Reload the page and make your changes again.');
        const keepS = new Set(t.subjects.map((s) => s.id)), keepT = new Set(t.types.map((x) => x.name.trim()));
        const orphan = data.resources.find((r) => r.subject && !keepS.has(r.subject));
        if (orphan) throw new Error(`“${orphan.title}” still uses a subject you removed. Move it first.`);
        data.subjects = t.subjects.map((s) => {
          const o = { id: s.id, name: s.name.trim(), accent: s.accent };
          if (s.code.trim()) o.code = s.code.trim();
          if (s.altCode.trim()) o.altCode = s.altCode.trim().toUpperCase();
          return o;
        });
        const map = new Map(t.types.filter((x) => x.orig).map((x) => [x.orig, x.name.trim()]));
        data.types = t.types.map((x) => x.name.trim());
        data.resources.forEach((r) => { if (map.has(r.type)) r.type = map.get(r.type); });
        const lost = data.resources.find((r) => r.type && !keepT.has(r.type));
        if (lost) throw new Error(`“${lost.title}” still uses a type you removed. Move it first.`);
        return data;
      }, {}, step));
      state.tax.dirty = false; resetTax();
      toast('Saved. The header shows when it is live on the site.');
    } catch (e) { showError(e); }
  });

  /* ---------- download tiers ---------- */
  // Saved in resources.json as "tiers" (same shape as the built-in list in config.js). When present it replaces
  // window.ICSE_CONFIG.tiers on every page (see CFG.applyTiers); when absent the built-in list from config.js is used.
  function resetTiers() {
    const list = (state.data.tiers && state.data.tiers.length) ? state.data.tiers : CFG.defaultTiers;
    state.tiers = {
      items: list.map((t) => ({ id: t.id, name: t.name, color: t.color || '#ffffff', min: t.min, note: t.note || '', code: !!t.code, isNew: false })),
      dirty: false,
      removedNames: [],   // names of tiers removed from this draft so far, for the confirm on Save
      base: JSON.stringify(state.data.tiers || null)
    };
    renderTiers();
  }
  function renderTiers() {
    const box = $('#tierList'), t = state.tiers; if (!box || !t) return;
    const count = (id) => state.data.resources.filter((r) => r.tier === id).length;
    box.innerHTML = (t.items.length ? '<div class="trow tier head" aria-hidden="true"><span></span><span></span><span>Tier name</span><span>Views</span><span>Tooltip note</span><span>Code</span><span></span></div>' : '') + t.items.map((x, i) => {
      const n = x.isNew ? 0 : count(x.id);
      return `<div class="trow tier" data-i="${i}">
        ${dragHandle(x.name || 'tier')}
        <input type="color" value="${esc(x.color)}" data-k="color" aria-label="Colour for ${esc(x.name || 'tier ' + (i + 1))}">
        <label class="fld f-name"><span>Name</span><input type="text" value="${esc(x.name)}" data-k="name" maxlength="60" placeholder="Tier name" aria-label="Tier name"></label>
        <label class="fld f-min"><span>Views</span><input type="number" min="1" max="1000000" step="1" inputmode="numeric" value="${esc(x.min)}" data-k="min" aria-label="View threshold for ${esc(x.name || 'this tier')}"></label>
        <label class="fld f-note"><span>Tooltip note</span><input type="text" value="${esc(x.note)}" data-k="note" maxlength="160" placeholder="Shown on hover" aria-label="Tooltip note for ${esc(x.name || 'this tier')}"></label>
        <label class="fld f-codechk"><span>Code</span><input type="checkbox" data-k="code" ${x.code ? 'checked' : ''} aria-label="Code-style badge for ${esc(x.name || 'this tier')}"></label>
        <button class="ib del" type="button" data-k="del" ${n ? 'disabled title="Remove this tier from resources first"' : 'title="Remove tier"'} aria-label="Remove ${esc(x.name || 'this tier')}">${icon('trash')}</button>
      </div>`;
    }).join('') || '<p class="hint">No tiers yet.</p>';
    $('#tierSave').disabled = !t.dirty; $('#tierReset').disabled = !t.dirty;
    const tbar = $('#tierCard .tax-save'); if (tbar) tbar.classList.toggle('is-dirty', !!t.dirty);
    $('#tierHint').textContent = t.dirty ? 'Unsaved changes. Tiers are shown lowest to highest; saving reorders them by view threshold.' : 'Badge colours and thresholds shown here are what the public site and the Edit sheet use right now.';
  }
  const tierDirty = () => {
    state.tiers.dirty = true; $('#tierSave').disabled = false; $('#tierReset').disabled = false;
    const tbar = $('#tierCard .tax-save'); if (tbar) tbar.classList.add('is-dirty');
    $('#tierHint').textContent = 'Unsaved changes. Tiers are shown lowest to highest; saving reorders them by view threshold.';
  };
  enableDragReorder('#tierList', () => state.tiers && state.tiers.items, () => { tierDirty(); renderTiers(); });
  $('#tierList').addEventListener('input', (e) => {
    const row = e.target.closest('.trow'); if (!row) return; const x = state.tiers.items[row.dataset.i]; const k = e.target.dataset.k;
    if (k === 'name' || k === 'color' || k === 'note') x[k] = e.target.value;
    else if (k === 'min') { const v = parseInt(e.target.value, 10); x.min = isNaN(v) ? '' : v; }
    tierDirty();
  });
  $('#tierList').addEventListener('change', (e) => {
    if (e.target.dataset.k !== 'code') return;
    const row = e.target.closest('.trow'); if (!row) return;
    state.tiers.items[row.dataset.i].code = e.target.checked; tierDirty();
  });
  $('#tierList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k="del"]'); if (!b || b.disabled) return;
    const removed = state.tiers.items.splice(b.closest('.trow').dataset.i, 1)[0];
    if (removed && !removed.isNew) state.tiers.removedNames.push(removed.name || '(unnamed tier)');
    tierDirty(); renderTiers();
  });
  $('#addTier').addEventListener('click', () => {
    const mins = state.tiers.items.map((x) => x.min).filter((n) => Number.isInteger(n));
    const used = state.tiers.items.length;
    state.tiers.items.push({ id: '', name: '', color: PALETTE[used % PALETTE.length], min: mins.length ? Math.max(...mins) + 5 : 5, note: '', code: false, isNew: true });
    tierDirty(); renderTiers();
    const rows = $$('#tierList .trow'); rows[rows.length - 1].querySelector('[data-k="name"]').focus();
  });
  $('#tierDefault').addEventListener('click', () => {
    // the built-in list may not contain a tier that papers are pinned to; that would leave them with a dead badge
    const keep = new Set(CFG.defaultTiers.map((x) => x.id));
    const pinned = state.data.resources.filter((r) => r.tier && !keep.has(r.tier)).length;
    if (pinned) return toast(`${plural(pinned, 'resource')} use a tier that the built-in list does not have. Move them to another badge first.`);
    const removedNames = state.tiers.removedNames.concat(state.tiers.items.filter((x) => !x.isNew).map((x) => x.name || '(unnamed tier)'));
    state.tiers = { items: CFG.defaultTiers.map((t) => ({ id: t.id, name: t.name, color: t.color || '#ffffff', min: t.min, note: t.note || '', code: !!t.code, isNew: false })), dirty: true, removedNames, base: state.tiers.base };
    renderTiers(); toast('Built-in tiers loaded. Save to apply them.');
  });
  $('#tierReset').addEventListener('click', resetTiers);
  $('#tierSave').addEventListener('click', async () => {
    const t = state.tiers, names = t.items.map((x) => x.name.trim());
    const flagT = (i, k, msg) => {
      const n = $$('#tierList .trow:not(.head)')[i] && $$('#tierList .trow:not(.head)')[i].querySelector(`[data-k="${k}"]`);
      if (n) { n.setAttribute('aria-invalid', 'true'); n.scrollIntoView({ block: 'center', behavior: 'smooth' }); n.focus({ preventScroll: true }); n.addEventListener('input', () => n.removeAttribute('aria-invalid'), { once: true }); }
      toast(msg, { error: true });
    };
    if (!t.items.length) return toast('Add at least one tier, or every paper loses its badge.', { error: true });
    let at = names.findIndex((n) => !n); if (at >= 0) return flagT(at, 'name', 'This tier needs a name.');
    const seenT = new Set(); at = names.findIndex((n) => { const k = n.toLowerCase(); if (seenT.has(k)) return true; seenT.add(k); return false; });
    if (at >= 0) return flagT(at, 'name', 'Two tiers have the same name.');
    at = t.items.findIndex((x) => !Number.isInteger(x.min) || x.min < 1); if (at >= 0) return flagT(at, 'min', 'Each tier needs a whole-number view threshold of at least 1.');
    const taken = new Set(t.items.filter((x) => !x.isNew).map((x) => x.id));
    t.items.forEach((x) => { if (x.isNew) { let b = slug(x.name) || 'tier', id = b, n = 2; while (taken.has(id)) id = b + '-' + n++; x.id = id; taken.add(id); } });
    if (t.removedNames.length) {
      const ok = await confirmDialog({
        title: t.removedNames.length === 1 ? 'Remove this tier for good?' : `Remove ${t.removedNames.length} tiers for good?`,
        body: `<p>${t.removedNames.map((n) => esc(n)).join('<br>')}</p><p>Saving removes ${t.removedNames.length === 1 ? 'this' : 'these'} for good. This can\u2019t be undone here \u2014 use "Undo last change" or GitHub history if you need it back.</p>`,
        ok: 'Save and remove', danger: true
      });
      if (!ok) return;
    }
    const sorted = [...t.items].sort((a, b) => a.min - b.min);
    try {
      await withBusy('Saving tiers', (step) => commitMutation('Update view tiers', (data) => {
        if (JSON.stringify(data.tiers || null) !== t.base) throw new Error('The tiers were changed somewhere else since you opened this tab. Reload the page and try again.');
        data.tiers = sorted.map((x) => {
          const o = { id: x.id, name: x.name.trim(), min: x.min, color: x.color || '#ffffff' };
          if (x.note.trim()) o.note = x.note.trim();
          if (x.code) o.code = true;
          return o;
        });
        return data;
      }, {}, step));
      resetTiers();
      toast('Saved. The header shows when it is live on the site.');
    } catch (e) { showError(e); }
  });

  /* ---------- timed exam defaults per subject ---------- */
  // Saved in resources.json as "examDefaults": { minutes: { default, <subjectId> }, marks: { default, <subjectId> } }
  function resetXd() {
    const d = state.data.examDefaults || {};
    state.xd = { minutes: Object.assign({}, d.minutes), marks: Object.assign({}, d.marks), dirty: false };
    renderXd();
  }
  function renderXd() {
    const box = $('#xdList'), t = state.xd; if (!box || !t) return;
    const base = CFG.exam || {}, core = X();
    const baseMin = (id) => (core ? core.defaultMinutes({ subject: id }, base) : 120);
    const baseMarks = (id) => (core ? core.defaultTotal(id, base) : 80);
    const rows = [{ id: 'default', name: 'All other subjects' }].concat(state.data.subjects.map((s) => ({ id: s.id, name: s.name, accent: s.accent })));
    box.innerHTML = '<div class="xdrow head" aria-hidden="true"><span>Subject</span><span>Minutes</span><span>Total marks</span></div>' + rows.map((r) =>
      `<div class="xdrow" data-id="${esc(r.id)}"${r.accent ? ` style="--accent:${esc(r.accent)}"` : ''}>
        <span class="xdn">${r.accent ? '<i class="dot"></i>' : ''}${esc(r.name)}</span>
        <label class="fld"><span>Minutes</span><input type="number" data-x="minutes" min="20" max="300" inputmode="numeric" value="${esc(t.minutes[r.id] || '')}" placeholder="${r.id === 'default' ? baseMin('') : baseMin(r.id)}" aria-label="Writing time in minutes for ${esc(r.name)}"></label>
        <label class="fld"><span>Total marks</span><input type="number" data-x="marks" min="10" max="200" inputmode="numeric" value="${esc(t.marks[r.id] || '')}" placeholder="${r.id === 'default' ? baseMarks('') : baseMarks(r.id)}" aria-label="Total marks for ${esc(r.name)}"></label>
      </div>`).join('');
    $('#xdSave').disabled = !t.dirty; $('#xdReset').disabled = !t.dirty;
    const xbar = $('#xdCard .tax-save'); if (xbar) xbar.classList.toggle('is-dirty', !!t.dirty);
    $('#xdHint').textContent = t.dirty ? 'Unsaved changes.' : 'Grey numbers are the built-in values from config.js.';
  }
  $('#xdList').addEventListener('input', (e) => {
    const inp = e.target.closest('[data-x]'), row = e.target.closest('.xdrow'); if (!inp || !row) return;
    const v = parseInt(inp.value, 10), k = inp.dataset.x, id = row.dataset.id;
    if (inp.value.trim() === '' || isNaN(v)) delete state.xd[k][id]; else state.xd[k][id] = v;
    inp.removeAttribute('aria-invalid');
    state.xd.dirty = true; $('#xdSave').disabled = false; $('#xdReset').disabled = false;
    const xbar = $('#xdCard .tax-save'); if (xbar) xbar.classList.add('is-dirty');
    $('#xdHint').textContent = 'Unsaved changes.';
  });
  $('#xdReset').addEventListener('click', resetXd);
  $('#xdSave').addEventListener('click', async () => {
    const t = state.xd; let bad = null;
    $$('#xdList [data-x]').forEach((inp) => {
      const v = parseInt(inp.value, 10), empty = inp.value.trim() === '';
      const ok = empty || (inp.dataset.x === 'minutes' ? MIN_OK(v) : MARKS_OK(v));
      inp.setAttribute('aria-invalid', ok ? 'false' : 'true');
      if (!ok && !bad) bad = inp;
    });
    if (bad) { bad.focus(); return toast('Minutes must be 20 to 300, and total marks 10 to 200.'); }
    const ids = new Set(['default'].concat(state.data.subjects.map((s) => s.id)));
    const clean = (o) => Object.fromEntries(Object.entries(o).filter(([id, v]) => ids.has(id) && v > 0));
    const minutes = clean(t.minutes), marks = clean(t.marks);
    try {
      await withBusy('Saving exam defaults', (step) => commitMutation('Update exam defaults', (data) => {
        if (!Object.keys(minutes).length && !Object.keys(marks).length) delete data.examDefaults;
        else { data.examDefaults = {}; if (Object.keys(minutes).length) data.examDefaults.minutes = minutes; if (Object.keys(marks).length) data.examDefaults.marks = marks; }
        return data;
      }, {}, step));
      resetXd();
      toast('Saved. The header shows when it is live on the site.');
    } catch (e) { showError(e); }
  });

  /* ---------- activity ---------- */
  async function renderPoll() {
    const box = $('#pollBox'); if (!box) return;
    const C = window.ICSE_COUNTER;
    if (!C || !C.ready() || !C.fetchPoll) { box.innerHTML = '<p class="hint">Firebase is not configured.</p>'; return; }
    box.innerHTML = '<p class="hint">Loading poll…</p>';
    let res = null;
    try { res = await C.fetchPoll(); } catch { res = null; }
    if (!res) { box.innerHTML = '<p class="err">Could not load poll results from Firestore. Check your Firestore rules for stats/poll.</p>'; return; }
    const yes = res.yes || 0, no = res.no || 0, tot = yes + no;
    const yp = tot ? Math.round((yes / tot) * 100) : 0;
    const np = tot ? (100 - yp) : 0;
    box.innerHTML = `
      <div class="poll-stats">
        <div class="poll-stat p-yes"><span class="lb">Fine with ads</span><b>${yes.toLocaleString('en-IN')}</b><small>${yp}%</small></div>
        <div class="poll-stat p-no"><span class="lb">Keep it ad-free</span><b>${no.toLocaleString('en-IN')}</b><small>${np}%</small></div>
        <div class="poll-stat p-tot"><span class="lb">Total votes</span><b>${tot.toLocaleString('en-IN')}</b><small>${tot ? '100%' : '0%'}</small></div>
      </div>
      <div class="poll-bar" role="img" aria-label="${yp}% fine with ads, ${np}% keep it ad-free">
        <i class="p-yes" style="width:${tot ? yp : 0}%"></i>
        <i class="p-no" style="width:${tot ? np : 0}%"></i>
      </div>
      ${tot ? '' : '<p class="hint" style="margin-top:10px">No votes yet.</p>'}`;
  }

  function normReqSubj(raw) {
    const w = String(raw || '').trim().toLowerCase();
    if (!w) return '';
    const m = state.data.subjects.find((x) => x.id === w || x.name.toLowerCase() === w || x.name.toLowerCase().includes(w) || w.includes(x.name.toLowerCase()));
    return m ? m.id : slug(w);
  }
  function matchFulfilled(r) {
    const sid = normReqSubj(r.subject);
    const yr = String(r.year || '').match(/\b(19|20)\d{2}\b/);
    if (!sid && !yr) return null;
    const text = String(r.text || '').toLowerCase();
    return state.data.resources.find((x) => {
      if (x.draft) return false;
      if (sid && x.subject !== sid) return false;
      if (yr && String(x.year) !== yr[0]) return false;
      if (!sid && yr) {
        const s = subj(x.subject);
        return s && text.includes(s.name.toLowerCase().split(' ')[0]);
      }
      return true;
    }) || null;
  }
  async function renderRequests() {
    const box = $('#reqList'), cnt = $('#reqCount'); if (!box) return;
    const C = window.ICSE_COUNTER;
    if (!C || !C.ready() || !C.fetchRequests) { box.innerHTML = '<p class="hint">Firebase is not configured.</p>'; return; }
    if (!state.reqList) box.innerHTML = '<p class="hint">Loading requests…</p>';
    let list = null;
    try { list = await C.fetchRequests(); } catch { list = null; }
    if (!list) { box.innerHTML = '<p class="err">Could not load requests from Firestore. Check your Firestore rules for requests.</p>'; return; }
    renderRequestsFromList(list);
  }
  function renderRequestsFromList(list) {
    const box = $('#reqList'), cnt = $('#reqCount'); if (!box) return;
    // Requests cannot be deleted (the rules forbid it), so "Hide" is remembered in this browser only.
    const HK = 'icse:adm:reqHidden';
    let hid = []; try { hid = JSON.parse(localStorage.getItem(HK) || '[]'); } catch { hid = []; }
    const keyOf = (r) => String(r.at) + '|' + String(r.text || '').slice(0, 60);
    state.reqList = list; state.reqKey = keyOf; state.reqHK = HK;
    if (!state.reqFilter) state.reqFilter = 'open';
    const hidden = new Set(hid);
    const groupCounts = new Map();
    const enriched = list.map((r) => {
      const k = keyOf(r);
      const gk = `${normReqSubj(r.subject)}|${String(r.year || '').trim().toLowerCase()}`;
      if (gk !== '|') groupCounts.set(gk, (groupCounts.get(gk) || 0) + 1);
      const ful = matchFulfilled(r);
      return { r, k, gk, isHid: hidden.has(k), ful };
    });
    const openCnt = enriched.filter((x) => !x.isHid && !x.ful).length;
    const fulCnt = enriched.filter((x) => !x.isHid && !!x.ful).length;
    const hidCnt = enriched.filter((x) => x.isHid).length;
    if (cnt) cnt.textContent = openCnt;

    const shown = enriched.filter((x) => {
      if (state.reqFilter === 'open') return !x.isHid && !x.ful;
      if (state.reqFilter === 'fulfilled') return !x.isHid && !!x.ful;
      if (state.reqFilter === 'hidden') return x.isHid;
      return true;
    });
    const grp = !!state.reqGroup;
    const cards = grp
      ? [...shown.reduce((m, x) => {
          const g = x.gk !== '|' ? x.gk : x.k;
          if (!m.has(g)) m.set(g, { lead: x, items: [x] });
          else m.get(g).items.push(x);
          return m;
        }, new Map()).values()].sort((a, b) => b.items.length - a.items.length || (b.lead.r.at || 0) - (a.lead.r.at || 0))
      : shown.map((x) => ({ lead: x, items: [x] }));

    const pill = (id, label, n) => `<button class="chip sm" type="button" data-reqf="${id}" aria-pressed="${state.reqFilter === id ? 'true' : 'false'}">${label} <span class="n">${n}</span></button>`;
    const tools = `<div class="req-tools">
      <div class="req-pills">${pill('open', 'Open', openCnt)}${pill('fulfilled', 'Fulfilled', fulCnt)}${pill('hidden', 'Hidden', hidCnt)}${pill('all', 'All', enriched.length)}</div>
      <button class="chip sm" type="button" data-req="group" aria-pressed="${grp ? 'true' : 'false'}">Group similar</button>
    </div>${list.length >= 100 ? '<p class="hint" style="margin:0 0 8px">Showing the newest 100 requests. Hide status is stored in this browser only.</p>' : '<p class="hint" style="margin:0 0 8px">Hide status is stored in this browser only.</p>'}`;

    box.innerHTML = tools + (cards.length ? cards.map(({ lead, items }) => {
      const { r, k, gk, isHid, ful } = lead;
      const demand = grp ? items.length : (gk !== '|' ? (groupCounts.get(gk) || 1) : 1);
      const extraTxt = grp && items.length > 1 ? `<p class="hint" style="margin:4px 0 0">${items.length - 1} more similar request${items.length - 1 === 1 ? '' : 's'}</p>` : '';
      return `
      <div class="act req-item${isHid ? ' is-hidden' : ''}" data-rk="${esc(k)}">
        <div class="tx">
          <div class="req-meta">
            ${r.subject ? `<span class="badge req-b">${esc(r.subject)}</span>` : ''}
            ${r.year ? `<span class="badge req-b">${esc(r.year)}</span>` : ''}
            ${demand > 1 ? `<span class="badge req-demand" title="${demand} requests for this subject and year">&times;${demand} demand</span>` : ''}
            ${ful ? `<span class="badge live" title="${esc('Matched live resource: ' + ful.title)}">Fulfilled</span>` : ''}
            <span class="req-at">${Number.isFinite(r.at) && r.at > 0 && r.at < 8.64e15 ? esc(ago(new Date(r.at).toISOString())) : ''}</span>
          </div>
          <p class="req-txt">${esc(r.text)}</p>${extraTxt}
          <div class="req-acts">
            ${ful ? `<button class="btn sm" type="button" data-req="openful" data-fid="${esc(ful.id)}">View match</button>` : `<button class="btn sm" type="button" data-req="upload">${icon('upload')}Upload this paper</button>`}
            <button class="btn sm" type="button" data-req="copy">Copy</button>
            <button class="btn sm" type="button" data-req="hide">${isHid ? 'Unhide' : 'Hide'}</button>
          </div>
        </div>
      </div>`;
    }).join('') : `<p class="hint">${state.reqFilter === 'open' ? 'No open missing paper requests!' : 'No requests in this filter.'}</p>`);
  }
  $('#reqList').addEventListener('click', async (e) => {
    const pf = e.target.closest('[data-reqf]');
    if (pf) { state.reqFilter = pf.dataset.reqf; if (state.reqList) renderRequestsFromList(state.reqList); return; }
    const b = e.target.closest('[data-req]'); if (!b) return;
    if (b.dataset.req === 'group') { state.reqGroup = !state.reqGroup; if (state.reqList) renderRequestsFromList(state.reqList); return; }
    if (b.dataset.req === 'openful') { const f = state.data.resources.find((x) => x.id === b.dataset.fid); if (f) openEdit(f); return; }
    const item = b.closest('[data-rk]'); const r = item && (state.reqList || []).find((x) => state.reqKey(x) === item.dataset.rk); if (!r) return;
    if (b.dataset.req === 'copy') {
      try { await navigator.clipboard.writeText(r.text || ''); toast('Copied'); } catch { toast('Could not copy. Select the text and copy it.', { error: true }); }
    } else if (b.dataset.req === 'hide') {
      let hid = []; try { hid = JSON.parse(localStorage.getItem(state.reqHK) || '[]'); } catch { hid = []; }
      const k = state.reqKey(r), i = hid.indexOf(k);
      if (i >= 0) hid.splice(i, 1); else hid.push(k);
      try { localStorage.setItem(state.reqHK, JSON.stringify(hid.slice(-300))); } catch { /* storage blocked: the hide lasts until the page reloads */ }
      if (state.reqList) renderRequestsFromList(state.reqList);
    } else if (b.dataset.req === 'upload') {
      if (state.editor && state.editor.isDirty() && !(await confirmDialog({ title: 'Replace the upload form?', body: '<p>The upload form has details that are not saved. Filling it from this request discards them.</p>', ok: 'Replace', danger: true, cancel: 'Keep it' }))) return;
      state.uploadMode = 'single'; if (state.editor) { state.editor.destroy(); state.editor = null; }
      show('upload'); if (state.editor && state.editor.prefill) state.editor.prefill(r);
      toast('Subject and year filled in. Choose the PDF to continue.');
    }
  });

  if ($('#refreshPollBtn')) $('#refreshPollBtn').addEventListener('click', () => renderPoll());
  if ($('#refreshReqBtn')) $('#refreshReqBtn').addEventListener('click', () => renderRequests());

  async function renderActivity() {
    renderPoll();
    renderRequests();
    const recent = [...state.data.resources].sort((a, b) => String(b.updated || b.added).localeCompare(String(a.updated || a.added))).slice(0, 8);
    $('#recentList').innerHTML = recent.map((r) => {
      const s = subj(r.subject);
      return `<div class="act" style="--accent:${esc(s ? s.accent : '#fff')}"><i class="dot"></i><div class="tx"><b>${esc(r.title)}</b><span>${esc(r.draft ? 'Draft' : 'Live')}, ${esc(s ? s.name : 'No subject')}, updated ${esc(fmtDate(r.updated || r.added))}</span></div></div>`;
    }).join('') || '<p class="hint">Nothing uploaded yet.</p>';
    const h = $('#histList'); h.innerHTML = '<p class="hint">Loading history</p>';
    try {
      const list = await GH.history(30);
      state.histList = list;
      h.innerHTML = list.map((c, idx) => {
        const first = c.message.split('\n')[0], mine = first.startsWith(AC.commitPrefix);
        return `<div class="act"><i class="dot" style="--accent:${mine ? '#fff' : '#777'}"></i><div class="tx"><b>${esc(first.replace(AC.commitPrefix, '').trim())}</b><span>${esc(c.author)}, ${esc(ago(c.date))}${mine ? '' : ', outside admin'}</span></div><div class="hist-acts">${mine && idx > 0 ? `<button class="btn sm" type="button" data-revert="${esc(c.sha)}">Revert</button>` : ''}<a href="${esc(c.url)}" target="_blank" rel="noopener">View</a></div></div>`;
      }).join('') || '<p class="hint">No commits found.</p>';
    } catch (e) { h.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  $('#histList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-revert]'); if (!b) return;
    const sha = b.dataset.revert;
    const c = (state.histList || []).find((x) => x.sha === sha);
    let fileList = '';
    try {
      const d = await withBusy('Inspecting commit', () => GH.commitDetails(sha));
      const files = Array.isArray(d.files) ? d.files : [];
      fileList = files.map((f) => `<li><span class="badge req-b">${esc(f.status)}</span> ${esc(f.filename)}</li>`).join('');
    } catch (err) { showError(err); return; }
    const msg = c ? c.message.split('\n')[0].replace(AC.commitPrefix, '').trim() : sha.slice(0, 7);
    const hasRes = fileList.includes('resources.json');
    const ok = await confirmDialog({
      title: `Revert commit?`,
      body: `<p><b>${esc(msg)}</b></p><p>Files that will be restored from this commit's parent:</p><ul class="diff-list">${fileList || '<li class="dim">No file details</li>'}</ul>${hasRes ? '<p class="err" style="margin-top:8px">Note: this commit touched resources.json. If newer commits also edited resources.json, reverting it will overwrite those newer list entries.</p>' : ''}<p class="hint" style="margin-top:8px">Creates a new commit — nothing is erased from history.</p>`,
      ok: 'Revert commit', danger: true
    });
    if (!ok) return;
    try {
      const nc = await withBusy('Reverting', (step) => GH.revertCommit(sha, step));
      await reload(); refreshHead(); renderActivity();
      doneDialog({ title: 'Commit reverted', body: 'A new revert commit was pushed. The site updates after Cloudflare Pages redeploys.', url: nc.url });
    } catch (err) { showError(err); }
  });

  function downloadCsv(filename, headers, rows) {
    const cell = (v) => {
      const s = v == null ? '' : String(v);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const csv = [headers.map(cell).join(',')].concat(rows.map((r) => r.map(cell).join(','))).join('\r\n') + '\r\n';
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('CSV exported');
  }

  window.ADM_UI = { confirmDialog, toast };   // used by admin-arena.js
  window.ADM_APP = {
    state, reload, show: (t, o) => show(t, o), openEdit, filtered,
    dlTotal, openTotal, examTotal, watchTotal, subj, isPaperType, noSchemeType, examCfg, X,
    withBusy, showError, confirmDialog, doneDialog, toast, modal, downloadCsv, fmtSize, fmtDate, today, esc, icon,
    getExamDates: () => examDates,
    getExamsRaw: () => examsRaw,
    setExamsRaw: (d) => indexExamDates(d),
    refreshExams: () => loadExamDates(true),
    setLibFilter: (patch) => {
      if (patch.clear) clearFilters();
      Object.assign(state.filters, patch.filters || {});
      if ($('#lq')) $('#lq').value = state.filters.q || '';
      renderFilters(); renderLibrary(); show('library');
    },
    prefillUpload: async (o) => {
      if (state.editor && state.editor.isDirty() && !(await confirmDialog({ title: 'Replace the upload form?', body: '<p>The upload form has unsaved details. Filling it from this cell discards them.</p>', ok: 'Replace', danger: true, cancel: 'Keep it' }))) return;
      state.uploadMode = 'single'; if (state.editor) { state.editor.destroy(); state.editor = null; }
      show('upload'); if (state.editor && state.editor.prefill) state.editor.prefill(o);
      toast('Prefilled from Coverage Matrix. Choose the PDF to continue.');
    },
    deletePaths: (msg, paths) => GH.commit({ message: `${AC.commitPrefix} ${msg}`, deletes: paths })
  };

  /* ---------- header, tabs ---------- */
  const TABS = ['upload', 'library', 'coverage', 'health', 'taxonomy', 'config', 'activity', 'analytics', 'arena'];
  const tabFromHash = () => { const h = location.hash.replace('#', ''); return TABS.includes(h) ? h : null; };
  function show(tab, { fromHash = false, replace = false } = {}) {
    state.tab = tab; SS.set('icse:adm:tab', tab);
    if (!fromHash && location.hash !== '#' + tab) { try { history[replace ? 'replaceState' : 'pushState'](null, '', '#' + tab); } catch { /* ignore */ } }
    $$('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === tab));
    $$('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    if (tab === 'upload' && (!state.editor || !state.editor.isDirty())) mountUpload(state.uploadMode);
    if (tab === 'library') { renderFilters(); renderLibrary(); refreshWatching(); }
    if (tab === 'taxonomy' && (!state.tax || !state.tax.dirty)) resetTax();
    if (tab === 'taxonomy' && (!state.tiers || !state.tiers.dirty)) resetTiers();
    if (tab === 'taxonomy' && (!state.xd || !state.xd.dirty)) resetXd();
    if (tab === 'activity') renderActivity();
    window.dispatchEvent(new CustomEvent('adm:tab', { detail: tab }));   // admin-analytics.js, admin-arena.js, admin-tools.js
  }
  $('.tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
  if ($('.tax-jump')) $('.tax-jump').addEventListener('click', (e) => {
    const b = e.target.closest('[data-jump]'); if (!b) return;
    const target = $(b.dataset.jump);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  document.addEventListener('keydown', (e) => {
    if (!state.user) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const dlgOpen = !!$('.dlg');
    const inField = /^(input|textarea|select)$/i.test((e.target && e.target.tagName) || '') || !!(e.target && e.target.isContentEditable);
    // Cmd/Ctrl+K focuses Library search from anywhere
    if (mod && key === 'k' && !dlgOpen) {
      e.preventDefault();
      if (state.tab !== 'library') show('library');
      const q = $('#lq'); if (q) { q.focus(); q.select(); }
      return;
    }
    // '/' focuses Library search when not typing in a field
    if (key === '/' && !mod && !e.altKey && !dlgOpen && !inField && state.tab === 'library') {
      e.preventDefault();
      const q = $('#lq'); if (q) q.focus();
      return;
    }
    // Cmd/Ctrl+S triggers Save for active Edit modal or dirty Taxonomy card
    if (mod && key === 's') {
      const modalSave = $('.dlg .ed-actions [data-a="save"]');
      if (modalSave && !modalSave.disabled) { e.preventDefault(); modalSave.click(); return; }
      if (dlgOpen || state.tab !== 'taxonomy') return;
      const ae = document.activeElement;
      const btn = (ae && ae.closest('#tierCard')) ? $('#tierSave')
        : (ae && ae.closest('#xdCard')) ? $('#xdSave')
        : (ae && (ae.closest('#subjCard') || ae.closest('#typeCard'))) ? $('#taxSave')
        : [$('#taxSave'), $('#tierSave'), $('#xdSave')].find((b) => b && !b.disabled);
      if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
      else e.preventDefault();
    }
  });
  window.addEventListener('hashchange', () => { const t = tabFromHash(); if (state.user && t && t !== state.tab) show(t, { fromHash: true }); });
  // a dot on a tab that holds changes nobody has saved yet
  function updateDots() {
    const tax = !!((state.tax && state.tax.dirty) || (state.tiers && state.tiers.dirty) || (state.xd && state.xd.dirty));
    const up = !!(state.editor && state.editor.isDirty && state.editor.isDirty());
    const cfg = !!(window.ADM_TOOLS && window.ADM_TOOLS.isDirty && window.ADM_TOOLS.isDirty());
    [['taxonomy', tax], ['upload', up], ['config', cfg]].forEach(([t, on]) => { const b = document.querySelector(`.tabs [data-tab="${t}"]`); if (b) { b.toggleAttribute('data-dirty', on); b.title = on ? 'Unsaved changes' : ''; } });
  }
  setInterval(updateDots, 700);

  function renderAll() {
    renderFilters(); renderLibrary();
    if (state.tax && !state.tax.dirty) resetTax();
    if (state.tiers && !state.tiers.dirty) resetTiers();
    if (state.xd && !state.xd.dirty) resetXd();
    $('#libCount').textContent = state.data.resources.length;
    window.dispatchEvent(new CustomEvent('adm:data'));
  }

  $('#outBtn').addEventListener('click', async () => {
    if (hasUnsavedWork() && !(await confirmDialog({ title: 'Sign out?', body: '<p>You have unsaved changes that have not been saved yet. Signing out will discard them.</p>', ok: 'Sign out anyway', danger: true, cancel: 'Stay signed in' }))) return;
    signOut('Signed out.');
  });
  $('#exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state.data, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'resources-backup-' + today() + '.json';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Backup downloaded');
  });
  if ($('#exportCsvBtn')) $('#exportCsvBtn').addEventListener('click', () => {
    const list = filtered();
    const headers = ['ID', 'Title', 'Subject', 'Type', 'Year', 'Status', 'Downloads', 'Opens', 'Exams', 'Watching', 'Pages', 'Size KB', 'Minutes', 'Marks', 'msFrom', 'Added', 'Updated', 'File'];
    const rows = list.map((r) => [
      r.id, r.title, (subj(r.subject) || {}).name || r.subject || '', r.type || '', r.year || '',
      r.draft ? 'Draft' : 'Live', dlTotal(r), openTotal(r), examTotal(r), watchTotal(r),
      r.pages || '', r.size_kb || '', r.minutes || '', r.marks || '',
      Number.isInteger(r.msFrom) ? r.msFrom : '', r.added || '', r.updated || '', r.file || ''
    ]);
    downloadCsv('icse-library-' + today() + '.csv', headers, rows);
  });
  $('#undoBtn').addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Undo the last change?', body: `<p>${esc(state.headMsg.replace(AC.commitPrefix, '').trim())}</p><p>This adds a new commit that restores everything to how it was before. Nothing is erased from history.</p>`, ok: 'Undo it' });
    if (!ok) return;
    try {
      const c = await withBusy('Undoing', (step) => GH.undoLast(step));
      await reload(); refreshHead();
      doneDialog({ title: 'Change undone', body: 'The site updates after Cloudflare Pages redeploys.', url: c.url });
    } catch (e) { showError(e); }
  });

  // Hooks the shared reader expects
  window.App = {
    fileName: (r) => slug(r.title || 'resource') + '.pdf', reportHref: () => '#', download: (r) => {
      if (!r || !r.file) return;
      const name = slug(r.title || 'resource') + '.pdf';
      if (r.file.startsWith('blob:') || r.file.startsWith('data:')) {
        const a = document.createElement('a'); a.href = r.file; a.download = name; a.click(); return;
      }
      fetch(r.file, { headers: { 'X-Requested-By': 'icse-ui' } }).then((res) => res.ok ? res.blob() : Promise.reject())
        .then((blob) => { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); })
        .catch(() => {});
    }, toggleSave: () => {},
    isSaved: () => false, share: () => {}, closeReader: () => Viewer.close(), pageChanged: () => {}, shareOpen: () => false
  };

  /* ---------- init ---------- */
  $('#repoName').textContent = $('#repoName2').textContent = `${AC.owner}/${AC.repo}`;
  $('#idleMin').textContent = AC.idleMinutes;
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#loginBtn'), t = $('#tokenIn').value.trim(); if (!t) return;
    btn.disabled = true; btn.textContent = 'Checking';
    try { await signIn(t); }
    catch (err) { GH.signOut(); const el = $('#loginErr'); el.hidden = false; el.textContent = err.message || 'Sign in failed.'; }
    finally { btn.disabled = false; btn.textContent = 'Sign in'; }
  });

  (async function boot() {
    const t = SS.get('icse:adm:t'), last = Number(SS.get('icse:adm:last')) || 0;
    if (t && Date.now() - last < AC.idleMinutes * 60000) {
      try { await signIn(t); return; } catch (e) { SS.del('icse:adm:t'); showLogin(e.message); return; }
    }
    if (t) { SS.del('icse:adm:t'); showLogin('You were signed out after ' + AC.idleMinutes + ' minutes of inactivity.'); return; }
    showLogin();
  })();
})();
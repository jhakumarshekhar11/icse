// Library page: search, filters, sorting, cards, bookmarks, sharing,
// download counter and deep links. The reader lives in viewer.js.
(() => {
  'use strict';
  const CFG = window.ICSE_CONFIG;
  const $ = (s, r = document) => r.querySelector(s);
  const el = {
    q: $('#q'), form: $('#searchForm'), clear: $('#qClear'), quick: $('#quick'),
    strip: $('#strip'), subjects: $('#subjectGrid'), grid: $('#grid'), count: $('#count'),
    chipsClass: $('#chipsClass'), rowClass: $('#rowClass'), chipsSubject: $('#chipsSubject'),
    chipsType: $('#chipsType'), chipsYear: $('#chipsYear'), sort: $('#sortSelect'), view: $('#viewSeg'),
    savedBtn: $('#savedBtn'), filterBtn: $('#filterBtn'), filterCount: $('#filterCount'), filters: $('#filters'), chipsTier: $('#chipsTier'), rowTier: $('#rowTier'), savedCount: $('#savedCount'), recentSub: $('#recentSub'), recentToggle: $('#recentToggle'),
    spot: $('#spot'), page: $('#page'),
    dlg: $('#shareDlg'), shName: $('#shName'), shLink: $('#shLink'), shQr: $('#shQr'),
    shCopy: $('#shCopy'), shNative: $('#shNative'), shWa: $('#shWa'), shReport: $('#shReport'), shClose: $('#shClose'),
    toasts: $('#toasts'), note: $('#autoNote')
  };

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } }
  };
  const session = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } }
  };

  const VALID_SORTS = ['recent', 'soonest', 'mine', 'downloads', 'exams', 'tier', 'unattempted', 'old'];
  const state = {
    res: [], byId: new Map(), subjects: new Map(), types: [],
    q: '', rest: '', auto: {}, cls: [], subject: [], type: [], year: [], sort: 'recent', savedOnly: false, tier: [],
    saved: new Set(store.get('icse:saved', [])), view: store.get('icse:view', 'grid') === 'list' ? 'list' : 'grid', recentExpanded: false, live: {}, opens: {}, exams: {}, watching: {}, examDates: new Map(), activePaper: null, shareFor: null, pushed: false
  };

  /* ---------- helpers ---------- */
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const icon = (n) => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const dlCount = (r) => (r.downloads || 0) + (state.live[r.id] || 0);
  const openCount = (r) => (r.opens || 0) + (state.opens[r.id] || 0);
  const examCount = (r) => (r.exams || 0) + (state.exams[r.id] || 0);
  const watchCount = (r) => state.watching[r.id] || 0;
  const fmtCount = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(n));
  const fmtSize = (kb) => (kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB');
  const daysAgo = (r) => Math.floor((Date.now() - r._date) / 864e5);
  const isNew = (r) => daysAgo(r) <= CFG.newDays;
  const tierOf = (r) => CFG.tierOf(r, openCount(r));
  const tierRank = (r) => { const t = tierOf(r), list = CFG.tiers || []; return t ? list.indexOf(t) : -1; };
  const fileName = (r) => slug(r.title) + '.pdf';
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

  function when(r) {
    const d = daysAgo(r);
    if (d <= 0) return 'Added today';
    if (d === 1) return 'Added yesterday';
    if (d < 14) return `Added ${d} days ago`;
    if (d < 60) return `Added ${Math.floor(d / 7)} weeks ago`;
    return 'Added ' + new Date(r._date).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  }

  function toast(msg, ms) {
    const host = window.Viewer ? Viewer.fullscreenHost() : document.body;
    if (el.toasts.parentNode !== host) host.appendChild(el.toasts);
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    el.toasts.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 280); }, ms || 2600);
  }

  /* ---------- data ---------- */
  async function load() {
    try {
      const r = await fetch(CFG.dataUrl);
      if (!r.ok) throw new Error(r.status);
      const data = await r.json();
      if (CFG.applyTiers) CFG.applyTiers(data);   // admin-edited tiers from resources.json, if any
      data.subjects.forEach((s) => state.subjects.set(s.id, s));
      state.types = data.types || [];
      state.res = data.resources.filter((r) => !r.draft).map((r) => {
        const s = state.subjects.get(r.subject) || { name: r.subject, accent: '#fff' };
        return Object.assign({}, r, {
          subject_name: s.name, accent: s.accent, codes: [s.code, s.altCode].filter(Boolean),
          _date: new Date(r.added + 'T00:00:00').getTime() || 0,
          _hay: [r.title, s.name, [s.code, s.altCode].filter(Boolean).join(' '), r.type, r.year, 'class ' + r.class, (r.tags || []).join(' '), r.description || ''].join(' ').toLowerCase()
        });
      });
      state.res.forEach((r) => state.byId.set(r.id, r));
      if (window.Exam && Exam.setDefaults) Exam.setDefaults(data.examDefaults);   // per-subject exam times and marks set in the admin
    } catch (e) {
      console.error(e);
      el.grid.innerHTML = `<div class="empty glass"><h3>Resources could not load</h3><p>Refresh the page. If it keeps happening, the resource list is missing or has a typo.</p></div>`;
      return false;
    }
    return true;
  }

  /* ---------- filtering ---------- */
  /* Smart search: "Icse Computer paper 2025" selects Computer Applications + 2025
     and leaves only the words it could not place as plain text search. */
  const STOP = new Set(('icse isc class tenth board exam examination examinations free download downloads pdf pdfs ' +
    'paper papers question questions solved latest new for of the and with in on a an to me my please ' +
    'study material materials resource resources sheet sheets bank banks year years pyq pyqs last past ').split(/\s+/).filter(Boolean));
  const SUBJ_ALIAS = { cs: 'computer', comp: 'computer', java: 'computer', maths: 'mathematics', math: 'mathematics',
    geo: 'geography', bio: 'biology', chem: 'chemistry', phy: 'physics', hist: 'history', eco: 'economic',
    econ: 'economic', lit: 'literature', lang: 'language', comm: 'commercial', commerce: 'commercial' };
  const TYPE_ALIAS = { pyq: 'previous', pyqs: 'previous', past: 'previous', qb: 'bank', formulas: 'formula', formulae: 'formula' };
  const GENERIC_TYPE_WORD = new Set(['paper', 'year', 'sheet', 'question']);
  const sing = (w) => w.replace(/(ies)$/, 'y').replace(/s$/, '');
  const GENERIC_SUBJ_WORD = new Set(['application', 'applications', 'and', 'of', 'the', 'studies']);

  function parseQuery(raw) {
    const out = { cls: '', subject: '', type: '', year: '', rest: '', labels: [] };
    let text = ' ' + String(raw || '').toLowerCase().replace(/[^a-z0-9\s-]+/g, ' ').replace(/-/g, ' ') + ' ';
    // year (2024-25 style also lands on 2024)
    const ym = text.match(/\b(20\d{2})\b/);
    if (ym) { out.year = ym[1]; text = text.replace(/\b20\d{2}(\s+\d{2,4})?\b/, ' '); }
    // class
    if (/\bclass\s+(10|x)\b|\b10th\b|\btenth\b/.test(text)) {
      const c = [...new Set(state.res.map((r) => r.class))].find((v) => /^(10|x)$/i.test(v));
      if (c) out.cls = c;
      text = text.replace(/\bclass\s+(10|x)\b|\b10th\b|\btenth\b/g, ' ');
    }
    // "last year", "previous year" phrases first
    text = text.replace(/\b(last|previous|past)\s+years?\b/g, ' pyq ');
    let toks = text.split(/\s+/).filter(Boolean);

    // type: match distinctive words of exactly one type
    const hits = new Map();
    state.types.forEach((t) => {
      const words = t.toLowerCase().split(/\s+/).map(sing);
      const distinct = words.filter((w) => !GENERIC_TYPE_WORD.has(w));
      toks.forEach((tok) => {
        const w = sing(TYPE_ALIAS[tok] || tok);
        if (distinct.includes(w) || (words.includes(w) && !GENERIC_TYPE_WORD.has(w))) {
          if (!hits.has(t)) hits.set(t, new Set()); hits.get(t).add(tok);
        }
      });
    });
    if (hits.size === 1) {
      const [t, used] = [...hits.entries()][0];
      out.type = t; toks = toks.filter((x) => !used.has(x));
      // "question bank" leaves a stray "question"
      if (/bank/i.test(t)) toks = toks.filter((x) => x !== 'question' && x !== 'questions');
    }

    // subject: every placeable word must agree on one subject
    const subs = [...state.subjects.values()];
    const matchWord = (tok, sj) => {
      const keys = [sj.id, sj.code, sj.altCode].filter(Boolean).map((k) => String(k).toLowerCase());
      if (keys.includes(tok)) return true;
      const words = sj.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !GENERIC_SUBJ_WORD.has(w));
      const a = SUBJ_ALIAS[tok];
      return words.some((w) => w === tok || (a && w.startsWith(a)) || (tok.length >= 4 && (w.startsWith(tok) || (tok.startsWith(w) && w.length >= 4))));
    };
    let cand = null; const used = [];
    toks.forEach((tok) => {
      if (STOP.has(tok) || GENERIC_SUBJ_WORD.has(tok)) return;
      const m = new Set(subs.filter((sj) => matchWord(tok, sj)).map((sj) => sj.id));
      if (!m.size) return;
      const next = cand ? new Set([...cand].filter((id) => m.has(id))) : m;
      if (!next.size) return;                  // conflicting word: treat as plain text
      cand = next; used.push(tok);
    });
    if (cand && cand.size === 1) {
      out.subject = [...cand][0];
      toks = toks.filter((x) => !used.includes(x) && !GENERIC_SUBJ_WORD.has(x));
    }
    out.rest = toks.filter((x) => !STOP.has(x)).join(' ');
    if (out.subject) out.labels.push(state.subjects.get(out.subject).name);
    if (out.type) out.labels.push(out.type);
    if (out.year) out.labels.push(out.year);
    if (out.cls) out.labels.push('Class ' + out.cls);
    return out;
  }

  function applyQuery(v) {
    const p = parseQuery(v);
    ['cls', 'subject', 'type', 'year'].forEach((k) => {
      if (p[k]) { state[k] = [p[k]]; state.auto[k] = true; }
      else if (state.auto[k]) { state[k] = []; state.auto[k] = false; }
    });
    state.rest = p.rest;
    return p;
  }

  function visible() {
    const tokens = state.rest.split(/\s+/).filter(Boolean);
    const onlyExam = state.sort === 'unattempted';
    const hasExamMode = (r) => examOk(r) || !!(CFG.exam && Array.isArray(CFG.exam.types) && CFG.exam.types.includes(r.type));
    const list = state.res.filter((r) =>
      (!onlyExam || hasExamMode(r)) &&
      (!state.savedOnly || state.saved.has(r.id)) &&
      (!state.tier.length || state.tier.includes((tierOf(r) || {}).id)) &&
      (!state.cls.length || state.cls.includes(r.class)) &&
      (!state.subject.length || state.subject.includes(r.subject)) &&
      (!state.type.length || state.type.includes(r.type)) &&
      (!state.year.length || state.year.includes(String(r.year))) &&
      tokens.every((t) => r._hay.includes(t)));
    const order = CFG.subjectOrder || [];
    const rank = (r) => { const i = order.indexOf(r.subject); return i < 0 ? order.length : i; };
    const examRank = (r) => (state.examDates.has(r.subject) ? state.examDates.get(r.subject) : Infinity);
    const mySet = state.sort === 'mine' ? new Set(readMySubjects()) : null;
    const triedSet = onlyExam ? new Set((store.get('icse:exam:history', []) || []).filter((a) => a && a.rid).map((a) => a.rid)) : null;
    const by = {
      // Recently added: flat list, newest upload date first
      recent: (a, b) => b._date - a._date || a.title.localeCompare(b.title),
      // Soonest exam: upcoming board exam date from data/exams.json first, then past, then unmapped
      soonest: (a, b) => examRank(a) - examRank(b) || Number(b.year) - Number(a.year) || b._date - a._date || a.title.localeCompare(b.title),
      // My subjects first: float papers matching icse:subjects to the top without hiding others
      mine: (a, b) => (mySet.has(b.subject) ? 1 : 0) - (mySet.has(a.subject) ? 1 : 0) || Number(b.year) - Number(a.year) || b._date - a._date || a.title.localeCompare(b.title),
      // Most downloaded / Most practised: live Firestore counters + starting counts
      downloads: (a, b) => dlCount(b) - dlCount(a) || openCount(b) - openCount(a) || Number(b.year) - Number(a.year) || a.title.localeCompare(b.title),
      exams: (a, b) => examCount(b) - examCount(a) || dlCount(b) - dlCount(a) || Number(b.year) - Number(a.year) || a.title.localeCompare(b.title),
      // Unattempted first (signed-in, timed-exam papers only): unattempted first, newest year, then config.js subjectOrder
      unattempted: (a, b) => (triedSet.has(a.id) ? 1 : 0) - (triedSet.has(b.id) ? 1 : 0) || Number(b.year) - Number(a.year) || rank(a) - rank(b) || b._date - a._date || a.title.localeCompare(b.title),
      // Oldest added: earliest upload date first
      old: (a, b) => a._date - b._date || a.title.localeCompare(b.title),
      // Tier Rank: highest achievement tier first, ties broken by view (open) count then title
      tier: (a, b) => tierRank(b) - tierRank(a) || openCount(b) - openCount(a) || a.title.localeCompare(b.title)
    }[state.sort] || ((a, b) => b._date - a._date || a.title.localeCompare(b.title));
    return list.sort(by);
  }
  const filtering = () => !!(state.q || state.cls.length || state.subject.length || state.type.length || state.year.length || state.savedOnly || state.tier.length);

  /* ---------- rendering ---------- */
  function badges(r) {
    return (isNew(r) ? '<span class="badge new">New</span>' : '') + (CFG.tierBadge ? CFG.tierBadge(tierOf(r)) : '');
  }
  function readHref(r) { return location.pathname + '?file=' + encodeURIComponent(r.id); }

  const examOk = (r) => !!(window.Exam && Exam.eligible(r));
  // While a timed exam with a hidden marking scheme runs on a paper, its Download button is switched off
  const dlLocked = (r) => !!(window.Exam && Exam.locksDownload && Exam.locksDownload(r));
  const LOCK_TIP = 'Available when your exam ends';
  const dlBtn = (r) => dlLocked(r)
    ? `<button class="btn" type="button" disabled title="${LOCK_TIP}">${icon('download')}Download</button>`
    : `<a class="btn btn-primary" href="${esc(r.file)}" download="${esc(fileName(r))}" data-act="download" aria-label="Download ${esc(r.title)}">${icon('download')}Download</a>`;
  const dlMini = (r) => dlLocked(r)
    ? `<button class="btn" style="height:36px;padding:0 12px" type="button" disabled title="${LOCK_TIP}">${icon('download')}PDF</button>`
    : `<a class="btn btn-primary" style="height:36px;padding:0 12px" href="${esc(r.file)}" download="${esc(fileName(r))}" data-act="download" aria-label="PDF — Download ${esc(r.title)}">${icon('download')}PDF</a>`;

  const stat = (kind, ic, n, word) =>
    `<span class="st st-${kind}" title="${n} ${word}">${icon(ic)}<b data-${kind}="__ID__">${fmtCount(n)}</b><span class="vh"> ${word}</span></span>`;

  function cardHtml(r) {
    const saved = state.saved.has(r.id);
    const exam = examOk(r);
    const wn = watchCount(r);
    const liveStat = `<span class="st st-live" data-live="__ID__"${wn > 0 ? '' : ' hidden'} title="${wn} ${wn === 1 ? 'student' : 'students'} watching right now"><i class="live-dot" aria-hidden="true"></i><b>${fmtCount(wn)}</b><span class="vh"> watching now</span></span>`;
    const stats = [
      stat('count', 'download', dlCount(r), 'downloads'),
      stat('open', 'eye', openCount(r), 'opens'),
      exam ? stat('exam', 'exam', examCount(r), 'timed exams taken') : '',
      liveStat
    ].join('').replace(/__ID__/g, esc(r.id));
    const facts = [
      `Class ${esc(r.class)}, ${esc(r.year)}`,
      r.codes && r.codes.length ? `Code ${esc(r.codes.join(', '))}` : '',
      r.pages ? plural(r.pages, 'page') : '',
      r.size_kb ? fmtSize(r.size_kb) : ''
    ].filter(Boolean).map((f) => `<span>${f}</span>`).join('');
    return `
    <article class="card glass gh" style="--accent:${esc(r.accent)}" data-id="${esc(r.id)}">
      <button class="ib corner ${saved ? 'saved' : ''}" data-act="save" aria-pressed="${saved}" aria-label="${saved ? 'Remove bookmark' : 'Save to bookmarks'}" title="Bookmark">${icon('bookmark')}</button>
      <div class="tags">
        <span class="sj"><i class="dot"></i>${esc(r.subject_name)}</span><span class="ty">${esc(r.type)}</span>${badges(r)}
      </div>
      <h3><a href="${esc(readHref(r))}" data-act="read" tabindex="-1">${esc(r.title)}</a></h3>
      <p class="desc">${esc(r.description || '')}</p>
      <div class="facts">${facts}</div>
      <div class="acts">
        <a class="btn" href="${esc(readHref(r))}" data-act="read" aria-label="Read ${esc(r.title)}">${icon('read')}Read</a>
        ${dlBtn(r)}
      </div>
      <div class="foot-row">
        <div class="stats">${stats}</div>
        <div class="tools">
          ${exam ? `<button class="ib x-start" type="button" data-act="exam" aria-label="Start a timed exam: ${esc(r.title)}" title="Timed exam">${icon('timer')}</button>` : ''}
          <button class="ib" data-act="share" aria-label="Share ${esc(r.title)}" title="Share">${icon('share')}</button>
          <a class="ib" href="${esc(reportHref(r))}" target="_blank" rel="noopener" aria-label="Report an error in ${esc(r.title)}" title="Report an error">${icon('flag')}</a>
        </div>
      </div>
    </article>`;
  }

  function miniHtml(r) {
    const meta = [r.type, r.year].filter(Boolean).map(esc).join(' &middot; ');
    return `
    <article class="mini glass gh" style="--accent:${esc(r.accent)}" data-id="${esc(r.id)}">
      <div class="tl">
        <i class="dot"></i>
        <span class="sn">${esc(r.subject_name)}</span>
        ${meta ? `<span class="m-sep">&middot;</span><span class="m-meta">${meta}</span>` : ''}
        ${badges(r)}
      </div>
      <h3><a href="${esc(readHref(r))}" data-act="read">${esc(r.title)}</a></h3>
      <div class="row">
        <span class="when">${esc(when(r))}</span>
        <div class="m-acts">
          <a class="ib m-read" href="${esc(readHref(r))}" data-act="read" aria-label="Read ${esc(r.title)}" title="Read">${icon('read')}</a>
          ${dlMini(r)}
        </div>
      </div>
    </article>`;
  }

  function renderGrid() {
    const list = visible();
    document.body.classList.toggle('is-filtering', filtering());
    el.clear.hidden = !state.q;

    if (!list.length) {
      let msg = 'Try fewer words, or clear the filters.', title = 'Nothing matches that';
      if (state.savedOnly && !state.saved.size) { title = 'No saved resources yet'; msg = 'Use the bookmark on any resource to keep it here.'; }
      el.grid.innerHTML = `<div class="empty glass"><h3>${title}</h3><p>${msg}</p><button class="btn" data-act="reset" type="button">Clear search and filters</button></div>`;
    } else {
      el.grid.innerHTML = list.map(cardHtml).join('');
    }
    const autoLabels = [];
    if (state.auto.subject && state.subject.length) autoLabels.push(state.subjects.get(state.subject[0]).name);
    if (state.auto.type && state.type.length) autoLabels.push(state.type[0]);
    if (state.auto.year && state.year.length) autoLabels.push(state.year[0]);
    if (state.auto.cls && state.cls.length) autoLabels.push('Class ' + state.cls[0]);
    const shown = state.rest || (!autoLabels.length ? state.q : '');
    const q = (autoLabels.length ? ` in <b>${esc(autoLabels.join(', '))}</b>` : '') + (shown ? ` for <b>“${esc(shown)}”</b>` : '');
    el.note.hidden = !autoLabels.length;
    el.note.innerHTML = autoLabels.length ? 'Filters applied from your search: ' + autoLabels.map((l) => `<span>${esc(l)}</span>`).join('') : '';
    el.count.innerHTML = `<b>${list.length}</b> ${list.length === 1 ? 'resource' : 'resources'}${q}` +
      (filtering() ? '<button type="button" data-act="reset">Clear all</button>' : '');
  }

  function chip(label, value, active, accent) {
    return `<button class="chip" type="button" data-v="${esc(value)}" aria-pressed="${active}">${accent ? `<i class="dot" style="--accent:${esc(accent)}"></i>` : ''}${esc(label)}</button>`;
  }
  // Every value a filter row can offer, in display order
  function options(k) {
    if (k === 'cls') return [...new Set(state.res.map((r) => r.class))].sort();
    if (k === 'subject') return [...state.subjects.values()].filter((s) => state.res.some((r) => r.subject === s.id)).map((s) => s.id);
    if (k === 'type') return state.types.filter((t) => state.res.some((r) => r.type === t));
    if (k === 'tier') return (CFG.tiers || []).map((t) => t.id).filter((id) => state.res.some((r) => (tierOf(r) || {}).id === id));
    return [...new Set(state.res.map((r) => String(r.year)))].sort().reverse();
  }
  // Click on a chip: "All" clears; others toggle. Picking every option is the same as All.
  function toggleFilter(k, v) {
    if (!v) { state[k] = []; return; }
    const set = new Set(state[k]);
    set.has(v) ? set.delete(v) : set.add(v);
    const all = options(k);
    state[k] = set.size >= all.length ? [] : all.filter((x) => set.has(x));
  }
  function renderChips() {
    const on = (k, v) => state[k].includes(v);
    const allOf = (k) => !state[k].length;
    const classes = options('cls');
    el.rowClass.hidden = classes.length < 2;
    el.chipsClass.innerHTML = chip('All', '', allOf('cls')) + classes.map((c) => chip('Class ' + c, c, on('cls', c))).join('');
    el.chipsSubject.innerHTML = chip('All', '', allOf('subject')) + options('subject').map((id) => { const s = state.subjects.get(id); return chip(s.name, id, on('subject', id), s.accent); }).join('');
    el.chipsType.innerHTML = chip('All', '', allOf('type')) + options('type').map((t) => chip(t, t, on('type', t))).join('');
    el.chipsYear.innerHTML = chip('All', '', allOf('year')) + options('year').map((y) => chip(y, y, on('year', y))).join('');
    syncSortUI();
    el.savedBtn.setAttribute('aria-pressed', state.savedOnly);
    // Badge row: only tiers that at least one paper currently shows
    const tierOpts = options('tier'), tierMeta = new Map((CFG.tiers || []).map((t) => [t.id, t]));
    state.tier = state.tier.filter((id) => tierOpts.includes(id));   // drop a tier id if it no longer exists at all
    el.rowTier.hidden = !tierOpts.length;
    el.chipsTier.innerHTML = chip('All', '', allOf('tier')) + tierOpts.map((id) => { const t = tierMeta.get(id); return chip(t.name, id, on('tier', id), t.color); }).join('');
    const nf = ['cls', 'subject', 'type', 'year', 'tier'].filter((k) => state[k].length).length;
    el.filterCount.textContent = nf; el.filterCount.hidden = !nf;
    el.savedCount.textContent = state.saved.size;
  }

  let subjMarqueeRaf = 0, subjMarqueeBound = false;
  function startSubjectMarquee() {
    if (subjMarqueeRaf) { cancelAnimationFrame(subjMarqueeRaf); subjMarqueeRaf = 0; }
    const box = el.subjects;
    const track = box && box.querySelector('.subj-track');
    if (!box || !track || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let paused = false, resumeTimer = 0, last = 0, carry = 0;
    const pause = () => { paused = true; clearTimeout(resumeTimer); };
    const resume = (delay) => { clearTimeout(resumeTimer); resumeTimer = setTimeout(() => { paused = false; last = 0; }, delay || 0); };
    if (!subjMarqueeBound) {
      subjMarqueeBound = true;
      box.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') pause(); });
      box.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') resume(0); });
      box.addEventListener('focusin', pause);
      box.addEventListener('focusout', () => resume(0));
      box.addEventListener('touchstart', pause, { passive: true });
      box.addEventListener('touchend', () => resume(700), { passive: true });
      box.addEventListener('touchcancel', () => resume(700), { passive: true });
      box.addEventListener('wheel', () => { pause(); resume(900); }, { passive: true });
    }
    let inView = true, half = track.scrollWidth / 2, boxW = box.clientWidth;
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => { half = track.scrollWidth / 2; boxW = box.clientWidth; });
      ro.observe(box); ro.observe(track);
    }
    if (window.IntersectionObserver) {
      new IntersectionObserver((es) => { inView = es[0].isIntersecting; }, { rootMargin: '80px' }).observe(box);
    }
    const SPEED = 38; // pixels per second
    const step = (ts) => {
      subjMarqueeRaf = requestAnimationFrame(step);
      if (!inView || document.hidden || paused || document.documentElement.classList.contains('no-scroll')) { last = 0; return; }
      if (half <= boxW) { last = 0; return; }
      if (!last) { last = ts; return; }
      const dt = Math.min(ts - last, 64) / 1000;
      last = ts;
      carry += SPEED * dt;
      if (carry >= 1) {
        const px = Math.floor(carry);
        carry -= px;
        let next = box.scrollLeft + px;
        if (next >= half) next -= half;
        box.scrollLeft = next;
      }
    };
    subjMarqueeRaf = requestAnimationFrame(step);
  }

  function renderSubjects() {
    const pills = [...state.subjects.values()].map((s) => {
      const items = state.res.filter((r) => r.subject === s.id);
      if (!items.length) return '';
      const code = [s.code, s.altCode].filter(Boolean).join(', ');
      return `<button class="subj glass gh" type="button" data-subject="${esc(s.id)}" style="--accent:${esc(s.accent)}" title="${esc(code ? s.name + ' (Code ' + code + ')' : s.name)}" aria-label="${esc(s.name)} ${items.length} ${items.length === 1 ? 'resource' : 'resources'}">
        <i class="dot"></i><span class="name">${esc(s.name)}</span><span class="cnt">${items.length}</span>
      </button>`;
    }).filter(Boolean);
    if (!pills.length) { el.subjects.innerHTML = ''; return; }
    const dup = pills.map((h) => h.replace('<button ', '<button tabindex="-1" aria-hidden="true" '));
    el.subjects.innerHTML = `<div class="subj-track">${pills.join('')}${dup.join('')}</div>`;
    startSubjectMarquee();
  }

  let stripMarqueeRaf = 0, stripMarqueeBound = false;
  function stopStripMarquee() {
    if (stripMarqueeRaf) { cancelAnimationFrame(stripMarqueeRaf); stripMarqueeRaf = 0; }
  }
  function startStripMarquee() {
    stopStripMarquee();
    const box = el.strip;
    const track = box && box.querySelector('.strip-track');
    if (!box || !track || state.recentExpanded || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let paused = false, resumeTimer = 0, last = 0, carry = 0;
    const pause = () => { paused = true; clearTimeout(resumeTimer); };
    const resume = (delay) => { clearTimeout(resumeTimer); resumeTimer = setTimeout(() => { paused = false; last = 0; }, delay || 0); };
    if (!stripMarqueeBound) {
      stripMarqueeBound = true;
      box.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') pause(); });
      box.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') resume(0); });
      box.addEventListener('focusin', pause);
      box.addEventListener('focusout', () => resume(0));
      box.addEventListener('touchstart', pause, { passive: true });
      box.addEventListener('touchend', () => resume(700), { passive: true });
      box.addEventListener('touchcancel', () => resume(700), { passive: true });
      box.addEventListener('wheel', () => { pause(); resume(900); }, { passive: true });
    }
    let inView = true, half = track.scrollWidth / 2, boxW = box.clientWidth;
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => { half = track.scrollWidth / 2; boxW = box.clientWidth; });
      ro.observe(box); ro.observe(track);
    }
    if (window.IntersectionObserver) {
      new IntersectionObserver((es) => { inView = es[0].isIntersecting; }, { rootMargin: '80px' }).observe(box);
    }
    const SPEED = 28; // slightly gentler than subject pills so titles & buttons are easy to read
    const step = (ts) => {
      stripMarqueeRaf = requestAnimationFrame(step);
      if (!inView || document.hidden || paused || state.recentExpanded || document.documentElement.classList.contains('no-scroll')) { last = 0; return; }
      if (half <= boxW) { last = 0; return; }
      if (!last) { last = ts; return; }
      const dt = Math.min(ts - last, 64) / 1000;
      last = ts;
      carry += SPEED * dt;
      if (carry >= 1) {
        const px = Math.floor(carry);
        carry -= px;
        let next = box.scrollLeft + px;
        if (next >= half) next -= half;
        box.scrollLeft = next;
      }
    };
    stripMarqueeRaf = requestAnimationFrame(step);
  }

  function renderStrip() {
    const byNewest = (a, b) => b._date - a._date || a.title.localeCompare(b.title);
    const newItems = state.res.filter(isNew).sort(byNewest);
    const items = newItems.length ? newItems : [...state.res].sort(byNewest).slice(0, 7);
    el.recentSub.textContent = newItems.length ? plural(newItems.length, 'new upload') : (items.length ? 'Latest ' + items.length + ' uploads' : '');

    if (el.recentToggle) {
      const showBtn = items.length > 3;
      el.recentToggle.hidden = !showBtn;
      if (showBtn) {
        el.recentToggle.setAttribute('aria-pressed', state.recentExpanded);
        el.recentToggle.textContent = state.recentExpanded ? 'Auto-scroll' : 'Show all ' + items.length;
      }
    }

    el.strip.classList.toggle('is-grid', state.recentExpanded);
    if (state.recentExpanded) {
      stopStripMarquee();
      el.strip.scrollLeft = 0;
      el.strip.innerHTML = items.map(miniHtml).join('');
      return;
    }

    if (items.length < 2) {
      stopStripMarquee();
      el.strip.innerHTML = items.map(miniHtml).join('');
      return;
    }

    const cards = items.map(miniHtml);
    // The cards are repeated once so the row can scroll round without a gap. Only do that when one set is wider
    // than the strip; otherwise the repeats would just show up as duplicates next to the real cards.
    el.strip.innerHTML = `<div class="strip-track">${cards.join('')}</div>`;
    const track = el.strip.firstElementChild, cs = getComputedStyle(el.strip);
    const room = el.strip.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    const fits = room > 0 && track.getBoundingClientRect().width <= room + 1;
    state.stripFits = fits;
    if (fits) { stopStripMarquee(); el.strip.scrollLeft = 0; return; }
    // (?=[\s>]) so only real <a> and <button> tags match. The old pattern also matched the start of <article>,
    // which turned every repeated card into a broken <a tabindex="-1" rticle ...> element.
    const dup = cards.map((h) => h.replace('<article ', '<article aria-hidden="true" ').replace(/<(a|button)(?=[\s>])/g, '<$1 tabindex="-1"'));
    track.insertAdjacentHTML('beforeend', dup.join(''));
    startStripMarquee();
  }
  // a window resize can change whether the cards fit, so check again (only when the width changed)
  let stripResizeT = 0;
  addEventListener('resize', () => {
    clearTimeout(stripResizeT);
    stripResizeT = setTimeout(() => {
      if (state.recentExpanded || !el.strip || !state.res || !state.res.length) return;
      const w = el.strip.clientWidth; if (w === state.stripW) return; state.stripW = w;
      renderStrip();
    }, 200);
  });
  if (el.recentToggle) {
    el.recentToggle.addEventListener('click', () => {
      state.recentExpanded = !state.recentExpanded;
      renderStrip();
    });
  }

  function renderQuick() {
    const list = CFG.quickSearches || [];
    el.quick.innerHTML = list.length ? '<span>Try</span>' + list.map((t) => `<button type="button" data-q="${esc(t)}">${esc(t)}</button>`).join('') : '';
  }

  /* ---------- continue where you left off (signed-in students; progress is kept by account.js) ---------- */
  const cont = { box: $('#continue'), strip: $('#contStrip'), sub: $('#contSub') };
  function contHtml(x, r) {
    const total = x.n || r.pages || 0;
    const pct = total > 0 ? Math.min(100, Math.round((x.p / total) * 100)) : 0;
    const where = total > 0 ? `Page ${x.p} of ${total}` : `Page ${x.p}`;
    return `
    <article class="mini cont glass gh" style="--accent:${esc(r.accent)};--p:${pct / 100}" data-id="${esc(r.id)}">
      <button class="ib cont-x" type="button" data-act="forget" aria-label="Remove ${esc(r.title)} from this list" title="Remove from this list">${icon('close')}</button>
      <div class="tl"><i class="dot"></i>${esc(r.subject_name)}</div>
      <h3><a href="${esc(readHref(r))}" data-act="read">${esc(r.title)}</a></h3>
      <div class="cont-bar" role="img" aria-label="${pct}% read"><i></i></div>
      <div class="row">
        <span class="when">${esc(where)}${pct ? ' &middot; ' + pct + '%' : ''}</span>
        <a class="btn btn-primary cont-go" href="${esc(readHref(r))}" data-act="read">${icon('read')}Resume</a>
      </div>
    </article>`;
  }
  function renderContinue() {
    if (!cont.box) return;
    const A = window.Account;
    const items = A && A.signedIn() && state.byId.size
      ? A.recent(12).map((x) => ({ x, r: state.byId.get(x.rid) })).filter((o) => o.r).slice(0, 8)
      : [];
    cont.box.hidden = !items.length;
    cont.strip.innerHTML = items.map((o) => contHtml(o.x, o.r)).join('');
    cont.sub.textContent = items.length ? 'Pick up your last ' + (items.length === 1 ? 'paper' : items.length + ' papers') : '';
  }
  addEventListener('account:state', renderContinue);
  addEventListener('account:data', renderContinue);
  addEventListener('viewer:close', () => setTimeout(renderContinue, 450));

  function renderAll() { renderChips(); renderSubjects(); renderStrip(); renderContinue(); renderGrid(); renderHistory(); }

  function refreshSavedUI() {
    el.savedCount.textContent = state.saved.size;
    document.querySelectorAll('[data-act="save"]').forEach((b) => {
      const on = state.saved.has(b.closest('[data-id]').dataset.id);
      b.classList.toggle('saved', on); b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-label', on ? 'Remove bookmark' : 'Save to bookmarks');
    });
  }
  function refreshWatchingUI() {
    document.querySelectorAll('[data-live]').forEach((n) => {
      const id = n.dataset.live;
      const c = state.watching[id] || 0;
      n.hidden = c <= 0;
      if (c > 0) {
        const b = n.querySelector('b');
        const v = fmtCount(c);
        if (b && b.textContent !== v) b.textContent = v;
        n.title = `${c} ${c === 1 ? 'student' : 'students'} watching right now`;
      }
    });
    const vl = $('#vLive'), vn = $('#vLiveN');
    if (vl && vn) {
      const c = state.activePaper ? Math.max(1, state.watching[state.activePaper] || 0) : 0;
      vl.hidden = !state.activePaper || !(CFG.counter && CFG.counter.enabled && window.ICSE_COUNTER && window.ICSE_COUNTER.ready());
      if (!vl.hidden) {
        vn.textContent = fmtCount(c);
        vl.title = `${c} ${c === 1 ? 'student' : 'students'} watching this paper right now`;
      }
    }
  }
  function refreshCounts() {
    const set = (attr, get) => document.querySelectorAll('[data-' + attr + ']').forEach((n) => {
      const r = state.byId.get(n.dataset[attr]); if (!r) return;
      const v = fmtCount(get(r));
      if (n.textContent !== v) n.textContent = v;
    });
    set('count', dlCount); set('open', openCount); set('exam', examCount);
    refreshWatchingUI();
  }

  /* ---------- bookmarks ---------- */
  function isSaved(id) { return state.saved.has(id); }
  function toggleSave(id) {
    const on = !state.saved.has(id);
    on ? state.saved.add(id) : state.saved.delete(id);
    store.set('icse:saved', [...state.saved]);
    window.dispatchEvent(new Event('icse:saved'));   // account sync
    refreshSavedUI();
    toast(on ? 'Saved to bookmarks' : 'Removed from bookmarks');
    if (state.savedOnly && !on) renderGrid();
  }
  // Used by account.js after it merges or loads the bookmarks saved on the student's account
  function applySaved(ids) {
    state.saved = new Set(ids);
    refreshSavedUI();
    if (state.savedOnly && state.byId.size) renderGrid();
  }
  function syncSortUI() {
    if (!el.sort) return;
    const isSignedIn = !!(window.Account && window.Account.signedIn && window.Account.signedIn());
    const unOpt = el.sort.querySelector('option[value="unattempted"]');
    if (unOpt) unOpt.hidden = !isSignedIn;
    if (!isSignedIn && state.sort === 'unattempted') state.sort = 'recent';
    el.sort.value = state.sort;
  }
  function applyPrefs(p) {
    if (p && VALID_SORTS.includes(p.sort) && p.sort !== state.sort) {
      state.sort = p.sort;
      if (state.byId.size) { renderChips(); renderGrid(); }
    }
    if (p && (p.view === 'grid' || p.view === 'list') && p.view !== state.view) {
      state.view = p.view;
      applyView();
    }
  }

  /* ---------- downloads + counter ---------- */
  // Live counts always land after the grid's first render, which had to use 0 for every paper.
  // Re-render the grid when the active sort order depends on downloads, exams or tier rank.
  function afterCounts() {
    if (['downloads', 'exams', 'tier'].includes(state.sort) && state.byId.size) renderGrid();
    else refreshCounts();
  }
  function afterActivity() {
    if (state.byId.size) { renderChips(); renderGrid(); renderStrip(); }
    else refreshCounts();
  }
  async function loadCounts() {
    const c = CFG.counter, C = window.ICSE_COUNTER;
    if (!c || !c.enabled || !C || !C.ready()) return;
    loadActivity();                          // opens and timed exams, in parallel
    loadWatching();                          // active readers right now, in parallel
    const cache = store.get('icse:counts2', null);
    if (cache && Date.now() - cache.t < (c.cacheMinutes || 10) * 6e4) { state.live = cache.v; afterCounts(); return; }
    const v = await C.fetchAll();            // one request for every paper; null if it failed
    if (v) { state.live = v; store.set('icse:counts2', { t: Date.now(), v }); }
    else if (cache) state.live = cache.v;    // keep the last good numbers instead of dropping to 0
    afterCounts();
  }
  // Opens (o) and timed exams (e) of every paper: one more document, one more read, cached like the downloads
  async function loadActivity() {
    const c = CFG.counter, C = window.ICSE_COUNTER;
    const cache = store.get('icse:counts3', null);
    if (cache && Date.now() - cache.t < (c.cacheMinutes || 10) * 6e4) { state.opens = cache.o || {}; state.exams = cache.e || {}; afterActivity(); return; }
    const v = await C.fetchActivity();
    if (v) { state.opens = v.opens; state.exams = v.exams; store.set('icse:counts3', { t: Date.now(), o: v.opens, e: v.exams }); }
    else if (cache) { state.opens = cache.o || {}; state.exams = cache.e || {}; }
    afterActivity();
  }
  // counter.js says "icse:counted" when it takes an open or an exam start: show it on the card at once
  addEventListener('icse:counted', (e) => {
    const d = e.detail || {}; if (!d.id) return;
    const exam = d.kind === 'exam', map = exam ? state.exams : state.opens;
    map[d.id] = (map[d.id] || 0) + 1;
    const cache = store.get('icse:counts3', null), k = exam ? 'e' : 'o';
    if (cache) { cache[k] = cache[k] || {}; cache[k][d.id] = (cache[k][d.id] || 0) + 1; store.set('icse:counts3', cache); }
    if (!exam) afterActivity(); else refreshCounts();
  });
  // The reader opening is the one place every way in goes through: the Read button, a share link, Resume,
  // a timed exam, the search page. Counted once per paper per tab session (see counter.js).
  let watchPoll = null;
  async function loadWatching(force = false) {
    const c = CFG.counter, C = window.ICSE_COUNTER;
    if (!c || !c.enabled || !C || !C.ready() || !C.fetchWatching) return;
    const res = await C.fetchWatching(force);
    if (res && res.counts) {
      state.watching = Object.assign({}, res.counts);
      if (state.activePaper && !(state.watching[state.activePaper] > 0)) state.watching[state.activePaper] = 1;
      refreshWatchingUI();
    }
    if (!watchPoll) {
      const ms = Math.max(30, Number(c.livePollSeconds) || 90) * 1000;
      watchPoll = setInterval(() => { if (!document.hidden) loadWatching(false); }, ms);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) loadWatching(false); });
    }
  }
  addEventListener('viewer:open', (e) => {
    const r = e.detail, c = CFG.counter, C = window.ICSE_COUNTER;
    if (r && c && c.enabled && C && C.ready()) {
      C.open(r.id);
      if (C.watch) {
        state.activePaper = r.id;
        C.watch(r.id);
        state.watching[r.id] = Math.max(1, (state.watching[r.id] || 0) + 1);
        refreshWatchingUI();
        setTimeout(() => loadWatching(false), 1500);
      }
    }
    if (r) {
      nudgeOnOpen();
      startExamPromptTimer(r);
    }
  });
  addEventListener('viewer:close', () => {
    stopExamPromptTimer();
    const C = window.ICSE_COUNTER;
    if (state.activePaper) {
      const prev = state.activePaper;
      state.activePaper = null;
      if (C && C.unwatch) C.unwatch();
      if (state.watching[prev] > 0) state.watching[prev]--;
      refreshWatchingUI();
    }
  });
  // Every click on a Download button counts: the number on screen goes up at once, and the saved copy of the counts follows.
  async function fetchAndSavePdf(url, name) {
    const res = await fetch(url, { headers: { 'X-Requested-By': 'icse-ui' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl; a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
  }

  function download(r) {
    if (!r || !r.file) return;
    // Downloading needs a free account: guests get the sign-in card instead (the download resumes after sign-in)
    if (window.Account && Account.gateDownload && Account.gateDownload(r, () => download(r))) return;
    toast('Download started');
    nudgeOnDownload();
    const c = CFG.counter;
    if (c && c.enabled && window.ICSE_COUNTER && window.ICSE_COUNTER.ready()) {
      window.ICSE_COUNTER.hit(r.id);
      window.ICSE_COUNTER.open(r.id);   // downloading a paper is opening it too (once per session)
      state.live[r.id] = (state.live[r.id] || 0) + 1;
      const cache = store.get('icse:counts2', null);
      if (cache && cache.v) { cache.v[r.id] = (cache.v[r.id] || 0) + 1; store.set('icse:counts2', cache); }
      refreshCounts();
    }
    fetchAndSavePdf(r.file, fileName(r)).catch(() => toast('Download failed — try again'));
  }

  /* ---------- report + share ---------- */
  function reportHref(r) {
    const link = location.origin + CFG.basePath + '?file=' + encodeURIComponent(r.id);
    const subject = `Error report: ${r.title}`;
    const body = `Resource: ${r.title}\nLink: ${link}\n\nWhat is wrong (page number and details):\n`;
    return `mailto:${CFG.reportEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  function shareLink(r) { return location.origin + CFG.basePath + '?file=' + encodeURIComponent(r.id); }

  function qrSvg(text) {
    const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
    const n = qr.getModuleCount(); let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><path d="${d}" fill="#000"/></svg>`;
  }

  let shareReturn = null;
  function share(r) {
    state.shareFor = r;
    const link = shareLink(r);
    el.shName.textContent = r.title;
    el.shLink.value = link;
    el.shQr.innerHTML = '';
    window.ICSE_LOAD.qrcode().then(() => { if (state.shareFor === r && !el.dlg.hidden) el.shQr.innerHTML = qrSvg(link); }).catch(() => {});
    el.shReport.href = reportHref(r);
    el.shWa.href = 'https://wa.me/?text=' + encodeURIComponent(r.title + ' (ICSE Class 10)\n' + link);
    el.shNative.hidden = !navigator.share;
    const host = Viewer.fullscreenHost();
    if (el.dlg.parentNode !== host) host.appendChild(el.dlg);
    shareReturn = document.activeElement;
    el.dlg.hidden = false;
    document.documentElement.classList.add('no-scroll');
    if (!(matchMedia && matchMedia('(pointer: coarse)').matches)) el.shCopy.focus();
  }
  function closeShare() {
    el.dlg.hidden = true; state.shareFor = null;
    if (!Viewer.isOpen()) document.documentElement.classList.remove('no-scroll');
    if (shareReturn && shareReturn.focus) shareReturn.focus({ preventScroll: true });
  }
  el.shClose.addEventListener('click', closeShare);
  el.dlg.addEventListener('click', (e) => { if (e.target === el.dlg) closeShare(); });
  el.dlg.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeShare(); }
    if (e.key === 'Tab') {
      const f = [...el.dlg.querySelectorAll('button:not([hidden]),a[href],input')];
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  el.shCopy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(el.shLink.value); }
    catch { el.shLink.select(); document.execCommand && document.execCommand('copy'); }
    toast('Link copied');
  });
  el.shLink.addEventListener('focus', () => el.shLink.select());
  el.shNative.addEventListener('click', () => {
    const r = state.shareFor; if (!r) return;
    navigator.share({ title: r.title, text: r.title + ' (ICSE Class X)', url: shareLink(r) }).catch(() => {});
  });

  /* ---------- reader + deep links ---------- */
  function openReader(r, page, exam) {
    // One exam at a time: asking for a second one must not open that paper's reader first
    const running = exam && window.Exam && Exam.active ? Exam.active() : null;
    if (running && running.id !== r.id) { toast('Finish your current exam first'); return; }
    const u = new URL(location.href);
    u.searchParams.set('file', r.id);
    page ? u.searchParams.set('page', page) : u.searchParams.delete('page');
    if (!Viewer.isOpen()) { history.pushState({ reader: true }, '', u); state.pushed = true; }
    else history.replaceState(history.state, '', u);
    Viewer.open(r, page);
    if (exam && window.Exam) Exam.prompt(r);
  }
  // While a timed exam is running on this paper, closing asks for confirmation first.
  // Otherwise, if closing lands on the paper's last page for the first time, Account asks whether to drop
  // it from Continue where you left off and the reader waits for that answer before it actually closes.
  function closeReader() {
    if (window.Exam && Exam.confirmLeave(closeReaderNow)) return;
    if (window.Viewer && Viewer.flush) Viewer.flush();
    if (window.Account && Account.confirmFinish && Account.confirmFinish(closeReaderNow)) return;
    closeReaderNow();
  }
  function closeReaderNow() {
    if (state.shareFor) closeShare();
    Viewer.close();
    if (history.state && history.state.reader) { state.pushed = false; history.back(); }
    else cleanUrl();
  }
  function cleanUrl() {
    const u = new URL(location.href);
    u.searchParams.delete('file'); u.searchParams.delete('page');
    if (/^#page=\d+/i.test(u.hash)) u.hash = '';
    history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
  }
  function pageChanged(n) {
    if (!Viewer.isOpen()) return;
    const u = new URL(location.href);
    if (!u.searchParams.get('file')) return;
    n > 1 ? u.searchParams.set('page', n) : u.searchParams.delete('page');
    history.replaceState(history.state, '', u);
  }
  function syncFromUrl(initial) {
    const p = new URLSearchParams(location.search);
    const id = p.get('file');
    if (!id) { if (Viewer.isOpen()) Viewer.close(); return; }
    const r = state.byId.get(id);
    if (!r) { toast('That file could not be found'); cleanUrl(); return; }
    const hm = /^#page=(\d+)/i.exec(location.hash || '');
    const startPage = parseInt(p.get('page'), 10) || (hm ? parseInt(hm[1], 10) : 0);
    if (hm) {
      const u = new URL(location.href); u.hash = '';
      if (startPage > 1) u.searchParams.set('page', startPage);
      history.replaceState(initial && !history.state ? { reader: false } : history.state, '', u.pathname + (u.search || ''));
    } else if (initial && !history.state) {
      history.replaceState({ reader: false }, '', location.href);
    }
    Viewer.open(r, startPage);
    if (p.get('exam') === '1') {   // ?file=ID&exam=1 opens the paper with the timer dialog
      const u = new URL(location.href); u.searchParams.delete('exam');
      history.replaceState(history.state, '', u);
      if (window.Exam) Exam.prompt(r);
    }
  }
  addEventListener('popstate', () => syncFromUrl(false));
  addEventListener('exam:change', () => { if (window.Exam && Exam.active && Exam.active()) stopExamPromptTimer(); if (state.byId.size) { renderGrid(); renderStrip(); } });

  /* ---------- search + filters ---------- */
  // Keeps the address bar honest about what's actually on screen. Without this, changing
  // filters never touches the URL at all: a generated landing page like /physics/2025/ stays
  // put even after its filters are cleared or changed, and the plain library page stays at "/"
  // even once filters are applied from there — so analytics (and shared links) attribute every
  // view to whatever URL happened to be loaded first, not what's actually being looked at.
  const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  // Mirrors scripts/build-seo.js's own page-grouping rule: a landing page exists for any single
  // subject / type / year (in that order), so this only returns a path when at most one value is
  // picked for each of those three — exactly what has a real generated page to match.
  function prettyFilterPath() {
    if (state.subject.length > 1 || state.type.length > 1 || state.year.length > 1) return null;
    const segs = [];
    if (state.subject.length === 1) {
      const s = state.subjects.get(state.subject[0]);
      if (!s) return null;
      segs.push(slugify(s.name));
    }
    if (state.type.length === 1) segs.push(slugify(state.type[0]));
    if (state.year.length === 1) segs.push(state.year[0]);
    const base = CFG.basePath.replace(/\/$/, '');
    return segs.length ? base + '/' + segs.join('/') + '/' : (base || '/');
  }

  function syncFiltersUrl() {
    if (Viewer.isOpen()) return;   // don't fight the reader's own history entries
    const path = prettyFilterPath();
    const u = new URL(location.origin + (path || CFG.basePath));
    state.q ? u.searchParams.set('q', state.q) : u.searchParams.delete('q');
    if (!path) {
      // More than one value picked for some facet: no landing page covers that combination, so
      // spell it out in the query string rather than silently staying on whatever path loaded.
      state.subject.length ? u.searchParams.set('subject', state.subject.join(',')) : u.searchParams.delete('subject');
      state.type.length ? u.searchParams.set('type', state.type.join(',')) : u.searchParams.delete('type');
      state.year.length ? u.searchParams.set('year', state.year.join(',')) : u.searchParams.delete('year');
    }
    // Class, tier and saved-only have no landing pages of their own, so these are always spelled
    // out — otherwise they'd be silently invisible in the address bar regardless of path.
    state.cls.length ? u.searchParams.set('cls', state.cls.join(',')) : u.searchParams.delete('cls');
    state.tier.length ? u.searchParams.set('tier', state.tier.join(',')) : u.searchParams.delete('tier');
    state.savedOnly ? u.searchParams.set('saved', '1') : u.searchParams.delete('saved');
    history.replaceState(history.state, '', u.pathname + (u.search || '') + u.hash);
  }
  // Starting filters from ?q= / ?subject= / ?type= / ?year= / ?cls= / ?tier= / ?saved=, or from
  // a generated landing page's embedded preset
  function readStartFilters() {
    const p = new URLSearchParams(location.search);
    // Landing pages carry their starting filters in a JSON data block (an inline script would break the CSP)
    let seo = {};
    try { const el = document.getElementById('seo-preset'); if (el) seo = JSON.parse(el.textContent) || {}; } catch (e) { /* ignore */ }
    const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '');
    const pre = Object.assign({}, seo);
    // Fallback for old/unbuilt clean URLs (e.g. /physics/2023/ from Google) served via root index.html without #seo-preset
    if (!pre.subject && !pre.type && !pre.year) {
      const segs = location.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
      for (const seg of segs) {
        const ns = norm(decodeURIComponent(seg));
        if (!ns) continue;
        if (!pre.year && /^20\d{2}$/.test(ns)) { pre.year = ns; continue; }
        if (!pre.subject) {
          const hit = [...state.subjects.values()].find((x) => norm(x.id) === ns || norm(x.name) === ns);
          if (hit) { pre.subject = hit.id; continue; }
        }
        if (!pre.type) {
          const hit = state.types.find((t) => norm(t) === ns);
          if (hit) { pre.type = hit; continue; }
        }
      }
    }
    ['subject', 'type', 'year'].forEach((k) => { if (p.get(k)) pre[k] = p.get(k); });
    const list = (v) => String(v).split(',').map((x) => x.trim()).filter(Boolean);
    if (pre.subject) {
      state.subject = list(pre.subject).map((v) => [...state.subjects.values()].find((x) => x.id === v || norm(x.name) === norm(v) || norm(x.id) === norm(v))).filter(Boolean).map((x) => x.id);
    }
    if (pre.type) state.type = list(pre.type).map((v) => state.types.find((x) => x === v || norm(x) === norm(v))).filter(Boolean);
    if (pre.year) state.year = list(pre.year).map(String);
    ['subject', 'type', 'year'].forEach((k) => { if (state[k].length >= options(k).length) state[k] = []; });
    if (p.get('cls')) state.cls = list(p.get('cls'));
    if (p.get('tier')) state.tier = list(p.get('tier'));
    if (p.get('saved')) state.savedOnly = true;
    if (p.get('q')) { el.q.value = state.q = p.get('q'); applyQuery(state.q); }
  }
  function setQuery(v, focus) {
    state.q = v; el.q.value = v;
    applyQuery(v); renderChips(); renderGrid(); syncFiltersUrl();
    if (focus) el.q.focus();
  }
  function focusSearch() {
    el.q.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.q.focus({ preventScroll: true }); el.q.select();
  }
  function resetAll() {
    Object.assign(state, { q: '', rest: '', auto: {}, cls: [], subject: [], type: [], year: [], savedOnly: false, tier: [] });
    el.q.value = ''; renderChips(); renderGrid(); syncFiltersUrl();
  }

  let qTimer = 0;
  el.q.addEventListener('input', () => {
    el.clear.hidden = !el.q.value;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => setQuery(el.q.value), 120);
  });
  el.form.addEventListener('submit', (e) => { e.preventDefault(); $('#library').scrollIntoView({ behavior: 'smooth' }); });
  el.clear.addEventListener('click', () => setQuery('', !(matchMedia && matchMedia('(pointer: coarse)').matches)));
  el.quick.addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (b) setQuery(b.dataset.q, !(matchMedia && matchMedia('(pointer: coarse)').matches)); });

  function bindChips(node, key) {
    node.addEventListener('click', (e) => {
      const b = e.target.closest('.chip'); if (!b) return;
      // Re-rendering can show or hide sections above the filters (e.g. "Just added") and
      // replaces the clicked chip, so keep the filter row exactly where it was on screen.
      const before = node.getBoundingClientRect().top;
      toggleFilter(key, b.dataset.v); state.auto[key] = false; renderChips(); renderGrid(); syncFiltersUrl();
      const shift = node.getBoundingClientRect().top - before;
      if (shift) window.scrollBy({ top: shift, left: 0, behavior: 'instant' });
    });
  }
  bindChips(el.chipsClass, 'cls'); bindChips(el.chipsSubject, 'subject');
  bindChips(el.chipsType, 'type'); bindChips(el.chipsYear, 'year'); bindChips(el.chipsTier, 'tier');

  if (el.sort) {
    el.sort.addEventListener('change', () => {
      if (!VALID_SORTS.includes(el.sort.value)) return;
      state.sort = el.sort.value; store.set('icse:sort', state.sort);
      window.dispatchEvent(new CustomEvent('icse:pref', { detail: { key: 'sort', value: state.sort } }));   // account sync
      renderChips(); renderGrid();
    });
  }
  addEventListener('account:state', () => {
    syncSortUI();
    if (state.byId.size && (state.sort === 'unattempted' || state.sort === 'mine')) renderGrid();
  });
  addEventListener('account:data', (e) => {
    syncSortUI();
    if (!state.byId.size) return;
    if (state.sort === 'mine' && e.detail && 'subjects' in e.detail) renderGrid();
    if (state.sort === 'unattempted') renderGrid();
  });
  addEventListener('exam:history', () => {
    if (state.byId.size && state.sort === 'unattempted') renderGrid();
  });
  function applyView() {
    el.grid.classList.toggle('is-list', state.view === 'list');
    if (el.view) el.view.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === state.view));
  }
  if (el.view) {
    el.view.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-view]'); if (!b) return;
      state.view = b.dataset.view === 'list' ? 'list' : 'grid';
      store.set('icse:view', state.view);
      window.dispatchEvent(new CustomEvent('icse:pref', { detail: { key: 'view', value: state.view } }));   // account sync
      applyView();
    });
  }
  applyView();
  el.filterBtn.addEventListener('click', () => {
    const open = el.filters.hidden;
    el.filters.hidden = !open; el.filterBtn.setAttribute('aria-expanded', open);
  });
  el.savedBtn.addEventListener('click', () => {
    state.savedOnly = !state.savedOnly; renderChips(); renderGrid(); syncFiltersUrl();
    if (state.savedOnly) $('#library').scrollIntoView({ behavior: 'smooth' });
  });
  el.subjects.addEventListener('click', (e) => {
    const b = e.target.closest('[data-subject]'); if (!b) return;
    state.subject = [b.dataset.subject]; state.auto.subject = false; renderChips(); renderGrid(); syncFiltersUrl();
    requestAnimationFrame(() => $('#library').scrollIntoView({ behavior: 'smooth' }));
  });

  // Card / strip actions (event delegation)
  function onAction(e) {
    const t = e.target.closest('[data-act]'); if (!t) return;
    const card = t.closest('[data-id]');
    const r = card && state.byId.get(card.dataset.id);
    switch (t.dataset.act) {
      case 'read':
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; // let the browser open a new tab
        e.preventDefault(); openReader(r); break;
      case 'exam': e.preventDefault(); openReader(r, 0, true); break;
      case 'download': e.preventDefault(); download(r); break;
      case 'save': toggleSave(r.id); break;
      case 'share': share(r); break;
      case 'reset': resetAll(); break;
    }
  }
  el.grid.addEventListener('click', onAction);
  el.strip.addEventListener('click', onAction);
  el.count.addEventListener('click', onAction);
  if (cont.strip) cont.strip.addEventListener('click', (e) => {
    const f = e.target.closest('[data-act="forget"]');
    if (f) { const card = f.closest('[data-id]'); if (card && window.Account) Account.forget(card.dataset.id); return; }
    onAction(e);
  });

  // Pointer glow
  let px = 0, py = 0, pTarget = null, raf = 0;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || Viewer.isOpen()) return;
    px = e.clientX; py = e.clientY; pTarget = e.target;
    if (!raf) raf = requestAnimationFrame(() => {
      raf = 0;
      const c = pTarget && pTarget.closest && pTarget.closest('.gh');
      if (c) { const r = c.getBoundingClientRect(); c.style.setProperty('--mx', (px - r.left) + 'px'); c.style.setProperty('--my', (py - r.top) + 'px'); }
      el.spot.style.transform = `translate(${px}px, ${py}px)`;
      el.spot.classList.add('on');
    });
  }, { passive: true });
  document.addEventListener('pointerleave', () => el.spot.classList.remove('on'));

  // Keyboard shortcuts (the reader handles its own keys while open)
  document.addEventListener('keydown', (e) => {
    if (Viewer.isOpen() || !el.dlg.hidden || reqDlgOpen()) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); focusSearch(); }
    else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey) { e.preventDefault(); focusSearch(); }
    else if (e.key === 'Escape' && e.target === el.q) { if (state.q) setQuery(''); else el.q.blur(); }
  });

  /* ---------- exam history (attempts are kept by exam.js, in this browser) ---------- */
  const hist = { box: $('#history'), list: $('#histList'), sub: $('#histSub'), btn: $('#histBtn'), count: $('#histCount'), clear: $('#histClear'), close: $('#histClose') };
  function histCard(a) {
    const sub = state.subjects.get(a.subject);
    const pct = a.score != null && a.max > 0 ? Math.round((a.score / a.max) * 1000) / 10 : null;
    const known = state.byId.has(a.rid);
    const title = known ? `<a href="/?file=${encodeURIComponent(a.rid)}" data-hopen="${esc(a.rid)}">${esc(a.title)}</a>` : esc(a.title);
    const label = [sub ? sub.name : '', a.year, a.type].filter(Boolean).map(esc).join(' &middot; ');
    return `<article class="hist glass" style="--accent:${esc(sub ? sub.accent : '#9aa0a6')};--p:${pct == null ? 0 : Math.min(1, pct / 100)}">
      <div class="h-main">
        <div class="tl"><i class="dot"></i><span>${label}</span><span class="h-when">${esc(Exam.fmtAt(a.at))}</span></div>
        <h3>${title}</h3>
        <p class="h-meta">Used ${esc(Exam.fmtMin(a.usedMs))} of ${esc(Exam.fmtMin(a.allowedMs))} &middot; ${a.reason === 'timeup' ? 'Time was up' : 'Finished early'}</p>
      </div>
      <div class="h-score">
        ${pct == null ? '' : `<span class="h-pct">${pct}%</span><span class="h-marks">${a.score} / ${a.max}</span>`}
        <button class="btn h-edit" type="button" data-hedit="${esc(a.id)}">${pct == null ? 'Add score' : 'Edit'}</button>
      </div>
      <i class="h-bar"></i>
    </article>`;
  }
  function renderHistory() {
    if (!hist.box || !window.Exam || !Exam.history) return;
    const items = Exam.history();
    hist.count.textContent = items.length;
    hist.sub.textContent = items.length ? plural(items.length, 'attempt') : '';
    hist.clear.hidden = !items.length;
    if (hist.box.hidden) return;
    hist.list.innerHTML = items.length ? items.map(histCard).join('')
      : '<div class="empty glass"><h3>No exams yet</h3><p>Start a timed exam from any paper. When it ends, it is saved here with your score.</p></div>';
  }
  function showHistory(on) {
    if (!hist.box) return;
    hist.box.hidden = !on;
    hist.btn.setAttribute('aria-pressed', on);
    if (on) { renderHistory(); hist.box.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }
  if (hist.btn) {
    hist.btn.addEventListener('click', () => showHistory(hist.box.hidden));
    hist.close.addEventListener('click', () => showHistory(false));
    hist.clear.addEventListener('click', () => { if (window.Exam) Exam.confirmClear(); });
    hist.list.addEventListener('click', (e) => {
      const ed = e.target.closest('[data-hedit]');
      if (ed) { if (window.Exam) Exam.editAttempt(ed.dataset.hedit); return; }
      const op = e.target.closest('[data-hopen]');
      if (op && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1)) {
        e.preventDefault();
        const r = state.byId.get(op.dataset.hopen);
        if (r) openReader(r);
      }
    });
    addEventListener('exam:history', () => { renderHistory(); nudgeOnExamHistory(); });
  }

  /* ---------- milestone nudges + missing paper request dialog ---------- */
  const NUDGE = {
    share: 'icse:nudge:share',
    req: 'icse:nudge:req',
    ads: 'icse:nudge:ads',
    sess: 'icse:nudge:shown',
    visited: 'icse:visited',
    visits: 'icse:visits',
    dls: 'icse:dls'
  };
  let visits = Number(store.get(NUDGE.visits, 0)) || 0;
  if (!session.get(NUDGE.visited)) {
    visits++;
    store.set(NUDGE.visits, visits);
    session.set(NUDGE.visited, '1');
  }
  let lastExamCount = (window.Exam && Exam.history) ? Exam.history().length : 0;
  let nudgeTimer = 0;

  const nudgeDone = (k) => !!store.get(k, '');
  const markNudge = (k, v = '1') => { store.set(k, v); session.set(NUDGE.sess, '1'); };
  const isAdminUser = () => {
    if (window.Account && Account.isAdmin && Account.isAdmin()) return true;
    try { return localStorage.getItem('icse:is_admin') === '1'; } catch { return false; }
  };
  const canNudge = () => !isAdminUser() && !session.get(NUDGE.sess) && !document.querySelector('#toasts .toast.ask');
  addEventListener('account:admin', (e) => {
    if (e.detail && e.detail.isAdmin) {
      clearTimeout(nudgeTimer);
      document.querySelectorAll('#toasts .toast.ask').forEach((n) => n.remove());
    }
  });

  function showAskToast(msg, buttons) {
    if (!canNudge()) return false;
    session.set(NUDGE.sess, '1');
    const host = window.Viewer ? Viewer.fullscreenHost() : document.body;
    if (el.toasts.parentNode !== host) host.appendChild(el.toasts);
    const t = document.createElement('div');
    t.className = 'toast ask';
    t.setAttribute('role', 'dialog');
    t.setAttribute('aria-label', msg);
    const m = document.createElement('span');
    m.className = 't-msg';
    m.textContent = msg;
    const acts = document.createElement('div');
    acts.className = 't-acts';
    const close = () => {
      if (t.dataset.closing) return;
      t.dataset.closing = '1';
      t.classList.add('out');
      setTimeout(() => t.remove(), 260);
    };
    buttons.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn' + (b.primary ? ' btn-primary' : '');
      btn.textContent = b.label;
      btn.addEventListener('click', () => { close(); b.onClick && b.onClick(); });
      acts.appendChild(btn);
    });
    t.append(m, acts);
    el.toasts.appendChild(t);
    return true;
  }

  function scheduleNudge(fn) {
    if (!canNudge()) return;
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => { if (canNudge()) fn(); }, 900);
  }

  function triggerShareNudge() {
    if (nudgeDone(NUDGE.share)) return false;
    scheduleNudge(() => {
      showAskToast('Finding this helpful? Share it with your ICSE classmates.', [
        {
          label: 'Not now',
          onClick: () => markNudge(NUDGE.share, 'dismissed')
        },
        {
          label: 'Share',
          primary: true,
          onClick: async () => {
            markNudge(NUDGE.share, 'shared');
            const url = location.origin + CFG.basePath;
            const text = 'Free ICSE Class 10 past papers, specimen papers, notes and solutions:';
            if (navigator.share) {
              navigator.share({ title: document.title, text, url }).catch(() => {});
              return;
            }
            try {
              await navigator.clipboard.writeText(url);
              toast('Site link copied — ready to share!');
            } catch {
              window.open('https://wa.me/?text=' + encodeURIComponent(text + '\n' + url), '_blank', 'noopener');
            }
          }
        }
      ]);
    });
    return true;
  }

  function triggerReqNudge() {
    if (!nudgeDone(NUDGE.share) || nudgeDone(NUDGE.req)) return false;
    scheduleNudge(() => {
      showAskToast('Missing a paper or note? Tell me what to upload next.', [
        {
          label: 'Dismiss',
          onClick: () => markNudge(NUDGE.req, 'dismissed')
        },
        {
          label: 'Request',
          primary: true,
          onClick: () => {
            markNudge(NUDGE.req, 'opened');
            openRequestDialog();
          }
        }
      ]);
    });
    return true;
  }

  function triggerAdsNudge() {
    if (visits < 2 || !nudgeDone(NUDGE.share) || nudgeDone(NUDGE.ads)) return false;
    scheduleNudge(() => {
      const vote = (choice) => {
        markNudge(NUDGE.ads, choice);
        if (window.ICSE_COUNTER && window.ICSE_COUNTER.votePoll) window.ICSE_COUNTER.votePoll(choice);
        if (window.icseTrack && window.icseTrack.event) window.icseTrack.event('ads_poll', { choice });
        toast('Thanks for your feedback!');
      };
      showAskToast('Quick question: would you mind light, non-intrusive ads to help support this site?', [
        { label: 'Dismiss', onClick: () => markNudge(NUDGE.ads, 'dismissed') },
        { label: 'Keep it ad-free', onClick: () => vote('no') },
        { label: 'Fine with me', primary: true, onClick: () => vote('yes') }
      ]);
    });
    return true;
  }

  function nudgeOnDownload() {
    const dls = (Number(store.get(NUDGE.dls, 0)) || 0) + 1;
    store.set(NUDGE.dls, dls);
    if (!canNudge()) return;
    if (dls >= 2 && triggerShareNudge()) return;
    if (dls >= 4 && triggerReqNudge()) return;
    triggerAdsNudge();
  }

  function nudgeOnOpen() {
    if (!canNudge()) return;
    if (visits >= 2 && triggerReqNudge()) return;
    triggerAdsNudge();
  }

  function nudgeOnExamHistory() {
    const cur = (window.Exam && Exam.history) ? Exam.history().length : 0;
    const added = cur > lastExamCount;
    lastExamCount = cur;
    if (added && canNudge()) triggerShareNudge();
  }

  // In-page Missing Paper Request dialog
  let reqDlgEl = null, reqReturn = null;
  function reqDlgOpen() { return !!(reqDlgEl && !reqDlgEl.hidden); }

  function closeRequestDialog() {
    if (!reqDlgEl) return;
    reqDlgEl.hidden = true;
    if (!(window.Viewer && Viewer.isOpen && Viewer.isOpen())) document.documentElement.classList.remove('no-scroll');
    if (reqReturn && reqReturn.focus && document.contains(reqReturn)) reqReturn.focus({ preventScroll: true });
  }

  function ensureRequestDialog() {
    if (reqDlgEl) return reqDlgEl;
    const d = document.createElement('div');
    d.className = 'dlg req-dlg';
    d.id = 'reqDlg';
    d.hidden = true;
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    d.setAttribute('aria-labelledby', 'reqTitle');
    d.innerHTML = `
      <div class="dlg-card glass">
        <button class="ib dlg-x" type="button" data-req-close aria-label="Close dialog">${icon('close')}</button>
        <h3 id="reqTitle">Request a paper or note</h3>
        <p class="nm">Tell me what you need and I\u2019ll try to upload it next.</p>
        <form class="req-form" data-req-form novalidate>
          <div class="req-row">
            <label class="req-f"><span>Subject (optional)</span><select data-req-subj></select></label>
            <label class="req-f"><span>Year (optional)</span><input type="text" data-req-year maxlength="20" placeholder="e.g. 2024"></label>
          </div>
          <label class="req-f"><span>What are you looking for?</span><textarea data-req-text minlength="3" maxlength="300" rows="3" placeholder="e.g. 2023 Physics PYQ or Organic Chemistry revision notes" required></textarea><small class="req-cnt" data-req-cnt>0 / 300</small></label>
          <p class="req-err" data-req-err role="alert" hidden></p>
          <div class="dlg-acts">
            <button class="btn" type="button" data-req-close>Cancel</button>
            <button class="btn btn-primary" type="submit" data-req-submit>Send request</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(d);

    const form = d.querySelector('[data-req-form]');
    const subjSel = d.querySelector('[data-req-subj]');
    const yearIn = d.querySelector('[data-req-year]');
    const textIn = d.querySelector('[data-req-text]');
    const cntEl = d.querySelector('[data-req-cnt]');
    const errEl = d.querySelector('[data-req-err]');
    const subBtn = d.querySelector('[data-req-submit]');

    textIn.addEventListener('input', () => {
      cntEl.textContent = textIn.value.length + ' / 300';
      errEl.hidden = true;
    });
    d.addEventListener('click', (e) => {
      if (e.target === d || e.target.closest('[data-req-close]')) closeRequestDialog();
    });
    d.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeRequestDialog(); }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = textIn.value.trim();
      const subject = subjSel.value.trim();
      const year = yearIn.value.trim();
      if (text.length < 3) {
        errEl.textContent = 'Please write at least 3 characters describing what you need.';
        errEl.hidden = false;
        textIn.focus();
        return;
      }
      if (text.length > 300) {
        errEl.textContent = 'Keep the description within 300 characters.';
        errEl.hidden = false;
        textIn.focus();
        return;
      }
      subBtn.disabled = true;
      subBtn.textContent = 'Sending…';
      errEl.hidden = true;
      try {
        if (!window.ICSE_COUNTER || !window.ICSE_COUNTER.submitRequest) throw new Error('Requests are unavailable right now.');
        await window.ICSE_COUNTER.submitRequest({ text, subject, year });
        form.reset();
        cntEl.textContent = '0 / 300';
        closeRequestDialog();
        toast('Request sent! Thanks for letting me know.');
      } catch (err) {
        errEl.textContent = (err && err.message) ? err.message : 'Could not send request. Please try again.';
        errEl.hidden = false;
      } finally {
        subBtn.disabled = false;
        subBtn.textContent = 'Send request';
      }
    });

    reqDlgEl = d;
    return d;
  }

  function openRequestDialog() {
    const d = ensureRequestDialog();
    const subjSel = d.querySelector('[data-req-subj]');
    const cur = subjSel.value;
    subjSel.innerHTML = '<option value="">Any / Not listed</option>' + [...state.subjects.values()].map((sj) =>
      `<option value="${esc(sj.name)}">${esc(sj.name)}</option>`
    ).join('');
    if (cur) subjSel.value = cur;
    const host = window.Viewer ? Viewer.fullscreenHost() : document.body;
    if (d.parentNode !== host) host.appendChild(d);
    reqReturn = document.activeElement;
    d.hidden = false;
    document.documentElement.classList.add('no-scroll');
    if (!(matchMedia && matchMedia('(pointer: coarse)').matches)) d.querySelector('[data-req-text]').focus();
  }

  /* ---------- 4-minute timed exam prompt ---------- */
  const EXAM_NUDGE_MS = 4 * 60 * 1000;
  let examPromptIv = 0, examPromptPaperId = null, examPromptElapsed = 0, examPromptLast = 0;

  function stopExamPromptTimer() {
    if (examPromptIv) { clearInterval(examPromptIv); examPromptIv = 0; }
    examPromptPaperId = null;
    examPromptElapsed = 0;
    examPromptLast = 0;
  }

  function showExamPrompt(r) {
    if (isAdminUser() || !r || !examOk(r)) return;
    if (window.Exam && Exam.active && Exam.active()) return;
    if (window.Exam && Exam.dialogOpen && Exam.dialogOpen()) return;
    if (document.querySelector('#toasts .toast.ask')) return;

    session.set('icse:nudge:exam', '1');
    const host = window.Viewer ? Viewer.fullscreenHost() : document.body;
    if (el.toasts.parentNode !== host) host.appendChild(el.toasts);

    const t = document.createElement('div');
    t.className = 'toast ask toast-exam';
    t.setAttribute('role', 'dialog');
    t.setAttribute('aria-label', 'Try Timed Exam mode');
    t.innerHTML = `
      <div class="t-msg">
        <strong>Try Timed Exam on this paper?</strong>
        <ul class="t-pros">
          <li>Real ICSE reading &amp; writing timer with alerts</li>
          <li>Keeps marking schemes hidden until you finish</li>
          <li>Saves your time &amp; scores in Exam History</li>
        </ul>
      </div>
      <div class="t-acts">
        <button type="button" class="btn" data-ep="no">Not now</button>
        <button type="button" class="btn btn-primary" data-ep="yes">Start timed exam</button>
      </div>`;

    const close = () => {
      if (t.dataset.closing) return;
      t.dataset.closing = '1';
      t.classList.add('out');
      setTimeout(() => t.remove(), 260);
    };
    t.querySelector('[data-ep="no"]').addEventListener('click', () => {
      store.set('icse:nudge:exam:off', '1');
      close();
    });
    t.querySelector('[data-ep="yes"]').addEventListener('click', () => {
      close();
      if (window.Exam && Exam.prompt) Exam.prompt(r);
    });
    el.toasts.appendChild(t);
  }

  function startExamPromptTimer(r) {
    stopExamPromptTimer();
    if (!r || !examOk(r) || isAdminUser()) return;
    if (store.get('icse:nudge:exam:off', '') || session.get('icse:nudge:exam')) return;
    if (window.Exam && Exam.active && Exam.active()) return;

    examPromptPaperId = r.id;
    examPromptElapsed = 0;
    examPromptLast = Date.now();
    examPromptIv = setInterval(() => {
      if (!Viewer.isOpen() || examPromptPaperId !== r.id) { stopExamPromptTimer(); return; }
      if (window.Exam && Exam.active && Exam.active()) { stopExamPromptTimer(); return; }
      const now = Date.now();
      if (!document.hidden) examPromptElapsed += Math.min(now - examPromptLast, 15000);
      examPromptLast = now;
      if (examPromptElapsed >= EXAM_NUDGE_MS) {
        stopExamPromptTimer();
        showExamPrompt(r);
      }
    }, 5000);
  }

  // Public hooks used by viewer.js
  window.App = {
    fileName, reportHref, download, toggleSave, isSaved, share, closeReader, pageChanged, toast, openReader,
    applySaved, applyPrefs,
    byId: (id) => state.byId.get(id),
    all: () => state.res,   // full resource list, for compare.js's search picker
    shareOpen: () => !el.dlg.hidden || reqDlgOpen() || !!(window.Exam && Exam.dialogOpen())
  };

  /* ---------- exam countdown stack (edit data/exams.json) ----------
     Each exam renders as its own standalone glass countdown card inside a masked
     scroll-snap viewport so the previous card's bottom and next card's top emerge
     softly from the background. Time comes from the HTTP Date header (server clock). */
  let examTimer = 0, examAbort = null, examHooked = false, examSig = '';
  const readMySubjects = () => {
    try {
      const s = JSON.parse(localStorage.getItem('icse:subjects') || '[]');
      return Array.isArray(s) ? s.filter((x) => typeof x === 'string') : [];
    } catch (e) { return []; }
  };

  async function loadExams() {
    const box = $('#exams'); if (!box) return;
    if (!examHooked) {
      examHooked = true;
      addEventListener('account:data', (e) => {
        if (!e.detail || !('subjects' in e.detail)) return;
        const nextSig = readMySubjects().slice().sort().join(',');
        if (nextSig !== examSig) loadExams();
      });
    }
    if (examTimer) { clearInterval(examTimer); examTimer = 0; }
    if (examAbort) examAbort.abort();
    examAbort = new AbortController();
    const sig = examAbort.signal;
    try {
      const t0 = performance.now();
      const r = await fetch('/data/exams.json?t=' + Date.now(), { cache: 'no-store' });
      const t1 = performance.now();
      if (!r.ok || sig.aborted) return;
      const d = await r.json();
      if (sig.aborted) return;

      // Server time at the moment the response arrived (falls back to the device clock if the header is missing)
      let serverNow = Date.now();
      const hdr = Date.parse(r.headers.get('Date') || '');
      if (!isNaN(hdr)) serverNow = hdr + (Number(r.headers.get('Age')) || 0) * 1000 + (t1 - t0) / 2;
      const now = () => serverNow + (performance.now() - t1);

      const tz = d.timezone || '+05:30';
      const nowMs = now();
      const exDates = new Map();
      (Array.isArray(d.papers) ? d.papers : []).forEach((p) => {
        if (!p || !p.date || !Array.isArray(p.siteSubjects)) return;
        const startMs = Date.parse(`${p.date}T${p.time || '10:15'}:00${tz}`);
        if (isNaN(startMs)) return;
        const rank = startMs > nowMs ? startMs : 9e15 + startMs;   // upcoming first, then completed
        p.siteSubjects.forEach((sid) => {
          const prev = exDates.get(sid);
          if (prev === undefined || rank < prev) exDates.set(sid, rank);
        });
      });
      state.examDates = exDates;
      if (state.sort === 'soonest' && state.byId.size) renderGrid();
      const fmtClock = (hm) => {
        const [hh, mm] = String(hm || '00:00').split(':').map(Number);
        return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')}\u00a0${hh < 12 ? 'AM' : 'PM'}`;
      };
      const utcDay = (ds) => {
        const [y, m, dd] = String(ds).split('-').map(Number);
        return Date.UTC(y, m - 1, dd) / 86400000;
      };
      const parseDateParts = (ds) => {
        const [y, m, dd] = String(ds).split('-').map(Number);
        const dt = new Date(y, m - 1, dd);
        return {
          full: dt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
          fullLong: dt.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        };
      };
      const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
      const pad = (n) => String(n).padStart(2, '0');

      const stackEl = $('#examStack');
      const subPanelEl = $('#examSubPanel');
      const metaNoteEl = $('#examMetaNote');
      if (!stackEl) return;
      if (subPanelEl) { subPanelEl.hidden = true; subPanelEl.textContent = ''; }

      const unitsHtml = () => ['days', 'hours', 'mins', 'secs'].map((u) => `<div><b data-u="${u}">0</b><span>${u}</span></div>`).join('');
      const mySubs = readMySubjects();
      examSig = mySubs.slice().sort().join(',');
      const mySet = new Set(mySubs);
      const basePapers = Array.isArray(d.papers) ? d.papers.filter((p) => p && p.date && p.show !== false) : [];
      const filteredPapers = mySet.size
        ? basePapers.filter((p) => Array.isArray(p.siteSubjects) && p.siteSubjects.some((sid) => mySet.has(sid)))
        : basePapers;
      const rawPapers = filteredPapers.length ? filteredPapers : basePapers;

      // Legacy single-date fallback when data/exams.json has no papers array
      if (!rawPapers.length) {
        const time = d.time || '00:00';
        const target = Date.parse(`${d.date}T${time}:00${tz}`);
        if (isNaN(target) || target <= now()) return;
        const clock = fmtClock(time);
        const dateText = parseDateParts(d.date).fullLong;
        stackEl.classList.add('is-single');
        stackEl.innerHTML = `<article class="exam-card glass is-center">` +
          `<div class="exam-main">` +
          `<svg class="ic" aria-hidden="true"><use href="#i-clock"/></svg>` +
          `<div><p class="exam-title">${esc(d.title || 'Board exams')}</p>` +
          `<p class="exam-next">${esc(d.label || 'Starts')} <b>${esc(dateText)}</b>, ${esc(clock)}</p></div>` +
          `<div class="exam-days" aria-hidden="true">${unitsHtml()}</div>` +
          `</div></article>`;
        const cell = {}; stackEl.querySelectorAll('[data-u]').forEach((n) => { cell[n.dataset.u] = n; });
        box.hidden = false;
        const tick = () => {
          const left = Math.max(0, Math.floor((target - now()) / 1000));
          if (left === 0) { box.hidden = true; clearInterval(timer); return; }
          cell.days.textContent = Math.floor(left / 86400);
          cell.hours.textContent = pad(Math.floor(left % 86400 / 3600));
          cell.mins.textContent = pad(Math.floor(left % 3600 / 60));
          cell.secs.textContent = pad(left % 60);
        };
        const timer = setInterval(tick, 1000);
        tick();
        return;
      }

      const papers = rawPapers
        .map((p) => {
          const writeTime = p.time || '10:15';
          const readTime = p.reading || writeTime;
          const parts = parseDateParts(p.date);
          return Object.assign({}, p, {
            parts,
            writeClock: fmtClock(writeTime),
            readClock: fmtClock(readTime),
            seatClock: p.seatBy ? fmtClock(p.seatBy) : '',
            startMs: Date.parse(`${p.date}T${writeTime}:00${tz}`),
            readMs: Date.parse(`${p.date}T${readTime}:00${tz}`),
            dayKey: utcDay(p.date)
          });
        })
        .filter((p) => !isNaN(p.startMs))
        .sort((a, b) => a.startMs - b.startMs)
        .map((p, i, arr) => Object.assign(p, {
          idx: i,
          gap: i > 0 ? Math.max(0, Math.round(p.dayKey - arr[i - 1].dayKey) - 1) : -1
        }));

      if (!papers.length) return;

      const total = papers.length;
      const rm = d.rules && d.rules.readingMinutes ? d.rules.readingMinutes : 15;
      const gapText = (g) => (g < 0 ? 'First exam' : g === 0 ? 'Next day' : `${g}d gap`);
      const nextIndex = (t) => papers.findIndex((p) => p.startMs > t);

      // Render each exam as a standalone countdown card matching the original glass banner
      stackEl.innerHTML = papers.map((p, i) => {
        const hasGroups = Array.isArray(p.groups) && p.groups.length > 0;
        const subBtn = hasGroups
          ? `<button type="button" class="exam-sub-btn" data-sub="${i}" aria-expanded="false" aria-controls="examSubPanel"><span>${esc(p.detail || 'Subjects')}</span><svg class="ic chev" aria-hidden="true"><use href="#i-down"/></svg></button>`
          : '';
        const dur = p.duration ? `<span class="exam-dur">· ${esc(p.duration)}</span>` : '';
        return `<article class="exam-card glass" data-idx="${i}" aria-label="${esc(p.subject)} on ${esc(p.parts.full)}, ${esc(p.writeClock)}">` +
          `<div class="exam-main">` +
          `<svg class="ic" aria-hidden="true"><use href="#i-clock"/></svg>` +
          `<div class="exam-copy">` +
          `<p class="exam-title" data-eyebrow></p>` +
          `<p class="exam-next"><b>${esc(p.subject)}</b> · ${esc(p.parts.full)}, ${esc(p.writeClock)}${dur}${subBtn}</p>` +
          `</div>` +
          `<div class="exam-days" data-days aria-hidden="true">${unitsHtml()}</div>` +
          `<span class="exam-done" data-done hidden>Completed</span>` +
          `</div></article>`;
      }).join('');

      const cards = [...stackEl.querySelectorAll('.exam-card')];
      const meta = cards.map((card) => {
        const cell = {};
        card.querySelectorAll('[data-u]').forEach((n) => { cell[n.dataset.u] = n; });
        return {
          card,
          eyebrow: card.querySelector('[data-eyebrow]'),
          daysEl: card.querySelector('[data-days]'),
          doneEl: card.querySelector('[data-done]'),
          subBtn: card.querySelector('.exam-sub-btn'),
          cell
        };
      });

      let centerIdx = -1;
      let openSubIdx = -1;
      let activeIdx = -2;

      const closeSubPanel = () => {
        if (openSubIdx >= 0 && meta[openSubIdx] && meta[openSubIdx].subBtn) {
          meta[openSubIdx].subBtn.setAttribute('aria-expanded', 'false');
        }
        openSubIdx = -1;
        if (subPanelEl) { subPanelEl.hidden = true; subPanelEl.textContent = ''; }
      };

      const openSubPanel = (idx) => {
        const p = papers[idx];
        if (!subPanelEl || !p || !Array.isArray(p.groups) || !p.groups.length) return;
        if (openSubIdx === idx) { closeSubPanel(); return; }
        closeSubPanel();
        openSubIdx = idx;
        if (meta[idx] && meta[idx].subBtn) meta[idx].subBtn.setAttribute('aria-expanded', 'true');
        subPanelEl.innerHTML = `<div class="exam-sub-head">` +
          `<strong>${esc(p.subject)} · ${esc(p.parts.full)}</strong>` +
          `<button type="button" class="ib exam-sub-close" aria-label="Close subjects list"><svg class="ic" aria-hidden="true"><use href="#i-close"/></svg></button>` +
          `</div>` +
          p.groups.map((g) => `<div class="exam-sg"><span class="exam-sg-lbl">${esc(g.label)}</span>` +
            `<div class="exam-sg-items">${g.items.map((name) => `<span>${esc(name)}</span>`).join('')}</div></div>`).join('');
        subPanelEl.hidden = false;
        const closeBtn = subPanelEl.querySelector('.exam-sub-close');
        if (closeBtn) closeBtn.addEventListener('click', closeSubPanel);
      };

      const updateMetaNote = (idx) => {
        if (!metaNoteEl) return;
        const p = papers[idx];
        if (!p) { metaNoteEl.hidden = true; return; }
        metaNoteEl.textContent = `+${rm}\u00a0min reading (${p.readClock})` +
          (p.seatClock ? ` · Seated by ${p.seatClock}` : '') +
          ' · Scroll for more dates';
        metaNoteEl.hidden = false;
      };

      const scrollToCard = (idx, smooth) => {
        const m = meta[idx];
        if (!m) return;
        const targetTop = m.card.offsetTop - (stackEl.clientHeight - m.card.offsetHeight) / 2;
        stackEl.scrollTo({ top: Math.max(0, targetTop), behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
      };

      let scrollRaf = 0;
      const syncCenter = () => {
        scrollRaf = 0;
        const mid = stackEl.scrollTop + stackEl.clientHeight / 2;
        let best = 0, bestDist = Infinity;
        meta.forEach((m, i) => {
          const dist = Math.abs((m.card.offsetTop + m.card.offsetHeight / 2) - mid);
          if (dist < bestDist) { bestDist = dist; best = i; }
        });
        if (best === centerIdx) return;
        centerIdx = best;
        meta.forEach((m, i) => { m.card.classList.toggle('is-center', i === best); });
        if (openSubIdx >= 0 && openSubIdx !== best) closeSubPanel();
        updateMetaNote(best);
      };

      stackEl.addEventListener('scroll', () => {
        if (!scrollRaf) scrollRaf = requestAnimationFrame(syncCenter);
      }, { passive: true, signal: sig });

      stackEl.addEventListener('click', (e) => {
        const btn = e.target.closest('.exam-sub-btn');
        if (btn) {
          const idx = Number(btn.dataset.sub);
          if (idx !== centerIdx) scrollToCard(idx, true);
          openSubPanel(idx);
          return;
        }
        const card = e.target.closest('.exam-card');
        if (!card) return;
        const idx = Number(card.dataset.idx);
        if (idx !== centerIdx) scrollToCard(idx, true);
      }, { signal: sig });

      stackEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && openSubIdx >= 0) { closeSubPanel(); return; }
        if (e.key === 'ArrowDown' && centerIdx < total - 1) {
          e.preventDefault();
          scrollToCard(centerIdx + 1, true);
        } else if (e.key === 'ArrowUp' && centerIdx > 0) {
          e.preventDefault();
          scrollToCard(centerIdx - 1, true);
        }
      }, { signal: sig });

      addEventListener('resize', () => {
        if (centerIdx >= 0 && !box.hidden) scrollToCard(centerIdx, false);
      }, { passive: true, signal: sig });

      const syncActive = (t, scrollNow) => {
        const idx = nextIndex(t);
        if (idx === activeIdx) return idx;
        activeIdx = idx;

        meta.forEach((m, i) => {
          const p = papers[i];
          const past = idx < 0 ? true : i < idx;
          const isNext = i === idx;
          m.card.classList.toggle('is-past', past);
          m.card.classList.toggle('is-next', isNext);
          m.daysEl.hidden = past;
          m.doneEl.hidden = !past;
          const tags = [isNext ? 'Next exam' : past ? 'Completed' : 'ICSE 2027'];
          if (i > 0) tags.push(gapText(p.gap));
          else tags.push('Exams begin');
          tags.push(`${i + 1} of ${total}`);
          m.eyebrow.textContent = tags.join(' · ');
        });

        if (scrollNow) {
          const targetIdx = idx >= 0 ? idx : total - 1;
          requestAnimationFrame(() => {
            if (targetIdx > 0 && !reducedMotion()) {
              scrollToCard(targetIdx - 1, false);
              syncCenter();
              requestAnimationFrame(() => scrollToCard(targetIdx, true));
            } else {
              scrollToCard(targetIdx, false);
              syncCenter();
            }
          });
        }
        return idx;
      };

      const updateCountdowns = (t) => {
        papers.forEach((p, i) => {
          if (p.startMs <= t) return;
          const target = p.readMs > t ? p.readMs : p.startMs;
          const left = Math.max(0, Math.floor((target - t) / 1000));
          const c = meta[i].cell;
          c.days.textContent = Math.floor(left / 86400);
          c.hours.textContent = pad(Math.floor(left % 86400 / 3600));
          c.mins.textContent = pad(Math.floor(left % 3600 / 60));
          c.secs.textContent = pad(left % 60);
        });
      };

      box.hidden = false;
      syncActive(now(), true);

      const tick = () => {
        if (sig.aborted) { clearInterval(examTimer); examTimer = 0; return; }
        const t = now();
        const idx = syncActive(t, true);
        updateCountdowns(t);
        if (idx < 0) { clearInterval(examTimer); examTimer = 0; }
      };
      examTimer = setInterval(tick, 1000);
      tick();
    } catch (e) { /* no countdown if the file is missing or invalid */ }
  }


  /* ---------- "filters on" reminder: shown while a search or filter is active and the result line is scrolled away ---------- */
  const flag = document.createElement('button');
  flag.type = 'button'; flag.className = 'pill glass filter-flag'; flag.hidden = true;
  flag.setAttribute('data-act', 'reset');
  document.body.appendChild(flag);
  flag.addEventListener('click', () => { resetAll(); $('#library').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });
  let flagRaf = 0;
  function checkFlag() {
    flagRaf = 0;
    const on = filtering() && el.count.getBoundingClientRect().bottom < 0 && !Viewer.isOpen();
    if (on) flag.innerHTML = `<b>${el.grid.querySelectorAll('.card').length}</b> shown, filters on<span>Clear</span>`;
    flag.hidden = !on;
  }
  const queueFlag = () => { if (!flagRaf) flagRaf = requestAnimationFrame(checkFlag); };
  addEventListener('scroll', queueFlag, { passive: true });
  addEventListener('resize', queueFlag);
  new MutationObserver(queueFlag).observe(el.grid, { childList: true });
  addEventListener('viewer:close', queueFlag);

  /* ---------- back to top: appears once the end of all resources has scrolled into view ---------- */
  const topBtn = $('#toTop');
  if (topBtn) {
    let raf = 0, shown = false;
    const setShown = (on) => {
      if (on === shown) return;
      shown = on;
      topBtn.classList.toggle('on', on);
      topBtn.setAttribute('aria-hidden', on ? 'false' : 'true');
      topBtn.tabIndex = on ? 0 : -1;
      document.body.classList.toggle('to-top-on', on);
    };
    const checkTop = () => {
      raf = 0;
      const g = el.grid.getBoundingClientRect();
      const endReached = el.grid.children.length > 0 && g.bottom <= innerHeight + 40;   // last card is on screen, footer not needed
      setShown(endReached && scrollY > innerHeight * 0.5);
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(checkTop); };
    addEventListener('scroll', queue, { passive: true });
    addEventListener('resize', queue);
    new MutationObserver(queue).observe(el.grid, { childList: true });   // filters, sort and search change the grid length
    topBtn.addEventListener('click', () => {
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    });
    queue();
  }

  /* ---------- Student Hub announcement banner ---------- */
  const hubBanner = document.getElementById('hubBanner');
  let hubSeen = false;
  try { hubSeen = !!localStorage.getItem('icse:hubBannerDismissed'); } catch { /* storage blocked: show the banner, never stop the page */ }
  if (hubBanner && !hubSeen) {
    hubBanner.hidden = false;
    document.getElementById('hubBannerClose')?.addEventListener('click', () => {
      hubBanner.hidden = true;
      try { localStorage.setItem('icse:hubBannerDismissed', '1'); } catch {}
    });
  }
  
  /* ---------- init ---------- */
  (async function init() {
    $('#backLink').href = CFG.portfolioUrl;
    $('#notice').textContent = CFG.notice;
    state.sort = store.get('icse:sort', 'recent');
    if (!VALID_SORTS.includes(state.sort)) state.sort = 'recent';
    renderQuick();
    if (!(await load())) return;
    readStartFilters();
    renderAll();
    document.documentElement.classList.add('js-ready');
    syncFromUrl(true);
    loadCounts();
    loadExams();
  })();
})();

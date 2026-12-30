// Student Hub (acc/index.html): Signed-in-only Account, Daily/Weekly/Monthly/All-Time Leaderboards,
// Short Nicknames (synced in users/{uid}.prefs.nick), and Async Paper Duels with Claim-Lock Stranger Lobby.
(() => {
  'use strict';
  const root = window;
  const FBCFG = root.ICSE_FIREBASE || {};
  const CFG = root.ICSE_CONFIG || {};
  const $ = (id) => document.getElementById(id);

  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }
  };

  const K = {
    saved: 'icse:saved',
    hist: 'icse:exam:history',
    duels: 'icse:duels:mine',
    subjects: 'icse:subjects',
    goals: 'icse:goals',
    lbCache: 'icse:lb:cache:',
    lobbyCache: 'icse:duel:lobby'
  };

  const LB_CACHE_MS = 5 * 60 * 1000;      // 5-minute leaderboard cache
  const LOBBY_CACHE_MS = 2 * 60 * 1000;   // 2-minute stranger lobby cache
  const CLAIM_TTL_SEC = 4 * 3600;         // 4-hour Claim-Lock timeout
  const LOBBY_TTL_SEC = 7 * 86400;        // 7-day stale lobby entry expiry
  const NICK_RE = /^[A-Za-z0-9_-]{3,20}$/;

  const DB_BASE = FBCFG.projectId
    ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FBCFG.projectId)}/databases/(default)/documents`
    : '';

  const pad2 = (n) => String(n).padStart(2, '0');
  const dailyBoardId = () => {
    const d = new Date();
    return `d-${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };
  const weeklyBoardId = () => {
    const d = new Date();
    const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
    return `w-${utc.getUTCFullYear()}-W${pad2(week)}`;
  };
  const monthlyBoardId = () => {
    const d = new Date();
    return `m-${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  };
  const boardIdFor = (period) => (
    period === 'daily' ? dailyBoardId() :
    period === 'weekly' ? weeklyBoardId() :
    period === 'monthly' ? monthlyBoardId() : 'global'
  );
  const boardStartMs = (period) => {
    const now = new Date();
    if (period === 'daily') return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (period === 'weekly') {
      const day = now.getDay() || 7;
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - (day - 1)).getTime();
    }
    if (period === 'monthly') return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return 0;
  };
  const BOARD_LABEL = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', global: 'All-Time' };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtLeft = (min) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`);
  const humanize = (rid) => String(rid || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
  const fmtMin = (ms) => {
    if (!(Number(ms) > 0)) return 'not recorded';
    const m = Math.max(1, Math.round((Number(ms) || 0) / 60000));
    const h = Math.floor(m / 60), r = m % 60;
    return h && r ? `${h}h ${r}m` : h ? `${h}h` : `${r}m`;
  };
  const toMs = (ts) => {
    const n = Number(ts) || 0;
    return n > 0 && n < 1e12 ? n * 1000 : n;
  };

  function toast(msg, ms) {
    let host = $('toasts');
    if (!host) { host = document.createElement('div'); host.id = 'toasts'; host.setAttribute('role', 'status'); document.body.appendChild(host); }
    const err = /(could not|can.t |cannot|failed|pick |enter |use 3|add a |already|no longer|not found|only an|try again)/i.test(msg);
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = msg; t.title = 'Tap to dismiss';
    t.addEventListener('click', () => t.remove());
    host.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 280); }, ms || (err ? 7000 : 3200));
  }

  /* ---------- Firestore REST helpers (all authenticated — 0 guest reads) ---------- */
  function toFsVal(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (typeof v === 'object') {
      const fields = {};
      Object.entries(v).forEach(([k, val]) => { fields[k] = toFsVal(val); });
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  }

  function fromFsVal(v) {
    if (!v || typeof v !== 'object') return null;
    if ('nullValue' in v) return null;
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('booleanValue' in v) return v.booleanValue;
    if (v.mapValue && v.mapValue.fields) {
      const o = {};
      Object.entries(v.mapValue.fields).forEach(([k, val]) => { o[k] = fromFsVal(val); });
      return o;
    }
    return null;
  }

  function fromFsDoc(doc) {
    const out = {};
    Object.entries((doc && doc.fields) || {}).forEach(([k, v]) => { out[k] = fromFsVal(v); });
    return out;
  }

  const isVerifyPending = () => !!(root.Account && root.Account.status && root.Account.status() === 'verify');
  function ensureVerified(msg) {
    if (!isVerifyPending()) return true;
    toast(msg || 'Verify your email first. Open Account settings to resend the link.');
    return false;
  }
  function verifyPromptHtml(msg, markerAttr, retryAttr) {
    return `<div class="acc-empty" ${markerAttr}>
      <p>${msg}</p>
      <div class="acc-gate-acts" style="margin-top:12px">
        <button class="btn btn-primary" type="button" data-open-verify-settings>Account settings</button>
        <button class="btn" type="button" ${retryAttr}>Try again</button>
      </div>
    </div>`;
  }

  async function authHeaders(json) {
    const A = root.Account;
    if (!A || !A.getToken) throw new Error('Please sign in first.');
    if (isVerifyPending()) {
      const err = new Error('Verify your email first to continue.');
      err.status = 403;
      throw err;
    }
    const token = await A.getToken();
    if (!token) {
      const err = new Error('Please sign in and verify your email first.');
      err.status = 403;
      throw err;
    }
    const h = { Authorization: `Bearer ${token}` };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }

  /* ---------- Nickname helpers ---------- */
  const NICK_WORDS = ['Centum', 'Litmus', 'Catalyst', 'Vernier', 'Vector', 'Proton', 'Syntax', 'Newton', 'Kelvin', 'Quantum'];
  function suggestNick() {
    const w = NICK_WORDS[Math.floor(Math.random() * NICK_WORDS.length)];
    const n = 10 + Math.floor(Math.random() * 90);
    return `${w}_${n}`;
  }
  function currentNick() {
    const n = root.Account && root.Account.nick ? root.Account.nick() : '';
    return NICK_RE.test(n) ? n : '';
  }
  function requireNick() {
    const n = currentNick();
    if (n) return n;
    toast('Pick a short nickname first (3–20 letters/numbers) on the Account tab.');
    setTab('account');
    const inp = $('nickInput');
    if (inp) { if (!inp.value) inp.value = suggestNick(); if (!(matchMedia && matchMedia('(pointer: coarse)').matches)) inp.focus(); }
    return '';
  }

  /* ---------- State ---------- */
  let resourcesById = new Map();
  let subjectsById = new Map();
  let subjectsList = [];
  let subjectAccent = new Map();
  let examBySubject = new Map();
  let readySort = 'priority';
  let readyDirty = false;
  let lbBoard = 'daily';
  let lbSort = 'xp';
  let lbData = {};
  let lobbyData = {};
  let activeDuel = null;
  let activeDuelCode = '';
  let pendingDuelCode = new URLSearchParams(location.search).get('duel') || '';
  let bootedSignedIn = false;

  const utcDay = (ds) => {
    const [y, m, dd] = String(ds || '').split('-').map(Number);
    return (y && m && dd) ? Date.UTC(y, m - 1, dd) / 86400000 : NaN;
  };
  const todayUtcDay = () => {
    const d = new Date();
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  };

  async function loadResources() {
    try {
      const [resR, exR] = await Promise.all([
        fetch(CFG.dataUrl || '/data/resources.json'),
        fetch('/data/exams.json').catch(() => null)
      ]);
      if (resR && resR.ok) {
        const data = await resR.json();
        const subSel = $('lobbySubjectFilter');
        subjectsList = [];
        (data.subjects || []).forEach((s) => {
          if (!s || !s.id) return;
          subjectsList.push(s);
          subjectsById.set(s.id, s.name || s.id);
          if (s.accent) subjectAccent.set(s.id, s.accent);
          if (subSel) {
            const opt = document.createElement('option');
            opt.value = s.id;
            opt.textContent = s.name || s.id;
            subSel.appendChild(opt);
          }
        });
        (data.resources || []).forEach((r) => { if (r && r.id) resourcesById.set(r.id, r); });
      }
      if (exR && exR.ok) {
        const ex = await exR.json();
        const tz = ex.timezone || '+05:30';
        (ex.papers || []).forEach((p) => {
          if (!p || !p.date || !Array.isArray(p.siteSubjects)) return;
          const startMs = Date.parse(`${p.date}T${p.time || '10:15'}:00${tz}`);
          const [y, m, dd] = String(p.date).split('-').map(Number);
          const label = (y && m && dd) ? new Date(y, m - 1, dd).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : p.date;
          p.siteSubjects.forEach((sid) => {
            const prev = examBySubject.get(sid);
            if (!prev || startMs < prev.startMs) examBySubject.set(sid, { date: p.date, dayKey: utcDay(p.date), startMs, label, subject: p.subject });
          });
        });
      }
    } catch { /* offline */ }
  }

  const paperTitle = (rid) => (resourcesById.get(rid) && resourcesById.get(rid).title) || humanize(rid);
  const paperSubject = (rid) => (resourcesById.get(rid) && resourcesById.get(rid).subject) || '';

  /* ---------- Signed-in-only Gate ---------- */
  // Nothing from the previous account should still be on screen or in memory after signing out
  function resetHub() {
    activeDuel = null; lbData = {};
    Object.keys(lobbyData).forEach((k) => { delete lobbyData[k]; });
    ['duelFocus', 'duelCreatedBox', 'duelQrWrap'].forEach((id) => { const el = $(id); if (el) { el.hidden = true; if (id !== 'duelCreatedBox') el.innerHTML = ''; } });
    ['strangerLobbyList', 'myDuelsList', 'examHistoryList', 'lbBody', 'lbPodium'].forEach((id) => { const el = $(id); if (el) el.innerHTML = ''; });
    try {
      Object.keys(localStorage).filter((k) => k === K.lobbyCache || k.indexOf(K.lbCache) === 0).forEach((k) => localStorage.removeItem(k));
    } catch { /* storage unavailable */ }
  }

  function syncGate() {
    const isSignedIn = !!(root.Account && root.Account.signedIn());
    $('guestGate').hidden = isSignedIn;
    $('hubContent').hidden = !isSignedIn;
    const inv = $('guestGate') && $('gateInvite');
    if (inv) { inv.hidden = isSignedIn || !pendingDuelCode; inv.textContent = pendingDuelCode ? `You have been invited to a paper duel (code ${pendingDuelCode.toUpperCase()}). Sign in or create a free account to see it.` : ''; }
    if (!isSignedIn) { bootedSignedIn = false; resetHub(); return; }

    renderAccount();
    if (!bootedSignedIn) {
      bootedSignedIn = true;
      setTimeout(refreshMyDuels, 1500);
      if (pendingDuelCode) {
        const code = pendingDuelCode;
        pendingDuelCode = '';
        openDuel(code);
      } else {
        const h = location.hash.replace('#', '');
        setTab(panels[h] ? h : 'account');
      }
    }
  }

  $('btnGateSignUp').addEventListener('click', () => root.Account && root.Account.open('signup', 'Create a free account to join the Student Hub.'));
  $('btnGateLogIn').addEventListener('click', () => root.Account && root.Account.open('login', 'Sign in to access Leaderboards and Duels.'));

  /* ---------- Tabs ---------- */
  const tabs = [...document.querySelectorAll('.acc-tab')];
  const panels = { account: $('panelAccount'), leaderboard: $('panelLeaderboard'), duels: $('panelDuels') };

  function setTab(name) {
    if (!panels[name]) name = 'account';
    tabs.forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.setAttribute('tabindex', on ? '0' : '-1');
    });
    Object.entries(panels).forEach(([k, el]) => { if (el) el.hidden = k !== name; });
    if (location.hash !== '#' + name && !new URLSearchParams(location.search).get('duel')) {
      history.replaceState(null, '', '#' + name);
    }
    if (!root.Account || !root.Account.signedIn()) return;
    if (name === 'leaderboard') loadLeaderboard(false);
    if (name === 'duels') { renderMyDuels(); loadLobby(false); }
  }

  tabs.forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  document.querySelector('.acc-tabs').addEventListener('keydown', (e) => {
    const i = tabs.findIndex((b) => b.classList.contains('on'));
    const n = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (n < 0) return;
    e.preventDefault(); setTab(tabs[n].dataset.tab); tabs[n].focus();
  });
  root.addEventListener('hashchange', () => { const h = location.hash.replace('#', ''); if (panels[h] && root.Account && root.Account.signedIn()) setTab(h); });

  /* ---------- Local stats ---------- */
  function computeStreak(history) {
    // whole calendar days, so sorting is numeric; a streak ends unless it reaches today or yesterday
    const dayNo = (ms) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000; };
    const days = [...new Set(history.map((a) => dayNo(toMs(a.at))))].sort((a, b) => b - a);
    if (!days.length || dayNo(Date.now()) - days[0] > 1) return 0;
    let n = 1;
    while (n < days.length && days[n - 1] - days[n] === 1) n++;
    return n;
  }

  function localStats(period) {
    const since = period ? boardStartMs(period) : 0;
    const allHist = (LS.get(K.hist, []) || []).filter((a) => a && a.rid);
    const hist = since ? allHist.filter((a) => toMs(a.at) >= since) : allHist;
    const saved = LS.get(K.saved, []) || [];
    const allDuels = LS.get(K.duels, []) || [];
    const duels = since ? allDuels.filter((d) => toMs(d.at) >= since) : allDuels;
    const uid = root.Account && root.Account.uid ? root.Account.uid() : null;
    const wins = duels.filter((d) => d.status === 'done' && d.winnerUid && uid && d.winnerUid === uid).length;
    const played = duels.filter((d) => d.status === 'done' && uid && (d.cUid === uid || d.oUid === uid || d.winnerUid === uid)).length;
    const st = computeStreak(allHist);
    const xp = hist.length * 50 + wins * 30 + played * 15 + (period && period !== 'global' ? 0 : st * 10);
    return { hist, saved, duels, ex: hist.length, dw: wins, st, xp };
  }

  /* ---------- Account tab ---------- */
  function renderAccount() {
    const A = root.Account;
    const u = A && A.user ? A.user() : null;
    if (!u) return;
    const stats = localStats();
    const nick = currentNick();

    const needVerify = !!(A.status && A.status() === 'verify');
    $('verifyNote').hidden = !needVerify;
    $('kpiXp').textContent = stats.xp;
    $('kpiExams').textContent = stats.ex;
    $('kpiWins').textContent = stats.dw;
    $('kpiSaved').textContent = stats.saved.length;

    const av = $('profileAvatar');
    av.textContent = '';
    $('profileName').textContent = nick || u.name || (u.email ? u.email.split('@')[0] : 'Student');
    $('profileEmail').textContent = u.email || '';
    const st = A.status ? A.status() : 'synced';
    syncStatusBadge(st);
    if (u.photo) {
      const img = document.createElement('img');
      img.src = u.photo; img.alt = ''; img.referrerPolicy = 'no-referrer';
      av.appendChild(img);
    } else {
      av.textContent = (nick || u.name || u.email || '?').trim().charAt(0).toUpperCase();
    }

    if (nick && document.activeElement !== $('nickInput')) $('nickInput').value = nick;
    $('duelCreatorName').value = nick;
    $('duelWho').textContent = nick || 'no nickname yet';

    // Exam history list + Duel selector
    const hl = $('examHistoryList');
    const sel = $('duelAttemptSelect');
    const prevSel = sel.value;
    sel.innerHTML = '<option value="">Select a finished timed exam…</option>';

    if (!stats.hist.length) {
      hl.innerHTML = '<p class="acc-empty">No completed timed exams yet. Finish any timed paper to track scores and challenge friends or strangers.</p>';
    } else {
      hl.innerHTML = stats.hist.slice(0, 8).map((a) => {
        const scored = Number.isFinite(a.score);
        const score = scored ? `${a.score}/${a.total || a.max || 80}` : 'No score yet. Add it in History to use it in a duel';
        const used = a.usedMs ? fmtMin(a.usedMs) : '';
        return `<div class="acc-row">
          <div class="acc-row-main">
            <span class="acc-row-title">${esc(a.title || paperTitle(a.rid))}</span>
            <span class="acc-row-sub">${esc(score)}${used ? ' · ' + esc(used) : ''}</span>
          </div>
          <button class="btn" type="button" data-challenge="${esc(a.id)}" ${scored ? '' : 'disabled title="Add a score to this attempt in History first"'}>Duel</button>
        </div>`;
      }).join('');

      stats.hist.filter((a) => Number.isFinite(a.score)).slice(0, 30).forEach((a) => {
        const opt = document.createElement('option');
        opt.value = a.id;
        const sc = Number.isFinite(a.score) ? ` (${a.score}/${a.total || a.max || 80})` : '';
        opt.textContent = `${a.title || paperTitle(a.rid)}${sc}`;
        sel.appendChild(opt);
      });
      if (prevSel) sel.value = prevSel;

      hl.querySelectorAll('[data-challenge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          sel.value = btn.dataset.challenge;
          if (!sel.value) { toast('Add a score to this attempt in History first, then start the duel.'); return; }
          syncAttemptFields();
          setTab('duels');
        });
      });
    }

    syncAttemptFields();
    renderMySubjects();
    renderReadiness();
    syncLobbySubjectOption();
    const sl = $('savedList');
    if (!stats.saved.length) {
      sl.innerHTML = '<p class="acc-empty">No bookmarked papers yet.</p>';
    } else {
      sl.innerHTML = stats.saved.slice(0, 8).map((rid) => `
        <a class="acc-row" href="/?file=${encodeURIComponent(rid)}">
          <div class="acc-row-main">
            <span class="acc-row-title">${esc(paperTitle(rid))}</span>
            <span class="acc-row-sub">Open in reader &rarr;</span>
          </div>
        </a>`).join('');
    }
  }

  /* ---------- My Subjects & Target Score Readiness ---------- */
  const readMySubjects = () => {
    if (root.Account && root.Account.subjects) return root.Account.subjects();
    const s = LS.get(K.subjects, []);
    return Array.isArray(s) ? [...new Set(s.filter((x) => typeof x === 'string'))].sort() : [];
  };
  const saveMySubjects = (list) => {
    if (root.Account && root.Account.setSubjects) return root.Account.setSubjects(list);
    const clean = [...new Set((list || []).filter((x) => typeof x === 'string'))].sort();
    try { clean.length ? localStorage.setItem(K.subjects, JSON.stringify(clean)) : localStorage.removeItem(K.subjects); } catch { /* ignore */ }
    root.dispatchEvent(new CustomEvent('icse:pref', { detail: { key: 'subjects', value: clean } }));
    return clean;
  };
  const readGoals = () => {
    if (root.Account && root.Account.goals) return root.Account.goals();
    const g = LS.get(K.goals, {});
    return (g && typeof g === 'object' && !Array.isArray(g)) ? g : {};
  };
  const saveGoal = (sid, pct) => {
    if (root.Account && root.Account.setGoal) return root.Account.setGoal(sid, pct);
    const g = Object.assign({}, readGoals());
    if (pct == null || String(pct).trim() === '') delete g[sid];
    else {
      const n = Math.round(Number(pct));
      if (!Number.isFinite(n) || n < 1 || n > 100) return null;
      g[sid] = n;
    }
    try { Object.keys(g).length ? localStorage.setItem(K.goals, JSON.stringify(g)) : localStorage.removeItem(K.goals); } catch { /* ignore */ }
    root.dispatchEvent(new CustomEvent('icse:pref', { detail: { key: 'goals', value: g } }));
    return g;
  };

  function syncLobbySubjectOption() {
    const subSel = $('lobbySubjectFilter');
    if (!subSel) return;
    const mine = readMySubjects();
    let opt = subSel.querySelector('option[value="__mine__"]');
    if (mine.length) {
      if (!opt) {
        opt = document.createElement('option');
        opt.value = '__mine__';
        subSel.insertBefore(opt, subSel.children[1] || null);
      }
      opt.textContent = `My subjects (${mine.length})`;
    } else if (opt) {
      if (subSel.value === '__mine__') subSel.value = '';
      opt.remove();
    }
  }

  function renderMySubjects() {
    const host = $('mySubjectsList');
    const cnt = $('mySubjectsCount');
    if (!host) return;
    if (!subjectsList.length) {
      host.innerHTML = '<p class="acc-empty">No subjects loaded yet.</p>';
      return;
    }
    const validIds = new Set(subjectsList.map((s) => s.id));
    const selected = readMySubjects().filter((id) => validIds.has(id));
    const selSet = new Set(selected);
    if (cnt) cnt.textContent = selected.length ? `${selected.length} of ${subjectsList.length} selected` : `All ${subjectsList.length} shown`;

    host.innerHTML = subjectsList.map((s) => {
      const on = selSet.has(s.id);
      const color = s.accent || '#888';
      return `<button type="button" class="subj-pick${on ? ' on' : ''}" data-pick-subj="${esc(s.id)}" aria-pressed="${on}" style="--accent:${esc(color)}">` +
        `<i class="subj-dot" aria-hidden="true"></i><span>${esc(s.name || s.id)}</span>` +
        (on ? `<span class="subj-chk" aria-hidden="true">✓</span>` : '') +
        `</button>`;
    }).join('');
  }

  const subjListEl = $('mySubjectsList');
  if (subjListEl) {
    subjListEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pick-subj]');
      if (!b) return;
      const sid = b.dataset.pickSubj;
      const cur = new Set(readMySubjects());
      cur.has(sid) ? cur.delete(sid) : cur.add(sid);
      saveMySubjects([...cur]);
      renderMySubjects();
      renderReadiness();
      syncLobbySubjectOption();
      if (panels.duels && !panels.duels.hidden) renderLobby();
    });
  }
  const btnSubjAll = $('btnSubjAll');
  if (btnSubjAll) btnSubjAll.addEventListener('click', () => {
    saveMySubjects(subjectsList.map((s) => s.id));
    renderMySubjects(); renderReadiness(); syncLobbySubjectOption();
    toast('All subjects selected');
  });
  const btnSubjClear = $('btnSubjClear');
  if (btnSubjClear) btnSubjClear.addEventListener('click', () => {
    saveMySubjects([]);
    renderMySubjects(); renderReadiness(); syncLobbySubjectOption();
    if (panels.duels && !panels.duels.hidden) renderLobby();
    toast('Subject filter cleared (showing all)');
  });

  function computeReadiness() {
    const validIds = new Set(subjectsList.map((s) => s.id));
    const chosen = readMySubjects().filter((id) => validIds.has(id));
    const targetList = chosen.length ? subjectsList.filter((s) => chosen.includes(s.id)) : subjectsList;
    const goals = readGoals();
    const hist = (LS.get(K.hist, []) || []).filter((a) => a && a.rid);
    const bySub = new Map();

    // Sort newest first so index 0 is latest scored attempt
    hist.slice().sort((a, b) => toMs(b.at) - toMs(a.at)).forEach((a) => {
      const total = a.total > 0 ? Number(a.total) : (a.max > 0 ? Number(a.max) : 0);
      if (!Number.isFinite(a.score) || !(total > 0)) return;
      const sid = a.subject || paperSubject(a.rid);
      if (!sid) return;
      const pct = Math.max(0, Math.min(100, (Number(a.score) / total) * 100));
      if (!bySub.has(sid)) bySub.set(sid, []);
      bySub.get(sid).push(pct);
    });

    const today = todayUtcDay();
    return targetList.map((s) => {
      const scores = bySub.get(s.id) || [];
      const count = scores.length;
      const avg = count ? scores.reduce((sum, x) => sum + x, 0) / count : null;
      const trend = count >= 2 ? scores[0] - scores[1] : null;
      const goal = Number.isFinite(Number(goals[s.id])) && Number(goals[s.id]) >= 1 ? Math.round(Number(goals[s.id])) : null;
      const gap = (avg != null && goal != null) ? avg - goal : null;
      const ex = examBySubject.get(s.id) || null;
      const daysLeft = ex && Number.isFinite(ex.dayKey) ? Math.round(ex.dayKey - today) : null;
      return { id: s.id, name: s.name || s.id, accent: s.accent || '#888', count, avg, trend, goal, gap, ex, daysLeft };
    });
  }

  function statusForRow(r, goalOverride) {
    const goal = goalOverride === undefined ? r.goal : goalOverride;
    if (r.avg != null && goal != null) {
      const diff = Math.round(r.avg - goal);
      if (diff >= 0) return { cls: 'ok', text: diff === 0 ? `On ${goal}% target` : `+${diff}% ahead of ${goal}%` };
      return { cls: diff <= -10 ? 'bad' : 'warn', text: `${Math.abs(diff)}% below ${goal}% goal` };
    }
    if (r.avg != null) return { cls: 'dim', text: `${r.count} scored paper${r.count === 1 ? '' : 's'} · set a goal` };
    if (goal != null) return { cls: 'dim', text: `Goal: ${goal}% · no scored papers yet` };
    return { cls: 'dim', text: 'No scored attempts yet' };
  }

  function updateReadyInsight(rows) {
    const el = $('readyInsight');
    if (!el) return;
    const below = rows.filter((r) => r.gap != null && r.gap < 0).sort((a, b) => a.gap - b.gap);
    const targeted = rows.filter((r) => r.gap != null);
    if (below.length) {
      const w = below[0];
      const exNote = w.daysLeft != null && w.daysLeft >= 0 ? ` · exam in ${w.daysLeft}d` : '';
      el.textContent = `Focus: ${w.name} (${Math.round(w.avg)}% vs ${w.goal}% goal${exNote})`;
    } else if (targeted.length) {
      el.textContent = `On track! ${targeted.length} targeted subject${targeted.length === 1 ? '' : 's'} meet or beat your goal.`;
    } else {
      el.textContent = 'Set target % goals and finish timed exams to track your readiness per subject.';
    }
  }

  function renderReadiness(force) {
    const host = $('readyGrid');
    if (!host) return;
    if (!force && host.contains(document.activeElement) && document.activeElement.classList.contains('ready-goal-in')) {
      readyDirty = true;
      return;
    }
    readyDirty = false;
    if (!subjectsList.length) {
      host.innerHTML = '<p class="acc-empty">No subjects loaded yet.</p>';
      return;
    }
    const rows = computeReadiness();
    updateReadyInsight(rows);

    const examRank = (r) => (r.daysLeft != null && r.daysLeft >= 0 ? r.daysLeft : (r.daysLeft != null ? 9000 + r.daysLeft : 9999));
    rows.sort((a, b) => {
      if (readySort === 'exam') return examRank(a) - examRank(b) || a.name.localeCompare(b.name);
      if (readySort === 'score') {
        const sa = a.avg != null ? a.avg : 999, sb = b.avg != null ? b.avg : 999;
        return sa - sb || examRank(a) - examRank(b);
      }
      // priority: biggest gap below goal -> goal set with no score -> lowest avg without goal -> unscored without goal
      const tier = (r) => (r.gap != null && r.gap < 0 ? 0 : r.goal != null && r.avg == null ? 1 : r.avg != null && r.goal == null ? 2 : r.gap != null ? 3 : 4);
      const ta = tier(a), tb = tier(b);
      if (ta !== tb) return ta - tb;
      if (ta === 0) return a.gap - b.gap || examRank(a) - examRank(b);
      if (ta === 2) return a.avg - b.avg || examRank(a) - examRank(b);
      if (ta === 3) return a.gap - b.gap || examRank(a) - examRank(b);
      return examRank(a) - examRank(b) || a.name.localeCompare(b.name);
    });

    host.innerHTML = rows.map((r) => {
      const avgTxt = r.avg != null ? `${Math.round(r.avg)}%` : '—';
      const trendHtml = r.trend != null
        ? (() => {
            const tr = Math.round(r.trend);
            const cls = tr > 0 ? 'up' : tr < 0 ? 'down' : 'flat';
            const arrow = tr > 0 ? '↑ +' : tr < 0 ? '↓ ' : '→ ';
            return `<span class="ready-trend ${cls}" title="Change vs previous scored attempt">${arrow}${tr}%</span>`;
          })()
        : '';
      const exTxt = r.daysLeft != null
        ? (r.daysLeft < 0 ? 'Done' : r.daysLeft === 0 ? 'Today' : `In ${r.daysLeft}d`)
        : '';
      const exTitle = r.ex ? `Board exam: ${r.ex.subject} (${r.ex.label})` : '';
      const st = statusForRow(r);
      const fillW = r.avg != null ? Math.max(0, Math.min(100, r.avg)) : 0;
      const tickHtml = r.goal != null
        ? `<i class="ready-goal-mark" style="left:${r.goal}%" title="Goal: ${r.goal}%"></i>`
        : '';
      return `<article class="ready-card" data-sid="${esc(r.id)}" style="--accent:${esc(r.accent)}">` +
        `<div class="ready-top">` +
        `<a class="ready-subj" href="/?subject=${encodeURIComponent(r.id)}" title="Open ${esc(r.name)} resources"><i class="subj-dot" aria-hidden="true"></i><span>${esc(r.name)}</span></a>` +
        (exTxt ? `<span class="ready-days${r.daysLeft != null && r.daysLeft >= 0 && r.daysLeft <= 14 ? ' soon' : ''}" title="${esc(exTitle)}">${esc(exTxt)}</span>` : '') +
        `</div>` +
        `<div class="ready-mid">` +
        `<div class="ready-stat"><strong>${esc(avgTxt)}</strong>${trendHtml}</div>` +
        `<label class="ready-goal-lbl"><span>Goal</span><input class="ready-goal-in" type="number" min="1" max="100" step="1" inputmode="numeric" value="${r.goal != null ? r.goal : ''}" placeholder="%" aria-label="Target score percentage for ${esc(r.name)}"></label>` +
        `</div>` +
        `<div class="ready-bar" aria-hidden="true"><i class="ready-fill" style="width:${fillW}%"></i>${tickHtml}</div>` +
        `<p class="ready-foot ${st.cls}" data-status>${esc(st.text)}</p>` +
        `</article>`;
    }).join('');
  }

  const readySortSeg = $('readySortSeg');
  if (readySortSeg) {
    readySortSeg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rsort]');
      if (!b) return;
      readySort = b.dataset.rsort;
      readySortSeg.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('on', x === b));
      renderReadiness(true);
    });
  }

  const readyGridEl = $('readyGrid');
  if (readyGridEl) {
    const previewGoal = (input) => {
      const card = input.closest('.ready-card');
      if (!card) return;
      const sid = card.dataset.sid;
      const raw = input.value.trim();
      const val = raw === '' ? null : Math.max(1, Math.min(100, Math.round(Number(raw))));
      const row = computeReadiness().find((x) => x.id === sid);
      if (!row) return;
      const bar = card.querySelector('.ready-bar');
      if (bar) {
        let mk = bar.querySelector('.ready-goal-mark');
        if (val != null && Number.isFinite(val)) {
          if (!mk) { mk = document.createElement('i'); mk.className = 'ready-goal-mark'; bar.appendChild(mk); }
          mk.style.left = `${val}%`;
          mk.title = `Goal: ${val}%`;
        } else if (mk) mk.remove();
      }
      const stEl = card.querySelector('[data-status]');
      if (stEl) {
        const st = statusForRow(row, Number.isFinite(val) ? val : null);
        stEl.className = `ready-foot ${st.cls}`;
        stEl.textContent = st.text;
      }
    };
    const commitGoal = (input) => {
      const card = input.closest('.ready-card');
      if (!card) return;
      const sid = card.dataset.sid;
      const raw = input.value.trim();
      if (raw === '') { saveGoal(sid, null); updateReadyInsight(computeReadiness()); return; }
      const n = Math.round(Number(raw));
      if (!Number.isFinite(n) || n < 1 || n > 100) {
        const clamped = Number.isFinite(n) ? Math.max(1, Math.min(100, n)) : '';
        input.value = clamped;
        if (clamped !== '') saveGoal(sid, clamped);
      } else {
        input.value = n;
        saveGoal(sid, n);
      }
      previewGoal(input);
      updateReadyInsight(computeReadiness());
    };
    readyGridEl.addEventListener('input', (e) => { if (e.target.classList.contains('ready-goal-in')) previewGoal(e.target); });
    readyGridEl.addEventListener('change', (e) => { if (e.target.classList.contains('ready-goal-in')) commitGoal(e.target); });
    readyGridEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList.contains('ready-goal-in')) e.target.blur(); });
    readyGridEl.addEventListener('focusout', (e) => {
      if (!e.target.classList.contains('ready-goal-in')) return;
      setTimeout(() => {
        if (readyDirty && !readyGridEl.contains(document.activeElement)) renderReadiness(true);
      }, 0);
    });
  }

  $('btnVerifySettings').addEventListener('click', () => root.Account && root.Account.openSettings());
  $('btnChangeNick').addEventListener('click', () => { setTab('account'); const inp = $('nickInput'); if (inp && !(matchMedia && matchMedia('(pointer: coarse)').matches)) inp.focus(); });
  $('btnAcctSettings').addEventListener('click', () => root.Account && root.Account.openSettings());
  $('btnSignOut').addEventListener('click', () => root.Account && root.Account.logout());
  $('btnSuggestNick').addEventListener('click', () => { $('nickInput').value = suggestNick(); });
  $('nickForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('nickInput').value.trim();
    if (!NICK_RE.test(val)) { toast('Use 3–20 characters: letters, numbers, _ or - only.'); return; }
    if (root.Account && root.Account.setNick && root.Account.setNick(val)) {
      $('duelCreatorName').value = val; $('duelWho').textContent = val;
      toast(`Nickname saved as ${val}`);
    }
  });

  /* ---------- Leaderboards (Daily / Weekly / Monthly / All-Time, authenticated reads) ---------- */
  async function fetchBoard(boardId, force) {
    if (!DB_BASE) return {};
    const cKey = K.lbCache + boardId;
    if (!force) {
      const cached = LS.get(cKey, null);
      if (cached && Date.now() - cached.t < LB_CACHE_MS && cached.v) return cached.v;
    }
    const headers = await authHeaders(false);
    // the all-time board overflows into global-2, -3, -4 once a document holds ~950 students
    const ids = boardId === 'global' ? ['global', 'global-2', 'global-3', 'global-4'] : [boardId];
    const data = {};
    for (const id of ids) {
      const res = await fetch(`${DB_BASE}/leaderboards/${encodeURIComponent(id)}`, { headers, cache: 'no-store' });
      if (res.status === 404) break;
      if (!res.ok) { const err = new Error(`Firestore ${res.status}`); err.status = res.status; throw err; }
      const part = fromFsDoc(await res.json());
      Object.assign(data, part);
      if (Object.keys(part).length < 950) break;
    }
    LS.set(cKey, { t: Date.now(), v: data });
    return data;
  }

  function renderLeaderboard() {
    const uid = root.Account && root.Account.uid ? root.Account.uid() : null;
    const rows = Object.entries(lbData || {})
      .filter(([, v]) => v && typeof v === 'object' && v.n)
      .map(([id, v]) => ({
        uid: id, n: String(v.n),
        xp: Number(v.xp) || 0, ex: Number(v.ex) || 0, dw: Number(v.dw) || 0, st: Number(v.st) || 0
      }))
      .sort((a, b) => (b[lbSort] - a[lbSort]) || (b.xp - a.xp));

    const pod = $('lbPodium'), meEl = $('lbMe');
    const myIdx = uid ? rows.findIndex((r) => r.uid === uid) : -1;
    if (!rows.length) {
      pod.innerHTML = ''; meEl.hidden = true;
      $('lbBody').innerHTML = '<tr><td colspan="6" class="acc-empty">No students on this board yet. Press Sync to take the first place.</td></tr>';
      return;
    }
    // where you stand, even when you are not in the top 100 or not on this board yet
    meEl.hidden = false;
    meEl.textContent = myIdx >= 0 ? `Your rank: #${myIdx + 1} of ${rows.length} · ${rows[myIdx].xp} XP` : 'You are not on this board yet. Press Sync to join it.';

    pod.innerHTML = rows.slice(0, 3).map((r, i) => `
      <div class="pod-card r${i + 1}${uid && r.uid === uid ? ' me' : ''}">
        <span class="pod-rank">#${i + 1} ${i === 0 ? 'Leader' : i === 1 ? 'Runner-up' : 'Third'}</span>
        <span class="pod-name">${esc(r.n)}${uid && r.uid === uid ? ' (You)' : ''}</span>
        <span class="pod-stat">${r.xp} XP · ${r.ex} exams · ${r.dw} duel wins</span>
      </div>`).join('');

    const rowHtml = (r, i) => `
      <tr class="${uid && r.uid === uid ? 'me' : ''}">
        <td>#${i + 1}</td>
        <td>${esc(r.n)}${uid && r.uid === uid ? ' (You)' : ''}</td>
        <td>${r.xp}</td>
        <td>${r.ex}</td>
        <td>${r.dw}</td>
        <td>${r.st}d</td>
      </tr>`;
    let html = rows.slice(0, 100).map(rowHtml).join('');
    if (myIdx >= 100) html += `<tr class="gap"><td colspan="6">\u22ee</td></tr>` + rowHtml(rows[myIdx], myIdx);
    $('lbBody').innerHTML = html;
  }

  const boardLabel = (period) => {
    const d = new Date(), f = (o) => d.toLocaleDateString(undefined, o);
    if (period === 'daily') return `Today, ${f({ day: 'numeric', month: 'short' })}`;
    if (period === 'weekly') { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() || 7) - 1)); return `This week, from Monday ${m.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`; }
    if (period === 'monthly') return f({ month: 'long', year: 'numeric' });
    return 'All time';
  };
  let lbSeq = 0;

  function showLbVerifyPrompt() {
    $('lbPodium').innerHTML = '';
    $('lbMe').hidden = true;
    $('lbBody').innerHTML = `<tr><td colspan="6">${verifyPromptHtml('Verify your email to view and join the leaderboards. Open the link we sent to your inbox, then try again.', 'data-verify-lb', 'data-retry-lb')}</td></tr>`;
    $('lbBody').removeAttribute('aria-busy');
  }

  async function loadLeaderboard(force) {
    const id = boardIdFor(lbBoard);
    const lbl = BOARD_LABEL[lbBoard] || 'All-Time';
    $('btnSyncLb').textContent = `Sync to ${lbl}`;
    $('lbMeta').textContent = `${boardLabel(lbBoard)} · Study XP = 50 per exam + 30 per duel win + 15 per duel played${lbBoard === 'global' ? ' + 10 per streak day' : ''}. Refreshes every few minutes.`;
    if (isVerifyPending()) { showLbVerifyPrompt(); return; }
    $('lbBody').innerHTML = '<tr><td colspan="6" class="acc-empty">Loading leaderboard…</td></tr>';
    $('lbBody').setAttribute('aria-busy', 'true');
    const mine = ++lbSeq;   // switching tabs quickly must not let an older answer replace a newer one
    try {
      const data = await fetchBoard(id, force);
      if (mine !== lbSeq) return;
      lbData = data;
      renderLeaderboard();
    } catch (err) {
      if (mine !== lbSeq) return;
      if (err && err.status === 403) { showLbVerifyPrompt(); return; }
      $('lbMe').hidden = true;
      $('lbBody').innerHTML = '<tr><td colspan="6" class="acc-empty">Could not load the leaderboard. Check your connection and try again. <button class="btn" type="button" data-retry-lb>Try again</button></td></tr>';
    } finally { if (mine === lbSeq) $('lbBody').removeAttribute('aria-busy'); }
  }

  async function syncMyLeaderboard() {
    if (!ensureVerified('Verify your email first to sync to the leaderboards.')) return;
    const nick = requireNick();
    if (!nick) return;
    if (!root.Account || !root.Account.syncLeaderboards) { toast('Account sync not ready yet.'); return; }
    const res = await root.Account.syncLeaderboards({ periods: [lbBoard] });
    if (res && res.reason === 'verify') { toast('Verify your email first to sync to the leaderboards.'); return; }
    if (res && res.reason === 'signed-out') { toast('Please sign in first.'); return; }
    if (res && res.failed) { toast('Sync failed. Check your connection and try again.'); return; }
    if (res && res.synced > 0) {
      await loadLeaderboard(true);
      toast(`${BOARD_LABEL[lbBoard]} leaderboard synced!`);
    } else {
      toast('Nothing new to send yet. Your numbers are already on the board (updates can be sent once a minute).');
    }
  }

  document.querySelectorAll('[data-board]').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('[data-board]').forEach((x) => x.classList.toggle('on', x === b));
      lbBoard = b.dataset.board;
      loadLeaderboard(false);
    });
  });
  document.querySelectorAll('[data-sort]').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('[data-sort]').forEach((x) => x.classList.toggle('on', x === b));
      lbSort = b.dataset.sort;
      renderLeaderboard();
    });
  });
  $('btnSyncLb').addEventListener('click', syncMyLeaderboard);
  $('lbBody').addEventListener('click', (e) => { if (e.target.closest('[data-retry-lb]')) loadLeaderboard(true); });
  $('btnRefreshLb').addEventListener('click', () => loadLeaderboard(true));

  /* ---------- Stranger Lobby (1-doc read + Claim-Lock removal) ---------- */
  async function fetchLobby(force) {
    if (!DB_BASE) return {};
    if (!force) {
      const cached = LS.get(K.lobbyCache, null);
      if (cached && Date.now() - cached.t < LOBBY_CACHE_MS && cached.v) return cached.v;
    }
    const headers = await authHeaders(false);
    const res = await fetch(`${DB_BASE}/stats/duel-lobby`, { headers, cache: 'no-store' });
    if (res.status === 404) {
      LS.set(K.lobbyCache, { t: Date.now(), v: {} });
      return {};
    }
    if (!res.ok) { const err = new Error(`Firestore ${res.status}`); err.status = res.status; throw err; }
    const data = fromFsDoc(await res.json());
    LS.set(K.lobbyCache, { t: Date.now(), v: data });
    return data;
  }

  async function addToLobby(code, item) {
    const headers = await authHeaders(true);
    const url = `${DB_BASE}/stats/duel-lobby?updateMask.fieldPaths=_last&updateMask.fieldPaths=${encodeURIComponent(code)}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ fields: { _last: toFsVal(code), [code]: toFsVal(item) } })
    });
    if (res.ok) {
      lobbyData[code] = item;
      LS.set(K.lobbyCache, { t: Date.now(), v: lobbyData });
    }
    return res.ok;
  }

  async function removeFromLobby(codes) {
    const list = (Array.isArray(codes) ? codes : [codes]).filter((c) => /^[a-z0-9]{6,10}$/.test(c));
    if (!list.length) return;
    const headers = await authHeaders(true);
    const mask = list.map((c) => `updateMask.fieldPaths=${encodeURIComponent(c)}`).join('&');
    const res = await fetch(`${DB_BASE}/stats/duel-lobby?${mask}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ fields: {} })
    });
    if (res.ok) {
      list.forEach((c) => delete lobbyData[c]);
      LS.set(K.lobbyCache, { t: Date.now(), v: lobbyData });
    }
  }

  function renderLobby() {
    const el = $('strangerLobbyList');
    const uid = root.Account && root.Account.uid ? root.Account.uid() : null;
    const subFilter = $('lobbySubjectFilter').value;
    const now = Math.floor(Date.now() / 1000);

    const stale = [];
    const items = Object.entries(lobbyData || {})
      .filter(([code, v]) => {
        if (code === '_last' || !v || typeof v !== 'object' || !v.rid) return false;
        if (now - (Number(v.at) || 0) > LOBBY_TTL_SEC) { stale.push(code); return false; }
        return true;
      })
      .map(([code, v]) => Object.assign({ code }, v))
      .filter((x) => {
        if (!subFilter) return true;
        if (subFilter === '__mine__') return new Set(readMySubjects()).has(x.sub);
        return x.sub === subFilter;
      })
      .sort((a, b) => (b.at || 0) - (a.at || 0));

    if (stale.length) removeFromLobby(stale).catch(() => {});

    if (!items.length) {
      el.innerHTML = '<p class="acc-empty">No open stranger duels right now. Post one from your completed timed exams below!</p>';
      return;
    }

    el.innerHTML = items.slice(0, 25).map((x) => {
      const mine = uid && x.cUid === uid;
      const subName = subjectsById.get(x.sub) || x.sub || '';
      return `<div class="acc-row">
        <div class="acc-row-main">
          <span class="acc-row-title">${esc(paperTitle(x.rid))}</span>
          <span class="acc-row-sub">${esc(x.cName)} scored <strong>${esc(x.cScore)}/${esc(x.total)}</strong> · ${esc(x.mins)} min${subName ? ' · ' + esc(subName) : ''}</span>
        </div>
        ${mine
          ? `<button class="btn" type="button" data-open-duel="${esc(x.code)}">Your Duel</button>`
          : `<button class="btn btn-primary" type="button" data-claim-duel="${esc(x.code)}">Accept &amp; Lock</button>`}
      </div>`;
    }).join('');

    el.querySelectorAll('[data-open-duel]').forEach((b) => b.addEventListener('click', () => openDuel(b.dataset.openDuel)));
    el.querySelectorAll('[data-claim-duel]').forEach((b) => b.addEventListener('click', () => claimDuelByCode(b.dataset.claimDuel)));
  }

  function showLobbyVerifyPrompt() {
    $('strangerLobbyList').innerHTML = verifyPromptHtml('Verify your email to browse and accept stranger duels. Open the link we sent to your inbox, then try again.', 'data-verify-lobby', 'data-retry-lobby');
  }

  async function loadLobby(force) {
    if (isVerifyPending()) { showLobbyVerifyPrompt(); return; }
    $('strangerLobbyList').innerHTML = '<p class="acc-empty">Loading open stranger challenges…</p>';
    try {
      lobbyData = await fetchLobby(force);
      renderLobby();
    } catch (err) {
      if (err && err.status === 403) { showLobbyVerifyPrompt(); return; }
      $('strangerLobbyList').innerHTML = '<p class="acc-empty">Could not load the lobby. Check your connection and try again. <button class="btn" type="button" data-retry-lobby>Try again</button></p>';
    }
  }

  $('lobbySubjectFilter').addEventListener('change', renderLobby);
  $('btnRefreshLobby').addEventListener('click', () => loadLobby(true));
  $('strangerLobbyList').addEventListener('click', (e) => { if (e.target.closest('[data-retry-lobby]')) loadLobby(true); });

  // Put an open public duel back in the lobby after its lock is released or expires
  async function restoreToLobby(code, d) {
    if (!d.public || d.status === 'done') return;
    try {
      const lobby = await fetchLobby(true);
      lobbyData = lobby;
      if (lobby[code]) return;
      await addToLobby(code, { rid: d.rid, sub: paperSubject(d.rid), mins: d.mins, total: d.total, cUid: d.cUid, cName: d.cName, cScore: d.cScore, at: d.at });
    } catch { /* the creator's next visit retries */ }
  }

  function dropMyDuel(code) {
    LS.set(K.duels, (LS.get(K.duels, []) || []).filter((x) => x.code !== code));
    root.dispatchEvent(new Event('icse:duels'));
    renderMyDuels();
    renderAccount();
  }

  // Picks up results and expired locks for your unfinished duels
  async function refreshMyDuels() {
    if (isVerifyPending()) return;
    const me = root.Account && root.Account.uid ? root.Account.uid() : null;
    const list = (LS.get(K.duels, []) || []).filter((d) => d.status !== 'done').slice(0, 5);
    for (const item of list) {
      try {
        const d = await fetchDuel(item.code);
        if (!d) { dropMyDuel(item.code); continue; }   // deleted by its creator
        rememberDuel(item.code, d);
        const now = Math.floor(Date.now() / 1000);
        const free = d.status === 'open' || (d.status === 'claimed' && now >= d.claimedAt + CLAIM_TTL_SEC);
        if (free && d.cUid === me && now - d.at < LOBBY_TTL_SEC) await restoreToLobby(item.code, d);
      } catch { /* offline */ }
    }
  }

  /* ---------- Async Paper Duels (Claim-Lock lifecycle) ---------- */
  function genCode() {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return [...bytes].map((b) => chars[b % chars.length]).join('');
  }

  // what the opponent will have to beat, in words, instead of a locked number box
  function syncAttemptFields() {
    const info = $('duelAttemptInfo'), id = $('duelAttemptSelect').value;
    const hist = LS.get(K.hist, []) || [];
    const a = hist.find((x) => x && x.id === id);
    if (!id || !a) {
      const n = hist.filter((x) => x && x.rid && Number.isFinite(x.score)).length;
      info.textContent = n ? 'Choose the exam you want to challenge people with.' : 'You need a finished timed exam that has a score. Take one from the Library, then add its score in History.';
      return;
    }
    const total = a.total || a.max || 80;
    info.textContent = Number.isFinite(a.score)
      ? `Your score: ${Math.round(a.score)}/${total}${a.usedMs ? ' in ' + fmtMin(a.usedMs) : ''}. This is what your opponent has to beat.`
      : 'This attempt has no score yet. Add it in History first.';
  }
  $('duelAttemptSelect').addEventListener('change', syncAttemptFields);

  function rememberDuel(code, d) {
    const me = root.Account && root.Account.uid ? root.Account.uid() : null;
    const stored = (LS.get(K.duels, []) || []).some((x) => x.code === code);
    // looking at someone else's duel must not add it to your list (or your XP); a released lock removes it
    if (!me || (d.cUid !== me && d.oUid !== me)) {
      if (stored) { LS.set(K.duels, LS.get(K.duels, []).filter((x) => x.code !== code)); root.dispatchEvent(new Event('icse:duels')); renderMyDuels(); }
      return;
    }
    const list = (LS.get(K.duels, []) || []).filter((x) => x.code !== code);
    const winnerUid = d.status === 'done'
      ? (d.oScore > d.cScore || (d.oScore === d.cScore && d.oMs > 0 && (!d.cMs || d.oMs < d.cMs)) ? d.oUid : d.cUid)
      : null;
    list.unshift({ code, rid: d.rid, status: d.status, cName: d.cName, cScore: d.cScore, oName: d.oName || '', oScore: d.oScore || 0, total: d.total, cUid: d.cUid, oUid: d.oUid || null, winnerUid, at: d.status === 'done' && d.claimedAt ? d.claimedAt : d.at });
    LS.set(K.duels, list.slice(0, 50));
    root.dispatchEvent(new Event('icse:duels'));
    renderMyDuels();
    renderAccount();
  }

  async function fetchDuel(code) {
    if (!DB_BASE) throw new Error('Firebase is not configured.');
    const headers = await authHeaders(false);
    const res = await fetch(`${DB_BASE}/duels/${encodeURIComponent(code)}`, { headers, cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) { const err = new Error(`Firestore ${res.status}`); err.status = res.status; throw err; }
    return fromFsDoc(await res.json());
  }

  function showDuelVerifyPrompt(box, code) {
    box.hidden = false;
    box.innerHTML = verifyPromptHtml(
      `Verify your email to view duel <strong>${esc(code.toUpperCase())}</strong>. Open the link we sent to your inbox, then come back and try again.`,
      `data-verify-duel="${esc(code)}"`,
      'data-duel-retry'
    );
    const rb = box.querySelector('[data-duel-retry]');
    if (rb) rb.addEventListener('click', () => openDuel(code));
  }

  // accepts a code, or a whole pasted link such as https://…/acc/?duel=m25k9x
  function parseDuelCode(raw) {
    const s = String(raw || '').trim(), m = s.match(/[?&]duel=([a-z0-9]{6,10})/i);
    return m ? m[1].toLowerCase() : s.replace(/[^a-z0-9]/gi, '').toLowerCase();
  }

  async function openDuel(code) {
    code = parseDuelCode(code);
    if (!/^[a-z0-9]{6,10}$/.test(code)) { toast('Enter a duel code (6 to 10 letters and numbers) or paste the duel link.'); return; }
    setTab('duels');
    const box = $('duelFocus');
    if (isVerifyPending()) {
      showDuelVerifyPrompt(box, code);
      return;
    }
    box.hidden = false;
    box.innerHTML = '<p class="acc-empty">Loading duel…</p>';
    try {
      const d = await fetchDuel(code);
      if (!d) {
        if ((LS.get(K.duels, []) || []).some((x) => x.code === code)) dropMyDuel(code);
        box.innerHTML = `<p class="acc-empty">Duel <strong>${esc(code.toUpperCase())}</strong> was not found. Its creator may have deleted it.</p>`;
        return;
      }
      activeDuel = d;
      activeDuelCode = code;
      rememberDuel(code, d);
      renderDuelFocus();
      // the link has done its job: a refresh should not keep re-opening it
      if (/[?&]duel=/.test(location.search)) { try { history.replaceState(null, '', location.pathname + '#duels'); } catch { /* ignore */ } }
      box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      const ttl = $('duelFocusTitle'); if (ttl) ttl.focus({ preventScroll: true });
    } catch (err) {
      if (err && err.status === 403) {
        showDuelVerifyPrompt(box, code);
        return;
      }
      box.innerHTML = '<p class="acc-empty">Could not load this duel right now. Check your connection and try again.</p>';
    }
  }

  async function claimDuelByCode(code) {
    if (!ensureVerified('Verify your email first to accept a duel.')) return;
    const nick = requireNick();
    if (!nick) return;
    const uid = root.Account && root.Account.uid ? root.Account.uid() : null;
    if (!uid) { toast('Account still connecting—try again.'); return; }

    try {
      const d = await fetchDuel(code);
      if (!d) { toast('Duel no longer exists.'); removeFromLobby(code).catch(() => {}); renderLobby(); return; }
      const now = Math.floor(Date.now() / 1000);
      const claimExpired = d.status === 'claimed' && now >= (Number(d.claimedAt) || 0) + CLAIM_TTL_SEC;
      if (d.status === 'done' || (d.status === 'claimed' && !claimExpired && d.oUid !== uid)) {
        toast('Another student already locked or finished this duel.');
        removeFromLobby(code).catch(() => {});
        renderLobby();
        return;
      }
      if (d.cUid === uid) { openDuel(code); return; }

      const headers = await authHeaders(true);
      const mask = ['status', 'oUid', 'oName', 'claimedAt'].map((f) => `updateMask.fieldPaths=${f}`).join('&');
      const res = await fetch(`${DB_BASE}/duels/${encodeURIComponent(code)}?${mask}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          fields: { status: toFsVal('claimed'), oUid: toFsVal(uid), oName: toFsVal(nick), claimedAt: toFsVal(now) }
        })
      });
      if (res.status === 403) { toast('Verify your email first to accept a duel.'); return; }
      if (!res.ok) {
        toast('Could not lock duel—someone else may have claimed it first.');
        loadLobby(true);
        return;
      }
      removeFromLobby(code).catch(() => {});
      activeDuel = Object.assign({}, d, { status: 'claimed', oUid: uid, oName: nick, claimedAt: now });
      activeDuelCode = code;
      rememberDuel(code, activeDuel);
      renderLobby();
      renderDuelFocus();
      toast('Duel locked to you for 4 hours! Start the timed paper whenever ready.');
    } catch (e) {
      toast(e && e.status === 403 ? 'Verify your email first to accept a duel.' : (e.message || 'Could not claim duel.'));
    }
  }

  async function releaseDuelClaim(code, d) {
    if (!ensureVerified('Verify your email first to release this lock.')) return;
    try {
      const headers = await authHeaders(true);
      const mask = ['status', 'oUid', 'oName', 'claimedAt'].map((f) => `updateMask.fieldPaths=${f}`).join('&');
      const res = await fetch(`${DB_BASE}/duels/${encodeURIComponent(code)}?${mask}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          fields: { status: toFsVal('open'), oUid: toFsVal(null), oName: toFsVal(''), claimedAt: toFsVal(0) }
        })
      });
      if (res.status === 403) { toast('Verify your email first to release this lock.'); return; }
      if (!res.ok) { toast('Could not release lock.'); return; }
      activeDuel = Object.assign({}, d, { status: 'open', oUid: null, oName: '', claimedAt: 0 });
      rememberDuel(code, activeDuel);
      await restoreToLobby(code, activeDuel);
      renderDuelFocus();
      toast('Lock released.');
    } catch (e) {
      toast(e && e.status === 403 ? 'Verify your email first to release this lock.' : (e.message || 'Could not release lock.'));
    }
  }

  function renderDuelFocus() {
    const d = activeDuel, code = activeDuelCode;
    const box = $('duelFocus');
    if (!d) { box.hidden = true; return; }
    const uid = root.Account && root.Account.uid ? root.Account.uid() : null;
    const now = Math.floor(Date.now() / 1000);
    const isCreator = uid && uid === d.cUid;
    const isClaimer = uid && d.status === 'claimed' && uid === d.oUid;
    const claimExpired = d.status === 'claimed' && now >= (Number(d.claimedAt) || 0) + CLAIM_TTL_SEC;
    const lockLeftMin = d.status === 'claimed' ? Math.max(0, Math.ceil(((Number(d.claimedAt) || 0) + CLAIM_TTL_SEC - now) / 60)) : 0;
    const done = d.status === 'done';
    const cWin = done && (d.cScore > d.oScore || (d.cScore === d.oScore && !(d.oMs > 0 && (!d.cMs || d.oMs < d.cMs))));
    const oWin = done && !cWin;

    const matchingAttempts = (LS.get(K.hist, []) || []).filter((a) => a && a.rid === d.rid && Number.isFinite(a.score) && Number(a.sid || a.at) >= (Number(d.claimedAt) || 0) * 1000);
    const badgeCls = done ? 'done' : d.status === 'claimed' && !claimExpired ? 'claimed' : 'open';
    const badgeTxt = done ? 'Completed' : d.status === 'claimed' && !claimExpired ? `Locked, ${fmtLeft(lockLeftMin)} left` : 'Open challenge';

    box.hidden = false;
    box.innerHTML = `
      <div class="acc-card-h">
        <div>
          <span class="duel-badge ${badgeCls}">${badgeTxt}</span>
          <h3 id="duelFocusTitle" tabindex="-1" style="margin-top:6px">${esc(paperTitle(d.rid))}</h3>
          <p class="acc-muted">Code: <strong>${esc(code.toUpperCase())}</strong> · ${esc(d.mins)} min · Max ${esc(d.total)} marks</p>
        </div>
        <button class="ib" id="closeDuelFocus" type="button" aria-label="Close">✕</button>
      </div>
      <div class="duel-vs">
        <div class="duel-side ${cWin ? 'win' : ''}">
          <span class="acc-muted">Challenger ${cWin ? '🏆 Winner' : ''}</span>
          <div style="font-weight:700;margin-top:2px">${esc(d.cName)}</div>
          <div class="duel-score">${esc(d.cScore)}/${esc(d.total)}</div>
          <span class="acc-muted">Time: ${fmtMin(d.cMs)}</span>
        </div>
        <strong style="text-align:center;color:var(--muted)">VS</strong>
        <div class="duel-side ${oWin ? 'win' : ''}">
          <span class="acc-muted">Opponent ${oWin ? '🏆 Winner' : ''}</span>
          <div style="font-weight:700;margin-top:2px">${done || (d.status === 'claimed' && !claimExpired) ? esc(d.oName) : 'Waiting for an opponent…'}</div>
          <div class="duel-score">${done ? `${esc(d.oScore)}/${esc(d.total)}` : '—'}</div>
          <span class="acc-muted">${done ? 'Time: ' + fmtMin(d.oMs) : d.status === 'claimed' && !claimExpired ? 'Locked in progress' : 'Beat ' + esc(d.cScore) + '/' + esc(d.total)}</span>
        </div>
      </div>
      ${!done && !isCreator && (d.status === 'open' || claimExpired) ? `
        <div class="acc-share-acts">
          <button class="btn btn-primary" id="btnLockDuel" type="button">Accept &amp; Lock Duel (4h)</button>
        </div>
      ` : !done && isClaimer && !claimExpired ? `
        <div class="acc-share-acts">
          <a class="btn btn-primary" href="/?file=${encodeURIComponent(d.rid)}&exam=1">Take Timed Exam on This Paper</a>
          ${matchingAttempts.length ? `<button class="btn" id="btnSubmitDuelScore" type="button">Submit My Score (${Math.round(matchingAttempts[0].score)}/${esc(d.total)})</button>` : ''}
          <button class="btn" id="btnReleaseLock" type="button">Release Lock</button>
        </div>
        <p class="acc-muted" style="margin-top:10px">Your lock ends in ${fmtLeft(lockLeftMin)}.</p>
        ${!matchingAttempts.length ? '<p class="acc-muted" style="margin-top:10px">Only an exam you start after accepting counts. Finish it, enter your score, then return here within 4 hours to submit your duel result.</p>' : ''}
      ` : !done && isCreator ? `
        <div class="acc-share-acts">
          <button class="btn danger" id="btnDeleteDuel" type="button">Delete Duel</button>
        </div>
        <p class="acc-muted" style="margin-top:10px">Share this code with a friend or wait for a stranger from the lobby to lock and complete it.</p>
      `
        : !done ? '<p class="acc-muted">Another student has locked this duel right now. Check back after the 4-hour timer expires.</p>' : ''}
    `;

    $('closeDuelFocus').addEventListener('click', () => { box.hidden = true; const t = $('tabDuels'); if (t) t.focus(); });
    const lockBtn = $('btnLockDuel');
    if (lockBtn) lockBtn.addEventListener('click', () => claimDuelByCode(code));
    const relBtn = $('btnReleaseLock');
    if (relBtn) relBtn.addEventListener('click', () => releaseDuelClaim(code, d));
    const subBtn = $('btnSubmitDuelScore');
    if (subBtn) subBtn.addEventListener('click', () => completeDuel(code, d, matchingAttempts[0]));
    const delBtn = $('btnDeleteDuel');
    if (delBtn) delBtn.addEventListener('click', () => confirmDeleteDuel(code, d));
  }

  function confirmDeleteDuel(code, d) {
    const upper = code.toUpperCase();
    const warn = d.status === 'claimed'
      ? `Warning: ${d.oName || 'another student'} currently has this duel locked. Deleting it cancels their attempt.`
      : 'This permanently deletes the duel and removes it from the Stranger Lobby.';
    const prevFocus = document.activeElement;

    const scrim = document.createElement('div');
    scrim.className = 'acc-modal-scrim';
    scrim.setAttribute('role', 'dialog');
    scrim.setAttribute('aria-modal', 'true');
    scrim.setAttribute('aria-labelledby', 'delDuelTitle');
    scrim.innerHTML = `
      <form class="acc-modal glass" novalidate>
        <h3 id="delDuelTitle">Delete Duel ${esc(upper)}?</h3>
        <p class="acc-muted">${esc(warn)}</p>
        <label class="acc-muted" for="delVerifyIn">Type <strong>${esc(upper)}</strong> below to verify:</label>
        <input id="delVerifyIn" type="text" maxlength="10" autocomplete="off" autocapitalize="characters" enterkeyhint="done" spellcheck="false" placeholder="${esc(upper)}" aria-label="Type ${esc(upper)} to confirm deletion">
        <div class="acc-share-acts" style="justify-content:flex-end;margin-top:4px">
          <button class="btn" id="delCancelBtn" type="button">Cancel</button>
          <button class="btn danger" id="delConfirmBtn" type="submit" disabled>Delete permanently</button>
        </div>
      </form>`;
    document.body.appendChild(scrim);
    document.documentElement.classList.add('no-scroll');

    const form = scrim.querySelector('form');
    const inp = scrim.querySelector('#delVerifyIn');
    const okBtn = scrim.querySelector('#delConfirmBtn');
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      document.documentElement.classList.remove('no-scroll');
      scrim.remove();
      if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      const f = [...form.querySelectorAll('input:not([disabled]), button:not([disabled])')];
      if (!f.length) return;
      const a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      else if (!form.contains(document.activeElement)) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    scrim.addEventListener('click', (e) => { if (e.target === scrim) close(); });
    scrim.querySelector('#delCancelBtn').addEventListener('click', close);

    inp.addEventListener('input', () => {
      okBtn.disabled = inp.value.trim().toLowerCase() !== code;
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (okBtn.disabled) return;
      okBtn.disabled = true;
      okBtn.textContent = 'Deleting…';
      await deleteDuel(code);
      close();
    });
    if (!(matchMedia && matchMedia('(pointer: coarse)').matches)) inp.focus();
  }

  async function deleteDuel(code) {
    if (!ensureVerified('Verify your email first to delete a duel.')) return;
    try {
      const headers = await authHeaders(false);
      const res = await fetch(`${DB_BASE}/duels/${encodeURIComponent(code)}`, { method: 'DELETE', headers });
      if (res.status === 403) { toast('Could not delete duel. Verify your email and try again.'); return; }
      if (!res.ok) {
        toast('Could not delete duel. It may already be completed.');
        return;
      }
      await removeFromLobby(code).catch(() => {});
      const list = (LS.get(K.duels, []) || []).filter((x) => x.code !== code);
      LS.set(K.duels, list);
      root.dispatchEvent(new Event('icse:duels'));
      activeDuel = null;
      activeDuelCode = '';
      $('duelFocus').hidden = true;
      renderMyDuels();
      renderLobby();
      renderAccount();
      toast(`Duel ${code.toUpperCase()} deleted.`);
    } catch (e) {
      toast(e && e.status === 403 ? 'Verify your email first to delete a duel.' : (e.message || 'Could not delete duel.'));
    }
  }

  async function completeDuel(code, d, attempt) {
    if (!ensureVerified('Verify your email first to submit your duel score.')) return;
    const nick = requireNick();
    if (!nick) return;
    const uid = root.Account && root.Account.uid ? root.Account.uid() : null;
    if (!uid || uid === d.cUid) return;

    const oScore = Math.max(0, Math.min(d.total, Math.round(Number(attempt.score) || 0)));
    const oMs = Math.max(0, Math.round(Number(attempt.usedMs) || 0));

    try {
      const headers = await authHeaders(true);
      const mask = ['status', 'oUid', 'oName', 'oScore', 'oMs'].map((f) => `updateMask.fieldPaths=${f}`).join('&');
      const res = await fetch(`${DB_BASE}/duels/${encodeURIComponent(code)}?${mask}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          fields: { status: toFsVal('done'), oUid: toFsVal(uid), oName: toFsVal(nick), oScore: toFsVal(oScore), oMs: toFsVal(oMs) }
        })
      });
      if (res.status === 403) { toast('Verify your email first to submit your duel score.'); return; }
      if (!res.ok) { toast('Could not submit duel score.'); return; }
      removeFromLobby(code).catch(() => {});
      activeDuel = Object.assign({}, d, { status: 'done', oUid: uid, oName: nick, oScore, oMs });
      rememberDuel(code, activeDuel);
      renderDuelFocus();
      toast('Duel completed! Your XP and duel win are auto-syncing to the leaderboards.');
    } catch (e) {
      toast(e && e.status === 403 ? 'Verify your email first to submit your duel score.' : (e.message || 'Could not submit duel score.'));
    }
  }

  // clipboard can be refused (not https, no permission): fall back to a box the person can copy from
  function copyText(text, okMsg) {
    const fallback = () => { window.prompt('Copy this link:', text); };
    if (!navigator.clipboard || !navigator.clipboard.writeText) return fallback();
    navigator.clipboard.writeText(text).then(() => toast(okMsg), fallback);
  }

  let creatingDuel = false;
  $('createDuelForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (creatingDuel) return;
    creatingDuel = true;
    const btn = $('createDuelForm').querySelector('[type="submit"]');
    if (btn) btn.disabled = true;
    createDuel().finally(() => { creatingDuel = false; if (btn) btn.disabled = false; });
  });

  async function createDuel() {
    if (!ensureVerified('Verify your email first to create a duel.')) return;
    const uid = root.Account && root.Account.uid ? root.Account.uid() : null;
    if (!uid) { toast('Account still connecting—try again.'); return; }

    const cName = currentNick();   // the nickname you chose on the Account tab; a duel never changes it behind your back
    if (!cName) { requireNick(); return; }

    const hist = LS.get(K.hist, []) || [];
    const attempt = hist.find((a) => a.id === $('duelAttemptSelect').value);
    if (!attempt || !Number.isFinite(attempt.score)) { toast('Pick a timed exam that has a score. Add scores in History.'); return; }

    const total = Math.max(10, Math.min(200, Math.round(Number(attempt.total || attempt.max) || 80)));
    const cScore = Math.max(0, Math.min(total, Math.round(attempt.score)));
    const isPublic = $('duelPublicCheck').checked;
    const now = Math.floor(Date.now() / 1000);
    const code = genCode();
    const mins = Math.max(10, Math.min(300, Math.round((Number(attempt.allowedMs) || 7200000) / 60000)));

    const payload = {
      rid: attempt.rid, mins, total, status: 'open', public: isPublic,
      cUid: uid, cName, cScore, cMs: Math.max(0, Math.round(Number(attempt.usedMs) || 0)),
      oUid: null, oName: '', oScore: 0, oMs: 0, claimedAt: 0, at: now
    };

    try {
      const headers = await authHeaders(true);
      const res = await fetch(`${DB_BASE}/duels?documentId=${encodeURIComponent(code)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ fields: Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, toFsVal(v)])) })
      });
      if (res.status === 403) {
        toast('Verify your email first to create a duel.');
        return;
      }
      if (!res.ok) {
        toast('Could not create the duel. Check your connection and try again.');
        return;
      }
      let listed = true;
      if (isPublic) {
        listed = await addToLobby(code, { rid: attempt.rid, sub: paperSubject(attempt.rid), mins, total, cUid: uid, cName, cScore, at: now }).catch(() => false);
        renderLobby();
      }
      rememberDuel(code, payload);
      if (isPublic && !listed) toast('Duel created, but the public lobby is full or unavailable. Share the code or link instead; it will be listed once there is room.');

      const shareUrl = `${location.origin}/acc/?duel=${code}`;
      $('duelCreatedCode').textContent = code.toUpperCase();
      $('duelCreatedBox').hidden = false;
      $('btnWaDuel').href = `https://wa.me/?text=${encodeURIComponent(`${cName} scored ${cScore}/${total} on ${paperTitle(attempt.rid)}. Beat it in an ICSE Paper Duel: ${shareUrl}`)}`;
      $('duelCreatedMsg').textContent = !isPublic ? 'Private duel created. Share the link with a friend.' : listed ? 'Duel created and posted to the Stranger Lobby.' : 'Duel created. It is not in the lobby yet, so share the link.';
      $('btnCopyDuelLink').onclick = () => copyText(shareUrl, 'Duel link copied!');
      $('duelAttemptSelect').value = ''; syncAttemptFields();
      $('duelCreatedBox').scrollIntoView({ block: 'center', behavior: 'smooth' });

      if (root.ICSE_LOAD && root.ICSE_LOAD.qrcode) {
        root.ICSE_LOAD.qrcode().then((QR) => {
          const qr = QR(0, 'M'); qr.addData(shareUrl); qr.make();
          $('duelQrWrap').innerHTML = qr.createImgTag(4, 8);
          $('duelQrWrap').hidden = false;
        }).catch(() => {});
      }
      toast(isPublic ? 'Duel created & posted to the Stranger Lobby!' : 'Private duel created! Share the link with a friend.');
    } catch (err) {
      toast(err && err.status === 403 ? 'Verify your email first to create a duel.' : (err.message || 'Could not create duel.'));
    }
  }

  $('joinDuelForm').addEventListener('submit', (e) => {
    e.preventDefault();
    openDuel($('joinDuelInput').value);
    $('joinDuelInput').select();
  });

  function renderMyDuels() {
    const list = LS.get(K.duels, []) || [];
    const myUid = root.Account && root.Account.uid ? root.Account.uid() : null;
    const el = $('myDuelsList');
    if (!list.length) {
      el.innerHTML = '<p class="acc-empty">No duels created or joined on this device yet.</p>';
      return;
    }
    el.innerHTML = list.slice(0, 12).map((d) => `
      <div class="acc-row">
        <div class="acc-row-main">
          <span class="acc-row-title">${esc(paperTitle(d.rid))}</span>
          <span class="acc-row-sub">${esc(d.code.toUpperCase())} · ${d.status === 'done' ? `${esc(d.cName)} ${d.cScore} vs ${esc(d.oName)} ${d.oScore}${d.winnerUid ? (d.winnerUid === myUid ? ' · You won' : ' · You lost') : ''}` : d.status === 'claimed' ? `Locked by ${esc(d.oName)}` : `Open (${d.cScore}/${d.total})`}</span>
        </div>
        <button class="btn" type="button" data-open-duel="${esc(d.code)}">View</button>
      </div>`).join('');
    el.querySelectorAll('[data-open-duel]').forEach((b) => b.addEventListener('click', () => openDuel(b.dataset.openDuel)));
  }

  $('btnRefreshDuels').addEventListener('click', async () => {
    if (!ensureVerified('Verify your email first to refresh your duels.')) return;
    await refreshMyDuels();
    toast('Active duels refreshed.');
  });

  // Delegated click handler for all inline verify-email prompts (duel focus, leaderboard, lobby)
  const hubEl = $('hubContent');
  if (hubEl) hubEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-open-verify-settings]') && root.Account && root.Account.openSettings) {
      root.Account.openSettings();
    }
  });

  /* ---------- Boot ---------- */
  const syncStatusBadge = (st) => {
    const stEl = $('profileStatus');
    if (!stEl) return;
    stEl.textContent = st === 'verify'
      ? 'Verify your email to use Leaderboards & Duels'
      : st === 'syncing' ? 'Syncing to account…'
      : st === 'offline' ? 'Offline (saved on device)'
      : st === 'error' ? 'Sync paused (saved on device)'
      : 'Signed in & synced';
    stEl.className = 'acc-status' + (st === 'synced' ? ' ok' : '');
  };
  root.addEventListener('account:state', syncGate);
  root.addEventListener('account:status', (e) => {
    const st = e.detail && e.detail.status;
    if (!st) return;
    syncStatusBadge(st);
    const vn = $('verifyNote');
    if (vn) vn.hidden = st !== 'verify';
    if (st === 'syncing' || st === 'synced') {
      const box = $('duelFocus');
      const vEl = box && !box.hidden && box.querySelector('[data-verify-duel]');
      if (vEl && vEl.dataset.verifyDuel) openDuel(vEl.dataset.verifyDuel);
      if (document.querySelector('[data-verify-lb]')) loadLeaderboard(true);
      if (document.querySelector('[data-verify-lobby]')) loadLobby(true);
    }
  });
  root.addEventListener('account:data', () => { renderAccount(); renderMyDuels(); });
  root.addEventListener('exam:history', renderAccount);
  root.addEventListener('account:lb-synced', () => {
    if (!panels.leaderboard.hidden) loadLeaderboard(true);
  });

  loadResources().then(() => {
    syncGate();
  });
})();
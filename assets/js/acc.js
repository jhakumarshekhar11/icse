// Student Hub (acc/index.html): Account overview, single-doc Leaderboard, and Async Paper Duels.
// Quota-safe design:
//  - Leaderboard reads ONE Firestore document (leaderboards/global or leaderboards/YYYY-MM) via REST API
//    with a 5-minute localStorage cache (0 SDK cost for guests, 1 read per 5 min).
//  - Authenticated writes use the signed-in Firebase ID token (Account.getToken()) via Firestore REST API,
//    updating ONLY request.auth.uid in leaderboards/{boardId} or creating/completing duels/{code}.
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
    lbCache: 'icse:lb:cache:'
  };

  const LB_CACHE_MS = 5 * 60 * 1000;   // 5-minute shared cache
  const DB_BASE = FBCFG.projectId
    ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FBCFG.projectId)}/databases/(default)/documents`
    : '';
  const API_KEY = FBCFG.apiKey ? encodeURIComponent(FBCFG.apiKey) : '';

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
      const day = now.getDay() || 7; // Mon=1 .. Sun=7
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - (day - 1)).getTime();
    }
    if (period === 'monthly') return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return 0;
  };
  const BOARD_LABEL = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', global: 'All-Time' };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtMin = (ms) => {
    const m = Math.max(1, Math.round((Number(ms) || 0) / 60000));
    const h = Math.floor(m / 60), r = m % 60;
    return h && r ? `${h}h ${r}m` : h ? `${h}h` : `${r}m`;
  };

  function toast(msg, ms) {
    let host = $('toasts');
    if (!host) { host = document.createElement('div'); host.id = 'toasts'; host.setAttribute('role', 'status'); document.body.appendChild(host); }
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    host.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 280); }, ms || 3000);
  }

  /* ---------- Firestore REST value helpers ---------- */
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

  async function authHeaders() {
    const A = root.Account;
    if (!A || !A.getToken) throw new Error('Please sign in first.');
    const token = await A.getToken();
    if (!token) throw new Error('Please sign in and verify your email first.');
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  }

  /* ---------- state ---------- */
  let resourcesById = new Map();
  let lbBoard = 'daily';
  let lbSort = 'xp';
  let lbData = {};
  let activeDuel = null;
  let activeDuelCode = '';

  async function loadResources() {
    try {
      const res = await fetch(CFG.dataUrl || '/data/resources.json');
      if (!res.ok) return;
      const data = await res.json();
      (data.resources || []).forEach((r) => { if (r && r.id) resourcesById.set(r.id, r); });
    } catch { /* offline */ }
  }

  const paperTitle = (rid) => (resourcesById.get(rid) && resourcesById.get(rid).title) || rid;

  /* ---------- tabs ---------- */
  const tabs = [...document.querySelectorAll('.acc-tab')];
  const panels = { account: $('panelAccount'), leaderboard: $('panelLeaderboard'), duels: $('panelDuels') };

  function setTab(name) {
    if (!panels[name]) name = 'account';
    tabs.forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    Object.entries(panels).forEach(([k, el]) => { if (el) el.hidden = k !== name; });
    if (location.hash !== '#' + name && !new URLSearchParams(location.search).get('duel')) {
      history.replaceState(null, '', '#' + name);
    }
    if (name === 'leaderboard') loadLeaderboard(false);
    if (name === 'duels') renderMyDuels();
  }

  tabs.forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  /* ---------- local stats calculation ---------- */
  function computeStreak(history) {
    const days = [...new Set(history.map((a) => {
      const d = new Date(a.at || 0);
      return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    }))].sort().reverse();
    if (!days.length) return 0;
    let streak = 1;
    for (let i = 1; i < days.length; i++) {
      const prev = new Date(days[i - 1]), cur = new Date(days[i]);
      const diff = Math.round((prev - cur) / 86400000);
      if (diff === 1) streak++;
      else break;
    }
    return streak;
  }

  function toMs(ts) {
    const n = Number(ts) || 0;
    return n > 0 && n < 1e12 ? n * 1000 : n;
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
    const played = duels.filter((d) => d.status === 'done').length;
    const st = computeStreak(allHist);
    const xp = hist.length * 50 + wins * 30 + played * 15 + (period && period !== 'global' ? 0 : st * 10);
    return { hist, saved, duels, ex: hist.length, dw: wins, st, xp };
  }

  /* ---------- Account tab rendering ---------- */
  function renderAccount() {
    const A = root.Account;
    const u = A && A.user ? A.user() : null;
    const stats = localStats();

    $('kpiXp').textContent = stats.xp;
    $('kpiExams').textContent = stats.ex;
    $('kpiWins').textContent = stats.dw;
    $('kpiSaved').textContent = stats.saved.length;

    const av = $('profileAvatar');
    av.textContent = '';
    if (u) {
      $('profileName').textContent = u.name || (u.email ? u.email.split('@')[0] : 'Student');
      $('profileEmail').textContent = u.email || '';
      const stEl = $('profileStatus');
      const st = A.status ? A.status() : 'synced';
      stEl.textContent = st === 'verify' ? 'Waiting for email verification' : st === 'offline' ? 'Offline' : 'Signed in & synced';
      stEl.className = 'acc-status' + (st === 'synced' ? ' ok' : '');
      if (u.photo) {
        const img = document.createElement('img');
        img.src = u.photo; img.alt = ''; img.referrerPolicy = 'no-referrer';
        av.appendChild(img);
      } else {
        av.textContent = (u.name || u.email || '?').trim().charAt(0).toUpperCase();
      }
      $('btnSignIn').hidden = true;
      $('btnAcctSettings').hidden = false;
      $('btnSignOut').hidden = false;
      if (!$('duelCreatorName').value) $('duelCreatorName').value = (u.name || (u.email ? u.email.split('@')[0] : '')).slice(0, 30);
    } else {
      av.textContent = '?';
      $('profileName').textContent = 'Guest Student';
      $('profileEmail').textContent = 'Sign in to sync exam history, join the leaderboard, and duel friends.';
      $('profileStatus').textContent = 'Not signed in';
      $('profileStatus').className = 'acc-status';
      $('btnSignIn').hidden = false;
      $('btnAcctSettings').hidden = true;
      $('btnSignOut').hidden = true;
    }

    // Exam history list + Duel selector
    const hl = $('examHistoryList');
    const sel = $('duelAttemptSelect');
    const prevSel = sel.value;
    sel.innerHTML = '<option value="">Select a finished timed exam…</option>';

    if (!stats.hist.length) {
      hl.innerHTML = '<p class="acc-empty">No completed timed exams yet. Finish any timed paper to track scores and challenge friends.</p>';
    } else {
      hl.innerHTML = stats.hist.slice(0, 8).map((a) => {
        const score = Number.isFinite(a.score) ? `${a.score}/${a.total || a.max || 80}` : 'No score';
        const used = a.used ? fmtMin(a.used) : '';
        return `<div class="acc-row">
          <div class="acc-row-main">
            <span class="acc-row-title">${esc(a.title || paperTitle(a.rid))}</span>
            <span class="acc-row-sub">${esc(score)}${used ? ' · ' + esc(used) : ''}</span>
          </div>
          <button class="btn" type="button" data-challenge="${esc(a.id)}">Duel</button>
        </div>`;
      }).join('');

      stats.hist.slice(0, 30).forEach((a) => {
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
          syncAttemptFields();
          setTab('duels');
          $('duelCreatorName').focus();
        });
      });
    }

    // Saved list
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

  $('btnSignIn').addEventListener('click', () => root.Account && root.Account.open('login'));
  $('btnAcctSettings').addEventListener('click', () => root.Account && root.Account.openSettings());
  $('btnSignOut').addEventListener('click', () => root.Account && root.Account.logout());

  /* ---------- Leaderboard (single-doc REST read + uid-only REST write) ---------- */
  // Period boards: daily (d-YYYY-MM-DD), weekly (w-YYYY-WNN), monthly (m-YYYY-MM), global

  async function fetchBoard(boardId, force) {
    if (!DB_BASE || !API_KEY) return {};
    const cKey = K.lbCache + boardId;
    if (!force) {
      const cached = LS.get(cKey, null);
      if (cached && Date.now() - cached.t < LB_CACHE_MS && cached.v) return cached.v;
    }
    const res = await fetch(`${DB_BASE}/leaderboards/${encodeURIComponent(boardId)}?key=${API_KEY}`, { cache: 'no-store' });
    if (res.status === 404) {
      LS.set(cKey, { t: Date.now(), v: {} });
      return {};
    }
    if (!res.ok) throw new Error(`Firestore ${res.status}`);
    const data = fromFsDoc(await res.json());
    LS.set(cKey, { t: Date.now(), v: data });
    return data;
  }

  function renderLeaderboard() {
    const uid = root.Account && root.Account.uid ? root.Account.uid() : null;
    const rows = Object.entries(lbData || {})
      .filter(([, v]) => v && typeof v === 'object' && v.n)
      .map(([id, v]) => ({
        uid: id,
        n: String(v.n),
        xp: Number(v.xp) || 0,
        ex: Number(v.ex) || 0,
        dw: Number(v.dw) || 0,
        st: Number(v.st) || 0
      }))
      .sort((a, b) => (b[lbSort] - a[lbSort]) || (b.xp - a.xp));

    const pod = $('lbPodium');
    if (!rows.length) {
      pod.innerHTML = '';
      $('lbBody').innerHTML = '<tr><td colspan="6" class="acc-empty">No students on this board yet. Click "Sync my stats" to claim #1!</td></tr>';
      return;
    }

    pod.innerHTML = rows.slice(0, 3).map((r, i) => `
      <div class="pod-card r${i + 1}">
        <span class="pod-rank">#${i + 1} ${i === 0 ? 'Leader' : i === 1 ? 'Runner-up' : 'Third'}</span>
        <span class="pod-name">${esc(r.n)}</span>
        <span class="pod-stat">${r.xp} XP · ${r.ex} exams · ${r.dw} duel wins</span>
      </div>`).join('');

    $('lbBody').innerHTML = rows.slice(0, 100).map((r, i) => `
      <tr class="${uid && r.uid === uid ? 'me' : ''}">
        <td>#${i + 1}</td>
        <td>${esc(r.n)}${uid && r.uid === uid ? ' (You)' : ''}</td>
        <td>${r.xp}</td>
        <td>${r.ex}</td>
        <td>${r.dw}</td>
        <td>${r.st}d</td>
      </tr>`).join('');
  }

  async function loadLeaderboard(force) {
    const id = boardIdFor(lbBoard);
    const lbl = BOARD_LABEL[lbBoard] || 'All-Time';
    $('btnSyncLb').textContent = `Sync to ${lbl}`;
    $('lbMeta').textContent = `${lbl} board (${id}) · Study XP = 50/exam + 30/duel win + 15/duel played${lbBoard === 'global' ? ' + 10/streak day' : ''}. Cached 5 min.`;
    $('lbBody').innerHTML = '<tr><td colspan="6" class="acc-empty">Loading leaderboard…</td></tr>';
    try {
      lbData = await fetchBoard(id, force);
      renderLeaderboard();
    } catch (e) {
      $('lbBody').innerHTML = '<tr><td colspan="6" class="acc-empty">Could not load leaderboard. Check Firestore rules for leaderboards/{boardId}.</td></tr>';
    }
  }

  async function syncMyLeaderboard() {
    if (!root.Account || !root.Account.signedIn()) {
      root.Account && root.Account.open('login', 'Sign in to publish your stats to the leaderboard.');
      return;
    }
    const uid = root.Account.uid && root.Account.uid();
    const u = root.Account.user && root.Account.user();
    if (!uid || !u) { toast('Still connecting your account—try again in a second.'); return; }

    const stats = localStats(lbBoard);
    const boardId = boardIdFor(lbBoard);
    const existing = (lbData && lbData[uid]) || null;
    const now = Math.floor(Date.now() / 1000);

    // Respect firestore.rules per-write delta caps (+100 XP, +1 exam, +1 duel win, 60s cooldown)
    if (existing && now < (Number(existing.at) || 0) + 60) {
      toast('Please wait 1 minute between leaderboard syncs.');
      return;
    }

    const nextEntry = {
      n: (u.name || (u.email ? u.email.split('@')[0] : 'Student')).trim().slice(0, 30),
      xp: existing ? Math.min(Math.max(existing.xp, stats.xp), existing.xp + 100) : Math.min(stats.xp, 100),
      ex: existing ? Math.min(Math.max(existing.ex, stats.ex), existing.ex + 1) : Math.min(stats.ex, 1),
      dw: existing ? Math.min(Math.max(existing.dw, stats.dw), existing.dw + 1) : Math.min(stats.dw, 1),
      st: Math.max(0, Math.min(stats.st, 3650)),
      at: now
    };

    try {
      const headers = await authHeaders();
      const url = `${DB_BASE}/leaderboards/${encodeURIComponent(boardId)}?updateMask.fieldPaths=${encodeURIComponent(uid)}`;
      const res = await fetch(url, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ fields: { [uid]: toFsVal(nextEntry) } })
      });
      if (!res.ok) {
        const txt = await res.text();
        console.warn('Leaderboard sync failed:', res.status, txt.slice(0, 300));
        toast('Could not sync right now. Make sure your email is verified and rules are published.');
        return;
      }
      lbData[uid] = nextEntry;
      LS.set(K.lbCache + boardId, { t: Date.now(), v: lbData });
      renderLeaderboard();
      toast('Leaderboard updated!');
    } catch (e) {
      toast(e.message || 'Could not sync leaderboard.');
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
  $('btnRefreshLb').addEventListener('click', () => loadLeaderboard(true));

  /* ---------- Async Paper Duels ---------- */
  function genCode() {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return [...bytes].map((b) => chars[b % chars.length]).join('');
  }

  function syncAttemptFields() {
    const id = $('duelAttemptSelect').value;
    const hist = LS.get(K.hist, []) || [];
    const a = hist.find((x) => x.id === id);
    if (!a) return;
    const total = a.total || a.max || 80;
    $('duelCreatorScore').max = total;
    if (Number.isFinite(a.score)) $('duelCreatorScore').value = a.score;
  }
  $('duelAttemptSelect').addEventListener('change', syncAttemptFields);

  function rememberDuel(code, d) {
    const list = (LS.get(K.duels, []) || []).filter((x) => x.code !== code);
    const winnerUid = d.status === 'done'
      ? (d.oScore > d.cScore || (d.oScore === d.cScore && d.oMs < d.cMs) ? d.oUid : d.cUid)
      : null;
    list.unshift({ code, rid: d.rid, status: d.status, cName: d.cName, cScore: d.cScore, oName: d.oName || '', oScore: d.oScore || 0, total: d.total, winnerUid, at: d.at });
    LS.set(K.duels, list.slice(0, 30));
    renderMyDuels();
    renderAccount();
  }

  async function fetchDuel(code) {
    if (!DB_BASE || !API_KEY) throw new Error('Firebase is not configured.');
    const res = await fetch(`${DB_BASE}/duels/${encodeURIComponent(code)}?key=${API_KEY}`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Firestore ${res.status}`);
    return fromFsDoc(await res.json());
  }

  async function openDuel(code) {
    code = String(code || '').trim().toLowerCase();
    if (!/^[a-z0-9]{6,10}$/.test(code)) { toast('Enter a valid 6–10 character duel code.'); return; }
    setTab('duels');
    const box = $('duelFocus');
    box.hidden = false;
    box.innerHTML = '<p class="acc-empty">Loading duel…</p>';
    try {
      const d = await fetchDuel(code);
      if (!d) {
        box.innerHTML = `<p class="acc-empty">Duel <strong>${esc(code.toUpperCase())}</strong> was not found.</p>`;
        return;
      }
      activeDuel = d;
      activeDuelCode = code;
      rememberDuel(code, d);
      renderDuelFocus();
    } catch {
      box.innerHTML = '<p class="acc-empty">Could not load this duel right now.</p>';
    }
  }

  function renderDuelFocus() {
    const d = activeDuel, code = activeDuelCode;
    const box = $('duelFocus');
    if (!d) { box.hidden = true; return; }
    const uid = root.Account && root.Account.uid ? root.Account.uid() : null;
    const isCreator = uid && uid === d.cUid;
    const done = d.status === 'done';
    const cWin = done && (d.cScore > d.oScore || (d.cScore === d.oScore && d.cMs <= d.oMs));
    const oWin = done && !cWin;

    const matchingAttempts = (LS.get(K.hist, []) || []).filter((a) => a && a.rid === d.rid && Number.isFinite(a.score));

    box.hidden = false;
    box.innerHTML = `
      <div class="acc-card-h">
        <div>
          <span class="duel-badge ${done ? 'done' : 'open'}">${done ? 'Completed' : 'Open Challenge'}</span>
          <h3 style="margin-top:6px">${esc(paperTitle(d.rid))}</h3>
          <p class="acc-muted">Code: <strong>${esc(code.toUpperCase())}</strong> · ${d.mins} min · Max ${d.total} marks</p>
        </div>
        <button class="ib" id="closeDuelFocus" type="button" aria-label="Close">✕</button>
      </div>
      <div class="duel-vs">
        <div class="duel-side ${cWin ? 'win' : ''}">
          <span class="acc-muted">Challenger ${cWin ? '🏆 Winner' : ''}</span>
          <div style="font-weight:700;margin-top:2px">${esc(d.cName)}</div>
          <div class="duel-score">${d.cScore}/${d.total}</div>
          <span class="acc-muted">Time: ${fmtMin(d.cMs)}</span>
        </div>
        <strong style="text-align:center;color:var(--muted)">VS</strong>
        <div class="duel-side ${oWin ? 'win' : ''}">
          <span class="acc-muted">Opponent ${oWin ? '🏆 Winner' : ''}</span>
          <div style="font-weight:700;margin-top:2px">${done ? esc(d.oName) : 'Waiting for challenger…'}</div>
          <div class="duel-score">${done ? `${d.oScore}/${d.total}` : '—'}</div>
          <span class="acc-muted">${done ? 'Time: ' + fmtMin(d.oMs) : 'Beat ' + d.cScore + '/' + d.total}</span>
        </div>
      </div>
      ${!done && !isCreator ? `
        <div class="acc-share-acts">
          <a class="btn btn-primary" href="/?file=${encodeURIComponent(d.rid)}&exam=1">Take Timed Exam on This Paper</a>
          ${matchingAttempts.length ? `<button class="btn" id="btnSubmitDuelScore" type="button">Submit My Score (${matchingAttempts[0].score}/${d.total})</button>` : ''}
        </div>
        ${!matchingAttempts.length ? '<p class="acc-muted" style="margin-top:10px">Finish the timed exam on this paper and enter your score, then return to this link to submit your duel result.</p>' : ''}
      ` : !done && isCreator ? '<p class="acc-muted">Share this link with a friend—once they complete the paper and submit their score, the winner appears here.</p>' : ''}
    `;

    $('closeDuelFocus').addEventListener('click', () => { box.hidden = true; });
    const subBtn = $('btnSubmitDuelScore');
    if (subBtn) subBtn.addEventListener('click', () => completeDuel(code, d, matchingAttempts[0]));
  }

  async function completeDuel(code, d, attempt) {
    if (!root.Account || !root.Account.signedIn()) {
      root.Account && root.Account.open('login', 'Sign in to submit your duel result.');
      return;
    }
    const uid = root.Account.uid && root.Account.uid();
    const u = root.Account.user && root.Account.user();
    if (!uid || !u) { toast('Account still connecting—try again.'); return; }
    if (uid === d.cUid) { toast('You cannot accept your own duel.'); return; }

    const oName = (u.name || (u.email ? u.email.split('@')[0] : 'Challenger')).trim().slice(0, 30);
    const oScore = Math.max(0, Math.min(d.total, Math.round(Number(attempt.score) || 0)));
    const oMs = Math.max(0, Math.round(Number(attempt.used) || 0));

    try {
      const headers = await authHeaders();
      const mask = ['status', 'oUid', 'oName', 'oScore', 'oMs'].map((f) => `updateMask.fieldPaths=${f}`).join('&');
      const res = await fetch(`${DB_BASE}/duels/${encodeURIComponent(code)}?${mask}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          fields: {
            status: toFsVal('done'),
            oUid: toFsVal(uid),
            oName: toFsVal(oName),
            oScore: toFsVal(oScore),
            oMs: toFsVal(oMs)
          }
        })
      });
      if (!res.ok) {
        toast('Could not submit duel score. It may already be completed.');
        return;
      }
      activeDuel = Object.assign({}, d, { status: 'done', oUid: uid, oName, oScore, oMs });
      rememberDuel(code, activeDuel);
      renderDuelFocus();
      toast('Duel completed! Sync your stats on the Leaderboard tab to claim XP.');
    } catch (e) {
      toast(e.message || 'Could not submit duel score.');
    }
  }

  $('createDuelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!root.Account || !root.Account.signedIn()) {
      root.Account && root.Account.open('login', 'Sign in to create an async paper duel.');
      return;
    }
    const uid = root.Account.uid && root.Account.uid();
    if (!uid) { toast('Account still connecting—try again in a moment.'); return; }

    const hist = LS.get(K.hist, []) || [];
    const attempt = hist.find((a) => a.id === $('duelAttemptSelect').value);
    if (!attempt) { toast('Pick a completed timed exam first.'); return; }

    const total = Math.max(10, Math.min(200, Math.round(Number(attempt.total || attempt.max) || 80)));
    const cScore = Math.max(0, Math.min(total, Math.round(Number($('duelCreatorScore').value) || 0)));
    const cName = $('duelCreatorName').value.trim().slice(0, 30);
    if (!cName) { toast('Enter your display name.'); return; }

    const code = genCode();
    const payload = {
      rid: attempt.rid,
      mins: Math.max(10, Math.min(300, Math.round((Number(attempt.writingMs) || 7200000) / 60000))),
      total,
      status: 'open',
      cUid: uid,
      cName,
      cScore,
      cMs: Math.max(0, Math.round(Number(attempt.used) || 0)),
      oUid: null,
      oName: '',
      oScore: 0,
      oMs: 0,
      at: Math.floor(Date.now() / 1000)
    };

    try {
      const headers = await authHeaders();
      const res = await fetch(`${DB_BASE}/duels?documentId=${encodeURIComponent(code)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ fields: Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, toFsVal(v)])) })
      });
      if (!res.ok) {
        const txt = await res.text();
        console.warn('Create duel failed:', res.status, txt.slice(0, 300));
        toast('Could not create duel. Verify your email and publish the updated Firestore rules.');
        return;
      }
      rememberDuel(code, payload);
      const shareUrl = `${location.origin}/acc/?duel=${code}`;
      $('duelCreatedCode').textContent = code.toUpperCase();
      $('duelCreatedBox').hidden = false;
      $('btnWaDuel').href = `https://wa.me/?text=${encodeURIComponent(`I scored ${cScore}/${total} on ${paperTitle(attempt.rid)}. Beat my score in an ICSE Paper Duel: ${shareUrl}`)}`;
      $('btnCopyDuelLink').onclick = () => navigator.clipboard.writeText(shareUrl).then(() => toast('Duel link copied!'));

      if (root.ICSE_LOAD && root.ICSE_LOAD.qrcode) {
        root.ICSE_LOAD.qrcode().then((QR) => {
          const qr = QR(0, 'M'); qr.addData(shareUrl); qr.make();
          $('duelQrWrap').innerHTML = qr.createImgTag(4, 8);
          $('duelQrWrap').hidden = false;
        }).catch(() => {});
      }
      toast('Duel created! Share the link with a friend.');
    } catch (err) {
      toast(err.message || 'Could not create duel.');
    }
  });

  $('joinDuelForm').addEventListener('submit', (e) => {
    e.preventDefault();
    openDuel($('joinDuelInput').value);
  });

  function renderMyDuels() {
    const list = LS.get(K.duels, []) || [];
    const el = $('myDuelsList');
    if (!list.length) {
      el.innerHTML = '<p class="acc-empty">No duels created or joined on this device yet.</p>';
      return;
    }
    el.innerHTML = list.slice(0, 12).map((d) => `
      <div class="acc-row">
        <div class="acc-row-main">
          <span class="acc-row-title">${esc(paperTitle(d.rid))}</span>
          <span class="acc-row-sub">${esc(d.code.toUpperCase())} · ${d.status === 'done' ? `${esc(d.cName)} ${d.cScore} vs ${esc(d.oName)} ${d.oScore}` : `Open (${d.cScore}/${d.total})`}</span>
        </div>
        <button class="btn" type="button" data-open-duel="${esc(d.code)}">View</button>
      </div>`).join('');
    el.querySelectorAll('[data-open-duel]').forEach((b) => {
      b.addEventListener('click', () => openDuel(b.dataset.openDuel));
    });
  }

  $('btnRefreshDuels').addEventListener('click', async () => {
    const list = (LS.get(K.duels, []) || []).filter((d) => d.status === 'open').slice(0, 5);
    for (const item of list) {
      try {
        const fresh = await fetchDuel(item.code);
        if (fresh) rememberDuel(item.code, fresh);
      } catch { /* ignore */ }
    }
    toast('Open duels refreshed.');
  });

  /* ---------- boot ---------- */
  root.addEventListener('account:state', renderAccount);
  root.addEventListener('account:data', renderAccount);
  root.addEventListener('exam:history', renderAccount);

  loadResources().then(() => {
    renderAccount();
    renderMyDuels();
    const params = new URLSearchParams(location.search);
    const duelCode = params.get('duel');
    if (duelCode) {
      openDuel(duelCode);
    } else {
      const h = location.hash.replace('#', '');
      setTab(panels[h] ? h : 'account');
    }
  });
})();
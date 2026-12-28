// Admin Arena tab: monitors Daily/Weekly/Monthly/All-Time Leaderboards, Open Stranger Lobby
// (with stale pruning & moderation removal), and Recent Async Paper Duels.
// Uses the same-origin Firebase Auth session (lazy-loaded firebase-lite.js) so signed-in-only
// Firestore rules (verifiedUser()) work seamlessly without exposing public reads.
(() => {
  'use strict';
  const root = window;
  const host = document.getElementById('arenaHost');
  if (!host) return;

  const FBCFG = root.ICSE_FIREBASE || {};
  const DB_BASE = FBCFG.projectId
    ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FBCFG.projectId)}/databases/(default)/documents`
    : '';
  const CLAIM_TTL_SEC = 4 * 3600;
  const LOBBY_TTL_SEC = 7 * 86400;

  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtAgo = (sec) => {
    const s = Math.max(0, Math.floor(Date.now() / 1000) - (Number(sec) || 0));
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86400)}d ago`;
  };
  const fmtMin = (ms) => {
    const m = Math.max(1, Math.round((Number(ms) || 0) / 60000));
    const h = Math.floor(m / 60), r = m % 60;
    return h && r ? `${h}h ${r}m` : h ? `${h}h` : `${r}m`;
  };

  function boardIdFor(period) {
    const d = new Date();
    if (period === 'daily') return `d-${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    if (period === 'weekly') {
      const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
      const day = utc.getUTCDay() || 7;
      utc.setUTCDate(utc.getUTCDate() + 4 - day);
      const ys = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
      const wk = Math.ceil((((utc - ys) / 86400000) + 1) / 7);
      return `w-${utc.getUTCFullYear()}-W${pad2(wk)}`;
    }
    if (period === 'monthly') return `m-${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
    return 'global';
  }

  /* ---------- Firestore REST decoding ---------- */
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

  /* ---------- Lazy Firebase Auth (reuses main site session on same origin) ---------- */
  let fbInitP = null, auth = null, fbUser = null;
  function loadFirebaseAuth() {
    if (fbInitP) return fbInitP;
    if (!FBCFG.apiKey || !FBCFG.projectId) return Promise.reject(new Error('Firebase is not configured.'));
    fbInitP = new Promise((res, rej) => {
      if (root.ICSE_FB) return res();
      const s = document.createElement('script');
      s.src = '/assets/vendor/firebase-lite.js';
      s.onload = res;
      s.onerror = () => { fbInitP = null; rej(new Error('Failed to load Firebase SDK.')); };
      document.head.appendChild(s);
    }).then(() => new Promise((resolve) => {
      const fb = root.ICSE_FB;
      const app = fb.initializeApp(FBCFG);
      auth = fb.getAuth(app);
      const unsub = fb.onAuthStateChanged(auth, (u) => {
        fbUser = u || null;
        unsub();
        resolve(fbUser);
      });
    }));
    return fbInitP;
  }

  async function signInGoogle() {
    await loadFirebaseAuth();
    const fb = root.ICSE_FB;
    const cred = await fb.signInWithPopup(auth, new fb.GoogleAuthProvider());
    fbUser = cred.user;
    return fbUser;
  }

  async function authHeaders(json) {
    if (!fbUser) await loadFirebaseAuth();
    if (!fbUser) throw new Error('AUTH_NEEDED');
    const token = await fbUser.getIdToken();
    const h = { Authorization: `Bearer ${token}` };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }

  /* ---------- State ---------- */
  const state = {
    mounted: false,
    loading: false,
    period: 'daily',
    lbSearch: '',
    lbFlagOnly: false,
    lbMap: {},
    boardsCount: { daily: 0, global: 0 },
    lobby: {},
    staleLobby: [],
    duels: [],
    duelFilter: 'all',
    watching: {}
  };

  function toast(msg) {
    const hostEl = document.getElementById('toasts');
    if (!hostEl) return;
    const err = /(fail|could not|cannot|not found|enter |cancel|denied|not allowed)/i.test(msg);
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = msg; t.title = 'Tap to dismiss';
    t.addEventListener('click', () => t.remove());
    hostEl.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 280); }, err ? 9000 : 3200);
  }

  /* ---------- UI Shell ---------- */
  function mount() {
    if (state.mounted) return;
    state.mounted = true;
    host.innerHTML = `
      <div class="lib-stats glass ar-stats">
        <div class="lib-stat"><span class="lb">Ranked (All-Time)</span><b id="arRankedAll">–</b></div>
        <div class="lib-stat"><span class="lb">Active Today</span><b id="arRankedDay">–</b></div>
        <div class="lib-stat"><span class="lb">Open Lobby</span><b id="arLobbyCnt">–</b></div>
        <div class="lib-stat"><span class="lb">Recent Duels (30)</span><b id="arDuelCnt">–</b></div>
        <div class="ar-acts">
          <button class="btn" id="arPruneBtn" type="button" hidden>Prune stale lobby</button>
          <button class="btn btn-primary" id="arRefreshBtn" type="button">Refresh Arena</button>
        </div>
      </div>

      <div class="glass tax-card" id="arAuthBox" hidden style="margin-bottom:16px">
        <div class="tax-head">
          <h2>Sign in to Firebase</h2>
          <button class="btn btn-primary" id="arConnectBtn" type="button">Sign in with Google</button>
        </div>
        <p class="hint">This tab reads student data from Firebase, which has its own sign-in, separate from your GitHub token. Use your own Google account. The rules only let verified accounts read the leaderboards and duels.</p>
      </div>

      <div class="glass tax-card ar-err" id="arErr" role="alert" hidden>
        <p><b>The Arena could not load.</b> <span id="arErrMsg"></span></p>
        <button class="btn" id="arRetryBtn" type="button">Try again</button>
      </div>

      <div id="arContent">
        <div class="glass tax-card" style="margin-bottom:16px">
          <div class="tax-head ar-lb-head">
            <h2>Leaderboards <span class="hint" id="arBoardId" style="font-weight:400;margin-left:6px"></span></h2>
            <div class="ar-ctrls">
              <button class="btn sm" data-ar-period="daily" type="button">Daily</button>
              <button class="btn sm" data-ar-period="weekly" type="button">Weekly</button>
              <button class="btn sm" data-ar-period="monthly" type="button">Monthly</button>
              <button class="btn sm" data-ar-period="global" type="button">All-Time</button>
              <button class="chip sm" id="arFlagBtn" type="button" aria-pressed="false" title="Show only entries with unusual XP/exam/win ratios">Flagged only <span class="n" id="arFlagCnt">0</span></button>
              <input id="arLbSearch" type="search" placeholder="Filter nickname or uid…" aria-label="Filter leaderboard">
            </div>
          </div>
          <div class="tbl-wrap" style="margin-top:10px">
            <table class="tbl ar-lb">
              <thead><tr><th>#</th><th>Nickname</th><th>UID</th><th>XP</th><th>Exams</th><th>Duel Wins</th><th>Streak</th><th>Updated</th><th><span class="sr">Actions</span></th></tr></thead>
              <tbody id="arLbRows"><tr><td colspan="9" class="hint">Loading…</td></tr></tbody>
            </table>
          </div>
        </div>

        <div class="glass tax-card" style="margin-bottom:16px">
          <div class="tax-head">
            <h2>Watching Now by Paper <span class="n" id="arWatchBadge">0</span></h2>
            <button class="btn sm" id="arWatchRefresh" type="button">Refresh live</button>
          </div>
          <div id="arWatchList" class="act-list"><p class="hint">Loading active viewers…</p></div>
        </div>

        <div class="act-grid">
          <div class="glass tax-card">
            <div class="tax-head">
              <h2>Open Stranger Lobby <span class="n" id="arLobbyBadge">0</span></h2>
            </div>
            <div id="arLobbyList" class="act-list"><p class="hint">Loading lobby…</p></div>
          </div>

          <div class="glass tax-card">
            <div class="tax-head">
              <h2>Recent Duels <span class="n" id="arDuelsBadge">0</span></h2>
              <form id="arLookupForm" class="ar-lookup">
                <input id="arCodeIn" type="text" maxlength="10" placeholder="Code…" aria-label="Duel code" autocapitalize="off">
                <button class="btn sm" type="submit">Inspect</button>
              </form>
            </div>
            <div class="req-pills" id="arDuelFilters" style="margin-bottom:10px">
              <button class="chip sm" type="button" data-df="all" aria-pressed="true">All</button>
              <button class="chip sm" type="button" data-df="open" aria-pressed="false">Open</button>
              <button class="chip sm" type="button" data-df="locked" aria-pressed="false">Locked</button>
              <button class="chip sm" type="button" data-df="expired" aria-pressed="false">Expired lock</button>
              <button class="chip sm" type="button" data-df="done" aria-pressed="false">Done</button>
            </div>
            <div id="arDuelsList" class="act-list"><p class="hint">Loading duels…</p></div>
          </div>
        </div>
      </div>
    `;

    host.querySelectorAll('[data-ar-period]').forEach((b) => {
      b.addEventListener('click', () => {
        state.period = b.dataset.arPeriod;
        syncPeriodButtons();
        loadBoard(state.period);
      });
    });
    document.getElementById('arLbSearch').addEventListener('input', (e) => {
      state.lbSearch = e.target.value.trim().toLowerCase();
      renderBoard();
    });
    document.getElementById('arFlagBtn').addEventListener('click', (e) => {
      state.lbFlagOnly = !state.lbFlagOnly;
      e.currentTarget.setAttribute('aria-pressed', state.lbFlagOnly ? 'true' : 'false');
      renderBoard();
    });
    document.getElementById('arWatchRefresh').addEventListener('click', () => loadWatching());
    document.getElementById('arDuelFilters').addEventListener('click', (e) => {
      const b = e.target.closest('[data-df]'); if (!b) return;
      state.duelFilter = b.dataset.df;
      host.querySelectorAll('[data-df]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.df === state.duelFilter ? 'true' : 'false'));
      renderDuels();
    });
    document.getElementById('arRefreshBtn').addEventListener('click', () => loadAll());
    document.getElementById('arRetryBtn').addEventListener('click', () => loadAll());
    document.getElementById('arLbRows').addEventListener('click', onBoardAction);
    document.getElementById('arPruneBtn').addEventListener('click', pruneStaleLobby);
    document.getElementById('arConnectBtn').addEventListener('click', async () => {
      try {
        await signInGoogle();
        toast('Firebase connected.');
        loadAll();
      } catch (e) {
        toast(e.message || 'Sign-in cancelled.');
      }
    });
    document.getElementById('arLookupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = document.getElementById('arCodeIn').value.trim().toLowerCase();
      if (!/^[a-z0-9]{6,10}$/.test(code)) { toast('Enter a valid 6–10 character duel code.'); return; }
      try {
        const headers = await authHeaders(false);
        const res = await fetch(`${DB_BASE}/duels/${encodeURIComponent(code)}`, { headers, cache: 'no-store' });
        if (res.status === 404) { toast(`Duel ${code.toUpperCase()} not found.`); return; }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = fromFsDoc(await res.json());
        d._code = code;
        state.duels = [d, ...state.duels.filter((x) => x._code !== code)];
        renderDuels();
        toast(`Loaded duel ${code.toUpperCase()}.`);
      } catch (err) {
        toast(err.message || 'Lookup failed.');
      }
    });

    syncPeriodButtons();
  }

  function syncPeriodButtons() {
    host.querySelectorAll('[data-ar-period]').forEach((b) => {
      b.classList.toggle('btn-primary', b.dataset.arPeriod === state.period);
    });
  }

  /* ---------- Data Fetching ---------- */
  async function fetchDoc(path) {
    const headers = await authHeaders(false);
    const res = await fetch(`${DB_BASE}/${path}`, { headers, cache: 'no-store' });
    if (res.status === 404) return {};
    if (!res.ok) throw new Error(`Firestore ${res.status}`);
    return fromFsDoc(await res.json());
  }

  // the all-time board overflows into global-2, -3, -4 once a document holds ~950 students
  async function fetchBoardDoc(id) {
    if (id !== 'global') return fetchDoc(`leaderboards/${encodeURIComponent(id)}`);
    const all = {};
    for (const sid of ['global', 'global-2', 'global-3', 'global-4']) {
      const part = await fetchDoc(`leaderboards/${sid}`);
      Object.assign(all, part);
      if (Object.keys(part).length < 950) break;
    }
    return all;
  }

  async function fetchRecentDuels() {
    const headers = await authHeaders(true);
    const res = await fetch(`${DB_BASE}:runQuery`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'duels' }],
          orderBy: [{ field: { fieldPath: 'at' }, direction: 'DESCENDING' }],
          limit: 30
        }
      })
    });
    if (!res.ok) throw new Error(`Firestore ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r && r.document && r.document.fields)
      .map((r) => {
        const d = fromFsDoc(r.document);
        const parts = String(r.document.name || '').split('/');
        d._code = parts[parts.length - 1] || '';
        return d;
      });
  }

  async function removeLobbyCodes(codes) {
    const list = codes.filter((c) => /^[a-z0-9]{6,10}$/.test(c));
    if (!list.length) return false;
    const headers = await authHeaders(true);
    const mask = list.map((c) => `updateMask.fieldPaths=${encodeURIComponent(c)}`).join('&');
    const res = await fetch(`${DB_BASE}/stats/duel-lobby?${mask}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ fields: {} })
    });
    return res.ok;
  }

  async function pruneStaleLobby() {
    if (!state.staleLobby.length) return;
    try {
      const ok = await removeLobbyCodes(state.staleLobby);
      if (ok) {
        toast(`Pruned ${state.staleLobby.length} stale lobby entries.`);
        state.staleLobby.forEach((c) => delete state.lobby[c]);
        renderLobby();
      } else {
        toast('Could not prune lobby entries.');
      }
    } catch (e) { toast(e.message || 'Prune failed.'); }
  }

  async function loadBoard(period) {
    const id = boardIdFor(period);
    document.getElementById('arBoardId').textContent = `(${id})`;
    document.getElementById('arLbRows').innerHTML = '<tr><td colspan="8" class="hint">Loading…</td></tr>';
    try {
      state.lbMap = await fetchBoardDoc(id);
      if (period === 'daily') state.boardsCount.daily = Object.keys(state.lbMap).length;
      if (period === 'global') state.boardsCount.global = Object.keys(state.lbMap).length;
      renderBoard();
      renderKpis();
    } catch (e) {
      if (e.message === 'AUTH_NEEDED') { showAuth(true); return; }
      document.getElementById('arLbRows').innerHTML = `<tr><td colspan="8" class="err">Failed: ${esc(e.message)}</td></tr>`;
    }
  }

  async function loadAll() {
    if (state.loading) return;
    state.loading = true;
    showAuth(false); document.getElementById('arErr').hidden = true;
    try {
      const [curBoard, globalBoard, dailyBoard, lobby, duels] = await Promise.all([
        fetchBoardDoc(boardIdFor(state.period)),
        state.period === 'global' ? Promise.resolve(null) : fetchBoardDoc('global'),
        state.period === 'daily' ? Promise.resolve(null) : fetchDoc(`leaderboards/${encodeURIComponent(boardIdFor('daily'))}`),
        fetchDoc('stats/duel-lobby'),
        fetchRecentDuels()
      ]);
      state.lbMap = curBoard;
      state.boardsCount.global = Object.keys(state.period === 'global' ? curBoard : (globalBoard || {})).length;
      state.boardsCount.daily = Object.keys(state.period === 'daily' ? curBoard : (dailyBoard || {})).length;
      state.lobby = lobby || {};
      state.duels = duels || [];

      document.getElementById('arBoardId').textContent = `(${boardIdFor(state.period)})`;
      renderKpis();
      renderBoard();
      renderLobby();
      renderDuels();
      loadWatching();
    } catch (e) {
      if (e.message === 'AUTH_NEEDED') showAuth(true);
      else {
        const msg = /not configured/i.test(e.message) ? 'Firebase is not set up for this site (firebase-config.js has no keys).' : e.message;
        document.getElementById('arErrMsg').textContent = msg; document.getElementById('arErr').hidden = false;
        document.getElementById('arLbRows').innerHTML = '<tr><td colspan="9" class="hint">Could not load. See the message above.</td></tr>';
        document.getElementById('arLobbyList').innerHTML = `<p class="hint">Could not load.</p>`; document.getElementById('arDuelsList').innerHTML = `<p class="hint">Could not load.</p>`;
      }
    } finally {
      state.loading = false;
    }
  }

  async function loadWatching() {
    const el = document.getElementById('arWatchList');
    const C = root.ICSE_COUNTER;
    if (!el) return;
    if (!C || !C.ready() || !C.fetchWatching) { el.innerHTML = '<p class="hint">Live viewer counter is not configured.</p>'; return; }
    try {
      const w = await C.fetchWatching(true);
      state.watching = (w && w.counts) || {};
      if (w && w.stale && w.stale.length && C.pruneWatching) C.pruneWatching(w.stale);
      renderWatching();
    } catch { el.innerHTML = '<p class="hint">Could not read live viewers.</p>'; }
  }

  function renderWatching() {
    const el = document.getElementById('arWatchList'), badge = document.getElementById('arWatchBadge');
    if (!el) return;
    const entries = Object.entries(state.watching || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((a, [, n]) => a + n, 0);
    if (badge) badge.textContent = total;
    if (!entries.length) { el.innerHTML = '<p class="hint">Nobody is actively viewing a paper right now.</p>'; return; }
    const resList = (root.ADM_APP && root.ADM_APP.state && root.ADM_APP.state.data && root.ADM_APP.state.data.resources) || [];
    el.innerHTML = entries.map(([pid, n]) => {
      const r = resList.find((x) => x.id === pid);
      return `<div class="act"><i class="dot" style="--accent:#4ade80"></i><div class="tx"><b>${esc(r ? r.title : pid)}</b><span>${esc(pid)}</span></div><span class="badge watching"><i class="live-dot" aria-hidden="true"></i>${n} watching</span></div>`;
    }).join('');
  }

  function showAuth(need) {
    document.getElementById('arAuthBox').hidden = !need;
    document.getElementById('arContent').hidden = need;
  }

  /* ---------- Renderers ---------- */
  function renderKpis() {
    document.getElementById('arRankedAll').textContent = state.boardsCount.global;
    document.getElementById('arRankedDay').textContent = state.boardsCount.daily;
    const lobbyKeys = Object.keys(state.lobby || {}).filter((k) => k !== '_last' && state.lobby[k] && state.lobby[k].rid);
    document.getElementById('arLobbyCnt').textContent = lobbyKeys.length;
    document.getElementById('arDuelCnt').textContent = state.duels.length;
  }

  function anomalyReason(r) {
    const flags = [];
    if (r.xp >= 500 && r.ex === 0) flags.push('High XP with 0 exams');
    else if (r.ex > 0 && r.xp / r.ex > 220) flags.push(`High XP/exam (${Math.round(r.xp / r.ex)})`);
    if (r.dw > r.ex * 3 + 5) flags.push('Duel wins far exceed exams');
    if (r.st > 365) flags.push(`Extreme streak (${r.st}d)`);
    return flags.join('; ');
  }

  function renderBoard() {
    const q = state.lbSearch;
    const ranked = Object.entries(state.lbMap || {})
      .filter(([, v]) => v && typeof v === 'object' && v.n)
      .map(([uid, v]) => {
        const row = {
          uid, n: String(v.n), xp: Number(v.xp) || 0, ex: Number(v.ex) || 0,
          dw: Number(v.dw) || 0, st: Number(v.st) || 0, at: Number(v.at) || 0
        };
        row.flag = anomalyReason(row);
        return row;
      })
      .sort((a, b) => b.xp - a.xp || b.ex - a.ex)
      .map((r, i) => Object.assign(r, { rank: i + 1 }));

    const flagCnt = ranked.filter((r) => !!r.flag).length;
    const fc = document.getElementById('arFlagCnt'); if (fc) fc.textContent = flagCnt;

    const rows = ranked.filter((r) => {
      if (state.lbFlagOnly && !r.flag) return false;
      return !q || r.n.toLowerCase().includes(q) || r.uid.toLowerCase().includes(q);
    });

    const tb = document.getElementById('arLbRows');
    if (!rows.length) {
      tb.innerHTML = `<tr><td colspan="9" class="hint">${state.lbFlagOnly ? 'No flagged entries on this board.' : 'No entries on this board yet.'}</td></tr>`;
      return;
    }
    tb.innerHTML = rows.slice(0, 150).map((r) => `
      <tr class="${r.flag ? 'ar-flagged' : ''}">
        <td class="ar-rank">#${r.rank}</td>
        <td class="ar-name"><b>${esc(r.n)}</b>${r.flag ? ` <span class="badge draft" title="${esc(r.flag)}">! Flag</span>` : ''}</td>
        <td title="${esc(r.uid)}" class="ar-uid">${esc(r.uid.slice(0, 8))}…</td>
        <td class="ar-xp" data-l="XP"><b>${r.xp}</b></td>
        <td data-l="Exams">${r.ex}</td>
        <td data-l="Wins">${r.dw}</td>
        <td data-l="Streak">${r.st}d</td>
        <td class="ar-when">${esc(fmtAgo(r.at))}</td>
        <td class="ar-act">
          <button class="btn sm" type="button" data-ar-copy="${esc(r.uid)}" title="Copy this student's user ID (to ban them in firestore.rules)">Copy ID</button>
          <button class="btn sm danger" type="button" data-ar-rm="${esc(r.uid)}" data-nick="${esc(r.n)}">Remove</button>
          <button class="btn sm danger" type="button" data-ar-purge="${esc(r.uid)}" data-nick="${esc(r.n)}" title="Remove from daily, weekly, monthly, and all-time boards">Purge all</button>
        </td>
      </tr>`).join('');
  }

  // Moderation: remove one student's entry from a list of board IDs.
  // It needs the admin rule in firestore.rules; without it Firebase refuses and we say so.
  async function removeFromBoards(uid, boardIds) {
    const headers = await authHeaders(true);
    let count = 0;
    for (const bid of boardIds) {
      const doc = await fetchDoc(`leaderboards/${encodeURIComponent(bid)}`);
      if (!doc || !(uid in doc)) continue;
      const res = await fetch(`${DB_BASE}/leaderboards/${encodeURIComponent(bid)}?updateMask.fieldPaths=${encodeURIComponent(uid)}`, { method: 'PATCH', headers, body: JSON.stringify({ fields: {} }) });
      if (res.status === 403) throw new Error('Firebase refused. Add your Google email to adminEmails() in firestore.rules and publish it.');
      if (!res.ok) throw new Error(`Firestore ${res.status}`);
      count++;
    }
    return count;
  }
  async function removeBoardEntry(uid) {
    const id = boardIdFor(state.period);
    const ids = state.period === 'global' ? ['global', 'global-2', 'global-3', 'global-4'] : [id];
    return (await removeFromBoards(uid, ids)) > 0;
  }
  async function purgeUserAllBoards(uid) {
    const ids = ['global', 'global-2', 'global-3', 'global-4', boardIdFor('daily'), boardIdFor('weekly'), boardIdFor('monthly')];
    return removeFromBoards(uid, [...new Set(ids)]);
  }
  async function onBoardAction(e) {
    const cp = e.target.closest('[data-ar-copy]'), rm = e.target.closest('[data-ar-rm]'), pg = e.target.closest('[data-ar-purge]');
    if (cp) { try { await navigator.clipboard.writeText(cp.dataset.arCopy); toast('User ID copied'); } catch { toast('Could not copy the user ID.'); } return; }
    const UI = root.ADM_UI;
    if (pg) {
      const nick = pg.dataset.nick, uid = pg.dataset.arPurge;
      const ok = UI ? await UI.confirmDialog({ title: `Purge ${nick} from ALL boards?`, body: '<p>Removes this student from the current Daily, Weekly, Monthly, and all All-Time leaderboard shards in one action. To block them permanently, use <b>Copy ID</b> and add it to <code>bannedUids()</code> in firestore.rules.</p>', ok: 'Purge all boards', danger: true }) : confirm(`Purge ${nick} from ALL boards?`);
      if (!ok) return;
      try {
        const n = await purgeUserAllBoards(uid);
        delete state.lbMap[uid];
        renderBoard();
        toast(n ? `Purged ${nick} from ${n} board${n === 1 ? '' : 's'}.` : 'That entry was not found on any active board.');
      } catch (err) { toast(err.message || 'Could not purge this user.'); }
      return;
    }
    if (!rm) return;
    const nick = rm.dataset.nick, uid = rm.dataset.arRm;
    const ok = UI ? await UI.confirmDialog({ title: `Remove ${nick} from this board?`, body: '<p>Their entry is deleted from this board only. It comes back the next time they sync unless they change their nickname. To keep someone off for good, use <b>Copy ID</b> and add it to <code>bannedUids()</code> in firestore.rules.</p>', ok: 'Remove entry', danger: true }) : confirm(`Remove ${nick} from this board?`);
    if (!ok) return;
    try {
      if (await removeBoardEntry(uid)) { delete state.lbMap[uid]; renderBoard(); toast(`Removed ${nick}.`); } else toast('That entry was already gone.');
    } catch (err) { toast(err.message || 'Could not remove this entry.'); }
  }

  function renderLobby() {
    const now = Math.floor(Date.now() / 1000);
    state.staleLobby = [];
    const items = Object.entries(state.lobby || {})
      .filter(([k, v]) => k !== '_last' && v && typeof v === 'object' && v.rid)
      .map(([code, v]) => {
        const stale = now - (Number(v.at) || 0) > LOBBY_TTL_SEC;
        if (stale) state.staleLobby.push(code);
        return Object.assign({ code, stale }, v);
      })
      .sort((a, b) => (b.at || 0) - (a.at || 0));

    document.getElementById('arLobbyBadge').textContent = items.length;
    const pruneBtn = document.getElementById('arPruneBtn');
    pruneBtn.hidden = !state.staleLobby.length;
    pruneBtn.textContent = `Prune ${state.staleLobby.length} stale`;

    const el = document.getElementById('arLobbyList');
    if (!items.length) {
      el.innerHTML = '<p class="hint">No open challenges in the stranger lobby.</p>';
      return;
    }
    el.innerHTML = items.map((x) => `
      <div class="act">
        <i class="dot" style="--accent:${x.stale ? '#f87171' : '#fbbf24'}"></i>
        <div class="tx">
          <b>${esc(x.code.toUpperCase())} · ${esc(x.cName)} (${esc(x.cScore)}/${esc(x.total)})</b>
          <span>${esc(x.rid)} · ${esc(x.mins)}m · ${esc(fmtAgo(x.at))}${x.stale ? ' · STALE' : ''}</span>
        </div>
        <button class="btn sm danger" type="button" data-rm-lobby="${esc(x.code)}">Remove</button>
      </div>`).join('');

    el.querySelectorAll('[data-rm-lobby]').forEach((b) => {
      b.addEventListener('click', async () => {
        const code = b.dataset.rmLobby;
        if (!(await removeLobbyCodes([code]).catch(() => false))) { toast('Could not remove this entry.'); return; }
        {
          delete state.lobby[code];
          renderLobby();
          renderKpis();
          toast(`Removed ${code.toUpperCase()} from lobby.`);
        }
      });
    });
  }

  function renderDuels() {
    const now = Math.floor(Date.now() / 1000);
    const enriched = state.duels.map((d) => {
      const done = d.status === 'done';
      const expired = d.status === 'claimed' && now >= (Number(d.claimedAt) || 0) + CLAIM_TTL_SEC;
      const locked = d.status === 'claimed' && !expired;
      const kind = done ? 'done' : expired ? 'expired' : locked ? 'locked' : 'open';
      return { d, kind };
    });
    const shown = state.duelFilter === 'all' ? enriched : enriched.filter((x) => x.kind === state.duelFilter);
    document.getElementById('arDuelsBadge').textContent = `${shown.length}${state.duelFilter !== 'all' ? '/' + enriched.length : ''}`;
    const el = document.getElementById('arDuelsList');
    if (!shown.length) {
      el.innerHTML = `<p class="hint">${enriched.length ? 'No duels match this filter.' : 'No duels recorded yet.'}</p>`;
      return;
    }
    el.innerHTML = shown.map(({ d, kind }) => {
      const color = kind === 'done' ? '#4ade80' : kind === 'locked' ? '#60a5fa' : kind === 'expired' ? '#f87171' : '#fbbf24';
      const stTxt = kind === 'done'
        ? `${esc(d.cName)} ${esc(d.cScore)} vs ${esc(d.oName)} ${esc(d.oScore)} (${fmtMin(d.oMs)})`
        : kind === 'locked'
          ? `Locked by ${esc(d.oName)} · ${Math.ceil(((Number(d.claimedAt) || 0) + CLAIM_TTL_SEC - now) / 60)}m left`
          : kind === 'expired'
            ? `Expired lock (${esc(d.oName)}) · Open to reclaim`
            : `Open (${esc(d.cScore)}/${esc(d.total)}) · ${d.public ? 'Public' : 'Private'}`;
      return `
        <div class="act">
          <i class="dot" style="--accent:${color}"></i>
          <div class="tx">
            <b>${esc((d._code || '').toUpperCase())} · ${esc(d.rid)}</b>
            <span>${stTxt} · ${esc(fmtAgo(d.at))}</span>
          </div>
          <div class="hist-acts">
            ${kind !== 'done' ? `<button class="btn sm danger" type="button" data-del-duel="${esc(d._code || '')}">Delete</button>` : ''}
            <a href="/acc/?duel=${encodeURIComponent(d._code || '')}" target="_blank" rel="noopener">Open</a>
          </div>
        </div>`;
    }).join('');
    el.querySelectorAll('[data-del-duel]').forEach((b) => {
      b.addEventListener('click', async () => {
        const code = b.dataset.delDuel;
        if (!code) return;
        const UI = root.ADM_UI;
        const ok = UI ? await UI.confirmDialog({ title: `Delete duel ${code.toUpperCase()}?`, body: '<p>Removes this duel document from Firestore and clears it from the lobby if present. Requires admin delete rules in firestore.rules.</p>', ok: 'Delete duel', danger: true }) : confirm(`Delete duel ${code.toUpperCase()}?`);
        if (!ok) return;
        try {
          const headers = await authHeaders(false);
          const res = await fetch(`${DB_BASE}/duels/${encodeURIComponent(code)}`, { method: 'DELETE', headers });
          if (res.status === 403) { toast('Firebase refused delete. Check admin rule in firestore.rules.'); return; }
          if (!res.ok && res.status !== 404) throw new Error(`Firestore ${res.status}`);
          await removeLobbyCodes([code]).catch(() => false);
          state.duels = state.duels.filter((x) => x._code !== code);
          delete state.lobby[code];
          renderDuels(); renderLobby(); renderKpis();
          toast(`Deleted duel ${code.toUpperCase()}.`);
        } catch (err) { toast(err.message || 'Could not delete duel.'); }
      });
    });
  }

  /* ---------- Listen to admin.js tab switch ---------- */
  let loadedOnce = false;
  root.addEventListener('adm:tab', (e) => {
    if (e.detail !== 'arena') return;
    mount();
    const tab = document.querySelector('.tabs [data-tab="arena"]');
    if (tab) requestAnimationFrame(() => tab.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    if (!loadedOnce) {
      loadedOnce = true;
      loadAll();
    }
  });
})();
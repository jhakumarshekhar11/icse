// Admin portal tools: Coverage Matrix & Exam Readiness, Repo Health Auditor,
// and In-Admin Config Editors (data/exams.json, data/seo.json, data/banner.json).
(() => {
  'use strict';
  const AC = window.ADMIN_CONFIG, GH = window.GH;
  const app = () => window.ADM_APP;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const splitList = (s) => String(s || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  const joinList = (a) => (Array.isArray(a) ? a.join(', ') : '');
  const safeUrl = (u) => {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^\//.test(s) && !/^\/\//.test(s)) return s;
    try { const p = new URL(s); return (p.protocol === 'https:' || p.protocol === 'http:') ? p.href : ''; } catch { return ''; }
  };

  const T = {
    covType: 'ALL',
    covMounted: false,
    healthMounted: false,
    healthScan: null,
    selOrphans: new Set(),
    cfgMounted: false,
    cfgLoaded: false,
    exams: null, origExams: null, examsDirty: false,
    seo: null, origSeo: null, seoDirty: false,
    banner: null, origBanner: null, bannerDirty: false
  };

  const DEFAULT_BANNER = {
    enabled: false,
    id: 'notice-1',
    tone: 'info',
    message: '',
    linkText: '',
    linkUrl: '',
    startDate: '',
    endDate: '',
    dismissible: true
  };

  /* ==================== 1. COVERAGE & EXAM READINESS ==================== */
  function renderCoverage() {
    const host = document.getElementById('coverageHost');
    const A = app(); if (!host || !A) return;
    const R = A.state.data.resources || [];
    const subjects = A.state.data.subjects || [];
    const types = A.state.data.types || [];

    // Exam-day readiness strip
    const raw = A.getExamsRaw();
    const tz = (raw && raw.timezone) || '+05:30';
    const now = Date.now();
    const examItems = (raw && Array.isArray(raw.papers) ? raw.papers : [])
      .filter((p) => p && p.show !== false && p.date && Array.isArray(p.siteSubjects) && p.siteSubjects.length)
      .map((p) => {
        const ms = Date.parse(`${p.date}T${p.time || '10:15'}:00${tz}`);
        const days = isNaN(ms) ? null : Math.ceil((ms - now) / 864e5);
        const docs = R.filter((r) => p.siteSubjects.includes(r.subject) && !r.draft);
        const drafts = R.filter((r) => p.siteSubjects.includes(r.subject) && r.draft).length;
        const noTimer = docs.filter((r) => A.isPaperType(r.type) && !(r.minutes > 0 && r.marks > 0)).length;
        const noMs = docs.filter((r) => A.isPaperType(r.type) && !A.noSchemeType(r.type) && !Number.isInteger(r.msFrom)).length;
        const latestYr = docs.reduce((mx, r) => Math.max(mx, Number(r.year) || 0), 0);
        const gaps = [];
        if (!docs.length) gaps.push('No live files');
        else {
          if (latestYr < 2026) gaps.push(`Latest: ${latestYr || '–'}`);
          if (noTimer) gaps.push(`${noTimer} no timer`);
          if (noMs) gaps.push(`${noMs} no msFrom`);
          if (drafts) gaps.push(`${drafts} draft${drafts === 1 ? '' : 's'}`);
        }
        return { p, ms: isNaN(ms) ? Infinity : ms, days, live: docs.length, gaps, sid: p.siteSubjects[0] };
      })
      .sort((a, b) => {
        const ap = a.days != null && a.days < 0 ? 1 : 0;
        const bp = b.days != null && b.days < 0 ? 1 : 0;
        return ap - bp || a.ms - b.ms;
      });

    const readinessHtml = examItems.length ? `
      <div class="ready-grid">
        ${examItems.map((it) => {
          const dLabel = it.days == null ? it.p.date : it.days < 0 ? 'Done' : it.days === 0 ? 'Today' : `${it.days}d left`;
          const urgent = it.days != null && it.days >= 0 && it.days <= 14;
          const ok = it.live > 0 && !it.gaps.length;
          return `<button type="button" class="ready-card${urgent ? ' is-urgent' : ''}${ok ? ' is-ok' : ''}" data-cov-subj="${esc(it.sid)}">
            <div class="ready-top"><b>${esc(it.p.subject)}</b><span class="badge ${urgent ? 'draft' : ok ? 'live' : 'req-b'}">${esc(dLabel)}</span></div>
            <div class="ready-sub">${esc(it.p.date)} · ${it.live} live</div>
            <div class="ready-gaps">${it.gaps.length ? it.gaps.map((g) => `<span class="gap-tag">${esc(g)}</span>`).join('') : '<span class="gap-ok">Ready</span>'}</div>
          </button>`;
        }).join('')}
      </div>` : '<p class="hint">No mapped exam papers found in <code>data/exams.json</code>. Configure them in the Config tab.</p>';

    // Coverage matrix
    const curType = T.covType;
    const scoped = curType === 'ALL' ? R : R.filter((r) => r.type === curType);
    const years = [...new Set(R.map((r) => parseInt(r.year, 10)).filter((y) => y >= 2000 && y <= 2100))].sort((a, b) => b - a);
    const typeOpts = `<option value="ALL"${curType === 'ALL' ? ' selected' : ''}>All types</option>` +
      types.map((t) => `<option value="${esc(t)}"${curType === t ? ' selected' : ''}>${esc(t)}</option>`).join('');

    const matrixRows = subjects.map((s) => {
      const cells = years.map((y) => {
        const items = scoped.filter((r) => r.subject === s.id && Number(r.year) === y);
        if (!items.length) {
          return `<td class="mx-cell is-miss"><button type="button" data-mx-add data-s="${esc(s.id)}" data-y="${y}" title="Upload ${esc(s.name)} ${y}${curType !== 'ALL' ? ' (' + esc(curType) + ')' : ''}">+</button></td>`;
        }
        const live = items.filter((r) => !r.draft);
        const draft = items.length - live.length;
        const warn = live.some((r) => A.isPaperType(r.type) && (!(r.minutes > 0 && r.marks > 0) || (!A.noSchemeType(r.type) && !Number.isInteger(r.msFrom))));
        const cls = !live.length ? 'is-draft' : warn ? 'is-warn' : 'is-live';
        const label = live.length ? `${live.length}${draft ? '+' + draft + 'd' : ''}` : `${draft}d`;
        const tip = `${s.name} ${y}: ${live.length} live, ${draft} draft${warn ? ' · missing timer or msFrom' : ''}`;
        return `<td class="mx-cell ${cls}"><button type="button" data-mx-view data-s="${esc(s.id)}" data-y="${y}" title="${esc(tip)}">${label}</button></td>`;
      }).join('');
      const tot = scoped.filter((r) => r.subject === s.id).length;
      return `<tr><th class="mx-sub"><span class="sj" style="--accent:${esc(s.accent || '#fff')}"><i class="dot"></i>${esc(s.name)}</span></th>${cells}<td class="mx-tot">${tot}</td></tr>`;
    }).join('');

    host.innerHTML = `
      <div class="glass tax-card" style="margin-bottom:16px">
        <div class="tax-head">
          <h2>Exam-Day Readiness</h2>
          <button class="btn sm" type="button" id="covEditExams">Edit datesheet</button>
        </div>
        <p class="hint xd-lead">Subjects ranked by nearest board exam in <code>data/exams.json</code>. Click any card to inspect that subject in Library.</p>
        ${readinessHtml}
      </div>

      <div class="glass tax-card">
        <div class="tax-head">
          <h2>Subject &times; Year Coverage Matrix</h2>
          <div class="tax-head-btns">
            <select id="covTypeSel" aria-label="Filter matrix by type">${typeOpts}</select>
            <button class="btn sm" type="button" id="covCsvBtn">Export CSV</button>
          </div>
        </div>
        <div class="mx-legend">
          <span><i class="mx-sw is-live"></i>Live</span>
          <span><i class="mx-sw is-warn"></i>Live (missing timer/msFrom)</span>
          <span><i class="mx-sw is-draft"></i>Draft only</span>
          <span><i class="mx-sw is-miss"></i>Missing — click <b>+</b> to upload</span>
        </div>
        ${years.length && subjects.length ? `
          <div class="mx-wrap">
            <table class="mx-tbl">
              <thead><tr><th class="mx-sub">Subject</th>${years.map((y) => `<th>${y}</th>`).join('')}<th>Total</th></tr></thead>
              <tbody>${matrixRows}</tbody>
            </table>
          </div>` : '<p class="hint">Add subjects and resources to populate the matrix.</p>'}
      </div>
    `;

    if (!T.covMounted) {
      T.covMounted = true;
      host.addEventListener('change', (e) => {
        if (e.target.id === 'covTypeSel') { T.covType = e.target.value; renderCoverage(); }
      });
      host.addEventListener('click', (e) => {
        if (e.target.closest('#covEditExams')) { A.show('config'); return; }
        if (e.target.closest('#covCsvBtn')) {
          const curA = app();
          const curR = curA.state.data.resources || [];
          const curSubjects = curA.state.data.subjects || [];
          const curScoped = T.covType === 'ALL' ? curR : curR.filter((r) => r.type === T.covType);
          const curYears = [...new Set(curR.map((r) => parseInt(r.year, 10)).filter((y) => y >= 2000 && y <= 2100))].sort((a, b) => b - a);
          const headers = ['Subject', ...curYears.map(String), 'Total'];
          const rows = curSubjects.map((s) => {
            const counts = curYears.map((y) => curScoped.filter((r) => r.subject === s.id && Number(r.year) === y).length);
            return [s.name, ...counts, counts.reduce((a, b) => a + b, 0)];
          });
          curA.downloadCsv('icse-coverage-' + curA.today() + '.csv', headers, rows);
          return;
        }
        const rc = e.target.closest('[data-cov-subj]');
        if (rc) { A.setLibFilter({ clear: true, filters: { subject: rc.dataset.covSubj } }); return; }
        const add = e.target.closest('[data-mx-add]');
        if (add) {
          A.prefillUpload({ subject: add.dataset.s, year: add.dataset.y, type: T.covType !== 'ALL' ? T.covType : '' });
          return;
        }
        const vw = e.target.closest('[data-mx-view]');
        if (vw) {
          const f = { subject: vw.dataset.s, year: vw.dataset.y };
          if (T.covType !== 'ALL') f.type = T.covType;
          A.setLibFilter({ clear: true, filters: f });
        }
      });
    }
  }

  /* ==================== 2. REPO & METADATA HEALTH AUDITOR ==================== */
  function computeMetaAudit() {
    const A = app();
    const R = A.state.data.resources || [];
    const byTitle = new Map(), byFile = new Map(), byId = new Map();
    R.forEach((r) => {
      const tk = String(r.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (tk) byTitle.set(tk, [...(byTitle.get(tk) || []), r]);
      const fk = String(r.file || '').trim();
      if (fk) byFile.set(fk, [...(byFile.get(fk) || []), r]);
      if (r.id) byId.set(r.id, [...(byId.get(r.id) || []), r]);
    });
    return {
      dupTitles: [...byTitle.values()].filter((g) => g.length > 1),
      dupFiles: [...byFile.values()].filter((g) => g.length > 1),
      dupIds: [...byId.values()].filter((g) => g.length > 1),
      noTimer: R.filter((r) => A.isPaperType(r.type) && !(r.minutes > 0 && r.marks > 0)),
      noMs: R.filter((r) => A.isPaperType(r.type) && !A.noSchemeType(r.type) && !Number.isInteger(r.msFrom)),
      noDesc: R.filter((r) => !String(r.description || '').trim()),
      lowTags: R.filter((r) => !Array.isArray(r.tags) || r.tags.length < 3),
      largePdf: R.filter((r) => (Number(r.size_kb) || 0) >= 8192),
      drafts: R.filter((r) => !!r.draft)
    };
  }

  async function runRepoScan() {
    const A = app();
    const btn = document.getElementById('hlScanBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Scanning…'; }
    try {
      const { tree, truncated } = await GH.repoTree();
      const pdfPrefix = GH.repoPath(AC.pdfDir || 'pdfs').replace(/\/+$/, '') + '/';
      const repoPdfs = tree.filter((e) => e.type === 'blob' && e.path.startsWith(pdfPrefix) && /\.pdf$/i.test(e.path));
      const pathSet = new Set(tree.filter((e) => e.type === 'blob').map((e) => e.path));
      const R = A.state.data.resources || [];
      const referenced = new Set();
      const broken = [];
      R.forEach((r) => {
        const clean = String(r.file || '').replace(/^\/+/, '');
        const rp = GH.repoPath(clean);
        if (clean) referenced.add(rp);
        if (!clean || !pathSet.has(rp)) broken.push(r);
      });
      const orphans = repoPdfs.filter((e) => !referenced.has(e.path)).map((e) => ({ path: e.path, size: e.size || 0 })).sort((a, b) => b.size - a.size);
      T.healthScan = { at: Date.now(), truncated, totalRepoPdfs: repoPdfs.length, broken, orphans };
      T.selOrphans.clear();
      renderHealth();
      A.toast(broken.length || orphans.length ? `Scan found ${broken.length} broken link${broken.length === 1 ? '' : 's'} and ${orphans.length} orphan PDF${orphans.length === 1 ? '' : 's'}.` : 'Repo looks completely clean!');
    } catch (e) {
      A.showError(e);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Scan repo PDFs'; }
    }
  }

  async function deleteSelectedOrphans() {
    const A = app();
    const paths = [...T.selOrphans];
    if (!paths.length) return;
    const totalBytes = (T.healthScan ? T.healthScan.orphans : []).filter((o) => T.selOrphans.has(o.path)).reduce((a, b) => a + (b.size || 0), 0);
    const ok = await A.confirmDialog({
      title: `Delete ${paths.length} orphan PDF${paths.length === 1 ? '' : 's'}?`,
      body: `<p>Not referenced by any entry in <code>resources.json</code> (${A.esc(A.fmtSize(totalBytes / 1024))}).</p><ul class="diff-list">${paths.slice(0, 8).map((p) => `<li>${esc(p)}</li>`).join('')}${paths.length > 8 ? `<li class="dim">…and ${paths.length - 8} more</li>` : ''}</ul>`,
      ok: 'Delete orphans', danger: true
    });
    if (!ok) return;
    try {
      await A.withBusy('Deleting orphans', () => A.deletePaths(`Clean up ${paths.length} orphan PDF${paths.length === 1 ? '' : 's'}`, paths));
      if (T.healthScan) T.healthScan.orphans = T.healthScan.orphans.filter((o) => !T.selOrphans.has(o.path));
      T.selOrphans.clear();
      renderHealth();
      A.toast(`Deleted ${paths.length} orphan PDF${paths.length === 1 ? '' : 's'}.`);
    } catch (e) { A.showError(e); }
  }

  function renderHealth() {
    const host = document.getElementById('healthHost');
    const A = app(); if (!host || !A) return;
    const m = computeMetaAudit();
    const sc = T.healthScan;
    const orphanBytes = sc ? sc.orphans.reduce((a, b) => a + (b.size || 0), 0) : 0;

    const kpi = (label, n, quick, warn) => `
      <button type="button" class="hl-kpi${warn && n ? ' is-warn' : ''}" data-hl-quick="${esc(quick)}">
        <b>${n}</b><span>${esc(label)}</span>
      </button>`;

    const dupBlock = (title, groups) => groups.length ? `
      <div class="hl-group"><h3>${esc(title)} (${groups.length})</h3>
        ${groups.map((g) => `<div class="act"><i class="dot" style="--accent:#fbbf24"></i><div class="tx"><b>${esc(g[0].title)}</b><span>${g.map((r) => `<button type="button" class="link-btn" data-hl-edit="${esc(r.id)}">${esc(r.id)}</button>`).join(', ')}</span></div></div>`).join('')}
      </div>` : '';

    host.innerHTML = `
      <div class="glass tax-card" style="margin-bottom:16px">
        <div class="tax-head">
          <h2>Metadata Health</h2>
          <button class="btn btn-primary sm" type="button" id="hlScanBtn">Scan repo PDFs</button>
        </div>
        <p class="hint xd-lead">Instant checks on <code>data/resources.json</code>. Click any tile to jump to the matching filter in Library.</p>
        <div class="hl-kpis">
          ${kpi('Missing timer', m.noTimer.length, 'no-timer', true)}
          ${kpi('Missing msFrom', m.noMs.length, 'no-ms', true)}
          ${kpi('Missing description', m.noDesc.length, 'no-desc', true)}
          ${kpi('Low tags (<3)', m.lowTags.length, 'low-tags', false)}
          ${kpi('Large PDFs (≥8 MB)', m.largePdf.length, 'large-pdf', false)}
          ${kpi('Drafts', m.drafts.length, 'draft', false)}
        </div>
        ${m.dupTitles.length || m.dupFiles.length || m.dupIds.length ? `
          <div style="margin-top:14px">
            ${dupBlock('Duplicate titles', m.dupTitles)}
            ${dupBlock('Shared PDF paths', m.dupFiles)}
            ${dupBlock('Duplicate IDs', m.dupIds)}
          </div>` : '<p class="hint" style="margin-top:12px">No duplicate titles, IDs, or shared PDF paths found.</p>'}
      </div>

      <div class="glass tax-card">
        <div class="tax-head">
          <h2>Repository PDF Audit${sc ? ` <span class="hint" style="font-weight:400">(${sc.totalRepoPdfs} PDFs scanned)</span>` : ''}</h2>
          <button class="btn danger sm" type="button" id="hlDelOrphans" ${T.selOrphans.size ? '' : 'hidden'}>Delete ${T.selOrphans.size} orphan${T.selOrphans.size === 1 ? '' : 's'}</button>
        </div>
        ${!sc ? '<p class="hint">Click <b>Scan repo PDFs</b> above to cross-check <code>resources.json</code> against actual files in <code>/pdfs/</code> via the GitHub tree API.</p>' : `
          ${sc.truncated ? '<p class="err">Warning: repository tree was truncated by GitHub API limits.</p>' : ''}
          <div class="act-grid" style="margin-top:10px">
            <div>
              <h3 class="an-h3">Broken PDF links (${sc.broken.length})</h3>
              ${sc.broken.length ? sc.broken.map((r) => `<div class="act"><i class="dot" style="--accent:#f87171"></i><div class="tx"><b>${esc(r.title)}</b><span>${esc(r.file || '(no file path)')}</span></div><button class="btn sm" type="button" data-hl-edit="${esc(r.id)}">Edit</button></div>`).join('') : '<p class="hint">Every resource points to an existing PDF.</p>'}
            </div>
            <div>
              <h3 class="an-h3">Orphan PDFs (${sc.orphans.length}${orphanBytes ? ' · ' + esc(A.fmtSize(orphanBytes / 1024)) : ''})</h3>
              ${sc.orphans.length ? `
                <div style="margin-bottom:8px"><button class="btn sm" type="button" id="hlSelAllOrph">${T.selOrphans.size === sc.orphans.length ? 'Clear selection' : 'Select all orphans'}</button></div>
                ${sc.orphans.map((o) => `<label class="act hl-orph"><input type="checkbox" data-orph="${esc(o.path)}" ${T.selOrphans.has(o.path) ? 'checked' : ''}><div class="tx"><b>${esc(o.path.split('/').pop())}</b><span>${esc(o.path)} · ${esc(A.fmtSize(o.size / 1024))}</span></div></label>`).join('')}
              ` : '<p class="hint">No unreferenced PDFs in /pdfs/.</p>'}
            </div>
          </div>`}
      </div>
    `;

    if (!T.healthMounted) {
      T.healthMounted = true;
      host.addEventListener('click', (e) => {
        if (e.target.closest('#hlScanBtn')) { runRepoScan(); return; }
        if (e.target.closest('#hlDelOrphans')) { deleteSelectedOrphans(); return; }
        if (e.target.closest('#hlSelAllOrph') && T.healthScan) {
          if (T.selOrphans.size === T.healthScan.orphans.length) T.selOrphans.clear();
          else T.healthScan.orphans.forEach((o) => T.selOrphans.add(o.path));
          renderHealth(); return;
        }
        const q = e.target.closest('[data-hl-quick]');
        if (q) {
          const k = q.dataset.hlQuick;
          if (k === 'draft') A.setLibFilter({ clear: true, filters: { status: 'draft' } });
          else A.setLibFilter({ clear: true, filters: { quick: k } });
          return;
        }
        const ed = e.target.closest('[data-hl-edit]');
        if (ed) {
          const r = A.state.data.resources.find((x) => x.id === ed.dataset.hlEdit);
          if (r) A.openEdit(r);
        }
      });
      host.addEventListener('change', (e) => {
        if (e.target.matches('[data-orph]')) {
          const p = e.target.dataset.orph;
          if (e.target.checked) T.selOrphans.add(p); else T.selOrphans.delete(p);
          const del = document.getElementById('hlDelOrphans');
          if (del) {
            del.hidden = !T.selOrphans.size;
            del.textContent = `Delete ${T.selOrphans.size} orphan${T.selOrphans.size === 1 ? '' : 's'}`;
          }
        }
      });
    }
  }

  /* ==================== 3. CONFIG EDITORS (EXAMS, SEO, BANNER) ==================== */
  async function loadConfigs(force = false) {
    if (T.cfgLoaded && !force) { renderConfig(); return; }
    const host = document.getElementById('configHost');
    if (host) host.innerHTML = '<div class="glass tax-card"><p class="hint">Loading config files from GitHub…</p></div>';
    try {
      const [ex, se, bn] = await Promise.all([
        GH.readJsonFile('data/exams.json', { title: 'ICSE Board Exams', label: 'Exams begin on', date: '', time: '10:00', timezone: '+05:30', rules: {}, papers: [] }),
        GH.readJsonFile('data/seo.json', { subjectAliases: {}, typeAliases: {}, subjectKeywords: {}, resourceKeywords: {}, siteKeywords: [] }),
        GH.readJsonFile('data/banner.json', DEFAULT_BANNER)
      ]);
      T.origExams = structuredClone(ex.data); T.exams = structuredClone(ex.data); T.examsDirty = false;
      T.origSeo = structuredClone(se.data); T.seo = structuredClone(se.data); T.seoDirty = false;
      T.origBanner = Object.assign({}, DEFAULT_BANNER, bn.data || {}); T.banner = structuredClone(T.origBanner); T.bannerDirty = false;
      T.cfgLoaded = true;
      renderConfig();
    } catch (e) {
      if (host) host.innerHTML = `<div class="glass tax-card"><p class="err">${esc(e.message)}</p><button class="btn sm" id="cfgRetryBtn" type="button">Retry</button></div>`;
    }
  }

  function syncCfgButtons() {
    const set = (saveId, rstId, dirty) => {
      const s = document.getElementById(saveId), r = document.getElementById(rstId);
      if (s) s.disabled = !dirty;
      if (r) r.disabled = !dirty;
    };
    set('exSave', 'exReset', T.examsDirty);
    set('seoSave', 'seoReset', T.seoDirty);
    set('bnSave', 'bnReset', T.bannerDirty);
  }

  function bannerPreviewHtml(b) {
    if (!b || !b.message.trim()) return '<p class="hint">Type a message to preview the banner.</p>';
    const href = safeUrl(b.linkUrl);
    return `<div class="site-banner sb-${esc(b.tone || 'info')}" role="note">
      <span class="sb-msg">${esc(b.message)}</span>
      ${href && b.linkText ? `<a class="sb-link" href="${esc(href)}" target="_blank" rel="noopener">${esc(b.linkText)}</a>` : ''}
      ${b.dismissible ? '<span class="sb-x" aria-hidden="true">&times;</span>' : ''}
    </div>`;
  }

  function renderConfig() {
    const host = document.getElementById('configHost');
    const A = app(); if (!host || !A || !T.exams || !T.seo || !T.banner) return;
    const subjects = A.state.data.subjects || [];
    const types = A.state.data.types || [];
    const ex = T.exams, se = T.seo, bn = T.banner;
    const papers = Array.isArray(ex.papers) ? ex.papers : [];

    // SEO maps
    const subjAliasKeys = [...new Set([...subjects.map((s) => s.id), ...Object.keys(se.subjectAliases || {})])];
    const subjKwKeys = [...new Set([...subjects.map((s) => s.id), ...Object.keys(se.subjectKeywords || {})])];
    const typeAliasKeys = [...new Set([...types, ...Object.keys(se.typeAliases || {})])];
    const resKwEntries = Object.entries(se.resourceKeywords || {});

    host.innerHTML = `
      <nav class="tax-jump" aria-label="Jump to config section">
        <button class="chip" type="button" data-cfg-jump="#cfgBanner">Announcement banner</button>
        <button class="chip" type="button" data-cfg-jump="#cfgExams">Datesheet (exams.json)</button>
        <button class="chip" type="button" data-cfg-jump="#cfgSeo">SEO &amp; aliases (seo.json)</button>
      </nav>

      <div class="glass tax-card cfg-card" id="cfgBanner">
        <div class="tax-head">
          <h2>Site Announcement Banner</h2>
          <label class="cfg-toggle"><input type="checkbox" id="bnEnabled" ${bn.enabled ? 'checked' : ''}><span>Enabled on site</span></label>
        </div>
        <p class="hint xd-lead">Shows a dismissible bar at the top of the public site. Stored in <code>data/banner.json</code>.</p>
        <div class="cfg-grid">
          <div class="field"><label for="bnMsg">Message</label><input id="bnMsg" type="text" maxlength="200" value="${esc(bn.message)}" placeholder="e.g. ICSE 2027 specimen papers updated!"></div>
          <div class="field"><label for="bnTone">Style</label><select id="bnTone">
            <option value="info"${bn.tone === 'info' ? ' selected' : ''}>Info (blue)</option>
            <option value="success"${bn.tone === 'success' ? ' selected' : ''}>Success (green)</option>
            <option value="warn"${bn.tone === 'warn' ? ' selected' : ''}>Warning (amber)</option>
            <option value="urgent"${bn.tone === 'urgent' ? ' selected' : ''}>Urgent (red)</option>
          </select></div>
          <div class="field"><label for="bnLinkText">Link text (optional)</label><input id="bnLinkText" type="text" maxlength="40" value="${esc(bn.linkText)}" placeholder="View now"></div>
          <div class="field"><label for="bnLinkUrl">Link URL (optional)</label><input id="bnLinkUrl" type="text" value="${esc(bn.linkUrl)}" placeholder="/#maths or https://…"></div>
          <div class="field"><label for="bnStart">Start date (optional)</label><input id="bnStart" type="date" value="${esc(bn.startDate)}"></div>
          <div class="field"><label for="bnEnd">End date (optional)</label><input id="bnEnd" type="date" value="${esc(bn.endDate)}"></div>
          <div class="field"><label for="bnId">Notice ID</label><input id="bnId" type="text" value="${esc(bn.id)}" placeholder="notice-2027-01"></div>
          <div class="field" style="justify-content:flex-end"><label class="cfg-toggle"><input type="checkbox" id="bnDismiss" ${bn.dismissible !== false ? 'checked' : ''}><span>Allow students to dismiss</span></label></div>
        </div>
        <div class="cfg-preview"><span class="hint">Preview:</span><div id="bnPreview">${bannerPreviewHtml(bn)}</div></div>
        <div class="tax-save">
          <button class="btn btn-primary" id="bnSave" type="button" ${T.bannerDirty ? '' : 'disabled'}>Save banner</button>
          <button class="btn" id="bnReset" type="button" ${T.bannerDirty ? '' : 'disabled'}>Discard</button>
          <span class="hint">Change the Notice ID when updating text so dismissed users see it again.</span>
        </div>
      </div>

      <div class="glass tax-card cfg-card" id="cfgExams">
        <div class="tax-head">
          <h2>Datesheet Editor <span class="hint" style="font-weight:400">(data/exams.json)</span></h2>
          <button class="btn sm" type="button" id="exAddRow">+ Add paper</button>
        </div>
        <div class="cfg-grid">
          <div class="field"><label for="exTitle">Title</label><input id="exTitle" type="text" value="${esc(ex.title || '')}"></div>
          <div class="field"><label for="exLabel">Countdown label</label><input id="exLabel" type="text" value="${esc(ex.label || '')}"></div>
          <div class="field"><label for="exDate">Start date</label><input id="exDate" type="date" value="${esc(ex.date || '')}"></div>
          <div class="field"><label for="exTime">Start time</label><input id="exTime" type="text" value="${esc(ex.time || '10:00')}" placeholder="10:00"></div>
          <div class="field"><label for="exTz">Timezone</label><input id="exTz" type="text" value="${esc(ex.timezone || '+05:30')}" placeholder="+05:30"></div>
        </div>
        <div class="ex-list">
          ${papers.map((p, i) => `
            <div class="ex-row" data-ex-i="${i}">
              <input type="date" data-ex-f="date" value="${esc(p.date || '')}" aria-label="Date">
              <input type="text" data-ex-f="time" value="${esc(p.time || '')}" placeholder="10:15" aria-label="Time">
              <input type="text" data-ex-f="reading" value="${esc(p.reading || '')}" placeholder="10:00" aria-label="Reading time">
              <input type="text" data-ex-f="seatBy" value="${esc(p.seatBy || '')}" placeholder="09:45" aria-label="Seat by">
              <input type="text" data-ex-f="duration" value="${esc(p.duration || '')}" placeholder="2 hrs." aria-label="Duration">
              <input type="text" data-ex-f="subject" value="${esc(p.subject || '')}" placeholder="Subject" aria-label="Subject">
              <input type="text" data-ex-f="detail" value="${esc(p.detail || '')}" placeholder="Detail" aria-label="Detail">
              <input type="text" data-ex-f="siteSubjects" value="${esc(joinList(p.siteSubjects))}" placeholder="site IDs (comma)" aria-label="Site subject IDs">
              <label class="cfg-toggle sm" title="Show on public datesheet"><input type="checkbox" data-ex-f="show" ${p.show !== false ? 'checked' : ''}><span>Show</span></label>
              <button class="ib del" type="button" data-ex-del="${i}" aria-label="Remove row" title="Remove">${A.icon('trash')}</button>
            </div>`).join('')}
        </div>
        <div class="tax-save">
          <button class="btn btn-primary" id="exSave" type="button" ${T.examsDirty ? '' : 'disabled'}>Save datesheet</button>
          <button class="btn" id="exReset" type="button" ${T.examsDirty ? '' : 'disabled'}>Discard</button>
          <span class="hint">${papers.length} papers · Group details on elective rows are preserved automatically.</span>
        </div>
      </div>

      <div class="glass tax-card cfg-card" id="cfgSeo">
        <div class="tax-head">
          <h2>SEO &amp; Search Aliases <span class="hint" style="font-weight:400">(data/seo.json)</span></h2>
        </div>
        <div class="field" style="margin-bottom:14px">
          <label for="seoSiteKw">Site-wide keywords (comma or newline separated)</label>
          <textarea id="seoSiteKw" rows="2">${esc(joinList(se.siteKeywords))}</textarea>
        </div>
        <h3 class="an-h3">Subject aliases</h3>
        <div class="seo-list">
          ${subjAliasKeys.map((k) => {
            const s = A.subj(k);
            return `<label class="seo-row"><span>${esc(s ? s.name : k)}</span><input type="text" data-seo-map="subjectAliases" data-seo-k="${esc(k)}" value="${esc(joinList((se.subjectAliases || {})[k]))}" placeholder="Comma separated aliases"></label>`;
          }).join('')}
        </div>
        <h3 class="an-h3" style="margin-top:16px">Type aliases</h3>
        <div class="seo-list">
          ${typeAliasKeys.map((k) => `<label class="seo-row"><span>${esc(k)}</span><input type="text" data-seo-map="typeAliases" data-seo-k="${esc(k)}" value="${esc(joinList((se.typeAliases || {})[k]))}" placeholder="Comma separated aliases"></label>`).join('')}
        </div>
        <h3 class="an-h3" style="margin-top:16px">Subject keywords</h3>
        <div class="seo-list">
          ${subjKwKeys.map((k) => {
            const s = A.subj(k);
            return `<label class="seo-row"><span>${esc(s ? s.name : k)}</span><input type="text" data-seo-map="subjectKeywords" data-seo-k="${esc(k)}" value="${esc(joinList((se.subjectKeywords || {})[k]))}" placeholder="Comma separated keywords"></label>`;
          }).join('')}
        </div>
        <div class="tax-head" style="margin-top:16px">
          <h3 class="an-h3" style="margin:0">Resource-specific keywords</h3>
          <button class="btn sm" type="button" id="seoAddResKw">+ Add resource</button>
        </div>
        <div class="seo-list" style="margin-top:8px">
          ${resKwEntries.map(([rid, kws]) => `<div class="seo-row is-res" data-rkw-k="${esc(rid)}"><input type="text" class="seo-rid" value="${esc(rid)}" data-rkw-id aria-label="Resource ID"><input type="text" value="${esc(joinList(kws))}" data-rkw-val placeholder="Comma separated keywords" aria-label="Keywords"><button class="ib del" type="button" data-rkw-del="${esc(rid)}" aria-label="Remove">${A.icon('trash')}</button></div>`).join('') || '<p class="hint">No resource-specific keywords yet.</p>'}
        </div>
        <div class="tax-save">
          <button class="btn btn-primary" id="seoSave" type="button" ${T.seoDirty ? '' : 'disabled'}>Save SEO config</button>
          <button class="btn" id="seoReset" type="button" ${T.seoDirty ? '' : 'disabled'}>Discard</button>
        </div>
      </div>
    `;

    if (!T.cfgMounted) {
      T.cfgMounted = true;
      host.addEventListener('click', onConfigClick);
      host.addEventListener('input', onConfigInput);
      host.addEventListener('change', onConfigInput);
    }
  }

  function onConfigInput(e) {
    const t = e.target;
    if (t.id === 'bnEnabled') { T.banner.enabled = t.checked; T.bannerDirty = true; syncCfgButtons(); return; }
    if (t.id === 'bnDismiss') { T.banner.dismissible = t.checked; T.bannerDirty = true; }
    else if (t.id === 'bnMsg') { T.banner.message = t.value; T.bannerDirty = true; }
    else if (t.id === 'bnTone') { T.banner.tone = t.value; T.bannerDirty = true; }
    else if (t.id === 'bnLinkText') { T.banner.linkText = t.value; T.bannerDirty = true; }
    else if (t.id === 'bnLinkUrl') { T.banner.linkUrl = t.value; T.bannerDirty = true; }
    else if (t.id === 'bnStart') { T.banner.startDate = t.value; T.bannerDirty = true; }
    else if (t.id === 'bnEnd') { T.banner.endDate = t.value; T.bannerDirty = true; }
    else if (t.id === 'bnId') { T.banner.id = slug(t.value) || ''; T.bannerDirty = true; }
    if (/^bn/.test(t.id)) {
      const prev = document.getElementById('bnPreview');
      if (prev) prev.innerHTML = bannerPreviewHtml(T.banner);
      syncCfgButtons(); return;
    }

    if (t.id === 'exTitle') { T.exams.title = t.value; T.examsDirty = true; syncCfgButtons(); return; }
    if (t.id === 'exLabel') { T.exams.label = t.value; T.examsDirty = true; syncCfgButtons(); return; }
    if (t.id === 'exDate') { T.exams.date = t.value; T.examsDirty = true; syncCfgButtons(); return; }
    if (t.id === 'exTime') { T.exams.time = t.value; T.examsDirty = true; syncCfgButtons(); return; }
    if (t.id === 'exTz') { T.exams.timezone = t.value; T.examsDirty = true; syncCfgButtons(); return; }
    const row = t.closest('[data-ex-i]');
    if (row && t.dataset.exF) {
      const p = T.exams.papers[+row.dataset.exI];
      if (!p) return;
      const f = t.dataset.exF;
      if (f === 'show') p.show = t.checked;
      else if (f === 'siteSubjects') { const list = splitList(t.value); if (list.length) p.siteSubjects = list; else delete p.siteSubjects; }
      else p[f] = t.value;
      T.examsDirty = true; syncCfgButtons(); return;
    }

    if (t.id === 'seoSiteKw') { T.seo.siteKeywords = splitList(t.value); T.seoDirty = true; syncCfgButtons(); return; }
    if (t.dataset.seoMap && t.dataset.seoK) {
      const mp = t.dataset.seoMap;
      if (!T.seo[mp]) T.seo[mp] = {};
      const vals = splitList(t.value);
      if (vals.length) T.seo[mp][t.dataset.seoK] = vals;
      else delete T.seo[mp][t.dataset.seoK];
      T.seoDirty = true; syncCfgButtons(); return;
    }
    const rkw = t.closest('[data-rkw-k]');
    if (rkw) {
      const oldK = rkw.dataset.rkwK;
      if (!T.seo.resourceKeywords) T.seo.resourceKeywords = {};
      if (t.hasAttribute('data-rkw-val')) {
        T.seo.resourceKeywords[oldK] = splitList(t.value);
      } else if (t.hasAttribute('data-rkw-id')) {
        const nk = slug(t.value);
        if (nk && nk !== oldK) {
          T.seo.resourceKeywords[nk] = T.seo.resourceKeywords[oldK] || [];
          delete T.seo.resourceKeywords[oldK];
          rkw.dataset.rkwK = nk;
        }
      }
      T.seoDirty = true; syncCfgButtons();
    }
  }

  async function onConfigClick(e) {
    const A = app();
    if (e.target.closest('#cfgRetryBtn')) { loadConfigs(true); return; }
    const jp = e.target.closest('[data-cfg-jump]');
    if (jp) { const el = document.querySelector(jp.dataset.cfgJump); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }

    if (e.target.closest('#bnReset')) { T.banner = structuredClone(T.origBanner); T.bannerDirty = false; renderConfig(); return; }
    if (e.target.closest('#bnSave')) {
      const out = Object.assign({}, T.banner, { id: slug(T.banner.id || '') || 'notice-' + A.today() });
      if (out.enabled && !String(out.message || '').trim()) { A.toast('Enter a banner message before enabling it.', { error: true }); return; }
      try {
        const c = await A.withBusy('Saving banner', (step) => GH.commit({
          message: `${AC.commitPrefix} Update announcement banner`,
          upserts: [{ path: GH.repoPath('data/banner.json'), text: JSON.stringify(out, null, 2) + '\n' }],
          onStep: step
        }));
        T.origBanner = structuredClone(out); T.banner = out; T.bannerDirty = false; renderConfig();
        A.doneDialog({ title: 'Banner saved', body: 'The announcement banner updates on the site after Cloudflare Pages redeploys.', url: c.url });
      } catch (err) { A.showError(err); }
      return;
    }

    if (e.target.closest('#exAddRow')) {
      if (!Array.isArray(T.exams.papers)) T.exams.papers = [];
      T.exams.papers.push({ date: T.exams.date || A.today(), time: '10:15', reading: '10:00', seatBy: '09:45', duration: '2 hrs.', subject: '', detail: '', show: true });
      T.examsDirty = true; renderConfig(); return;
    }
    const delEx = e.target.closest('[data-ex-del]');
    if (delEx) {
      T.exams.papers.splice(+delEx.dataset.exDel, 1);
      T.examsDirty = true; renderConfig(); return;
    }
    if (e.target.closest('#exReset')) { T.exams = structuredClone(T.origExams); T.examsDirty = false; renderConfig(); return; }
    if (e.target.closest('#exSave')) {
      try {
        const sorted = structuredClone(T.exams);
        sorted.papers = (sorted.papers || []).filter((p) => p && (p.subject || p.date)).sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.time).localeCompare(String(b.time)));
        const c = await A.withBusy('Saving datesheet', (step) => GH.commit({
          message: `${AC.commitPrefix} Update exams datesheet`,
          upserts: [{ path: GH.repoPath('data/exams.json'), text: JSON.stringify(sorted, null, 2) + '\n' }],
          onStep: step
        }));
        T.origExams = structuredClone(sorted); T.exams = sorted; T.examsDirty = false; A.setExamsRaw(sorted); renderConfig();
        A.doneDialog({ title: 'Datesheet saved', body: 'Countdown cards and "Soonest exam" sort now use the updated schedule.', url: c.url });
      } catch (err) { A.showError(err); }
      return;
    }

    if (e.target.closest('#seoAddResKw')) {
      if (!T.seo.resourceKeywords) T.seo.resourceKeywords = {};
      const key = 'resource-id-' + (Object.keys(T.seo.resourceKeywords).length + 1);
      T.seo.resourceKeywords[key] = [];
      T.seoDirty = true; renderConfig(); return;
    }
    const delRk = e.target.closest('[data-rkw-del]');
    if (delRk) {
      delete T.seo.resourceKeywords[delRk.dataset.rkwDel];
      T.seoDirty = true; renderConfig(); return;
    }
    if (e.target.closest('#seoReset')) { T.seo = structuredClone(T.origSeo); T.seoDirty = false; renderConfig(); return; }
    if (e.target.closest('#seoSave')) {
      try {
        const clean = structuredClone(T.seo);
        if (clean.resourceKeywords) {
          Object.keys(clean.resourceKeywords).forEach((k) => { if (!clean.resourceKeywords[k].length) delete clean.resourceKeywords[k]; });
        }
        const c = await A.withBusy('Saving SEO config', (step) => GH.commit({
          message: `${AC.commitPrefix} Update SEO aliases and keywords`,
          upserts: [{ path: GH.repoPath('data/seo.json'), text: JSON.stringify(clean, null, 2) + '\n' }],
          onStep: step
        }));
        T.origSeo = structuredClone(clean); T.seo = clean; T.seoDirty = false; renderConfig();
        A.doneDialog({ title: 'SEO config saved', body: 'Saved to data/seo.json.', url: c.url });
      } catch (err) { A.showError(err); }
    }
  }

  /* ==================== LISTENERS & EXPORT ==================== */
  window.addEventListener('adm:tab', (e) => {
    const t = e.detail;
    if (t === 'coverage') renderCoverage();
    else if (t === 'health') renderHealth();
    else if (t === 'config') loadConfigs(false);
  });
  window.addEventListener('adm:data', () => {
    const A = app(); if (!A) return;
    if (A.state.tab === 'coverage') renderCoverage();
    else if (A.state.tab === 'health') renderHealth();
  });

  window.ADM_TOOLS = {
    isDirty: () => !!(T.examsDirty || T.seoDirty || T.bannerDirty),
    renderCoverage,
    renderHealth
  };
})();

// Download counter, stored in your own Firebase project (Cloud Firestore).
// ONE small document holds every count:   stats/downloads  =  { "<paper id>": 12, "<paper id>": 40, ... }
//   - Loading all counts is ONE document read, however many papers there are.
//   - EVERY click on a Download button adds 1 to that paper's field (atomic Firestore increment).
//   - A failed write is retried up to 3 times, and the reason is printed in the browser console (F12).
// Two more counts live in a SECOND document (default stats/activity), one field per paper and kind:
//   "o-<paper id>"  =  how many people opened the paper (reader, share link, Continue, Compare, download, paper page)
//   "e-<paper id>"  =  how many timed exams were started on the paper
//   - A paper counts as opened ONCE per browser tab session, so reloading or reopening does not inflate it.
//   - Like the downloads, every write changes ONE field by exactly 1 (that is what firestore.rules allows).
// It talks to Firestore's REST API with the public web API key from firebase-config.js, so no SDK is loaded.
// Needs the rules in firestore.rules. With no Firebase keys set it does nothing.
(function (root) {
  'use strict';
  var DB = '(default)';
  var ID_OK = /^[a-z0-9-]{1,80}$/;   // must match the rule in firestore.rules

  function setup() {
    var f = root.ICSE_FIREBASE || {}, c = (root.ICSE_CONFIG || {}).counter || {};
    if (c.enabled === false || !f.apiKey || !f.projectId) return null;
    var doc = String(c.doc || 'stats/downloads').replace(/^\/|\/$/g, '');
    var path = 'projects/' + f.projectId + '/databases/' + DB + '/documents';
    var act = String(c.activityDoc || 'stats/activity').replace(/^\/|\/$/g, '');
    var live = String(c.liveDoc || 'stats/live').replace(/^\/|\/$/g, '');
    var liveTtl = Math.max(60, Number(c.liveTtlSeconds) || 420);
    var liveHb = Math.max(45, Number(c.liveHeartbeatSeconds) || 180) * 1000;
    var livePoll = Math.max(30, Number(c.livePollSeconds) || 180);
    var liveCacheMs = Math.max(60, Math.floor(livePoll * 0.8)) * 1000;
    return { key: encodeURIComponent(f.apiKey), base: 'https://firestore.googleapis.com/v1/' + path, path: path, doc: doc, act: act, live: live, liveTtl: liveTtl, liveHb: liveHb, liveCacheMs: liveCacheMs };
  }

  // Builds an atomic Firestore REST commit that sets `_last` to the target field name and increments that field by 1.
  // `_last` lets firestore.rules validate the dynamic field name without calling unsupported Set/List.toList().
  function buildIncrementBody(docPath, field) {
    return JSON.stringify({
      writes: [{
        update: {
          name: docPath,
          fields: { _last: { stringValue: field } }
        },
        updateMask: { fieldPaths: ['_last'] },
        updateTransforms: [{
          fieldPath: '`' + field + '`',
          increment: { integerValue: '1' }
        }]
      }]
    });
  }

  /* ---------- opens and timed exams ---------- */
  var PREFIX = { open: 'o-', exam: 'e-' };
  var AID_OK = /^[a-z0-9-]{1,77}$/;   // prefix + id must stay within the 80 characters firestore.rules allows
  var OPENED = 'icse:opened';

  function seenThisSession(id) {
    try {
      var list = JSON.parse(sessionStorage.getItem(OPENED) || '[]');
      if (list.indexOf(id) !== -1) return true;
      list.push(id); sessionStorage.setItem(OPENED, JSON.stringify(list));
    } catch (e) { /* storage blocked: fall through and count */ }
    return false;
  }

  // Adds 1 to one field of the activity document. Fire and forget, with retries.
  function track(kind, id) {
    var s = setup(); if (!s || !id || !AID_OK.test(id)) return false;
    var field = PREFIX[kind] + id;
    var body = buildIncrementBody(s.path + '/' + s.act, field);
    var tries = 0;
    (function send() {
      tries++;
      var retry = function () { if (tries < 4) setTimeout(send, 600 * Math.pow(2, tries - 1) + Math.random() * 400); };
      try {
        fetch(s.base + ':commit?key=' + s.key, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: tries === 1 })
          .then(function (res) {
            if (res.ok) return;
            res.text().then(function (t) { console.warn('Activity counter: Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
            if (res.status === 409 || res.status === 429 || res.status >= 500) retry();
          })
          .catch(retry);
      } catch (e) { /* ignore */ }
    })();
    try { root.dispatchEvent(new CustomEvent('icse:counted', { detail: { kind: kind, id: id } })); } catch (e) { /* ignore */ }
    return true;
  }

  root.ICSE_COUNTER = {
    ready: function () { return !!setup(); },

    // Resolves to { paperId: count } or null if it could not be read (the caller then keeps what it already had)
    fetchAll: function () {
      var s = setup(); if (!s) return Promise.resolve(null);
      return fetch(s.base + '/' + s.doc + '?key=' + s.key).then(function (res) {
        if (res.status === 404) return {};                  // nothing counted yet
        if (!res.ok) {
          res.text().then(function (t) { console.warn('Download counter: reading counts failed, Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
          return null;
        }
        return res.json().then(function (j) {
          var out = {}, fields = j.fields || {};
          Object.keys(fields).forEach(function (id) {
            if (id === '_last') return;
            var v = fields[id] || {};
            out[id] = Number(v.integerValue !== undefined ? v.integerValue : v.doubleValue) || 0;
          });
          return out;
        });
      }).catch(function () { return null; });
    },

    // Someone opened a paper, in any way. Counted once per paper per tab session.
    open: function (id) { if (!id || seenThisSession(id)) return; track('open', id); },

    // A timed exam was started on a paper. Every start counts.
    exam: function (id) { track('exam', id); },

    // Resolves to { opens: { id: n }, exams: { id: n } } or null if it could not be read
    fetchActivity: function () {
      var s = setup(); if (!s) return Promise.resolve(null);
      return fetch(s.base + '/' + s.act + '?key=' + s.key).then(function (res) {
        if (res.status === 404) return { opens: {}, exams: {} };
        if (!res.ok) {
          res.text().then(function (t) { console.warn('Activity counter: reading counts failed, Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
          return null;
        }
        return res.json().then(function (j) {
          var out = { opens: {}, exams: {} }, fields = j.fields || {};
          Object.keys(fields).forEach(function (k) {
            var v = fields[k] || {}, n = Number(v.integerValue !== undefined ? v.integerValue : v.doubleValue) || 0;
            if (k.indexOf('o-') === 0) out.opens[k.slice(2)] = n;
            else if (k.indexOf('e-') === 0) out.exams[k.slice(2)] = n;
          });
          return out;
        });
      }).catch(function () { return null; });
    },

    // Adds 1 to one paper's download count. Fire and forget, with retries.
    hit: function (id) {
      var s = setup();
      if (!s) { console.warn('Download counter is off: Firebase keys are not set on this site'); return; }
      if (!id || !ID_OK.test(id)) return;
      var body = buildIncrementBody(s.path + '/' + s.doc, id);
      var tries = 0;
      function send() {
        tries++;
        var retry = function () { if (tries < 4) setTimeout(send, 600 * Math.pow(2, tries - 1) + Math.random() * 400); };
        try {
          fetch(s.base + ':commit?key=' + s.key, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: tries === 1 })
            .then(function (res) {
              if (res.ok) return;
              // 403 = Firestore rules or API key restrictions, 400 = bad request
              res.text().then(function (t) { console.warn('Download counter: Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
              if (res.status === 409 || res.status === 429 || res.status >= 500) retry();
            })
            .catch(retry);
        } catch (e) { /* ignore */ }
      }
      send();
    },

    /* ---------- ads poll (stats/poll) ---------- */
    votePoll: function (choice) {
      var s = setup();
      var field = choice === 'yes' ? 'ads-yes' : choice === 'no' ? 'ads-no' : '';
      if (!s || !field) return Promise.resolve(false);
      var body = buildIncrementBody(s.path + '/stats/poll', field);
      return new Promise(function (resolve) {
        var tries = 0;
        (function send() {
          tries++;
          var retry = function () {
            if (tries < 4) setTimeout(send, 600 * Math.pow(2, tries - 1) + Math.random() * 400);
            else resolve(false);
          };
          try {
            fetch(s.base + ':commit?key=' + s.key, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: tries === 1 })
              .then(function (res) {
                if (res.ok) return resolve(true);
                res.text().then(function (t) { console.warn('Ads poll: Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
                if (res.status === 409 || res.status === 429 || res.status >= 500) retry();
                else resolve(false);
              })
              .catch(retry);
          } catch (e) { resolve(false); }
        })();
      });
    },

    fetchPoll: function () {
      var s = setup(); if (!s) return Promise.resolve(null);
      return fetch(s.base + '/stats/poll?key=' + s.key, { cache: 'no-store' }).then(function (res) {
        if (res.status === 404) return { yes: 0, no: 0 };
        if (!res.ok) {
          res.text().then(function (t) { console.warn('Ads poll: reading failed, Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
          return null;
        }
        return res.json().then(function (j) {
          var f = j.fields || {};
          var num = function (k) { var v = f[k] || {}; return Number(v.integerValue !== undefined ? v.integerValue : v.doubleValue) || 0; };
          return { yes: num('ads-yes'), no: num('ads-no') };
        });
      }).catch(function () { return null; });
    },

    /* ---------- missing paper requests (requests collection) ---------- */
    submitRequest: function (req) {
      var s = setup();
      if (!s) return Promise.reject(new Error('Firebase is not configured on this site.'));
      var text = String((req && req.text) || '').trim();
      var subject = String((req && req.subject) || '').trim().slice(0, 60);
      var year = String((req && req.year) || '').trim().slice(0, 20);
      if (text.length < 3 || text.length > 300) return Promise.reject(new Error('Please describe what you need in 3 to 300 characters.'));
      var body = JSON.stringify({
        fields: {
          text: { stringValue: text },
          subject: { stringValue: subject },
          year: { stringValue: year },
          at: { integerValue: String(Math.floor(Date.now())) }
        }
      });
      return fetch(s.base + '/requests?key=' + s.key, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body
      }).then(function (res) {
        if (res.ok) return true;
        return res.text().then(function (t) {
          console.warn('Paper request: Firestore answered ' + res.status, t.slice(0, 300));
          throw new Error('Could not send request right now. Please try again.');
        });
      });
    },

    fetchRequests: function () {
      var s = setup(); if (!s) return Promise.resolve(null);
      var body = JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'requests' }],
          orderBy: [{ field: { fieldPath: 'at' }, direction: 'DESCENDING' }],
          limit: 100
        }
      });
      return fetch(s.base + ':runQuery?key=' + s.key, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        cache: 'no-store'
      }).then(function (res) {
        if (!res.ok) {
          res.text().then(function (t) { console.warn('Paper requests: reading failed, Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
          return null;
        }
        return res.json().then(function (rows) {
          if (!Array.isArray(rows)) return [];
          var out = [];
          rows.forEach(function (row) {
            if (!row || !row.document || !row.document.fields) return;
            var f = row.document.fields;
            var str = function (k) { return (f[k] && f[k].stringValue) || ''; };
            var at = Number((f.at && (f.at.integerValue !== undefined ? f.at.integerValue : f.at.doubleValue)) || 0);
            var text = str('text');
            if (text) out.push({ text: text, subject: str('subject'), year: str('year'), at: at });
          });
          return out;
        });
      }).catch(function () { return null; });
    },

    /* ---------- active viewers (live presence) ---------- */
    watch: function (id) {
      var s = setup();
      if (!s || !id || !ID_OK.test(id)) return false;
      liveStart(id);
      return true;
    },

    unwatch: function () {
      liveStop();
    },

    // Resolves to { counts: { paperId: n }, total: N } or null if it could not be read.
    // Shares a localStorage cache (scaled to livePollSeconds) across tabs and deduplicates concurrent reads unless force=true.
    fetchWatching: function (force) {
      var s = setup(); if (!s) return Promise.resolve(null);
      if (!force) {
        try {
          var cached = JSON.parse(localStorage.getItem('icse:liveCache') || 'null');
          if (cached && Date.now() - cached.t < s.liveCacheMs && cached.v) return Promise.resolve(cached.v);
        } catch (e) { /* ignore */ }
        if (liveInFlight) return liveInFlight;
      }
      var req = fetch(s.base + '/' + s.live + '?key=' + s.key, { cache: 'no-store' }).then(function (res) {
        if (res.status === 404) return { counts: {}, total: 0 };
        if (!res.ok) {
          res.text().then(function (t) { console.warn('Live viewers: reading failed, Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
          return null;
        }
        return res.json().then(function (j) {
          var counts = {}, total = 0, stale = [], now = Math.floor(Date.now() / 1000), fields = j.fields || {};
          Object.keys(fields).forEach(function (k) {
            if (k === '_last' || k.indexOf('s_') !== 0) return;
            var raw = (fields[k] || {}).stringValue || '';
            var sep = raw.lastIndexOf('|');
            var pid = sep > 0 ? raw.slice(0, sep) : '';
            var ts = sep > 0 ? (Number(raw.slice(sep + 1)) || 0) : 0;
            if (pid && ts && now - ts <= s.liveTtl && ts <= now + 300) {
              counts[pid] = (counts[pid] || 0) + 1;
              total++;
            } else if (/^s_[a-z0-9]{8,16}$/.test(k)) {
              stale.push(k);
            }
          });
          var out = { counts: counts, total: total, stale: stale };
          try { localStorage.setItem('icse:liveCache', JSON.stringify({ t: Date.now(), v: out })); } catch (e) { /* ignore */ }
          return out;
        });
      }).catch(function () { return null; }).finally(function () {
        if (liveInFlight === req) liveInFlight = null;
      });
      liveInFlight = req;
      return req;
    },

    // Removes expired s_... session fields from stats/live in a single write (called by Admin)
    pruneWatching: function (keys) {
      var s = setup(); if (!s) return Promise.resolve(0);
      var list = (Array.isArray(keys) ? keys : []).filter(function (k) { return /^s_[a-z0-9]{8,16}$/.test(k); }).slice(0, 400);
      if (!list.length) return Promise.resolve(0);
      var body = JSON.stringify({
        writes: [{
          update: { name: s.path + '/' + s.live, fields: {} },
          updateMask: { fieldPaths: list }
        }]
      });
      return fetch(s.base + ':commit?key=' + s.key, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body
      }).then(function (res) {
        if (!res.ok) {
          res.text().then(function (t) { console.warn('Live cleanup: Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
          return 0;
        }
        try { localStorage.removeItem('icse:liveCache'); } catch (e) { /* ignore */ }
        return list.length;
      }).catch(function () { return 0; });
    }
  };

  /* ---------- live presence heartbeat internals ---------- */
  var SID_KEY = 'icse:sid';
  var liveSid = null, livePaper = null, liveTimer = null, liveBound = false, liveLastSent = 0, liveInFlight = null;

  function getSid() {
    if (liveSid) return liveSid;
    try {
      var saved = sessionStorage.getItem(SID_KEY);
      if (saved && /^s_[a-z0-9]{8,16}$/.test(saved)) { liveSid = saved; return liveSid; }
    } catch (e) { /* ignore */ }
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789', out = 's_';
    var bytes = (root.crypto && root.crypto.getRandomValues) ? root.crypto.getRandomValues(new Uint8Array(10)) : null;
    for (var i = 0; i < 10; i++) out += chars[(bytes ? bytes[i] : Math.floor(Math.random() * 256)) % chars.length];
    liveSid = out;
    try { sessionStorage.setItem(SID_KEY, out); } catch (e) { /* ignore */ }
    return liveSid;
  }

  function sendLive(paperId, removing) {
    var s = setup(); if (!s) return;
    if (!removing) liveLastSent = Date.now();
    var sid = getSid();
    var fields = { _last: { stringValue: sid } };
    if (!removing) fields[sid] = { stringValue: paperId + '|' + Math.floor(Date.now() / 1000) };
    var body = JSON.stringify({
      writes: [{
        update: { name: s.path + '/' + s.live, fields: fields },
        updateMask: { fieldPaths: ['_last', sid] }
      }]
    });
    var tries = 0;
    (function send() {
      tries++;
      var retry = function () { if (!removing && tries < 3) setTimeout(send, 700 * tries + Math.random() * 400); };
      try {
        fetch(s.base + ':commit?key=' + s.key, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body,
          keepalive: removing || tries === 1
        }).then(function (res) {
          if (res.ok) return;
          if (!removing) res.text().then(function (t) { console.warn('Live viewers: Firestore answered ' + res.status, t.slice(0, 300)); }).catch(function () {});
          if (res.status === 409 || res.status === 429 || res.status >= 500) retry();
        }).catch(retry);
      } catch (e) { /* ignore */ }
    })();
  }

  function liveStart(id) {
    livePaper = id;
    sendLive(id, false);
    if (liveTimer) clearInterval(liveTimer);
    var cfg = setup();
    liveTimer = setInterval(function () {
      if (livePaper && !document.hidden) sendLive(livePaper, false);
    }, cfg ? cfg.liveHb : 120000);
    if (!liveBound) {
      liveBound = true;
      document.addEventListener('visibilitychange', function () {
        var cur = setup();
        var minGap = cur ? Math.floor(cur.liveHb / 2) : 90000;
        if (!document.hidden && livePaper && Date.now() - liveLastSent >= minGap) sendLive(livePaper, false);
      });
      root.addEventListener('pagehide', function () {
        if (livePaper) sendLive(livePaper, true);
      });
    }
  }

  function liveStop() {
    if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    if (!livePaper) return;
    var prev = livePaper;
    livePaper = null;
    sendLive(prev, true);
  }
})(window);
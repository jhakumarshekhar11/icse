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
    return { key: encodeURIComponent(f.apiKey), base: 'https://firestore.googleapis.com/v1/' + path, path: path, doc: doc, act: act };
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
    }
  };
})(window);

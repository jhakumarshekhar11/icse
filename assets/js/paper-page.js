// Behaviour for the generated paper pages (built by scripts/build-seo.js).
// Kept as a file so the Content Security Policy needs no inline scripts.
(function () {
  var b = document.getElementById('dl');
  if (!b) return;

  // While a timed exam with a hidden marking scheme runs on this paper, the Download button is switched off
  try {
    var s = JSON.parse(localStorage.getItem('icse:exam:active'));
    if (s && s.lockFrom > 1 && Date.now() < s.writingEnd && s.id === b.getAttribute('data-id')) {
      b.removeAttribute('href'); b.removeAttribute('download');
      b.setAttribute('aria-disabled', 'true');
      b.textContent = 'Download opens when your exam ends';
      b.style.opacity = '.5'; b.style.pointerEvents = 'none';
    }
  } catch (e) { /* storage unavailable or no exam running */ }

  // Landing on a paper's own page counts as an open (once per session, so reading it afterwards is not counted twice)
  try {
    var cc = (window.ICSE_CONFIG || {}).counter, pid = b.getAttribute('data-id');
    if (cc && cc.enabled && pid && window.ICSE_COUNTER && window.ICSE_COUNTER.ready()) { window.ICSE_COUNTER.open(pid); if (window.ICSE_COUNTER.watch) window.ICSE_COUNTER.watch(pid); }
  } catch (e) { /* ignore */ }

  // Every click on Download counts and fetches via UI header so raw /pdfs/* URLs stay protected
  b.addEventListener('click', function (e) {
    var href = b.getAttribute('href');
    if (!href) return;
    e.preventDefault();
    // Guests are asked to sign in first (the download resumes by itself afterwards)
    var h1 = document.querySelector('h1');
    if (window.Account && Account.gateDownload && Account.gateDownload({ title: h1 ? h1.textContent.trim() : '' }, function () { b.click(); })) return;
    var c = (window.ICSE_CONFIG || {}).counter, id = b.getAttribute('data-id');
    if (c && c.enabled && id && window.ICSE_COUNTER) window.ICSE_COUNTER.hit(id);
    var name = b.getAttribute('download') || 'paper.pdf';
    fetch(href, { headers: { 'X-Requested-By': 'icse-ui' } })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then(function (blob) {
        var u = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = u; a.download = name; a.style.display = 'none';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
      })
      .catch(function () { /* silent */ });
  });
})();
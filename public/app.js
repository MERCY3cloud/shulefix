/* Small helpers. Every form also works without this file. */
(function () {
  // Shared computers: sign out when nobody is using them.
  var limit = Number(document.body.dataset.idle), box = document.getElementById('idle');
  if (limit && box) {
    var last = Date.now(), leaving = false;
    var active = function () { if (box.hidden) last = Date.now(); };
    ['keydown', 'pointerdown', 'scroll', 'input'].forEach(function (e) { addEventListener(e, active, { passive: true }); });
    box.querySelector('button').addEventListener('click', function () { box.hidden = true; last = Date.now(); });
    setInterval(function () {
      var left = limit - Math.floor((Date.now() - last) / 1000);
      if (left <= 0 && !leaving) {
        leaving = true;
        var f = document.createElement('form');
        f.method = 'post'; f.action = '/sign-out?idle=1';
        document.body.append(f); f.submit();
      } else if (left <= 30) {
        if (box.hidden) { box.hidden = false; box.querySelector('button').focus(); }
        document.getElementById('idle-left').textContent = Math.max(0, left);
      }
    }, 1000);
  }
  // A page restored by the Back button after signing out must not show the last person's reports.
  addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });
  // One press, one report.
  document.addEventListener('submit', function (e) {
    var ask = e.target.dataset.confirm;
    if (ask && !confirm(ask)) { e.preventDefault(); return; }
    if (e.target.method === 'post') setTimeout(function () { e.target.querySelectorAll('button').forEach(function (b) { b.disabled = true; }); }, 0);
  });
  document.querySelectorAll('[data-print]').forEach(function (b) { b.addEventListener('click', function () { print(); }); });
  // Filters apply as soon as they change.
  document.querySelectorAll('form[data-auto] select').forEach(function (s) { s.addEventListener('change', function () { s.form.requestSubmit(); }); });
  // Show what's already reported at the chosen place, so the same tap isn't reported ten times.
  var place = document.getElementById('location_id'), known = document.getElementById('known');
  if (place && known) {
    var look = function () {
      known.replaceChildren();
      if (!place.value) return;
      fetch('/reports/open?location=' + encodeURIComponent(place.value), { headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : []; }).then(function (list) {
        if (!list.length) return;
        var p = document.createElement('p'), ul = document.createElement('ul');
        p.textContent = 'Already reported here. If yours is on this list, you don’t need to send it again:';
        list.forEach(function (r) { var li = document.createElement('li'); li.textContent = r.title + ' (' + r.status + ')'; ul.append(li); });
        known.append(p, ul);
      }).catch(function () {});
    };
    place.addEventListener('change', look); look();
  }
})();

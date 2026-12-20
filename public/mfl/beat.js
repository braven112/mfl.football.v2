/* Beat Reporter for MFL league pages. A loader only: every rule and all the
   content come from the server. Install: see /api/beat/snippet. */
(function () {
  var me = document.currentScript;
  if (!me) return;
  var m = location.pathname.match(/\/home\/(\d+)/) || location.search.match(/[?&]L=(\d+)/i);
  if (!m) return;
  // A page may carry the same snippet twice, one per layout (Archie's: the
  // desktop sidebar and the phone column, inside MFL's hidden-xs / visible-xs
  // boxes). So the box is a CLASS, and each script fills the box right before
  // it. An older snippet's id="beat-reporter" box still works.
  var prev = me.previousElementSibling;
  var mine = prev && (prev.id === 'beat-reporter' || (prev.classList && prev.classList.contains('beat-reporter')));
  var host = mine ? prev : document.getElementById('beat-reporter');
  if (!host) { host = document.createElement('div'); me.parentNode.insertBefore(host, me); }
  // The widget is its own card. The skin's .report-wrapper (padding, shadow)
  // would frame it twice, so an older snippet that carries it loses it here.
  if (host.classList) host.classList.remove('report-wrapper');
  var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  // Match the page: a dark MFL skin (Archie's) gets the dark widget. Reads the
  // first painted background behind the widget, and again whenever the page
  // switches its theme (a class or style change on <html> or <body>).
  function paint() {
    var dark = false;
    for (var el = host.parentElement; el; el = el.parentElement) {
      var c = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
      if (!c || (c.length > 3 && +c[3] === 0)) continue;
      dark = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255 < 0.5;
      break;
    }
    if (dark) host.setAttribute('data-bw-theme', 'dark'); else host.removeAttribute('data-bw-theme');
  }
  paint();
  if (window.MutationObserver) {
    var watch = new MutationObserver(paint);
    [document.documentElement, document.body].forEach(function (n) {
      if (n) watch.observe(n, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    });
  }
  var origin = new URL(me.src).origin;
  // A font face must be declared on the page, not in the shadow root. Our own
  // display face, served from our origin (its CORS header is in vercel.json).
  if (!document.getElementById('bw-fonts')) {
    var ff = document.createElement('style');
    ff.id = 'bw-fonts';
    ff.textContent = ['CondensedBold', 'CondensedMedium'].map(function (w, i) {
      return '@font-face{font-family:"BW Display";src:url(' + origin + '/assets/fonts/UFCSans-' + w + '.woff2) format("woff2");font-weight:' + (i ? 500 : 700) + ';font-display:swap}';
    }).join('');
    document.head.appendChild(ff);
  }
  // MFL sets this global for a signed-in owner (its own chat reads it). Never the login cookie.
  // Read as a bare name: a let/const global is not a window property.
  var fid = typeof franchise_id !== 'undefined' ? String(franchise_id) : '';
  var f = /^\d{4}$/.test(fid) ? '&F=' + fid : '';
  // A copy whose layout box is hidden (the phone copy on a desktop) loads only
  // once it shows, so one page view costs one widget call.
  function shown() { return host.getClientRects().length > 0; }
  function load() {
    fetch(origin + '/api/beat/widget?L=' + m[1] + '&k=' + encodeURIComponent(me.getAttribute('data-key') || '') + f)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.html) return;
        root.innerHTML = '<style>' + d.css + '</style>' + d.html;
        // Unread count: posts newer than this browser's last visit. Kept here
        // (not on our server) so no visit history ever leaves the browser.
        var key = 'beat-seen:' + m[1] + ':' + (fid || '-'), seen = 0;
        try { seen = +localStorage.getItem(key) || 0; localStorage.setItem(key, String(Date.now())); } catch (e) { return; }
        if (!seen) return;
        var lead = root.querySelector('.bw-tabs') ? '.bw-post--league' : '.bw-post', n = 0;
        [].forEach.call(root.querySelectorAll('.bw-post[data-ts]'), function (li) {
          if (+li.getAttribute('data-ts') > seen) { li.classList.add('bw-post--new'); if (li.matches(lead)) n++; }
        });
        var badge = root.querySelector('.bw-new');
        if (badge && n) { badge.textContent = n + ' new'; badge.hidden = false; }
      })
      .catch(function () {});
  }
  if (shown()) load();
  else {
    var wait = function () {
      if (!shown()) return;
      window.removeEventListener('resize', wait);
      load();
    };
    window.addEventListener('resize', wait);
  }
})();

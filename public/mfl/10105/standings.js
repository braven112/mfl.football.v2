/*
 * MAD POWER 99 — automatic playoff standings
 * Archie's Fantasy Football League (MFL 10105)
 *
 * Loaded by the league's MFL home page module:
 *   <script src="https://mfl.football/mfl/10105/standings.js" defer></script>
 *
 * Reads the league's own data from MyFantasyLeague on every page load and
 * rebuilds the standings table. There is no scheduled job and no stored copy
 * of anything — the table cannot go stale because it holds no data of its own.
 *
 * IMPORTANT: remove the module's existing inline <script> when installing
 * this. That script does its own ranking, sectioning and cell conversion; both
 * running at once will fight over the same table.
 *
 * Reference for the markup and CSS this reproduces: reference/existing-page.css
 * and reference/existing-page.js, captured from the live page 2026-09-20.
 */
(function () {
  'use strict';

  /* ==================================================================
   * CONFIGURATION — edit this block, nothing below it.
   * ================================================================== */

  /* Playoff structure. Season-level, not a weekly edit.
   * 9 + 9 + 12 = 30 qualify; the rest of the league fills out the table. */
  var DIVISION_LEADER_SEEDS = 9;   // seeds 1-9   — one per division
  var RUNNER_UP_SEEDS       = 9;   // seeds 10-18 — one per division
  var WILD_CARD_SEEDS       = 12;  // seeds 19-30 — next best on Victory Points

  /* The live Playoff Standings page (combined score, Weeks 15-17). A banner
   * at the top of this module links to it during the playoff months
   * (December and January). Set to '' to hide the banner. */
  var PLAYOFF_STANDINGS_URL = 'https://mfl.football/archies/playoff-standings';

  /* Winnings, by MFL franchise id. MFL's accounting ledger for this league is
   * empty, so there is nothing to derive these from — they are the one figure
   * still entered by hand.
   *
   * The commissioner sets them in the MODULE, not here: a MAD_POWER_99_WINNINGS
   * block above the script line. That way prize updates need no deploy and no
   * login, and they live with the league. See module.html.
   *
   * Anything below is only a fallback for a module that defines nothing. */
  var WINNINGS = {};

  /* Year + league id, read from the page URL in start(). Held here because
   * the tile and row builders need it to link each team to its franchise
   * page, and threading it through four call sites bought nothing. Set on
   * every run, never at load, for the same reason WINNINGS is. */
  var CTX = null;

  /* Accepts { "0001": 239 } or { "0001": "$239.00" }, ignores junk, and never
   * lets a bad entry take the whole table down with it. */
  function readWinnings(fallback) {
    var raw = window.MAD_POWER_99_WINNINGS;
    if (!raw || typeof raw !== 'object') return fallback;
    var out = {};
    Object.keys(raw).forEach(function (id) {
      var n = typeof raw[id] === 'number'
        ? raw[id]
        : parseFloat(String(raw[id]).replace(/[^0-9.\-]/g, ''));
      if (isFinite(n) && n !== 0) out[String(id)] = n;
    });
    return out;
  }

  /* ================================================================== */

  var TIER = {
    leader: { row: 'division-row',  label: 'DIVISION LEADER' },
    second: { row: 'runnerup-row',  label: 'DIVISION 2ND' },
    wild:   { row: 'wildcard-row',  label: 'WILD CARD' },
    field:  { row: '',              label: '' }
  };

  /* MFL collapses a single-element array into a bare object. */
  function arr(x) {
    if (Array.isArray(x)) return x;
    return x ? [x] : [];
  }

  /* MFL returns errors as HTTP 200 with an error body, so res.ok is not
   * "the call worked". Both shapes appear in the wild. */
  function mflError(json) {
    if (!json || !json.error) return null;
    return typeof json.error === 'string' ? json.error : (json.error.$t || 'unknown MFL error');
  }

  /* The page is served at /<year>/home/<leagueId>, so the host, year and
   * league all come from the URL. Nothing here is hardcoded to one league:
   * a root-relative fetch follows whatever host served the page, which is why
   * this same file works on any wwwNN and in any league it is dropped into. */
  function readContext() {
    var m = /^\/(\d{4})\/home\/(\d+)/.exec(window.location.pathname);
    if (!m) return null;
    return { year: m[1], leagueId: m[2] };
  }

  /* A team's franchise page — "Franchise Info", MFL option 07:
   *
   *   /2026/options?L=10105&O=07&F=0004
   *
   * Root-relative for the same reason the feeds are: it follows whichever
   * wwwNN served the page, and carries no league id of its own, so the file
   * keeps working in any league it is dropped into. */
  function franchiseUrl(id) {
    if (!CTX) return null;
    return '/' + CTX.year + '/options?L=' + CTX.leagueId + '&O=07&F=' + id;
  }

  /* Wraps a team's tile or row in a link to its franchise page. Falls back to
   * the plain element if the context could not be read, so a URL this script
   * does not recognise loses the link and nothing else. */
  function teamBox(tag, cls, t) {
    var href = franchiseUrl(t.id);
    if (!href) return el('div', cls);
    var a = el('a', cls);
    a.setAttribute('href', href);
    a.title = t.name + ' \u2014 franchise page';
    return a;
  }

  function feed(ctx, type) {
    var url = '/' + ctx.year + '/export?TYPE=' + type + '&L=' + ctx.leagueId + '&JSON=1';
    return fetch(url, { credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error(type + ': HTTP ' + res.status);
      return res.json();
    }).then(function (json) {
      var err = mflError(json);
      if (err) throw new Error(type + ': ' + err);
      return json;
    });
  }

  /* ------------------------------------------------------------------
   * Building the table
   * ------------------------------------------------------------------ */

  function buildTeams(league, standings) {
    var franchises = arr(league.league && league.league.franchises && league.league.franchises.franchise);
    var divisions = arr(league.league && league.league.divisions && league.league.divisions.division);

    /* The status column is 20% of the width on a phone, and every entry in it
     * is a division — so the word "Division" is both redundant and the reason
     * "Joe Montana Division" wrapped onto three lines. */
    var divName = {};
    divisions.forEach(function (d) {
      divName[d.id] = (d.name || '').trim().replace(/\s+Division$/i, '');
    });

    var meta = {};
    franchises.forEach(function (f) {
      meta[f.id] = {
        id: f.id,
        name: (f.name || '').trim(),
        /* Icon paths embed the year each image was uploaded, so they cannot be
         * built from the current year — always take the feed's own url. */
        icon: f.icon || '',
        division: f.division,
        divisionName: divName[f.division] || ''
      };
    });

    var rows = arr(standings.leagueStandings && standings.leagueStandings.franchise);
    if (!rows.length) throw new Error('standings feed returned no franchises');

    /* Victory Points appear only when the league's standings display is
     * configured to show them — MFL's export returns the configured columns
     * and nothing else. Without them there is no seeding to compute. */
    if (!('vp' in rows[0])) {
      var e = new Error('no-vp');
      e.noVp = true;
      throw e;
    }

    return rows.map(function (r, i) {
      var m = meta[r.id] || { id: r.id, name: (r.fname || '').trim(), icon: '', divisionName: '' };
      return {
        id: r.id,
        name: m.name || (r.fname || '').trim(),
        icon: m.icon,
        division: m.division,
        divisionName: m.divisionName,
        vp: Number(r.vp) || 0,
        /* Points For breaks a Victory Point tie. MFL publishes the TOTAL (pf)
         * only when the standings display carries it; today this league shows
         * the AVERAGE (avgpf). The two rank identically while every team has
         * played the same number of games, which is the case here — two games
         * a week, nobody on a bye — so prefer the total and fall back to the
         * average. */
        pf: Number(r.pf != null ? r.pf : r.avgpf) || 0,
        pfIsAverage: r.pf == null,
        record: (r.h2hwlt || '').trim(),
        /* MFL's row order already applies the league's official tiebreaker
         * chain, some of which we cannot reproduce. Keep it as the stable
         * fallback order rather than inventing one. */
        feedOrder: i
      };
    });
  }

  /* MFL's row order IS the league's official order, so the first row of a
   * division is its leader and the second is its runner-up. Never re-sort to
   * work that out. */
  function tiers(teams) {
    var byDivision = {};
    teams.forEach(function (t) {
      (byDivision[t.division] = byDivision[t.division] || []).push(t);
    });

    var leaders = [];
    var seconds = [];
    Object.keys(byDivision).sort().forEach(function (d) {
      var g = byDivision[d];
      if (g[0]) leaders.push(g[0]);
      if (g[1]) seconds.push(g[1]);
    });
    leaders = leaders.slice(0, DIVISION_LEADER_SEEDS);
    seconds = seconds.slice(0, RUNNER_UP_SEEDS);

    var taken = {};
    leaders.concat(seconds).forEach(function (t) { taken[t.id] = true; });

    /* Victory Points, then Points For — the league's tiebreaker. MFL's own row
     * order is the last resort, since it already applies the constitution's
     * chain for anything still level. */
    var byVp = function (a, b) {
      return (b.vp - a.vp) || (b.pf - a.pf) || (a.feedOrder - b.feedOrder);
    };
    var rest = teams.filter(function (t) { return !taken[t.id]; }).sort(byVp);

    var wild = rest.slice(0, WILD_CARD_SEEDS);
    var field = rest.slice(WILD_CARD_SEEDS);

    leaders.sort(byVp);
    seconds.sort(byVp);

    var out = [];
    var push = function (list, tier) {
      list.forEach(function (t, i) { out.push({ team: t, tier: tier, tierIndex: i }); });
    };
    push(leaders, 'leader');
    push(seconds, 'second');
    push(wild, 'wild');
    push(field, 'field');

    out.forEach(function (e, i) { e.seed = i + 1; });

    /* There is deliberately NO per-team tie marker. Points For decides a
     * Victory Point tie, so the order printed is the final order and nothing
     * on the page is undecided — a marker saying "level on VP" answers a
     * question the reader did not ask, on a quarter of the league at once
     * (26 of 99 teams shared a score in week 2). The one place a tie changes
     * an outcome is the playoff cut, and that is what the note below is for.
     */

    /* The note at the cut is no longer "someone must decide this" — Points For
     * already has. It says who just missed out, and on what. */
    var lastIn = wild[wild.length - 1];
    var firstOut = field[0];
    var overflow = (lastIn && firstOut && lastIn.vp === firstOut.vp)
      ? field.filter(function (t) { return t.vp === lastIn.vp; }).length
      : 0;

    return { entries: out, cutAfter: leaders.length + seconds.length + wild.length, overflow: overflow, overflowVp: lastIn ? lastIn.vp : null };
  }

  /* ------------------------------------------------------------------
   * Rendering — reuses the page's own class names so its stylesheet does
   * the work. Only the new runner-up tier needs CSS of its own.
   * ------------------------------------------------------------------ */

  /* Styling lives in standings.css, loaded by the module's own <link>. It is
   * served rather than injected so the table is styled before this script
   * runs, and stays styled if it never does. */

  function cell(cls, text) {
    var td = document.createElement('td');
    if (cls) td.className = cls;
    if (text != null) td.textContent = text;
    return td;
  }

  /* One full-width row. The table is a shell: the layout inside it is a grid
   * of crests for the 30 who qualify and a tight list for the rest, so almost
   * everything is rendered into a colspan cell rather than into columns. */
  function fullRow(cls, text) {
    var tr = document.createElement('tr');
    var td = cell(cls, text);
    td.colSpan = 6;
    tr.appendChild(td);
    return tr;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function money(n) {
    return '$' + Number(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /* The banners are 1500x636 with a self-contained crest in the middle, so a
   * square centre crop gives a clean logo with no new artwork. The browser
   * does the cropping: a square box plus object-fit, with the focal point
   * centred. */
  function crest(t, cls) {
    var img = document.createElement('img');
    img.className = cls;
    img.src = t.icon;
    img.alt = t.name + ' crest';
    img.loading = 'lazy';
    img.decoding = 'async';
    return img;
  }

  function vpText(parent, vp) {
    parent.appendChild(document.createTextNode(String(vp)));
  }

  /* A qualifier: crest, name, Victory Points, then seed and record, then the
   * prize if the league has set one. */
  function tile(entry) {
    var t = entry.team;
    var box = teamBox('a', 'mp99-tile ' + TIER[entry.tier].row, t);

    box.appendChild(crest(t, 'mp99-crest'));
    box.appendChild(el('div', 'mp99-tile-name', t.name));

    /* The division, under the name and deliberately quiet. Seeds 1-18 are
     * one team per division, so without it there is no way to tell WHICH
     * division a leader leads — the tier says only that it leads one. */
    if (t.divisionName) box.appendChild(el('div', 'mp99-tile-div', t.divisionName));

    var vp = el('div', 'mp99-tile-vp');
    vp.appendChild(document.createTextNode(String(t.vp)));
    vp.appendChild(el('span', null, ' VP'));
    box.appendChild(vp);

    box.appendChild(el('div', 'mp99-tile-meta', '#' + entry.seed + ' \u00b7 ' + (t.record || '0-0-0')));

    /* Always rendered, even with nothing set. Otherwise there is no sign the
     * field exists — the header is hidden, so an unset prize would leave no
     * trace at all — and tiles with and without money came out different
     * heights, which made the grid look ragged. */
    var won = WINNINGS[t.id];
    var prize = el('div', won ? 'mp99-prize' : 'mp99-prize mp99-prize-none', won ? money(won) : '\u2014');
    prize.title = won ? 'prize money' : 'no prize money recorded';
    box.appendChild(prize);
    return box;
  }

  /* Everyone below the cut: one line each. */
  function listRow(entry) {
    var t = entry.team;
    var row = teamBox('a', 'mp99-list-row', t);
    row.appendChild(el('div', 'mp99-list-seed', String(entry.seed)));
    row.appendChild(crest(t, 'mp99-list-crest'));
    /* A stack, not a line: the name with the division under it. The
     * wrapper keeps the class the row layout already flexes on, so the
     * two lines share one column and one ellipsis boundary. */
    var who = el('div', 'mp99-list-name');
    who.appendChild(el('div', 'mp99-list-team', t.name));
    if (t.divisionName) who.appendChild(el('div', 'mp99-list-div', t.divisionName));
    row.appendChild(who);
    row.appendChild(el('div', 'mp99-list-rec', t.record || '0-0-0'));

    var won = WINNINGS[t.id];
    row.appendChild(el('div',
      won ? 'mp99-list-prize' : 'mp99-list-prize mp99-prize-none',
      won ? money(won) : '\u2014'));

    var vp = el('div', 'mp99-list-vp');
    vpText(vp, t.vp);
    row.appendChild(vp);
    return row;
  }

  function sectionHead(label, colour, count) {
    var tr = fullRow('mp99-section');
    var td = tr.firstChild;
    td.style.color = colour;
    td.textContent = label + ' ';
    td.appendChild(el('span', 'mp99-section-count', count));
    return tr;
  }

  function gridOf(entries) {
    var tr = fullRow('mp99-wrap');
    var grid = el('div', 'mp99-grid');
    entries.forEach(function (e) { grid.appendChild(tile(e)); });
    tr.firstChild.appendChild(grid);
    return tr;
  }

  /* A prominent link to the live Playoff Standings, first thing in the module,
   * in December and January only (Brandon, 2026-12-17: owners land here from
   * the MFL home page, so this is their way in). Opens in the same tab, top
   * window, so it also works when MFL frames the module. */
  function playoffBanner(now) {
    var month = (now || new Date()).getMonth();
    if (!PLAYOFF_STANDINGS_URL || (month !== 11 && month !== 0)) return null;
    var tr = fullRow('mp99-promo-cell');
    var a = el('a', 'mp99-promo');
    a.href = PLAYOFF_STANDINGS_URL;
    a.target = '_top';
    var text = el('span', 'mp99-promo-text');
    text.appendChild(el('span', 'mp99-promo-kicker', '\u25cf LIVE \u00b7 PLAYOFFS \u00b7 WEEKS 15\u201317'));
    text.appendChild(el('span', 'mp99-promo-title', 'Playoff Standings'));
    text.appendChild(el('span', 'mp99-promo-sub', 'All 30 teams, one combined score. Watch the race for the money live.'));
    a.appendChild(text);
    a.appendChild(el('span', 'mp99-promo-cta', 'See the race \u2192'));
    tr.firstChild.appendChild(a);
    return tr;
  }

  function findTable() {
    return document.getElementById('wwwc') ||
           document.querySelector('#madmen table') ||
           null;
  }

  /* Everything after the header row is ours; the static rows in the module are
   * a fallback that is replaced on success. */
  function clearBody(table) {
    var rows = Array.prototype.slice.call(table.rows);
    rows.forEach(function (tr) {
      if (tr.getElementsByTagName('th').length) return;
      tr.parentNode.removeChild(tr);
    });
  }

  /* The module keeps its six-column header for the case where this script
   * cannot run. Once it does, the layout inside the table is a grid of crests
   * and a list, not six columns, so those labels describe nothing — hide the
   * row rather than retitle it. The caption and colgroup stay untouched. */
  function retitleHeader(table) {
    var ths = table.getElementsByTagName('th');
    Array.prototype.forEach.call(ths, function (th) {
      var tr = th.parentNode;
      if (tr && tr.className.indexOf('mp99-hide') === -1) {
        tr.className = (tr.className ? tr.className + ' ' : '') + 'mp99-hide';
      }
    });
  }

  function render(table, model) {
    retitleHeader(table);
    clearBody(table);
    var body = table.tBodies[0] || table;

    var banner = playoffBanner();
    if (banner) body.appendChild(banner);

    var byTier = { leader: [], second: [], wild: [], field: [] };
    model.entries.forEach(function (e) { byTier[e.tier].push(e); });

    var sections = [
      { key: 'leader', label: 'DIVISION LEADERS', colour: '#ff519f' },
      { key: 'second', label: 'DIVISION RUNNERS-UP', colour: '#b284ff' },
      { key: 'wild',   label: 'WILD CARDS', colour: 'rgb(89, 224, 255)' }
    ];

    sections.forEach(function (sec) {
      var list = byTier[sec.key];
      if (!list.length) return;
      body.appendChild(sectionHead(sec.label, sec.colour, 'seeds ' + list[0].seed + '\u2013' + list[list.length - 1].seed));
      body.appendChild(gridOf(list));
    });

    body.appendChild(fullRow('mp99-cut-cell', 'PLAYOFF CUT LINE \u00b7 ' + model.cutAfter + ' QUALIFY'));
    if (model.overflow) {
      body.appendChild(fullRow(
        'mp99-note-cell',
        model.overflow + (model.overflow === 1 ? ' team below the line is' : ' teams below the line are') +
        ' also on ' + model.overflowVp + ' Victory Points \u2014 separated on Points For.'
      ));
    }

    var field = byTier.field;
    if (field.length) {
      body.appendChild(sectionHead('THE FIELD', '#6b7076', 'seeds ' + field[0].seed + '\u2013' + field[field.length - 1].seed));
      var tr = fullRow('mp99-wrap');
      var holder = tr.firstChild;
      field.forEach(function (e) { holder.appendChild(listRow(e)); });
      body.appendChild(tr);
    }
  }

  function fail(message, detail) {
    var table = findTable();
    if (!table) return;
    clearBody(table);
    var body = table.tBodies[0] || table;
    var banner = playoffBanner();
    if (banner) body.appendChild(banner);
    var tr = fullRow('mp99-error-cell', message);
    body.appendChild(tr);
    if (detail) {
      var note = fullRow('mp99-note-cell', detail);
      body.appendChild(note);
    }
  }

  /* ------------------------------------------------------------------ */

  function start() {
    var ctx = readContext();
    if (!ctx) return; /* not a league home page */
    CTX = ctx;
    /* Read at start, not at load: the module's block is parsed by then. */
    WINNINGS = readWinnings({});
    if (!findTable()) return; /* module not on this page */

    Promise.all([feed(ctx, 'league'), feed(ctx, 'leagueStandings')])
      .then(function (r) {
        var teams = buildTeams(r[0], r[1]);
        var model = tiers(teams);
        render(findTable(), model);
      })
      .catch(function (err) {
        if (err && err.noVp) {
          fail(
            'Standings unavailable — Victory Points are not published by MyFantasyLeague.',
            'The league has Victory Points configured, but they are not part of its standings display, ' +
            'so MFL does not return them. A commissioner can add Victory Points under Setup → Standings.'
          );
          return;
        }
        fail(
          'Standings unavailable — MyFantasyLeague did not respond.',
          err && err.message ? String(err.message) : ''
        );
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();

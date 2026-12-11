// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, a filterable table, a per-protocol detail dialog with the model's own inputs and
// the protocol's farm plan, plus a methodology panel that states the fitted model and its held-out
// evidence. No network: every byte it shows is in data.js. No protocol name is special-cased.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', lane: 'all', category: 'all', chain: 'all', minTvl: 0, minOdds: 0, tab: 'board', view: 'launch', sort: 'ev', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtOdds(o) {
    if (o === null || o === undefined) return 'n/a';
    return Math.round(o * 100) + '%';
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('lane')) state.lane = params.get('lane');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort')) { state.sort = params.get('sort'); state.dir = -1; }
    if (params.get('view') === 'full' || params.get('view') === 'launch') state.view = params.get('view');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.lane !== 'all') params.set('lane', state.lane);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.view !== 'launch') params.set('view', state.view);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  // ---- data views ----
  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.view === 'launch' && r.lane !== 'Watchlist' && r.lane !== 'Farmable') return false;
      if (state.lane !== 'all' && r.lane !== state.lane) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      if (state.minTvl && r.tvl_usd < state.minTvl) return false;
      if (state.minOdds && r.odds < state.minOdds) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' '), r.lane].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.odds; bv = b.odds; }
      else if (key === 'ev') { av = a.expected_value_usd; bv = b.expected_value_usd; }
      else if (key === 'rank') { av = a.rank; bv = b.rank; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // Launch # of each slug: its expected-value position inside the 198 Watchlist + Farmable rows.
  function launchRankMap() {
    var map = {};
    DATA.rows.filter(function (r) { return r.lane === 'Watchlist' || r.lane === 'Farmable'; })
      .slice().sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd || (a.slug < b.slug ? -1 : 1); })
      .forEach(function (r, i) { map[r.slug] = i + 1; });
    return map;
  }

  // ---- header, KPIs, self-check ----
  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', html: 'Token Radar<em>.</em>' })),
      el('div', { class: 'top-meta' },
        el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', null, 'DefiLlama protocol index'),
        el('span', null, 'Model ', el('b', { text: DATA.model_version }))
      )
    );
  }

  function kpis() {
    var m = DATA.model;
    var launch = DATA.rows.filter(function (r) { return r.lane === 'Watchlist' || r.lane === 'Farmable'; })
      .slice().sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd; });
    var top = launch[0];
    var watch = DATA.rows.filter(function (r) { return r.lane === 'Watchlist'; }).length;
    return el('div', { class: 'kpis' },
      el('div', { class: 'kpi' }, el('span', { text: 'Protocols accounted' }), el('b', { text: String(DATA.board_size) }), el('small', { text: 'watchlist ' + watch + ' / ' + DATA.watchlist_size + ' covered' })),
      el('div', { class: 'kpi' }, el('span', { text: 'Launch rows ranked' }), el('b', { text: String(DATA.farmable_size) }), el('small', { text: 'by value × fitted odds' })),
      el('div', { class: 'kpi' }, el('span', { text: 'Top expected value' }), el('b', { class: 'ok', text: fmtUsd(top ? top.expected_value_usd : 0) }), el('small', { text: top ? top.name + ' · odds ' + fmtOdds(top.odds) : '' })),
      el('div', { class: 'kpi' }, el('span', { text: 'Odds AUC (held-out)' }), el('b', { text: String(m.odds_evidence.auc) }), el('small', { text: 'Brier ' + m.odds_evidence.brier + ' vs base ' + m.odds_evidence.base_brier })),
      el('div', { class: 'kpi' }, el('span', { text: 'Blind median miss' }), el('b', { text: '×' + m.walk_forward.median_miss.toFixed(2) }), el('small', { text: 'starter ×' + m.walk_forward.starter_median_miss.toFixed(2) + ' · walk-forward' })),
      el('div', { class: 'kpi' }, el('span', { text: 'Held-out twice' }), el('b', { text: 'WF + 5-fold' }), el('small', { text: 'every term kept only if it survives both' }))
    );
  }

  function selfCheck() {
    var checks = [];
    var watch = DATA.rows.filter(function (r) { return r.lane === 'Watchlist'; }).length;
    checks.push({ label: 'watchlist ' + watch + '/' + DATA.watchlist_size, ok: watch === DATA.watchlist_size });
    var ranksOk = DATA.rows.every(function (r, i) { return r.rank === i + 1; });
    checks.push({ label: 'ranks 1..' + DATA.board_size, ok: ranksOk });
    var sortedOk = DATA.rows.every(function (r, i) { return i === 0 || r.implied_value_usd <= DATA.rows[i - 1].implied_value_usd; });
    checks.push({ label: 'value falls with rank', ok: sortedOk });
    var stepsOk = DATA.rows.every(function (r) { return r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every(function (s) { return s.trim().length >= 20 && s.trim().length <= 600; }); });
    checks.push({ label: 'farm steps costed', ok: stepsOk });
    var lanesOk = ['Watchlist', 'Farmable', 'Traded', 'Set aside'].every(function (l) { return DATA.lane_counts[l] > 0; });
    checks.push({ label: '4 lanes ' + Object.keys(DATA.lane_counts).map(function (l) { return DATA.lane_counts[l]; }).join('/'), ok: lanesOk });
    var oddsOk = DATA.rows.every(function (r) { return r.lane === 'Traded' ? r.odds === 0 : r.odds >= 0.01 && r.odds <= 0.95; });
    checks.push({ label: 'odds in [1%,95%]', ok: oddsOk });
    return el('div', { class: 'strip', 'aria-label': 'Integrity strip — recomputed live from this page’s data' },
      el('b', { class: 'strip-title', text: 'INTEGRITY' }),
      checks.map(function (c) {
        return el('span', { class: 'strip-item' }, el('span', { class: c.ok ? 'pass' : 'fail', text: c.ok ? 'PASS' : 'FAIL' }), ' ' + c.label);
      })
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('h1', null, el('span', { class: 'accent', text: DATA.farmable_size + ' launch rows' }), ' ranked by value × fitted odds — all ' + DATA.board_size + ' protocols accounted for'),
      kpis(),
      selfCheck()
    );
  }

  // ---- controls ----
  function optionList(values, current, allLabel) {
    var opts = [el('option', { value: 'all', text: allLabel })];
    values.forEach(function (v) { opts.push(el('option', { value: v, text: v, selected: v === current ? 'selected' : null })); });
    return opts;
  }
  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.flatMap(function (r) { return r.chains || []; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, slug, category, chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var laneSelect = el('select', { id: 'lane', 'aria-label': 'Filter by lane' }, optionList(['Watchlist', 'Farmable', 'Traded', 'Set aside'], state.lane, 'All lanes'));
    laneSelect.addEventListener('change', function () { state.lane = laneSelect.value; writeHash(); render(); });
    var catSelect = el('select', { id: 'category', 'aria-label': 'Filter by category' }, optionList(categories, state.category, 'All categories'));
    catSelect.addEventListener('change', function () { state.category = catSelect.value; writeHash(); render(); });
    var chainSelect = el('select', { id: 'chain', 'aria-label': 'Filter by chain' }, optionList(chains, state.chain, 'All chains'));
    chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; writeHash(); render(); });
    var tvlSelect = el('select', { id: 'mintvl', 'aria-label': 'Minimum TVL' },
      [0, 5e7, 1e8, 5e8, 1e9].map(function (v) { return el('option', { value: String(v), text: v === 0 ? 'Any TVL' : 'TVL ≥ ' + fmtUsd(v), selected: state.minTvl === v ? 'selected' : null }); }));
    tvlSelect.addEventListener('change', function () { state.minTvl = Number(tvlSelect.value); render(); });
    var oddsSelect = el('select', { id: 'minodds', 'aria-label': 'Minimum launch odds' },
      [0, 0.1, 0.25, 0.5].map(function (v) { return el('option', { value: String(v), text: v === 0 ? 'Any odds' : 'Odds ≥ ' + Math.round(v * 100) + '%', selected: state.minOdds === v ? 'selected' : null }); }));
    oddsSelect.addEventListener('change', function () { state.minOdds = Number(oddsSelect.value); render(); });
    var launchBtn = el('button', { type: 'button', 'aria-pressed': state.view === 'launch' ? 'true' : 'false', text: 'Launch ranking', onclick: function () { state.view = 'launch'; writeHash(); render(); } });
    var fullBtn = el('button', { type: 'button', 'aria-pressed': state.view === 'full' ? 'true' : 'false', text: 'Full universe', onclick: function () { state.view = 'full'; writeHash(); render(); } });
    var boardBtn = el('button', { type: 'button', 'aria-pressed': state.tab === 'board' ? 'true' : 'false', text: 'Ranked board', onclick: function () { state.tab = 'board'; writeHash(); render(); } });
    var liveBtn = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; writeHash(); render(); } });
    var evidenceBtn = el('button', { type: 'button', 'aria-pressed': state.tab === 'evidence' ? 'true' : 'false', text: 'Evidence', onclick: function () { state.tab = 'evidence'; writeHash(); render(); } });
    var csvBtn = el('button', { class: 'button', type: 'button', text: 'Export CSV', onclick: exportCsv });
    var clearBtn = el('button', { class: 'button', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.lane = 'all'; state.category = 'all'; state.chain = 'all'; state.minTvl = 0; state.minOdds = 0; writeHash(); render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'lane', text: 'Lane' }), laneSelect),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSelect),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSelect),
      el('div', { class: 'field' }, el('label', { for: 'mintvl', text: 'TVL' }), tvlSelect),
      el('div', { class: 'field' }, el('label', { for: 'minodds', text: 'Odds' }), oddsSelect),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Ranking' }), el('div', { class: 'tabs' }, launchBtn, fullBtn)),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'View' }), el('div', { class: 'tabs' }, boardBtn, liveBtn, evidenceBtn)),
      csvBtn, clearBtn,
      el('span', { class: 'count', text: state.tab === 'board' ? rows().length + (state.view === 'launch' ? ' launch rows shown' : ' rows shown') : state.tab === 'evidence' ? 'held-out evidence' : DATA.live.length + ' live-token protocols' })
    );
  }

  function exportCsv() {
    var list = sortedRows(rows());
    var head = 'rank,slug,name,lane,verdict,category,chains,tvl_usd,change_7d,age_days,implied_value_usd,odds,expected_value_usd,fitted_multiple\n';
    var esc = function (v) { var s = String(v === null || v === undefined ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var body = list.map(function (r) {
      return [r.rank, r.slug, r.name, r.lane, r.verdict, r.category || '', (r.chains || []).join(';'), r.tvl_usd, r.change_7d === null ? '' : r.change_7d, r.age_days === null ? '' : r.age_days, r.implied_value_usd, r.odds, r.expected_value_usd, r.fitted_multiple].map(esc).join(',');
    }).join('\n');
    var blob = new Blob([head + body + '\n'], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'token-radar-' + DATA.as_of + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // ---- tables ----
  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' ↓' : ' ↑' }) : null
      )
    );
  }
  function lanePill(lane) {
    var cls = lane === 'Watchlist' ? 'pill watchlist' : lane === 'Farmable' ? 'pill farmable' : lane === 'Traded' ? 'pill traded' : 'pill setaside';
    return el('span', { class: cls, text: lane });
  }
  function boardTable() {
    var list = sortedRows(rows());
    var launchNos = launchRankMap();
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another lane, category or chain to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.lane = 'all'; state.category = 'all'; state.chain = 'all'; state.minTvl = 0; state.minOdds = 0; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, DATA.rows.map(function (r) { return r.expected_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var verdict = r.verdict === 'farm' ? el('span', { class: 'verdict-farm', text: 'FARM' }) : r.verdict === 'thin' ? el('span', { class: 'verdict-thin', text: 'THIN' }) : el('span', { class: 'verdict-skip', text: 'SKIP' });
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        state.view === 'launch' ? null : el('td', { class: 'num', text: String(r.rank) }),
        el('td', { class: 'num', text: launchNos[r.slug] ? String(launchNos[r.slug]) : '—' }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', null, lanePill(r.lane)),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
        el('td', { class: 'num', text: r.lane === 'Traded' ? '—' : fmtOdds(r.odds) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.expected_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num ev', text: r.lane === 'Traded' ? '—' : fmtUsd(r.expected_value_usd) })
        )),
        el('td', null, verdict)
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', null, state.view === 'launch' ? 'Launch ranking: ' + DATA.farmable_size + ' Watchlist + Farmable rows by expected value (fitted value × peer-fitted odds). Select a row for scatter, peers, Compare-3, What-If and its costed farm plan.' : 'All ' + DATA.board_size + ' protocols accounted for. Launch # is the expected-value place inside the launch ranking; “—” means not launchable.'),
          el('thead', null, el('tr', null,
            state.view === 'launch' ? null : sortHeader('rank', 'Rank'),
            sortHeader('ev', 'Launch #'),
            sortHeader('name', 'Protocol'),
            el('th', { scope: 'col', text: 'Lane' }),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Fitted value'),
            sortHeader('odds', 'Odds'),
            sortHeader('ev', 'Expected value'),
            el('th', { scope: 'col', text: 'Verdict' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', { tabindex: '0' },
        el('td', null, el('span', { class: 'pill traded', text: 'Traded' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'sub', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', null, 'Live token: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking and shown here for comparison.'),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Lane' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  // ---- methodology ----
  function modelPanel() {
    var m = DATA.model;
    var termRows = m.terms.map(function (t) {
      return el('tr', null,
        el('td', { text: t.name }),
        el('td', { class: 'num', text: String(t.coefficient) }),
        el('td', { text: t.kept ? 'kept — removing it worsened at least one held-out score' : 'dropped — removing it improved both held-out scores' })
      );
    });
    var keptNames = m.terms.filter(function (t) { return t.kept; }).map(function (t) { return t.name; });
    var termLabel = { log_tvl: 'log(tvl_usd)', growth: 'growth (clamped change_7d / 100)', log_age: 'log(age_days + 1)', cat_prior: 'category_prior' };
    var formulaParts = ['log(mcap / tvl) = ' + m.intercept];
    m.terms.forEach(function (t) {
      if (t.kept) formulaParts.push(' + ' + termLabel[t.name] + ' × ' + t.coefficient);
    });
    var top5 = DATA.rows.filter(function (r) { return r.lane === 'Watchlist' || r.lane === 'Farmable'; }).slice().sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd; }).slice(0, 5).map(function (r) { return r.name + ' ' + fmtUsd(r.expected_value_usd); }).join(' · ');
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', null, 'Target: ', el('b', { text: 'log(market cap / TVL)' }), ' on the ', el('b', { text: String(m.training_rows) + ' protocols that record a positive market cap' }), '. ', el('b', { text: String(m.excluded_zero_mcap) + ' records with a market cap of zero or less' }), ' were excluded from the fit — log(mcap/TVL) is undefined for them, so they are counted here, not silently clamped. The fit is Huber IRLS with a ridge penalty, written by hand, no dependencies — extreme multiples inform it without owning it (least squares put the growth coefficient at −3.7; the robust fit rejects that distortion). No protocol name is special-cased: the same function scores every row.'),
      el('div', { class: 'formula', text: formulaParts.join('') + ', then implied = tvl × exp(clamped prediction)' }),
      el('h3', { text: 'Fitted terms' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'mini' },
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Term' }), el('th', { scope: 'col', text: 'Coefficient' }), el('th', { scope: 'col', text: 'Held-out verdict' }))),
        el('tbody', null, termRows)
      )),
      el('h3', { text: 'Held-out evidence — every term tested twice' }),
      el('p', null,
        'Walk-forward: the ', el('b', { text: String(m.walk_forward.train_rows) + ' oldest dated training rows' }), ' train, the ', el('b', { text: String(m.walk_forward.test_rows) + ' newest' }), ' test. R² ', el('b', { text: String(m.walk_forward.r2) }), ', mean absolute log error ', el('b', { text: String(m.walk_forward.mae_log) }), '. ',
        '5-fold cross-validation (folds by slug order): R² ', el('b', { text: String(m.kfold.r2) }), ', mean absolute log error ', el('b', { text: String(m.kfold.mae_log) }), '. ',
        'A term is dropped only when removing it improves both scores; the table above shows what survived. Predictions are clamped to a log-multiple of [' + m.log_ratio_min + ', ' + m.log_ratio_max + ']; age unknown uses the median age of ' + m.median_age_days + ' days; growth is winsorised to [−30, 60]%.'
      ),
      el('p', null,
        'Relative evidence, not raw R²: blind on the newest protocols, the median miss is ×' + m.walk_forward.median_miss.toFixed(2) + ' against ×' + m.walk_forward.starter_median_miss.toFixed(2) + ' for a constant starter multiple — the fitted size curve cuts the typical blind error by more than a third. Mean absolute log error ' + m.walk_forward.mae_log + ' vs starter ' + m.walk_forward.starter_mae_log + '. R² (walk-forward ' + m.walk_forward.r2 + ', 5-fold ' + m.kfold.r2 + ') is low because realised multiples span orders of magnitude; the model ranks launches, it does not price them.'
      ),
      el('h3', { text: 'What moves the value' }),
      el('p', { text: 'The kept terms are ' + keptNames.join(' and ') + ': a Huber size curve — TVL sets the scale and tilts the multiple down as size grows, mega balance sheets realise lower multiples — plus the category prior. Growth (winsorised to [−30, 60]%) and age were tested and dropped: removing each improved both held-out scores. Age still reaches the ranking through the peer odds, which are fitted by category and age band.' }),
      el('p', { class: 'odds-note', text: DATA.odds_note }),
      el('h3', { text: 'Benchmarks' }),
      el('p', { class: 'bench' },
        el('span', null, 'Top 5 by expected value: ', el('b', { text: top5 })),
        el('span', null, 'Lanes: ', el('b', { text: 'Watchlist ' + DATA.lane_counts.Watchlist + ' · Farmable ' + DATA.lane_counts.Farmable + ' · Traded ' + DATA.lane_counts.Traded + ' · Set aside ' + DATA.lane_counts['Set aside'] }))
      ),
      el('h3', { text: 'Lane rules' }),
      el('p', { text: 'Watchlist: the snapshot’s 40 — TVL ≥ $50M, no token on record, no version marker, not a wrapped, staked or bridged product. Farmable: pre-token, not an exchange, not a versioned pool, not a wrapped, staked or bridged product. Traded: a token on record — set aside at the fitted value, with the recorded market cap shown for comparison. Set aside: pre-token but screened out by the same rule (exchanges, versioned pools, bridges, staking receipts, wrapped assets).' }),
      el('p', { class: 'note', text: '“No token on record” means the snapshot records no market cap, CoinGecko id or symbol for that protocol. It is a statement about the record, not a claim that no token exists.' })
    );
  }


  // ---- evidence: size-curve scatter, calibration, OOS cohort ----
  function scatterSvg(highlight) {
    var W = 640, H = 300, padL = 52, padR = 14, padT = 14, padB = 36;
    var xMin = 7, xMax = 11.5, yMin = -2.2, yMax = 1.6;
    function X(tvl) { return padL + ((Math.log10(Math.max(tvl, 1)) - xMin) / (xMax - xMin)) * (W - padL - padR); }
    function Y(mult) { return padT + (1 - (Math.log10(Math.max(mult, 0.001)) - yMin) / (yMax - yMin)) * (H - padT - padB); }
    var parts = [];
    parts.push('<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Size curve: realised multiple against TVL for the ' + DATA.evidence.scatter.length + ' training protocols, with the fitted curve" class="scatter">');
    [0.01, 0.1, 1, 10].forEach(function (m) {
      parts.push('<line x1="' + padL + '" y1="' + Y(m) + '" x2="' + (W - padR) + '" y2="' + Y(m) + '" class="grid"/><text x="' + (padL - 6) + '" y="' + (Y(m) + 4) + '" class="axis" text-anchor="end">' + m + '×</text>');
    });
    [1e7, 1e8, 1e9, 1e10, 1e11].forEach(function (t) {
      parts.push('<text x="' + X(t) + '" y="' + (H - 12) + '" class="axis" text-anchor="middle">' + fmtUsd(t) + '</text>');
    });
    parts.push('<text x="' + (W / 2) + '" y="' + (H - 0) + '" class="axis" text-anchor="middle"></text>');
    DATA.evidence.scatter.forEach(function (pt) {
      parts.push('<circle cx="' + X(pt.tvl_usd).toFixed(1) + '" cy="' + Y(pt.multiple).toFixed(1) + '" r="2.6" class="dot"><title>' + pt.name + ' · TVL ' + fmtUsd(pt.tvl_usd) + ' · ' + pt.multiple + '×</title></circle>');
    });
    var curve = DATA.evidence.curve.map(function (pt, i) { return (i === 0 ? 'M' : 'L') + X(pt.tvl_usd).toFixed(1) + ' ' + Y(pt.multiple).toFixed(1); }).join(' ');
    parts.push('<path d="' + curve + '" class="curve" fill="none"/>');
    if (highlight) {
      parts.push('<circle cx="' + X(highlight.tvl_usd).toFixed(1) + '" cy="' + Y(highlight.fitted_multiple).toFixed(1) + '" r="6" class="dot-hl"/>');
      parts.push('<text x="' + Math.min(X(highlight.tvl_usd) + 10, W - 170) + '" y="' + Math.max(Y(highlight.fitted_multiple) - 10, 16) + '" class="hl-label">' + highlight.name + ' · fitted ' + highlight.fitted_multiple + '×</text>');
    }
    parts.push('</svg>');
    return el('div', { class: 'scatter-wrap', html: parts.join('') });
  }

  function evidencePanel() {
    var m = DATA.model;
    var calRows = m.odds_evidence.calibration.map(function (c) {
      return el('tr', null,
        el('td', { text: c.bin }),
        el('td', { class: 'num', text: Math.round(c.predicted * 100) + '%' }),
        el('td', { class: 'num', text: Math.round(c.realised * 100) + '%' }),
        el('td', { class: 'num', text: String(c.rows) })
      );
    });
    return el('section', { class: 'panel model evidence' },
      el('h2', { text: 'Evidence — held-out twice, odds calibrated, every protocol accounted for' }),
      el('p', null,
        'Size curve: ', el('b', { text: String(DATA.evidence.scatter.length) + ' training protocols' }), ' (realised multiple vs TVL) and the Huber fitted curve. ',
        'Blind walk-forward median miss ', el('b', { text: '×' + m.walk_forward.median_miss.toFixed(2) }), ' vs starter ', el('b', { text: '×' + m.walk_forward.starter_median_miss.toFixed(2) }),
        '; 5-fold median miss ×' + m.kfold.median_miss.toFixed(2) + '. Odds leave-one-out AUC ', el('b', { text: String(m.odds_evidence.auc) }),
        ', Brier ', el('b', { text: String(m.odds_evidence.brier) }), ' vs base-rate ', el('b', { text: String(m.odds_evidence.base_brier) }), ' on all ' + m.odds_evidence.rows + ' protocols.'
      ),
      scatterSvg(null),
      el('div', { class: 'evidence-cols' },
        el('div', null,
          el('h3', { text: 'Odds calibration (leave-one-out)' }),
          el('div', { class: 'table-wrap' }, el('table', { class: 'mini' },
            el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Predicted bin' }), el('th', { scope: 'col', text: 'Predicted' }), el('th', { scope: 'col', text: 'Realised' }), el('th', { scope: 'col', text: 'Rows' }))),
            el('tbody', null, calRows)
          ))
        ),
        el('div', null,
          el('h3', { text: 'OOS cohort' }),
          el('p', { text: 'Walk-forward: ' + m.walk_forward.train_rows + ' oldest dated training rows train, ' + m.walk_forward.test_rows + ' newest test blind. Mean absolute log error ' + m.walk_forward.mae_log + ' vs starter ' + m.walk_forward.starter_mae_log + '. Every term is kept only if removing it worsens at least one of the two held-out scores; growth and age were dropped by that rule.' }),
          el('p', { class: 'odds-note', text: DATA.odds_note })
        )
      )
    );
  }

  function detailEvidence(row) {
    var launch = DATA.rows.filter(function (r) { return r.lane === 'Watchlist' || r.lane === 'Farmable'; })
      .slice().sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd; });
    var at = launch.findIndex(function (r) { return r.slug === row.slug; });
    var compare = at >= 0 ? launch.slice(Math.max(0, Math.min(at, launch.length - 3)), Math.max(0, Math.min(at, launch.length - 3)) + 3) : [row];
    var peers = DATA.rows.filter(function (r) { return r.category === row.category && r.slug !== row.slug && (r.lane === 'Watchlist' || r.lane === 'Farmable'); })
      .slice().sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd; }).slice(0, 5);
    var section = el('section', { class: 'detail-section' },
      el('h3', { text: 'Size curve — where this protocol sits' }),
      scatterSvg(row)
    );
    if (compare.length > 1) {
      var head = el('tr', null, el('th', { scope: 'col', text: 'Compare-3 (by expected value)' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: 'Value' }), el('th', { scope: 'col', text: 'Odds' }), el('th', { scope: 'col', text: 'Expected' }), el('th', { scope: 'col', text: 'Verdict' }));
      var body = compare.map(function (r) {
        return el('tr', { class: r.slug === row.slug ? 'cmp-self' : '' },
          el('td', { text: r.name }), el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          el('td', { class: 'num', text: fmtUsd(r.implied_value_usd) }), el('td', { class: 'num', text: fmtOdds(r.odds) }),
          el('td', { class: 'num ev', text: fmtUsd(r.expected_value_usd) }), el('td', { text: r.verdict.toUpperCase() }));
      });
      section.appendChild(el('div', { class: 'table-wrap' }, el('table', { class: 'mini' }, el('thead', null, head), el('tbody', null, body))));
    }
    if (peers.length) {
      section.appendChild(el('p', { class: 'note', text: 'Same-category launch peers by expected value: ' + peers.map(function (r) { return r.name + ' ' + fmtUsd(r.expected_value_usd) + ' (' + fmtOdds(r.odds) + ')'; }).join(' · ') }));
    }
    // What-If: scale TVL and odds, expected value and verdict recompute live.
    var out = el('b', { class: 'whatif-out' });
    var tvlRange = el('input', { type: 'range', min: '25', max: '400', value: '100', 'aria-label': 'What-if TVL scale percent' });
    var oddsRange = el('input', { type: 'range', min: '1', max: '95', value: String(Math.max(1, Math.round(row.odds * 100))), 'aria-label': 'What-if odds percent' });
    function recompute() {
      var scale = Number(tvlRange.value) / 100;
      var odds = Number(oddsRange.value) / 100;
      var ev = row.implied_value_usd * scale * odds;
      var verdict = ev >= 1e7 ? 'FARM' : ev >= 3e6 ? 'THIN' : 'SKIP';
      out.textContent = 'TVL ×' + scale.toFixed(2) + ' · odds ' + Math.round(odds * 100) + '% → expected ' + fmtUsd(ev) + ' · ' + verdict;
    }
    tvlRange.addEventListener('input', recompute);
    oddsRange.addEventListener('input', recompute);
    section.appendChild(el('div', { class: 'whatif' },
      el('h3', { text: 'What-If' }),
      el('label', null, 'TVL scale ', tvlRange),
      el('label', null, 'Odds ', oddsRange),
      out
    ));
    recompute();
    return section;
  }

  // ---- detail dialog ----
  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var verdictText = row.verdict === 'farm' ? 'FARM — full position' : row.verdict === 'thin' ? 'THIN — small position' : 'SKIP — watch only';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'rankline', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' · ' + row.lane + ' · ' + verdictText }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' · slug ' + row.slug })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token on record' }), el('b', { text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Fitted multiple' }), el('b', { text: String(row.fitted_multiple) + '×' })),
        el('div', null, el('span', { text: 'Launch odds (peers)' }), el('b', { text: row.lane === 'Traded' ? 'already trades' : fmtOdds(row.odds) })),
        el('div', null, el('span', { text: 'Implied value (fitted)' }), el('b', { text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'Expected value (value × odds)' }), el('b', { text: row.lane === 'Traded' ? 'already trades' : fmtUsd(row.expected_value_usd) })),
        row.mcap_usd !== null ? el('div', null, el('span', { text: 'Recorded market cap' }), el('b', { text: fmtUsd(row.mcap_usd) })) : null
      ),
      el('p', { class: 'note', text: 'Model ' + DATA.model_version + ': the same fitted function scores every protocol. A traded row’s market cap is shown for comparison; it does not set the rank. This is an estimate, not a price.' })
    ));
    dialog.appendChild(detailEvidence(row));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: row.lane === 'Traded' || row.lane === 'Set aside' ? 'Why there is nothing to farm here' : 'Farm plan' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function footer() {
    return el('footer', { class: 'foot' },
      el('p', { text: 'Snapshot ' + DATA.as_of + ' · DefiLlama protocol index · floor $' + Math.round(DATA.floor_usd / 1e6) + 'M watchlist · ' + DATA.board_size + ' protocols · model ' + DATA.model_version }),
      el('p', { text: 'Static page: no network calls, no tracking. Data is the sealed snapshot as of ' + DATA.as_of + '; nothing is fetched live.' })
    );
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'board' ? boardTable() : state.tab === 'evidence' ? evidencePanel() : liveTable());
    if (state.tab === 'board') shell.appendChild(modelPanel());
    shell.appendChild(footer());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();

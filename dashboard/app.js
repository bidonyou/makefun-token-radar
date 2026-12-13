// Token Radar's dashboard, radar-3. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a filterable table, a per-protocol detail view with the model's own
// factors and the protocol's farm plan, and the live-token set kept apart. Radar-3 adds three
// reader tools on top of that board: a confidence column (each row's 0-100 evidence score, sortable),
// a compare tray that holds up to three protocols side by side, and a CSV export of the rows the
// board is showing now. No network: every byte it shows is in data.js. The page recomputes each
// row's implied value from the factors data.js carries and checks the number board.json carries,
// so the page's code and the board's data are visibly the same arithmetic.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var WATCH = new Set(DATA.watchlist || []);
  var app = document.getElementById('board');
  var compareEl = document.getElementById('compare');
  var state = { q: '', category: 'all', chain: 'all', preOnly: true, tab: 'pre-token', sort: 'implied', dir: -1, selected: null, compare: [] };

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
  // Confidence in words: 75 and up means the snapshot recorded nearly everything the model
  // asks for; under 50 means the row leans on defaults and missing fields, so read its
  // implied value with that in mind.
  function confidenceBand(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'low';
    if (n >= 75) return 'high';
    if (n >= 50) return 'medium';
    return 'low';
  }
  function confidenceWords(n) {
    var band = confidenceBand(n);
    if (band === 'high') return 'strong evidence';
    if (band === 'medium') return 'partial evidence';
    return 'thin evidence';
  }
  function confidenceBadge(n) {
    return el('span', { class: 'conf-badge conf-' + confidenceBand(n), title: confidenceWords(n) + ' (' + n + '/100)', text: String(n) });
  }
  // One CSV cell: quote it when it carries a comma, a quote or a newline, and double its quotes.
  function csvCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  // Download the rows the board is showing now as board.csv: the filtered, sorted board with
  // confidence, readiness and farm-step counts beside the figures the table already shows.
  function exportCsv() {
    var list = sortedRows(rows());
    var header = ['rank', 'slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'implied_value_usd', 'confidence', 'launch_readiness', 'category_momentum_pct', 'farm_steps'];
    var lines = [header.join(',')];
    list.forEach(function (r) {
      lines.push([
        r.rank, r.slug, r.name, r.category || '', (r.chains || []).join(';'), r.tvl_usd,
        r.change_7d === null ? '' : r.change_7d, r.age_days === null ? '' : r.age_days,
        r.implied_value_usd, r.confidence, r.launch_readiness || '',
        r.category_momentum_pct === null || r.category_momentum_pct === undefined ? '' : r.category_momentum_pct,
        (r.farm_steps || []).length
      ].map(csvCell).join(','));
    });
    var blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'board.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  // The compare tray holds at most three protocols; a fourth pick is refused with a note in
  // the tray itself, and picking a protocol already there removes it again.
  function toggleCompare(slug) {
    var at = state.compare.indexOf(slug);
    if (at >= 0) state.compare.splice(at, 1);
    else if (state.compare.length < 3) state.compare.push(slug);
    render();
  }
  function compareRows() {
    return state.compare.map(function (slug) {
      return DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    }).filter(function (r) { return !!r; });
  }
  // The model in one function: peer multiple x TVL x sublinear TVL factor x dampened growth
  // x saturating maturity x chain breadth, recomputed from the row's own factors.
  function impliedOf(row) {
    return Math.max(1, Math.round(row.peer_multiple * row.tvl_usd * row.tvl_factor * row.growth_multiplier * row.maturity_multiplier * row.chain_multiplier));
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
    // The hash is the whole shareable state: reset to defaults first, so a hash that drops a
    // parameter (or a different hash on the same page) never leaves stale state behind.
    state.q = '';
    state.category = 'all';
    state.chain = 'all';
    state.preOnly = true;
    state.tab = 'pre-token';
    state.sort = 'implied';
    state.dir = -1;
    state.selected = null;
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var proto = hash.match(/^\/protocol\/([A-Za-z0-9._-]+)/);
    if (proto) { state.selected = proto[1]; return; }
    var params = new URLSearchParams(hash);
    if (params.get('q') !== null) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('pre') === '0') state.preOnly = false;
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort')) state.sort = params.get('sort');
    if (params.get('p')) state.selected = params.get('p');
  }
  function writeHash() {
    if (state.selected) {
      window.history.replaceState(null, '', '#/protocol/' + state.selected);
      return;
    }
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (!state.preOnly) params.set('pre', '0');
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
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
      else if (key === 'confidence') { av = a.confidence === null || a.confidence === undefined ? -1 : a.confidence; bv = b.confidence === null || b.confidence === undefined ? -1 : b.confidence; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    var top = DATA.rows[0];
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor, ranked by the model, not by raw size. Implied value is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Top implied value' }), el('b', { class: 'hot', text: top ? fmtUsd(top.implied_value_usd) + ' — ' + top.name : 'n/a' })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var cat = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    cat.addEventListener('change', function () { state.category = cat.value; writeHash(); render(); });
    var chain = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chain.addEventListener('change', function () { state.chain = chain.value; writeHash(); render(); });
    var pre = el('label', { class: 'check' },
      el('input', { type: 'checkbox', checked: state.preOnly ? 'checked' : null, 'aria-label': 'Pre-token only' }),
      'Pre-token only'
    );
    pre.querySelector('input').addEventListener('change', function (e) { state.preOnly = e.target.checked; writeHash(); render(); });
    var preBtn = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var liveBtn = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), cat),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chain),
      pre,
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, preBtn, liveBtn)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    var btn = el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } writeHash(); render(); } },
      label,
      state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
    );
    if (state.sort === key) btn.setAttribute('aria-sort', state.dir < 0 ? 'descending' : 'ascending');
    return el('th', { scope: 'col' }, btn);
  }

  function rowCells(r, max) {
    var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
    var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
    var inCompare = state.compare.indexOf(r.slug) >= 0;
    // The compare box stops the row's own click: ticking it must not open the detail view.
    var box = el('input', { type: 'checkbox', class: 'compare-check', 'aria-label': 'Compare ' + r.name, checked: inCompare ? 'checked' : null, disabled: !inCompare && state.compare.length >= 3 ? 'disabled' : null });
    box.addEventListener('click', function (e) { e.stopPropagation(); });
    box.addEventListener('change', function () { toggleCompare(r.slug); });
    return [
      el('td', { class: 'compare-cell' }, box),
      el('td', { class: 'num', text: String(r.rank) }),
      el('td', null, el('div', { class: 'name' },
        el('b', { text: r.name }),
        el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }),
        el('span', null, el('span', { class: 'tag ' + (WATCH.has(r.slug) ? 'watch' : 'early'), text: WATCH.has(r.slug) ? 'watchlist' : 'early radar' }))
      )),
      el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
      el('td', { class: 'num ' + growthClass, text: growth }),
      el('td', { class: 'num', text: fmtAge(r.age_days) }),
      el('td', null, el('div', { class: 'implied' },
        el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
        el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
      )),
      el('td', { class: 'num' }, confidenceBadge(r.confidence)),
      el('td', null, el('span', { class: 'status', text: 'no token' }))
    ];
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; writeHash(); render(); } })
      ));
    }
    var max = DATA.rows[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      }, rowCells(r, max));
      tbody.appendChild(tr);
    });
    var table = el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Compare' }),
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            sortHeader('confidence', 'Confidence'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
    if (state.preOnly) return table;
    var livePanel = liveTable();
    return el('div', null, table, el('h2', { text: 'Already trading — set aside', style: 'margin:24px 0 12px' }), livePanel);
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( peer_multiple x tvl_usd x (tvl_usd / ' + m.tvl_reference_usd + ')^(' + m.tvl_elasticity + ' - 1) x (1 + ' + m.growth_weight + ' x tanh(clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / ' + m.growth_scale + ')) x (' + m.maturity_floor + ' + ' + m.maturity_range + ' x (1 - exp(-age_days / ' + m.maturity_scale_days + '))) x (1 + ' + m.chain_step + ' x min(chains - 1, ' + m.chain_max_extra + ')) )'
      ),
      el('table', null, el('tbody', null,
        el('tr', null, el('td', { text: 'peer multiple' }), el('td', { text: 'Median market-cap-to-TVL of the token-bearing protocols in the same category (at least ' + m.peer_min_peers + ' peers, else the global median), clamped to [' + m.multiple_floor + ', ' + m.multiple_cap + '].' })),
        el('tr', null, el('td', { text: 'TVL factor' }), el('td', { text: 'Value grows sublinearly with size (elasticity ' + m.tvl_elasticity + '): a protocol ten times as big is not worth ten times as much.' })),
        el('tr', null, el('td', { text: 'growth' }), el('td', { text: 'Seven-day TVL change, clipped and dampened through tanh, so a one-week spike cannot double a valuation.' })),
        el('tr', null, el('td', { text: 'maturity' }), el('td', { text: 'Age since first listed: the longer a protocol has run with no token on record, the more pent-up value, saturating after about a year and a half. Unknown age uses ' + m.unknown_age_days + ' days.' })),
        el('tr', null, el('td', { text: 'chain breadth' }), el('td', { text: 'Each extra chain adds ' + (m.chain_step * 100) + '%, capped at ' + m.chain_max_extra + ' extra chains.' }))
      )),
      el('p', { class: 'sub', text: 'Radar-3 adds a second layer that never touches the formula above: each row carries a confidence score (0–100, from what the snapshot actually records for it), the implied value broken into its dollar drivers, a chain-concentration penalty, the median seven-day change of its category\u2019s token-bearing peers, and a launch-readiness tier from age, size and growth. Sort the board by Confidence to see which rows lean on the thinnest evidence.' }),
      el('p', { class: 'sub', text: 'A protocol records no token when its snapshot entry carries no market cap, no CoinGecko id and no symbol; that is a record, never proof it has none. The live-token protocols are set aside with their market caps shown.' })
    );
  }

  // The compare tray: up to three protocols side by side, each with the figures a reader
  // actually compares — implied value, TVL, seven-day growth, age, confidence and how many
  // farm steps its plan carries. It lives in the #compare section beside the board, so it
  // survives the board's own re-renders.
  function renderCompare() {
    if (!compareEl) return;
    compareEl.textContent = '';
    var picked = compareRows();
    if (picked.length === 0) return;
    var cards = picked.map(function (r) {
      return el('article', { class: 'compare-card' },
        el('div', { class: 'compare-head' },
          el('div', null,
            el('span', { class: 'brand-name', text: 'Rank ' + r.rank + (WATCH.has(r.slug) ? ' — watchlist' : ' — early radar') }),
            el('h3', null, el('a', { href: '#/protocol/' + r.slug, text: r.name }))
          ),
          el('button', { class: 'close', type: 'button', 'aria-label': 'Remove ' + r.name + ' from compare', text: 'Remove', onclick: function () { toggleCompare(r.slug); } })
        ),
        el('dl', { class: 'compare-facts' },
          el('div', null, el('dt', { text: 'Implied value' }), el('dd', { class: 'num', text: fmtUsd(r.implied_value_usd) })),
          el('div', null, el('dt', { text: 'TVL' }), el('dd', { class: 'num', text: fmtUsd(r.tvl_usd) })),
          el('div', null, el('dt', { text: 'Seven-day growth' }), el('dd', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) })),
          el('div', null, el('dt', { text: 'Age with no token' }), el('dd', { class: 'num', text: fmtAge(r.age_days) })),
          el('div', null, el('dt', { text: 'Confidence' }), el('dd', null, confidenceBadge(r.confidence), el('span', { class: 'sub', text: ' ' + confidenceWords(r.confidence) }))),
          el('div', null, el('dt', { text: 'Launch readiness' }), el('dd', { class: 'num', text: r.launch_readiness || 'n/a' })),
          el('div', null, el('dt', { text: 'Farm steps' }), el('dd', { class: 'num', text: String((r.farm_steps || []).length) + ' steps' }))
        )
      );
    });
    var head = el('div', { class: 'compare-title' },
      el('h2', { text: 'Compare — ' + picked.length + ' of 3' }),
      el('p', { class: 'sub', text: picked.length >= 3 ? 'The tray is full: remove one to add another.' : 'Tick the Compare box on up to three rows to put them side by side.' }),
      el('button', { class: 'button', type: 'button', text: 'Clear compare', onclick: function () { state.compare = []; render(); } })
    );
    compareEl.appendChild(el('section', { class: 'panel compare-panel' }, head, el('div', { class: 'compare-grid' }, cards)));
  }

  function detailPanel(row) {
    var check = impliedOf(row);
    var steps = row.farm_steps || [];
    return el('section', { class: 'panel detail', id: 'detail', 'aria-labelledby': 'detail-title' },
      el('div', { class: 'detail-head' },
        el('div', null,
          el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (WATCH.has(row.slug) ? ' — watchlist' : ' — early radar') }),
          el('h2', { id: 'detail-title', text: row.name }),
          el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
        ),
        el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Back to board', onclick: function () { closeDetail(); } })
      ),
      el('section', { class: 'detail-section' },
        el('h3', { text: 'Implied value' }),
        el('div', { class: 'equation' },
          el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
          el('div', null, el('span', { text: 'Peer multiple (' + (row.category || 'Other') + ')' }), el('b', { class: 'num', text: String(row.peer_multiple) })),
          el('div', null, el('span', { text: 'TVL factor (sublinear)' }), el('b', { class: 'num', text: String(row.tvl_factor) })),
          el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
          el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
          el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
          el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
          el('div', null, el('span', { text: 'Chain multiplier (' + (row.chains || []).length + ' chains)' }), el('b', { class: 'num', text: String(row.chain_multiplier) })),
          el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
        ),
        el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(check) + (check === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
      ),
      el('section', { class: 'detail-section' },
        el('h3', { text: 'Confidence and readiness' }),
        el('div', { class: 'equation' },
          el('div', null, el('span', { text: 'Confidence (0–100)' }), el('b', { class: 'num', text: String(row.confidence) + ' — ' + confidenceWords(row.confidence) })),
          el('div', null, el('span', { text: 'Launch readiness' }), el('b', { class: 'num', text: row.launch_readiness || 'n/a' })),
          el('div', null, el('span', { text: 'Category momentum (7d, token peers)' }), el('b', { class: 'num', text: fmtPct(row.category_momentum_pct) })),
          el('div', null, el('span', { text: 'Chain-concentration penalty' }), el('b', { class: 'num', text: row.concentration_penalty === null || row.concentration_penalty === undefined ? 'n/a' : String(row.concentration_penalty) }))
        ),
        el('p', { class: 'sub', text: 'Confidence counts what the snapshot actually records: growth reported, age known, enough same-category peers to trust the multiple, a named category, more than one chain, and a momentum reading. Readiness follows age, size and growth. Neither changes the implied value above.' }),
        el('h3', { text: 'Where the implied value comes from', style: 'margin-top:16px' }),
        el('div', { class: 'equation' },
          el('div', null, el('span', { text: 'Peer-priced base' }), el('b', { class: 'num', text: fmtUsd(row.value_drivers ? row.value_drivers.base_usd : null) })),
          el('div', null, el('span', { text: 'TVL factor adds' }), el('b', { class: 'num', text: fmtUsd(row.value_drivers ? row.value_drivers.tvl_factor_usd : null) })),
          el('div', null, el('span', { text: 'Growth adds' }), el('b', { class: 'num', text: fmtUsd(row.value_drivers ? row.value_drivers.growth_usd : null) })),
          el('div', null, el('span', { text: 'Maturity adds' }), el('b', { class: 'num', text: fmtUsd(row.value_drivers ? row.value_drivers.maturity_usd : null) })),
          el('div', null, el('span', { text: 'Chain breadth adds' }), el('b', { class: 'num', text: fmtUsd(row.value_drivers ? row.value_drivers.chain_usd : null) })),
          el('div', null, el('span', { text: 'Total' }), el('b', { class: 'num', text: fmtUsd(row.value_drivers ? row.value_drivers.total_usd : row.implied_value_usd) }))
        )
      ),
      el('section', { class: 'detail-section' },
        el('h3', { text: 'Farm plan — ' + steps.length + ' steps' }),
        el('ol', { class: 'steps' }, steps.map(function (s) {
          var at = s.indexOf(' Cost: ');
          var action = at >= 0 ? s.slice(0, at) : s;
          var tail = at >= 0 ? s.slice(at + 1) : '';
          return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
        }))
      )
    );
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    render();
    var d = document.getElementById('detail');
    if (d) d.scrollIntoView({ block: 'start' });
  }
  function closeDetail() {
    state.selected = null;
    writeHash();
    render();
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    var selected = state.selected ? DATA.rows.filter(function (r) { return r.slug === state.selected; })[0] : null;
    if (selected) shell.appendChild(detailPanel(selected));
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    shell.appendChild(el('footer', { class: 'foot' },
      el('p', { text: 'Token Radar, model ' + DATA.model_version + '. Snapshot ' + DATA.as_of + ', DefiLlama protocol index, ' + DATA.watchlist_size + ' watchlist protocols and ' + DATA.board_size + ' ranked rows. Implied value is this entry\u2019s own claim from the snapshot\u2019s figures, never a prediction that a token will be issued or what it will trade at.' }),
      el('p', { text: 'No token on record means the snapshot carries no market cap, CoinGecko id or symbol for the protocol. Farm steps are a plan, not advice; never pay to claim an airdrop.' })
    ));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    renderCompare();
  }

  readHash();
  render();
  var exportBtn = document.getElementById('export-csv');
  if (exportBtn) exportBtn.addEventListener('click', exportCsv);
  window.addEventListener('hashchange', function () { readHash(); render(); });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.selected) closeDetail();
  });
})();

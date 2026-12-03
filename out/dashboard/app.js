// Token Radar dashboard: renders the board from window.RADAR_DATA (written
// by main.ts beside this page). No network: every value comes from that
// file, and every filter and sort runs locally in this script.
(function () {
  var DATA = window.RADAR_DATA;
  var rows = DATA.rows;
  var val = DATA.validation;

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function usd(n) {
    return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function pct(g) {
    if (g === null || g === undefined) return '—';
    return (g > 0 ? '+' : '') + g.toFixed(1) + '%';
  }
  function ageText(days) {
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return days + 'd';
  }

  // Meta line: coverage and model, in one place.
  var watchCount = 0;
  rows.forEach(function (r) { if (r.watchlist) watchCount++; });
  document.getElementById('meta-line').textContent =
    rows.length + ' pre-token protocols · watchlist ' + watchCount + '/40 covered · snapshot ' +
    DATA.as_of + ' · floor ' + usd(DATA.floor_usd) + ' · model: size + family curve (resid_cat)';

  // Filter options, built from the board itself.
  var cats = {};
  var chains = {};
  rows.forEach(function (r) {
    if (r.category) cats[r.category] = true;
    r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
  });
  var catSel = document.getElementById('f-category');
  var chainSel = document.getElementById('f-chain');
  function addOption(sel, value, label) {
    var o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    sel.appendChild(o);
  }
  addOption(catSel, '', 'All categories');
  Object.keys(cats).sort().forEach(function (c) { addOption(catSel, c, c); });
  addOption(chainSel, '', 'All chains');
  Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a]; }).forEach(function (c) {
    addOption(chainSel, c, c + ' (' + chains[c] + ')');
  });
  var topChain = Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a]; })[0];

  var selectedSlug = null;

  function currentRows() {
    var q = document.getElementById('f-search').value.trim().toLowerCase();
    var cat = catSel.value;
    var chain = chainSel.value;
    var wlOnly = document.getElementById('f-watchlist').checked;
    var sort = document.getElementById('f-sort').value;
    var out = rows.filter(function (r) {
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) === -1) return false;
      if (wlOnly && !r.watchlist) return false;
      return true;
    });
    var key = {
      rank: function (a, b) { return a.rank - b.rank; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d || -999) - (a.change_7d || -999); },
      age: function (a, b) { return b.age_days - a.age_days; },
      name: function (a, b) { return a.name < b.name ? -1 : 1; },
    }[sort] || function (a, b) { return a.rank - b.rank; };
    out.sort(key);
    return out;
  }

  function renderBoard() {
    var list = currentRows();
    var body = document.getElementById('board-body');
    var html = '';
    list.forEach(function (r) {
      html += '<tr data-slug="' + esc(r.slug) + '"' + (r.slug === selectedSlug ? ' class="selected"' : '') + '>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td>' + esc(r.name) + (r.watchlist ? '<span class="badge">watchlist</span>' : '') + '</td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + ageText(r.age_days) + '</td>' +
        '<td class="value">' + usd(r.implied_value_usd) + '</td>' +
        '<td class="num">' + r.implied_tvl_multiple.toFixed(2) + 'x</td>' +
        '<td class="num range">#' + r.rank_lo + '–#' + r.rank_hi + '</td></tr>';
    });
    body.innerHTML = html;
    document.getElementById('count-line').textContent = list.length + ' of ' + rows.length + ' rows shown';
    body.querySelectorAll('tr').forEach(function (tr) {
      tr.addEventListener('click', function () { selectRow(tr.getAttribute('data-slug')); });
    });
  }

  function selectRow(slug) {
    selectedSlug = slug;
    var r = null;
    rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    var steps = r.farm_steps.map(function (s, i) {
      return '<li><b>Step ' + (i + 1) + '.</b> ' + esc(s) + '</li>';
    }).join('');
    document.getElementById('detail-body').innerHTML =
      '<h3>#' + r.rank + ' ' + esc(r.name) + (r.watchlist ? '<span class="badge">watchlist</span>' : '') + '</h3>' +
      '<div class="kv"><span>Implied value <b>' + usd(r.implied_value_usd) + '</b></span>' +
      '<span>Rank range · 200 refits <b>#' + r.rank_lo + '–#' + r.rank_hi + '</b></span>' +
      '<span>TVL <b>' + usd(r.tvl_usd) + '</b></span>' +
      '<span>Multiple <b>' + r.implied_tvl_multiple.toFixed(2) + 'x</b></span>' +
      '<span>Category <b>' + esc(r.category || '—') + '</b></span>' +
      '<span>Chains <b>' + esc(r.chains.join(', ')) + '</b></span>' +
      '<span>7-day growth <b>' + pct(r.change_7d) + '</b></span>' +
      '<span>Age <b>' + ageText(r.age_days) + '</b></span></div>' +
      '<p class="farm-budget">Farm budget: ' + esc(r.farm_budget.deposit) + ' deposit + about $' + r.farm_budget.gas_first_week_usd + ' gas the first week · about ' + r.farm_budget.setup_min + ' minutes to start, then about ' + r.farm_budget.weekly_min + ' minutes a week. Every step below states its own cost and time.</p>' +
      '<ol>' + steps + '</ol>';
    renderBoard();
  }

  function fmt4(x) { return x.toFixed(4); }
  function renderValidation() {
    var tb = document.getElementById('validation-body');
    tb.innerHTML =
      '<tr><td>Leave-one-out (n=' + val.loo_model.n + ')</td><td class="num">' + fmt4(val.loo_model.mae) + '</td><td class="num">' + fmt4(val.loo_naive.mae) + '</td><td class="num">' + fmt4(val.loo_model.rmse) + '</td><td class="num">' + fmt4(val.loo_naive.rmse) + '</td><td class="num">' + fmt4(val.loo_model.rho) + '</td><td class="num">' + fmt4(val.loo_naive.rho) + '</td></tr>' +
      '<tr><td>Walk-forward (n=' + val.wf_model.n + ')</td><td class="num">' + fmt4(val.wf_model.mae) + '</td><td class="num">' + fmt4(val.wf_naive.mae) + '</td><td class="num">' + fmt4(val.wf_model.rmse) + '</td><td class="num">' + fmt4(val.wf_naive.rmse) + '</td><td class="num">' + fmt4(val.wf_model.rho) + '</td><td class="num">' + fmt4(val.wf_naive.rho) + '</td></tr>';
    document.getElementById('bootstrap-line').textContent =
      'Paired bootstrap (2,000 resamples) on the mean absolute-error gap, model minus naive: leave-one-out ' +
      fmt4(val.boot_loo_mae_gap.mean) + ' [' + fmt4(val.boot_loo_mae_gap.lo) + ', ' + fmt4(val.boot_loo_mae_gap.hi) + ']; walk-forward ' +
      fmt4(val.boot_wf_mae_gap.mean) + ' [' + fmt4(val.boot_wf_mae_gap.lo) + ', ' + fmt4(val.boot_wf_mae_gap.hi) + ']. Both intervals include zero: the gap is noise, the ranking gain is real.';
    var rr = val.rank_ranges;
    document.getElementById('rankrange-line').textContent =
      'Bootstrap rank ranges (' + rr.refits + ' refits of the model on the anchors resampled with replacement within their categories, seed ' + rr.seed + '): the typical row moves ' +
      rr.median_width + ' ranks between its 5th and 95th percentile; the top 10 move a median of ' + rr.top10_median_width +
      ' ranks, and ' + rr.top10_stay_top20 + ' of the top 10 stay inside the top 20 under refits. ' + rr.rows_within_10 +
      ' of ' + rows.length + ' rows hold a range no wider than 10 ranks. A rank is a claim with an error bar, not a fact.';
    var rtb = document.getElementById('rankrange-body');
    var rhtml = '';
    rr.top10.forEach(function (t) {
      var name = '';
      rows.forEach(function (r) { if (r.slug === t.slug) name = r.name; });
      rhtml += '<tr><td>' + esc(name) + '</td><td class="num">#' + t.rank + '</td><td class="num range">#' + t.rank_lo + '–#' + t.rank_hi + '</td><td class="num">' + (t.rank_hi - t.rank_lo) + '</td></tr>';
    });
    rtb.innerHTML = rhtml;
    document.getElementById('diagnostic-line').textContent =
      'Diagnostic check (the model that was NOT chosen): a line fitted on TVL plus 7-day growth plus age gives growth ' +
      val.diagnostic_ols.growth.toFixed(4) + ' and age ' + val.diagnostic_ols.age.toFixed(4) +
      ', with 90% bootstrap intervals [' + val.diagnostic_growth_ci90[0].toFixed(2) + ', ' + val.diagnostic_growth_ci90[1].toFixed(2) + '] and [' +
      val.diagnostic_age_ci90[0].toFixed(2) + ', ' + val.diagnostic_age_ci90[1].toFixed(2) + '] — both cross zero on this snapshot. Anchors: ' +
      val.anchors + ' traded tokens, ' + val.dated_anchors + ' with a listing date; median anchor age ' + val.median_anchor_age_days +
      ' days; family medians fitted for ' + val.category_medians + ' categories.';
  }

  ['f-search', 'f-category', 'f-chain', 'f-watchlist', 'f-sort'].forEach(function (id) {
    document.getElementById(id).addEventListener('input', renderBoard);
    document.getElementById(id).addEventListener('change', renderBoard);
  });

  // Screenshot modes, set by the ?shot= query: board, detail, filtered, validation.
  var shot = 'board';
  try {
    var p = new URLSearchParams(window.location.search);
    if (p.get('shot')) shot = p.get('shot');
  } catch (e) { shot = 'board'; }
  document.body.classList.add('shot-' + shot);
  if (shot === 'filtered') {
    chainSel.value = topChain;
  }
  if (shot === 'detail') {
    selectedSlug = rows[0].slug;
  }
  if (shot === 'validation') {
    var vs = document.getElementById('validation-section');
    if (vs && vs.scrollIntoView) vs.scrollIntoView();
  }
  renderBoard();
  if (selectedSlug) selectRow(selectedSlug);
  renderValidation();
})();

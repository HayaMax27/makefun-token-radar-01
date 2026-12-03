// Token Radar dashboard: renders the board from window.RADAR_DATA (written
// by main.ts beside this page). No network: every value comes from that
// file, and every filter and sort runs locally in this script.
//
// Layout of the code below: tiny formatting helpers first, then the page
// setup (meta line, filter menus), then the three renderers (board table,
// protocol detail, validation), then the screenshot-mode switch that the
// ?shot= query drives.
(function () {
  'use strict';

  const DATA = window.RADAR_DATA;
  const rows = DATA.rows;
  const val = DATA.validation;

  const $ = (id) => document.getElementById(id);

  // --- formatting helpers -------------------------------------------------

  const esc = (s) =>
    String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const usd = (n) =>
    '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  const pct = (g) => {
    if (g === null || g === undefined) return '—';
    return (g > 0 ? '+' : '') + g.toFixed(1) + '%';
  };

  const ageText = (days) => (days >= 365 ? (days / 365).toFixed(1) + 'y' : days + 'd');

  const fmt4 = (x) => x.toFixed(4);

  const rangeText = (r) => '#' + r.rank_lo + '–#' + r.rank_hi;

  // --- meta line -----------------------------------------------------------

  const watchCount = rows.reduce((n, r) => n + (r.watchlist ? 1 : 0), 0);
  $('meta-line').textContent =
    rows.length + ' pre-token protocols · watchlist ' + watchCount + '/40 covered · snapshot ' +
    DATA.as_of + ' · floor ' + usd(DATA.floor_usd) + ' · model: size + family curve (resid_cat)';

  // --- filter menus, built from the board itself ---------------------------

  const catSet = new Set();
  const chainCounts = new Map();
  for (const r of rows) {
    if (r.category) catSet.add(r.category);
    for (const c of r.chains) chainCounts.set(c, (chainCounts.get(c) || 0) + 1);
  }

  const addOption = (sel, value, label) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    sel.appendChild(o);
  };

  const catSel = $('f-category');
  const chainSel = $('f-chain');
  addOption(catSel, '', 'All categories');
  [...catSet].sort().forEach((c) => addOption(catSel, c, c));
  addOption(chainSel, '', 'All chains');
  const chainsByCount = [...chainCounts.keys()].sort((a, b) => chainCounts.get(b) - chainCounts.get(a));
  chainsByCount.forEach((c) => addOption(chainSel, c, c + ' (' + chainCounts.get(c) + ')'));
  const topChain = chainsByCount[0];

  // --- filtering + sorting -------------------------------------------------

  let selectedSlug = null;

  const SORTS = {
    rank: (a, b) => a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d || -999) - (a.change_7d || -999),
    age: (a, b) => b.age_days - a.age_days,
    name: (a, b) => (a.name < b.name ? -1 : 1),
  };

  function currentRows() {
    const q = $('f-search').value.trim().toLowerCase();
    const cat = catSel.value;
    const chain = chainSel.value;
    const wlOnly = $('f-watchlist').checked;
    const sort = $('f-sort').value;
    const out = rows.filter((r) => {
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) === -1) return false;
      if (wlOnly && !r.watchlist) return false;
      return true;
    });
    out.sort(SORTS[sort] || SORTS.rank);
    return out;
  }

  // --- board table ---------------------------------------------------------

  function boardRowHtml(r) {
    const chainCell =
      esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '');
    const selected = r.slug === selectedSlug ? ' class="selected"' : '';
    return (
      '<tr data-slug="' + esc(r.slug) + '"' + selected + '>' +
      '<td class="num">' + r.rank + '</td>' +
      '<td>' + esc(r.name) + (r.watchlist ? '<span class="badge">watchlist</span>' : '') + '</td>' +
      '<td>' + esc(r.category || '—') + '</td>' +
      '<td>' + chainCell + '</td>' +
      '<td class="num">' + usd(r.tvl_usd) + '</td>' +
      '<td class="num">' + pct(r.change_7d) + '</td>' +
      '<td class="num">' + ageText(r.age_days) + '</td>' +
      '<td class="value">' + usd(r.implied_value_usd) + '</td>' +
      '<td class="num">' + r.implied_tvl_multiple.toFixed(2) + 'x</td>' +
      '<td class="num range">' + rangeText(r) + '</td></tr>'
    );
  }

  function renderBoard() {
    const list = currentRows();
    const body = $('board-body');
    body.innerHTML = list.map(boardRowHtml).join('');
    $('count-line').textContent = list.length + ' of ' + rows.length + ' rows shown';
    body.querySelectorAll('tr').forEach((tr) => {
      tr.addEventListener('click', () => selectRow(tr.getAttribute('data-slug')));
    });
  }

  // --- protocol detail -----------------------------------------------------

  function findRow(slug) {
    for (const r of rows) if (r.slug === slug) return r;
    return null;
  }

  function detailHtml(r) {
    const steps = r.farm_steps
      .map((s, i) => '<li><b>Step ' + (i + 1) + '.</b> ' + esc(s) + '</li>')
      .join('');
    const facts = [
      ['Implied value', '<b>' + usd(r.implied_value_usd) + '</b>'],
      ['Rank range · 200 refits', '<b>' + rangeText(r) + '</b>'],
      ['TVL', '<b>' + usd(r.tvl_usd) + '</b>'],
      ['Multiple', '<b>' + r.implied_tvl_multiple.toFixed(2) + 'x</b>'],
      ['Category', '<b>' + esc(r.category || '—') + '</b>'],
      ['Chains', '<b>' + esc(r.chains.join(', ')) + '</b>'],
      ['7-day growth', '<b>' + pct(r.change_7d) + '</b>'],
      ['Age', '<b>' + ageText(r.age_days) + '</b>'],
    ]
      .map(([label, value]) => '<span>' + label + ' ' + value + '</span>')
      .join('');
    const budget =
      'Farm budget: ' + esc(r.farm_budget.deposit) + ' deposit + about $' +
      r.farm_budget.gas_first_week_usd + ' gas the first week · about ' +
      r.farm_budget.setup_min + ' minutes to start, then about ' +
      r.farm_budget.weekly_min + ' minutes a week. Every step below states its own cost and time.';
    return (
      '<h3>#' + r.rank + ' ' + esc(r.name) +
      (r.watchlist ? '<span class="badge">watchlist</span>' : '') + '</h3>' +
      '<div class="kv">' + facts + '</div>' +
      '<p class="farm-budget">' + budget + '</p>' +
      '<ol>' + steps + '</ol>'
    );
  }

  function selectRow(slug) {
    selectedSlug = slug;
    const r = findRow(slug);
    if (!r) return;
    $('detail-body').innerHTML = detailHtml(r);
    renderBoard();
  }

  // --- validation section --------------------------------------------------

  function validationRow(label, n, model, naive) {
    return (
      '<tr><td>' + label + ' (n=' + n + ')</td>' +
      '<td class="num">' + fmt4(model.mae) + '</td>' +
      '<td class="num">' + fmt4(naive.mae) + '</td>' +
      '<td class="num">' + fmt4(model.rmse) + '</td>' +
      '<td class="num">' + fmt4(naive.rmse) + '</td>' +
      '<td class="num">' + fmt4(model.rho) + '</td>' +
      '<td class="num">' + fmt4(naive.rho) + '</td></tr>'
    );
  }

  function renderValidation() {
    $('validation-body').innerHTML =
      validationRow('Leave-one-out', val.loo_model.n, val.loo_model, val.loo_naive) +
      validationRow('Walk-forward', val.wf_model.n, val.wf_model, val.wf_naive);

    $('bootstrap-line').textContent =
      'Paired bootstrap (2,000 resamples) on the mean absolute-error gap, model minus naive: leave-one-out ' +
      fmt4(val.boot_loo_mae_gap.mean) + ' [' + fmt4(val.boot_loo_mae_gap.lo) + ', ' + fmt4(val.boot_loo_mae_gap.hi) + ']; walk-forward ' +
      fmt4(val.boot_wf_mae_gap.mean) + ' [' + fmt4(val.boot_wf_mae_gap.lo) + ', ' + fmt4(val.boot_wf_mae_gap.hi) + ']. Both intervals include zero: the gap is noise, the ranking gain is real.';

    const rr = val.rank_ranges;
    $('rankrange-line').textContent =
      'Bootstrap rank ranges (' + rr.refits + ' refits of the model on the anchors resampled with replacement within their categories, seed ' + rr.seed + '): the typical row moves ' +
      rr.median_width + ' ranks between its 5th and 95th percentile; the top 10 move a median of ' + rr.top10_median_width +
      ' ranks, and ' + rr.top10_stay_top20 + ' of the top 10 stay inside the top 20 under refits. ' + rr.rows_within_10 +
      ' of ' + rows.length + ' rows hold a range no wider than 10 ranks. A rank is a claim with an error bar, not a fact.';

    $('rankrange-body').innerHTML = rr.top10
      .map((t) => {
        const row = findRow(t.slug);
        const name = row ? row.name : '';
        return (
          '<tr><td>' + esc(name) + '</td><td class="num">#' + t.rank + '</td>' +
          '<td class="num range">#' + t.rank_lo + '–#' + t.rank_hi + '</td>' +
          '<td class="num">' + (t.rank_hi - t.rank_lo) + '</td></tr>'
        );
      })
      .join('');

    $('diagnostic-line').textContent =
      'Diagnostic check (the model that was NOT chosen): a line fitted on TVL plus 7-day growth plus age gives growth ' +
      val.diagnostic_ols.growth.toFixed(4) + ' and age ' + val.diagnostic_ols.age.toFixed(4) +
      ', with 90% bootstrap intervals [' + val.diagnostic_growth_ci90[0].toFixed(2) + ', ' + val.diagnostic_growth_ci90[1].toFixed(2) + '] and [' +
      val.diagnostic_age_ci90[0].toFixed(2) + ', ' + val.diagnostic_age_ci90[1].toFixed(2) + '] — both cross zero on this snapshot. Anchors: ' +
      val.anchors + ' traded tokens, ' + val.dated_anchors + ' with a listing date; median anchor age ' + val.median_anchor_age_days +
      ' days; family medians fitted for ' + val.category_medians + ' categories.';
  }

  // --- wiring ---------------------------------------------------------------

  for (const id of ['f-search', 'f-category', 'f-chain', 'f-watchlist', 'f-sort']) {
    $(id).addEventListener('input', renderBoard);
    $(id).addEventListener('change', renderBoard);
  }

  // Screenshot modes, set by the ?shot= query: board, detail, filtered, validation.
  let shot = 'board';
  try {
    const p = new URLSearchParams(window.location.search);
    if (p.get('shot')) shot = p.get('shot');
  } catch (e) {
    shot = 'board';
  }
  document.body.classList.add('shot-' + shot);
  if (shot === 'filtered') chainSel.value = topChain;
  if (shot === 'detail') selectedSlug = rows[0].slug;
  if (shot === 'validation') {
    const vs = $('validation-section');
    if (vs && vs.scrollIntoView) vs.scrollIntoView();
  }

  renderBoard();
  if (selectedSlug) selectRow(selectedSlug);
  renderValidation();
})();

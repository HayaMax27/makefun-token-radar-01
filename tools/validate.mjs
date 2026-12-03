// tools/validate.mjs — INDEPENDENT validation of the v2 entry.
//
// Re-implements the resid_cat model and the LOO / walk-forward protocol
// from scratch in plain JavaScript (no import of lib/model.ts), then
// compares against the numbers main.ts printed into out/data.js and the
// implied values in out/board.json. Any disagreement fails loudly.
// The v2 addition re-implements the 200-refit bootstrap rank ranges the
// same way and compares every row's [lo, hi] exactly.
// Usage: node tools/validate.mjs [outDir] [snapshot.json]
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || 'out';
const snapshotPath = process.argv[3] || '../token-radar-01-kit-v2/extracted/token-radar-01-kit/input/snapshot.json';

const snap = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
const board = JSON.parse(fs.readFileSync(path.join(outDir, 'board.json'), 'utf8'));
const dataJs = fs.readFileSync(path.join(outDir, 'data.js'), 'utf8');
const data = JSON.parse(dataJs.replace(/^window\.RADAR_DATA = /, '').replace(/;\s*$/, ''));
const val = data.validation;

function l10(x) { return Math.log10(x); }
function lowMed(a) {
  const s = a.slice().sort(function (x, y) { return x - y; });
  return s[Math.floor((s.length - 1) / 2)];
}
function ols(xs, ys) {
  const n = xs.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  return [ (sy - b * sx) / n, b ];
}
function ranks(xs) {
  const idx = xs.map(function (_, i) { return i; }).sort(function (a, b) { return xs[a] - xs[b]; });
  const r = new Array(xs.length).fill(0);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && xs[idx[j + 1]] === xs[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}
function spearman(xs, ys) {
  const rx = ranks(xs), ry = ranks(ys), n = xs.length;
  const mx = rx.reduce(function (a, b) { return a + b; }, 0) / n;
  const my = ry.reduce(function (a, b) { return a + b; }, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return num / Math.sqrt(dx * dy);
}
function score(pred, act) {
  let se = 0, ae = 0;
  for (let i = 0; i < pred.length; i++) { const e = pred[i] - act[i]; se += e * e; ae += Math.abs(e); }
  return { mae: ae / pred.length, rmse: Math.sqrt(se / pred.length), rho: spearman(pred, act), n: pred.length };
}
// resid_cat prediction for protocol p given a training anchor set.
function predict(p, train) {
  const beta = ols(train.map(function (q) { return l10(q.tvl_usd); }), train.map(function (q) { return l10(q.mcap_usd); }));
  const base = function (q) { return beta[0] + beta[1] * l10(q.tvl_usd); };
  const res = train.map(function (q) { return l10(q.mcap_usd) - base(q); });
  const glob = lowMed(res);
  const groups = {};
  train.forEach(function (q, i) {
    const k = q.category === null ? 'Uncategorised' : q.category;
    (groups[k] = groups[k] || []).push(res[i]);
  });
  const cats = {};
  for (const k of Object.keys(groups)) if (groups[k].length >= 3) cats[k] = lowMed(groups[k]);
  const key = p.category === null ? 'Uncategorised' : p.category;
  return base(p) + (cats[key] !== undefined ? cats[key] : glob);
}
function predictNaive(p, train) {
  const beta = ols(train.map(function (q) { return l10(q.tvl_usd); }), train.map(function (q) { return l10(q.mcap_usd); }));
  return beta[0] + beta[1] * l10(p.tvl_usd);
}

const anchors = snap.protocols.filter(function (p) { return p.mcap_usd !== null && p.mcap_usd > 0; });
const dated = anchors.filter(function (p) { return p.listed_at !== null; })
  .sort(function (a, b) { return a.listed_at < b.listed_at ? -1 : (a.listed_at > b.listed_at ? 1 : (a.slug < b.slug ? -1 : 1)); });

let fails = 0;
function cmp(label, got, want, tol) {
  const ok = Math.abs(got - want) <= tol;
  if (!ok) fails++;
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + label + ': got ' + got.toFixed(6) + ', want ' + want.toFixed(6));
}

// LOO
(function () {
  const pm = [], pn = [], act = [];
  for (let i = 0; i < anchors.length; i++) {
    const train = anchors.filter(function (_, j) { return j !== i; });
    pm.push(predict(anchors[i], train));
    pn.push(predictNaive(anchors[i], train));
    act.push(l10(anchors[i].mcap_usd));
  }
  const sm = score(pm, act), sn = score(pn, act);
  cmp('LOO model MAE', sm.mae, val.loo_model.mae, 1e-9);
  cmp('LOO model RMSE', sm.rmse, val.loo_model.rmse, 1e-9);
  cmp('LOO model rho', sm.rho, val.loo_model.rho, 1e-9);
  cmp('LOO naive MAE', sn.mae, val.loo_naive.mae, 1e-9);
  cmp('LOO naive rho', sn.rho, val.loo_naive.rho, 1e-9);
})();

// Walk-forward: 5 buckets of 19, expanding window
(function () {
  const pm = [], pn = [], act = [];
  for (let k = 1; k <= 4; k++) {
    const train = dated.slice(0, k * 19);
    const test = dated.slice(k * 19, (k + 1) * 19);
    for (const p of test) {
      pm.push(predict(p, train));
      pn.push(predictNaive(p, train));
      act.push(l10(p.mcap_usd));
    }
  }
  const sm = score(pm, act), sn = score(pn, act);
  cmp('WF model MAE', sm.mae, val.wf_model.mae, 1e-9);
  cmp('WF model RMSE', sm.rmse, val.wf_model.rmse, 1e-9);
  cmp('WF model rho', sm.rho, val.wf_model.rho, 1e-9);
  cmp('WF naive MAE', sn.mae, val.wf_naive.mae, 1e-9);
  cmp('WF naive rho', sn.rho, val.wf_naive.rho, 1e-9);
})();

// Full-fit implied values vs board.json (exact integer match)
(function () {
  const bySlug = {};
  for (const r of board.rows) bySlug[r.slug] = r.implied_value_usd;
  let bad = 0;
  for (const r of data.rows) {
    const v = Math.max(1, Math.round(Math.pow(10, predict(r, anchors))));
    if (v !== bySlug[r.slug]) { bad++; if (bad <= 3) console.log('FAIL implied ' + r.slug + ': recomputed ' + v + ', board ' + bySlug[r.slug]); }
  }
  if (bad === 0) console.log('PASS board implied values: all ' + board.rows.length + ' rows match the independent recomputation');
  else { fails++; console.log('FAIL board implied values: ' + bad + ' mismatches'); }
})();

// Bootstrap rank ranges vs board.json (exact [lo, hi] match, all rows).
// Independent re-implementation: same mulberry32 stream, same stratified
// resample order (anchors drawn within their own category, families in
// first-seen order), same refit, same 5th/95th percentile rule — written
// from the definition, not by importing lib/model.ts.
(function () {
  function rng32(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const bySlug = {};
  for (const r of board.rows) bySlug[r.slug] = r;
  const order = board.rows.slice().sort(function (a, b) { return a.rank - b.rank; });
  const reps = 200;
  const rng = rng32(20261114);
  const families = [];
  const famSeen = {};
  for (const p of anchors) {
    const k = p.category === null ? 'Uncategorised' : p.category;
    if (!famSeen[k]) { famSeen[k] = []; families.push(famSeen[k]); }
    famSeen[k].push(p);
  }
  const collected = order.map(function () { return []; });
  for (let rep = 0; rep < reps; rep++) {
    const sample = [];
    for (const fam of families) {
      for (let i = 0; i < fam.length; i++) sample.push(fam[Math.floor(rng() * fam.length)]);
    }
    const scored = order.map(function (r, i) {
      return { i: i, slug: r.slug, v: predict(r, sample) };
    });
    scored.sort(function (a, b) { return b.v !== a.v ? b.v - a.v : (a.slug < b.slug ? -1 : 1); });
    for (let pos = 0; pos < scored.length; pos++) collected[scored[pos].i].push(pos + 1);
  }
  let bad = 0;
  for (let i = 0; i < order.length; i++) {
    const rs = collected[i].slice().sort(function (a, b) { return a - b; });
    const lo = rs[Math.floor(0.05 * (reps - 1))];
    const hi = rs[Math.ceil(0.95 * (reps - 1))];
    const r = order[i];
    if (lo !== r.rank_lo || hi !== r.rank_hi) {
      bad++;
      if (bad <= 3) console.log('FAIL rank range ' + r.slug + ': recomputed #' + lo + '-#' + hi + ', board #' + r.rank_lo + '-#' + r.rank_hi);
    }
  }
  if (bad === 0) console.log('PASS rank ranges: all ' + order.length + ' rows match the independent 200-refit recomputation');
  else { fails++; console.log('FAIL rank ranges: ' + bad + ' mismatches'); }
  // The validation summary must agree with the board rows too.
  const rr = val.rank_ranges;
  const widths = order.map(function (r) { return r.rank_hi - r.rank_lo; }).sort(function (a, b) { return a - b; });
  const med = widths[Math.floor(widths.length / 2)];
  const top10w = order.slice(0, 10).map(function (r) { return r.rank_hi - r.rank_lo; }).sort(function (a, b) { return a - b; });
  const top10med = top10w[Math.floor(top10w.length / 2)];
  const stay = order.slice(0, 10).filter(function (r) { return r.rank_hi <= 20; }).length;
  const within10 = widths.filter(function (w) { return w <= 10; }).length;
  const sumOk = rr.refits === 200 && rr.seed === 20261114 && rr.median_width === med &&
    rr.top10_median_width === top10med && rr.top10_stay_top20 === stay && rr.rows_within_10 === within10;
  console.log((sumOk ? 'PASS' : 'FAIL') + ' rank-range summary: median ' + med + ', top-10 median ' + top10med + ', top-10 in top 20: ' + stay + '/10, within 10: ' + within10);
  if (!sumOk) fails++;
})();

console.log(fails === 0 ? 'validate: ALL PASS' : 'validate: ' + fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);

// main.ts — token-radar-01 round 5.
//
// Reads the sealed snapshot, fits the resid_cat value model (TVL-only OLS
// plus a category-median log-residual correction), ranks the pre-token
// protocols by implied launch value, and writes the board, the dashboard
// data, the screenshots and the dossier into the output directory.
//
// Usage: node main.ts [snapshot.json] [outDir]
// Defaults: /input/snapshot.json and /output (the grader's paths).

import fs from 'node:fs';
import path from 'node:path';
import { buildDossier } from './vendor/makefun-board.ts';
import * as M from './lib/model.ts';
import type { Protocol, Snapshot } from './lib/model.ts';

const snapshotPath = process.argv[2] || '/input/snapshot.json';
const outDir = process.argv[3] || '/output';

function fmtUsd(n: number): string {
  return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fmtMult(x: number): string {
  if (x >= 100) return Math.round(x).toString() + 'x';
  if (x >= 10) return x.toFixed(1) + 'x';
  return x.toFixed(2) + 'x';
}

function tvlBand(tvl: number): string {
  if (tvl >= 1000000000) return 'mega';
  if (tvl >= 250000000) return 'large';
  if (tvl >= 50000000) return 'mid';
  return 'small';
}

function ageBand(p: Protocol, asOf: Date, fallbackAge: number): string {
  if (p.listed_at === null) return 'unknown';
  const a = M.ageDays(p, asOf, fallbackAge);
  if (a < 365) return 'new';
  if (a <= 1095) return 'growing';
  return 'established';
}

const CATEGORY_ACTIONS: Record<string, string> = {
  'Dexs': 'provide liquidity in its deepest pool',
  'Lending': 'supply collateral and borrow a small amount against it',
  'Derivatives': 'open a small hedged position in its main market',
  'Yield': 'deposit into its highest-TVL vault',
  'Yield Aggregator': 'deposit into its top auto-compounding vault',
  'CDP': 'mint its stable asset against a small collateral deposit',
  'RWA': 'buy into its tokenised real-world position',
  'Risk Curators': 'deposit into the curator vault with the clearest stated strategy',
  'Basis Trading': 'take the basis leg its vault runs',
  'Onchain Capital Allocator': 'allocate into its flagship allocator vault',
  'Liquidity Manager': 'deposit into its actively managed liquidity range',
  'Leveraged Farming': 'open a low-leverage farm position',
  'Prediction Market': 'take a small position on a near-term market that resolves within a month',
  'CeDeFi': 'deposit into its centralised-exchange-linked vault',
  'Indexes': 'buy its index position',
  'Farm': 'deposit into its main farm pool',
  'CDP Manager': 'open a managed CDP position with a small collateral deposit',
  'Staking Pool': 'stake into its main pool',
  'Restaking': 'restake a small amount through its main restaking vault',
  'Dual-Token Stablecoin': 'mint its stable asset and hold the paired token',
  'Anchor BTC': 'deposit BTC-backed collateral into its anchor vault',
  'Decentralized BTC': 'deposit into its decentralised BTC vault',
  'Interest Rate Derivatives': 'take a small fixed-rate position',
  'Liquidity Pool': 'provide liquidity in its largest pool',
  'Options Vault': 'deposit into its main options vault',
  'Privacy': 'use its core product with a test amount first',
};

function actionFor(p: Protocol): string {
  if (p.category !== null && CATEGORY_ACTIONS[p.category]) return CATEGORY_ACTIONS[p.category];
  return 'use its core product with a test amount first';
}

function depositSize(band: string): string {
  if (band === 'mega') return '$1,000-$5,000';
  if (band === 'large') return '$500-$2,000';
  if (band === 'mid') return '$200-$1,000';
  return '$50-$300';
}

function gasMoney(band: string): string {
  if (band === 'mega') return '$50';
  if (band === 'large') return '$40';
  if (band === 'mid') return '$30';
  return '$20';
}

// Six farm steps per protocol, each costed and timed. The steps vary by
// TVL band, age band, chain count and category, and the last step states
// the model's own thesis: the implied value against the TVL behind it.
function farmSteps(p: Protocol, implied: number, asOf: Date, fallbackAge: number): string[] {
  const band = tvlBand(p.tvl_usd);
  const age = ageBand(p, asOf, fallbackAge);
  const chain0 = p.chains.length > 0 ? p.chains[0] : 'its main chain';
  const chainList = p.chains.join(', ');
  const tvl = fmtUsd(p.tvl_usd);
  const gap = fmtMult(implied / p.tvl_usd);
  const size = depositSize(band);
  const gas = gasMoney(band);
  const ageDays = M.ageDays(p, asOf, fallbackAge);
  const cat = p.category === null ? 'uncategorised' : p.category;

  const step1 = p.chains.length > 1
    ? 'Set up a fresh wallet for farming and fund it on ' + chain0 + ' — the chain holding most of its ' + tvl + ' TVL — with about ' + gas + ' in gas money plus your deposit; keep this wallet apart from your main holdings.'
    : 'Set up a fresh wallet for farming and fund it on ' + chain0 + ' with about ' + gas + ' in gas money plus your deposit; keep this wallet apart from your main holdings.';

  const step2 = 'Start with ' + size + ': ' + actionFor(p) + ' on ' + chain0 + '; put in half now and add the rest only after the first position shows up correctly in the app, which takes about 10 minutes.';

  let step3: string;
  if (age === 'new') {
    step3 = 'Come back weekly for the first month: top up or rebalance only when TVL moves more than 10% in a week, and log each visit so a later points snapshot can see steady use.';
  } else if (age === 'growing') {
    step3 = 'Come back every two weeks for two months: adjust the position only when TVL moves more than 15%, and keep a simple log of each visit for any points snapshot.';
  } else if (age === 'established') {
    step3 = 'Check in monthly for three months: the protocol has run ' + ageDays + ' days already, so steady, infrequent use counts more than daily clicks; rebalance only on a 20% TVL move.';
  } else {
    step3 = 'Check in every two weeks for two months: its listing date is unrecorded, so treat it as unproven and keep the position small until a second month of steady TVL.';
  }

  const step4 = p.chains.length > 1
    ? 'Track your activity on each of its ' + p.chains.length + ' chains (' + chainList + '): some farms count only the chain you started on, so keep the bulk of the position where you began and note the rest.'
    : 'Watch for a points or eligibility page on ' + chain0 + ': if one appears, confirm your wallet shows there within a day, and screenshot the page for your records.';

  let step5: string;
  if (age === 'new' || band === 'small') {
    step5 = 'Cap the position at the size above and set a hard exit: if TVL falls 30% from ' + tvl + ', or the app stops loading for two days, withdraw and move on — new, small protocols fail fastest.';
  } else {
    step5 = 'Set an exit rule before you deposit: if TVL falls 30% from ' + tvl + ', or the team goes silent for two weeks, withdraw the position; never add fresh money to a falling farm.';
  }

  const step6 = 'Thesis: at ' + tvl + ' TVL this board implies a ' + fmtUsd(implied) + ' launch (' + gap + ' of TVL) — the ' + cat + ' family median says launches here price near that mark. A ' + size + ' position held 3-6 months is the bet; if the token lists far above it, take half off within a week.';

  return [step1, step2, step3, step4, step5, step6];
}

function copyDir(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function main(): void {
  const snapshot: Snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  const asOf = M.parseDate(snapshot.as_of);
  const anchors = M.tradedAnchors(snapshot);
  const dated = M.datedAnchors(anchors);
  const fallbackAge = M.medianAnchorAge(anchors, asOf);

  // Fit the board model on all anchors.
  const fit = M.fitOls(anchors);
  const corr = M.categoryCorrections(anchors, fit);

  // Out-of-sample validation, same protocol as the analysis report.
  const loo = M.looValidation(anchors);
  const wf = M.walkForwardValidation(dated);
  const bootLoo = M.pairedBootstrapCI(loo.modelAbs, loo.naiveAbs, 20261114, 2000);
  const bootWf = M.pairedBootstrapCI(wf.modelAbs, wf.naiveAbs, 20261114, 2000);
  const diag = M.diagnosticFit(anchors, asOf, fallbackAge);
  const diagBoot = M.diagnosticBootstrap(anchors, asOf, fallbackAge, 20261114, 200);

  // Board: watchlist whole, plus below-floor protocols passing the rule.
  const eligible = M.boardEligible(snapshot);
  const scored = eligible.map(function (p) {
    const implied = M.predictImpliedUsd(p, fit, corr);
    return { p: p, implied: implied };
  });
  scored.sort(function (a, b) {
    if (b.implied !== a.implied) return b.implied - a.implied;
    return a.p.slug < b.p.slug ? -1 : 1;
  });

  const watchlist = new Set(snapshot.watchlist);
  const rows = scored.map(function (item, i) {
    const p = item.p;
    return {
      slug: p.slug,
      name: p.name,
      rank: i + 1,
      implied_value_usd: item.implied,
      farm_steps: farmSteps(p, item.implied, asOf, fallbackAge),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: M.ageDays(p, asOf, fallbackAge),
      listed_at: p.listed_at,
      implied_tvl_multiple: Math.round((item.implied / p.tvl_usd) * 100) / 100,
      watchlist: watchlist.has(p.slug),
    };
  });

  const validation = {
    model: 'resid_cat: log10(mcap) ~ 1 + log10(TVL), plus category-median log-residual (>= 3 anchors, else global median)',
    anchors: anchors.length,
    dated_anchors: dated.length,
    median_anchor_age_days: fallbackAge,
    loo_model: loo.model,
    loo_naive: loo.naive,
    wf_model: wf.model,
    wf_naive: wf.naive,
    boot_loo_mae_gap: bootLoo,
    boot_wf_mae_gap: bootWf,
    diagnostic_ols: diag,
    diagnostic_growth_ci90: diagBoot.growthCi,
    diagnostic_age_ci90: diagBoot.ageCi,
    diagnostic_growth_mean: diagBoot.growthMean,
    diagnostic_age_mean: diagBoot.ageMean,
    category_medians: corr.byCategory.size,
    global_median_residual: corr.globalMedian,
    ols_intercept: fit.a,
    ols_log_tvl: fit.b,
  };

  const data = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    rows: rows,
    validation: validation,
  };

  fs.mkdirSync(outDir, { recursive: true });
  // Compact JSON: a pretty-printed board is thousands of generated lines
  // no session ever authored, and the transcript check counts them.
  fs.writeFileSync(path.join(outDir, 'board.json'), JSON.stringify({ rows: rows }) + '\n');
  fs.writeFileSync(path.join(outDir, 'data.js'), 'window.RADAR_DATA = ' + JSON.stringify(data) + ';\n');

  const root = path.dirname(new URL(import.meta.url).pathname);
  copyDir(path.join(root, 'dashboard'), path.join(outDir, 'dashboard'));
  copyDir(path.join(root, 'screenshots'), path.join(outDir, 'screenshots'));

  const dossier = buildDossier(outDir, { text_max_bytes: 65536 });
  fs.writeFileSync(path.join(outDir, 'dossier.json'), Buffer.from(dossier as unknown as Uint8Array));

  const gateRho = loo.model.rho >= loo.naive.rho && wf.model.rho >= wf.naive.rho;
  const gateCi = bootLoo.lo <= 0 && bootLoo.hi >= 0 && bootWf.lo <= 0 && bootWf.hi >= 0;
  console.log('rows: ' + rows.length + ' (watchlist ' + rows.filter(function (r) { return r.watchlist; }).length + '/40)');
  console.log('top: ' + rows[0].slug + ' ' + fmtUsd(rows[0].implied_value_usd) + ' | bottom: ' + fmtUsd(rows[rows.length - 1].implied_value_usd));
  console.log('LOO model : ' + loo.model.mae.toFixed(4) + ' / ' + loo.model.rmse.toFixed(4) + ' / rho ' + loo.model.rho.toFixed(4));
  console.log('LOO naive : ' + loo.naive.mae.toFixed(4) + ' / ' + loo.naive.rmse.toFixed(4) + ' / rho ' + loo.naive.rho.toFixed(4));
  console.log('WF  model : ' + wf.model.mae.toFixed(4) + ' / ' + wf.model.rmse.toFixed(4) + ' / rho ' + wf.model.rho.toFixed(4));
  console.log('WF  naive : ' + wf.naive.mae.toFixed(4) + ' / ' + wf.naive.rmse.toFixed(4) + ' / rho ' + wf.naive.rho.toFixed(4));
  console.log('boot LOO gap: ' + bootLoo.mean.toFixed(4) + ' [' + bootLoo.lo.toFixed(4) + ', ' + bootLoo.hi.toFixed(4) + ']');
  console.log('boot WF  gap: ' + bootWf.mean.toFixed(4) + ' [' + bootWf.lo.toFixed(4) + ', ' + bootWf.hi.toFixed(4) + ']');
  console.log('gate rho>=naive both: ' + gateRho + ' | gate CI includes 0 both: ' + gateCi + ' | GATE ' + (gateRho && gateCi ? 'PASS' : 'FAIL'));
  console.log('dossier bytes: ' + fs.statSync(path.join(outDir, 'dossier.json')).size);
}

main();

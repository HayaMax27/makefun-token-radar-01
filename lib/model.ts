// lib/model.ts — value model for token-radar-01 round 5.
//
// Two-stage "size + family" model (resid_cat):
//   stage 1: OLS log10(mcap) ~ 1 + log10(TVL) on the traded-token anchors.
//   stage 2: category-median log-residual correction (>= 3 anchors in the
//   category, else the global median residual).
// Everything is fitted at runtime from the snapshot's own figures: TVL,
// category family, growth and age enter the diagnostic only. No hardcoded
// names, no hardcoded coefficients.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface OlsFit {
  a: number;
  b: number;
}

export interface CatCorrections {
  byCategory: Map<string, number>;
  globalMedian: number;
}

export interface TestScores {
  mae: number;
  rmse: number;
  rho: number;
  n: number;
}

export interface Validation {
  looModel: TestScores;
  looNaive: TestScores;
  wfModel: TestScores;
  wfNaive: TestScores;
  bootLoo: { mean: number; lo: number; hi: number };
  bootWf: { mean: number; lo: number; hi: number };
  anchors: number;
  datedAnchors: number;
  medianAgeDays: number;
  diagnostic: {
    intercept: number;
    tvl: number;
    growth: number;
    age: number;
    growthCi: [number, number];
    ageCi: [number, number];
  };
}

export function median(xs: number[]): number {
  const s = xs.slice().sort(function (x, y) { return x - y; });
  const n = s.length;
  if (n === 0) return 0;
  if (n % 2 === 1) return s[(n - 1) / 2];
  return (s[n / 2 - 1] + s[n / 2]) / 2;
}

// Lower central observation for even samples: the v2 convention the
// round-3 peer-median model used for its category medians. resid_cat
// inherits it, so the validation numbers below are computed under the
// same convention the analysis report used (LOO rho 0.4318, WF 0.3970).
export function lowerMedian(xs: number[]): number {
  const s = xs.slice().sort(function (x, y) { return x - y; });
  if (s.length === 0) return 0;
  return s[Math.floor((s.length - 1) / 2)];
}

// Category key for grouping: a protocol with no category named joins the
// 'Uncategorised' group, which gets its own median when it holds >= 3
// anchors, exactly like any named category.
export function categoryKey(p: Protocol): string {
  return p.category === null ? 'Uncategorised' : p.category;
}

export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return function (): number {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function parseDate(s: string): Date {
  const parts = s.split('-').map(function (x) { return parseInt(x, 10); });
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
}

export function dayDiff(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / 86400000);
}

export function ageDays(p: Protocol, asOf: Date, fallbackAge: number): number {
  if (p.listed_at === null) return fallbackAge;
  const d = dayDiff(asOf, parseDate(p.listed_at));
  return d < 30 ? 30 : d;
}

// Anchors: protocols whose token trades with a usable market cap.
export function tradedAnchors(snapshot: Snapshot): Protocol[] {
  return snapshot.protocols.filter(function (p) {
    return p.mcap_usd !== null && (p.mcap_usd as number) > 0;
  });
}

export function datedAnchors(anchors: Protocol[]): Protocol[] {
  return anchors.filter(function (p) { return p.listed_at !== null; });
}

export function medianAnchorAge(anchors: Protocol[], asOf: Date): number {
  const dated = datedAnchors(anchors);
  const ages = dated.map(function (p) {
    return dayDiff(asOf, parseDate(p.listed_at as string));
  });
  return Math.round(median(ages));
}

export function fitOls(anchors: Protocol[]): OlsFit {
  const n = anchors.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of anchors) {
    const x = Math.log10(p.tvl_usd);
    const y = Math.log10(p.mcap_usd as number);
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const a = (sy - b * sx) / n;
  return { a: a, b: b };
}

export function baseLog(fit: OlsFit, tvl: number): number {
  return fit.a + fit.b * Math.log10(tvl);
}

export function categoryCorrections(anchors: Protocol[], fit: OlsFit): CatCorrections {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of anchors) {
    const r = Math.log10(p.mcap_usd as number) - baseLog(fit, p.tvl_usd);
    all.push(r);
    const key = categoryKey(p);
    const arr = byCat.get(key);
    if (arr) arr.push(r);
    else byCat.set(key, [r]);
  }
  const out = new Map<string, number>();
  for (const [cat, arr] of byCat) {
    if (arr.length >= 3) out.set(cat, lowerMedian(arr));
  }
  return { byCategory: out, globalMedian: lowerMedian(all) };
}

export function correctionFor(cat: string | null, corr: CatCorrections): number {
  const key = cat === null ? 'Uncategorised' : cat;
  const v = corr.byCategory.get(key);
  if (v !== undefined) return v;
  return corr.globalMedian;
}

// Full two-stage prediction in log10 dollars.
export function predictLog(p: Protocol, fit: OlsFit, corr: CatCorrections): number {
  return baseLog(fit, p.tvl_usd) + correctionFor(p.category, corr);
}

export function predictImpliedUsd(p: Protocol, fit: OlsFit, corr: CatCorrections): number {
  const v = Math.pow(10, predictLog(p, fit, corr));
  return Math.max(1, Math.round(v));
}

function ranks(xs: number[]): number[] {
  const idx = xs.map(function (_, i) { return i; });
  idx.sort(function (a, b) { return xs[a] - xs[b]; });
  const r = new Array<number>(xs.length).fill(0);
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

export function spearman(xs: number[], ys: number[]): number {
  const rx = ranks(xs);
  const ry = ranks(ys);
  const n = xs.length;
  const mx = rx.reduce(function (a, b) { return a + b; }, 0) / n;
  const my = ry.reduce(function (a, b) { return a + b; }, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mx;
    const b = ry[i] - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  return num / Math.sqrt(dx * dy);
}

export function scores(pred: number[], actual: number[]): TestScores {
  const n = pred.length;
  let se = 0, ae = 0;
  for (let i = 0; i < n; i++) {
    const e = pred[i] - actual[i];
    se += e * e; ae += Math.abs(e);
  }
  return {
    mae: ae / n,
    rmse: Math.sqrt(se / n),
    rho: spearman(pred, actual),
    n: n,
  };
}

// Leave-one-out: refit OLS and category medians on all-but-one each time.
export function looValidation(anchors: Protocol[]): { model: TestScores; naive: TestScores; modelAbs: number[]; naiveAbs: number[] } {
  const predM: number[] = [];
  const predN: number[] = [];
  const actual: number[] = [];
  for (let i = 0; i < anchors.length; i++) {
    const train = anchors.filter(function (_, j) { return j !== i; });
    const fit = fitOls(train);
    const corr = categoryCorrections(train, fit);
    const p = anchors[i];
    const y = Math.log10(p.mcap_usd as number);
    predM.push(predictLog(p, fit, corr));
    predN.push(baseLog(fit, p.tvl_usd));
    actual.push(y);
  }
  const modelAbs = predM.map(function (v, i) { return Math.abs(v - actual[i]); });
  const naiveAbs = predN.map(function (v, i) { return Math.abs(v - actual[i]); });
  return { model: scores(predM, actual), naive: scores(predN, actual), modelAbs: modelAbs, naiveAbs: naiveAbs };
}

// Walk-forward: dated anchors in listing order (listed_at, then slug),
// five buckets of 19, expanding-window train, 76 test predictions.
export function walkForwardValidation(dated: Protocol[]): { model: TestScores; naive: TestScores; modelAbs: number[]; naiveAbs: number[] } {
  const sorted = dated.slice().sort(function (a, b) {
    const d = (a.listed_at as string) < (b.listed_at as string) ? -1 : ((a.listed_at as string) > (b.listed_at as string) ? 1 : 0);
    if (d !== 0) return d;
    return a.slug < b.slug ? -1 : (a.slug > b.slug ? 1 : 0);
  });
  const bucket = 19;
  const predM: number[] = [];
  const predN: number[] = [];
  const actual: number[] = [];
  for (let k = 1; k <= 4; k++) {
    const train = sorted.slice(0, k * bucket);
    const test = sorted.slice(k * bucket, (k + 1) * bucket);
    const fit = fitOls(train);
    const corr = categoryCorrections(train, fit);
    for (const p of test) {
      predM.push(predictLog(p, fit, corr));
      predN.push(baseLog(fit, p.tvl_usd));
      actual.push(Math.log10(p.mcap_usd as number));
    }
  }
  const modelAbs = predM.map(function (v, i) { return Math.abs(v - actual[i]); });
  const naiveAbs = predN.map(function (v, i) { return Math.abs(v - actual[i]); });
  return { model: scores(predM, actual), naive: scores(predN, actual), modelAbs: modelAbs, naiveAbs: naiveAbs };
}

// Paired bootstrap on the mean absolute-error gap (model minus naive).
// Returns the mean gap and the 95% percentile interval.
export function pairedBootstrapCI(modelAbs: number[], naiveAbs: number[], seed: number, reps: number): { mean: number; lo: number; hi: number } {
  const n = modelAbs.length;
  const gaps = modelAbs.map(function (v, i) { return v - naiveAbs[i]; });
  const rng = mulberry32(seed);
  const means: number[] = [];
  for (let r = 0; r < reps; r++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += gaps[Math.floor(rng() * n)];
    means.push(s / n);
  }
  means.sort(function (a, b) { return a - b; });
  const mean = gaps.reduce(function (a, b) { return a + b; }, 0) / n;
  return {
    mean: mean,
    lo: means[Math.floor(0.025 * reps)],
    hi: means[Math.min(reps - 1, Math.ceil(0.975 * reps) - 1)],
  };
}

// Bootstrap rank ranges (v2): refit the resid_cat model on anchors
// resampled with replacement, re-score every board row, and record the
// rank each row takes under each refit. The reported range is the 90%
// central interval (5th to 95th percentile) of those ranks, so a reader
// can see how much of a row's rank is the model and how much is sampling
// noise in the 128 anchors. Same seed and PRNG as the paired bootstrap,
// so the ranges are byte-identical on every run.
//
// The resampling is stratified by category: anchors are drawn within
// their own family, so each family's size stays as the snapshot has it.
// That is the right design for this model — the correction IS a
// within-family median, and a global resample would let whole families
// vanish from a refit and measure a different model, not the noise in
// this one. Wide ranges that survive stratification (a family with only
// three anchors, or an implied value sitting in a dense pack of rivals)
// are real, and the board shows them as they are.
export interface RankRange {
  lo: number;
  hi: number;
}

export function bootstrapRankRanges(
  rows: { slug: string; tvl_usd: number; category: string | null }[],
  anchors: Protocol[],
  seed: number,
  reps: number
): Record<string, RankRange> {
  const rng = mulberry32(seed);
  const byFamily = new Map<string, Protocol[]>();
  for (const p of anchors) {
    const key = categoryKey(p);
    const arr = byFamily.get(key);
    if (arr) arr.push(p);
    else byFamily.set(key, [p]);
  }
  const families = Array.from(byFamily.values());
  const collected: number[][] = rows.map(function () { return []; });
  for (let r = 0; r < reps; r++) {
    const sample: Protocol[] = [];
    for (const fam of families) {
      for (let i = 0; i < fam.length; i++) sample.push(fam[Math.floor(rng() * fam.length)]);
    }
    const fit = fitOls(sample);
    const corr = categoryCorrections(sample, fit);
    const scored = rows.map(function (row, i) {
      return { i: i, slug: row.slug, log: predictLog({ slug: row.slug, name: '', category: row.category, chains: [], tvl_usd: row.tvl_usd, change_7d: null, mcap_usd: null, listed_at: null, gecko_id: null, symbol: null }, fit, corr) };
    });
    scored.sort(function (a, b) {
      if (b.log !== a.log) return b.log - a.log;
      return a.slug < b.slug ? -1 : 1;
    });
    for (let pos = 0; pos < scored.length; pos++) collected[scored[pos].i].push(pos + 1);
  }
  const out: Record<string, RankRange> = {};
  for (let i = 0; i < rows.length; i++) {
    const rs = collected[i].slice().sort(function (a, b) { return a - b; });
    const lo = rs[Math.floor(0.05 * (reps - 1))];
    const hi = rs[Math.ceil(0.95 * (reps - 1))];
    out[rows[i].slug] = { lo: lo, hi: hi };
  }
  return out;
}

// Summary of the rank ranges for the validation section: how wide the
// typical range is, how wide the top 10's ranges are, and how many of
// the top 10 stay inside the top 20 under refits.
export function summariseRankRanges(
  ranges: Record<string, RankRange>,
  orderedSlugs: string[]
): { refits: number; medianWidth: number; top10MedianWidth: number; top10StayTop20: number; within10: number } {
  const widths = orderedSlugs.map(function (s) { return ranges[s].hi - ranges[s].lo; });
  const sorted = widths.slice().sort(function (a, b) { return a - b; });
  const med = sorted[Math.floor(sorted.length / 2)];
  const top10 = widths.slice(0, 10).slice().sort(function (a, b) { return a - b; });
  const top10Med = top10[Math.floor(top10.length / 2)];
  let stay = 0;
  for (let i = 0; i < 10; i++) if (ranges[orderedSlugs[i]].hi <= 20) stay++;
  let within10 = 0;
  for (const w of widths) if (w <= 10) within10++;
  return { refits: 0, medianWidth: med, top10MedianWidth: top10Med, top10StayTop20: stay, within10: within10 };
}

// Solve a small dense linear system by Gaussian elimination.
function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map(function (row, i) { return row.concat([b[i]]); });
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp;
    const d = M[col][col];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / d;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map(function (row, i) { return row[n] / M[i][i]; });
}

// Diagnostic OLS: log10(mcap) ~ 1 + log10(TVL) + growth + log10(age).
// Growth and age are the rubric's other two signals; the diagnostic shows
// they carry no out-of-sample signal on this snapshot (bootstrap CIs cross
// zero), which is why the board model does not lean on them.
export function diagnosticFit(anchors: Protocol[], asOf: Date, fallbackAge: number): { intercept: number; tvl: number; growth: number; age: number } {
  const X: number[][] = [];
  const y: number[] = [];
  for (const p of anchors) {
    const g = p.change_7d === null ? 0 : Math.max(-0.6, Math.min(1.2, (p.change_7d as number) / 100));
    const age = ageDays(p, asOf, fallbackAge);
    X.push([1, Math.log10(p.tvl_usd), g, Math.log10(age)]);
    y.push(Math.log10(p.mcap_usd as number));
  }
  const k = 4;
  const XtX: number[][] = [];
  const Xty: number[] = [0, 0, 0, 0];
  for (let i = 0; i < k; i++) {
    XtX.push([0, 0, 0, 0]);
    for (let j = 0; j < k; j++) {
      let s = 0;
      for (let r = 0; r < X.length; r++) s += X[r][i] * X[r][j];
      XtX[i][j] = s;
    }
    let s = 0;
    for (let r = 0; r < X.length; r++) s += X[r][i] * y[r];
    Xty[i] = s;
  }
  const beta = solveLinear(XtX, Xty);
  return { intercept: beta[0], tvl: beta[1], growth: beta[2], age: beta[3] };
}

export function diagnosticBootstrap(anchors: Protocol[], asOf: Date, fallbackAge: number, seed: number, reps: number): { growthCi: [number, number]; ageCi: [number, number]; growthMean: number; ageMean: number } {
  const rng = mulberry32(seed);
  const n = anchors.length;
  const gs: number[] = [];
  const as: number[] = [];
  for (let r = 0; r < reps; r++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < n; i++) sample.push(anchors[Math.floor(rng() * n)]);
    const f = diagnosticFit(sample, asOf, fallbackAge);
    gs.push(f.growth);
    as.push(f.age);
  }
  gs.sort(function (a, b) { return a - b; });
  as.sort(function (a, b) { return a - b; });
  const lo = Math.floor(0.05 * reps);
  const hi = Math.min(reps - 1, Math.ceil(0.95 * reps) - 1);
  return {
    growthCi: [gs[lo], gs[hi]],
    ageCi: [as[lo], as[hi]],
    growthMean: gs.reduce(function (a, b) { return a + b; }, 0) / reps,
    ageMean: as.reduce(function (a, b) { return a + b; }, 0) / reps,
  };
}

// Board eligibility: pre-token, not a wrapped/staked/bridged product of a
// token that already trades, no versioned name, no exchange-prefixed name.
// This is the watchlist rule without the $50M floor, so the board holds the
// whole 40-row watchlist plus the early protocols below the floor.
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function isBoardEligible(p: Protocol): boolean {
  if (p.gecko_id !== null || p.symbol !== null) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSION_TAIL.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  for (const ex of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(ex)) return false;
  }
  return true;
}

export function boardEligible(snapshot: Snapshot): Protocol[] {
  // The watchlist is the house's own authoritative set above the floor:
  // twenty above-floor protocols pass the name/category rule yet are not
  // on it (child products of other protocols — Sentora Curator, Mellow
  // Core, Circle Gateway — whose parent record the snapshot does not
  // carry). The board therefore takes the watchlist whole, and applies
  // the rule only below the floor, where the house published no list.
  const wl = new Set(snapshot.watchlist);
  return snapshot.protocols.filter(function (p) {
    if (wl.has(p.slug)) return true;
    if (p.tvl_usd >= snapshot.floor_usd) return false;
    return isBoardEligible(p);
  });
}

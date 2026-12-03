// lib/model.ts — the value model behind the Token Radar board.
//
// The board ranks pre-token protocols by the launch value the snapshot
// itself implies for them. The model has two stages, both fitted at
// runtime from the protocols whose token already trades ("anchors"):
//
//   1. A straight line through log10(market cap) against log10(TVL).
//   2. A correction per protocol family: the median log-residual of the
//      family's traded members, used only when the family has at least
//      three anchors; thinner families fall back to the overall median
//      residual.
//
// Growth (7-day TVL change) and age (days since listing) are measured
// in the diagnostic fit only. On this snapshot they carry no signal —
// their bootstrap intervals cross zero — so they never enter the board
// model. Nothing here is keyed to a protocol name: every coefficient
// and every median is computed from the snapshot passed in.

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

export interface RankRange {
  lo: number;
  hi: number;
}

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------

// Ordinary median of a sample: the middle value, or the mean of the two
// middle values when the sample is even.
export const median = (values: number[]): number => {
  const ordered = [...values].sort((x, y) => x - y);
  const n = ordered.length;
  if (n === 0) return 0;
  if (n % 2 === 1) return ordered[(n - 1) / 2];
  return (ordered[n / 2 - 1] + ordered[n / 2]) / 2;
};

// The median convention this board uses for its family corrections: for
// an even sample, take the lower of the two central observations instead
// of averaging them. The round-3 peer-median model used this convention,
// and resid_cat inherits it, so the validation figures below are computed
// under the same convention the analysis report used (LOO rho 0.4318,
// walk-forward 0.3970). Changing it here would silently move every
// implied value, so the index arithmetic below is load-bearing.
export const lowerMedian = (values: number[]): number => {
  const ordered = [...values].sort((x, y) => x - y);
  if (ordered.length === 0) return 0;
  return ordered[Math.floor((ordered.length - 1) / 2)];
};

// A protocol with no category named belongs to the 'Uncategorised'
// family, which gets its own median like any named family once it holds
// at least three anchors.
export const categoryKey = (p: Protocol): string =>
  p.category === null ? 'Uncategorised' : p.category;

// Deterministic PRNG (mulberry32) so every bootstrap in this file is
// byte-identical on every run for a given seed.
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const parseDate = (s: string): Date => {
  const [y, m, d] = s.split('-').map((x) => parseInt(x, 10));
  return new Date(Date.UTC(y, m - 1, d));
};

export const dayDiff = (a: Date, b: Date): number =>
  Math.round((a.getTime() - b.getTime()) / 86400000);

// Age in days at the snapshot date, floored at 30 days: a protocol
// listed yesterday has not had a day to prove anything, and a 30-day
// floor keeps the diagnostic's log(age) term finite and sane.
export function ageDays(p: Protocol, asOf: Date, fallbackAge: number): number {
  if (p.listed_at === null) return fallbackAge;
  const d = dayDiff(asOf, parseDate(p.listed_at));
  return d < 30 ? 30 : d;
}

// ---------------------------------------------------------------------------
// Anchors
// ---------------------------------------------------------------------------

// An anchor is a protocol whose token trades with a usable market cap.
export const tradedAnchors = (snapshot: Snapshot): Protocol[] =>
  snapshot.protocols.filter((p) => p.mcap_usd !== null && (p.mcap_usd as number) > 0);

export const datedAnchors = (anchors: Protocol[]): Protocol[] =>
  anchors.filter((p) => p.listed_at !== null);

export function medianAnchorAge(anchors: Protocol[], asOf: Date): number {
  const ages = datedAnchors(anchors).map((p) =>
    dayDiff(asOf, parseDate(p.listed_at as string)));
  return Math.round(median(ages));
}

// ---------------------------------------------------------------------------
// Stage 1: the size line
// ---------------------------------------------------------------------------

// Ordinary least squares for log10(mcap) = a + b * log10(TVL).
// Written out as running sums rather than via a matrix helper: there are
// only two coefficients, and the closed form keeps the arithmetic in one
// obvious place.
export function fitOls(anchors: Protocol[]): OlsFit {
  const n = anchors.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const p = anchors[i];
    const x = Math.log10(p.tvl_usd);
    const y = Math.log10(p.mcap_usd as number);
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const a = (sy - b * sx) / n;
  return { a, b };
}

// The line's prediction, in log10 dollars, before any family correction.
export const baseLog = (fit: OlsFit, tvl: number): number =>
  fit.a + fit.b * Math.log10(tvl);

// ---------------------------------------------------------------------------
// Stage 2: the family correction
// ---------------------------------------------------------------------------

export function categoryCorrections(anchors: Protocol[], fit: OlsFit): CatCorrections {
  const residualsByFamily = new Map<string, number[]>();
  const allResiduals: number[] = [];
  for (let i = 0; i < anchors.length; i++) {
    const p = anchors[i];
    const r = Math.log10(p.mcap_usd as number) - baseLog(fit, p.tvl_usd);
    allResiduals.push(r);
    const key = categoryKey(p);
    const bucket = residualsByFamily.get(key);
    if (bucket) bucket.push(r);
    else residualsByFamily.set(key, [r]);
  }
  // Only families with three or more traded members earn their own
  // median; anything thinner is noise dressed as a correction.
  const byCategory = new Map<string, number>();
  for (const [family, residuals] of residualsByFamily) {
    if (residuals.length >= 3) byCategory.set(family, lowerMedian(residuals));
  }
  return { byCategory, globalMedian: lowerMedian(allResiduals) };
}

export function correctionFor(cat: string | null, corr: CatCorrections): number {
  const key = cat === null ? 'Uncategorised' : cat;
  const own = corr.byCategory.get(key);
  if (own !== undefined) return own;
  return corr.globalMedian;
}

// The full two-stage prediction, in log10 dollars.
export const predictLog = (p: Protocol, fit: OlsFit, corr: CatCorrections): number =>
  baseLog(fit, p.tvl_usd) + correctionFor(p.category, corr);

// The board's headline number: the implied launch value in whole
// dollars, never below $1.
export function predictImpliedUsd(p: Protocol, fit: OlsFit, corr: CatCorrections): number {
  const v = Math.pow(10, predictLog(p, fit, corr));
  return Math.max(1, Math.round(v));
}

// ---------------------------------------------------------------------------
// Rank correlation and error scores
// ---------------------------------------------------------------------------

// Competition ranks with tied values sharing the average of the ranks
// they span — the standard Spearman treatment, so equal values neither
// help nor hurt the correlation.
function ranks(values: number[]): number[] {
  const order = values.map((_, i) => i);
  order.sort((a, b) => values[a] - values[b]);
  const out = new Array<number>(values.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && values[order[j + 1]] === values[order[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k]] = avg;
    i = j + 1;
  }
  return out;
}

export function spearman(xs: number[], ys: number[]): number {
  const rx = ranks(xs);
  const ry = ranks(ys);
  const n = xs.length;
  const mx = rx.reduce((a, b) => a + b, 0) / n;
  const my = ry.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mx;
    const b = ry[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return num / Math.sqrt(dx * dy);
}

export function scores(pred: number[], actual: number[]): TestScores {
  const n = pred.length;
  let se = 0;
  let ae = 0;
  for (let i = 0; i < n; i++) {
    const e = pred[i] - actual[i];
    se += e * e;
    ae += Math.abs(e);
  }
  return {
    mae: ae / n,
    rmse: Math.sqrt(se / n),
    rho: spearman(pred, actual),
    n,
  };
}

// ---------------------------------------------------------------------------
// Out-of-sample validation
// ---------------------------------------------------------------------------

export interface LooResult {
  model: TestScores;
  naive: TestScores;
  modelAbs: number[];
  naiveAbs: number[];
}

// Leave-one-out: refit the line and the family medians on all-but-one
// anchor, predict the held-out one, repeat for every anchor. The naive
// baseline is the same refit with the family correction stripped off,
// so the comparison isolates exactly what the correction buys.
export function looValidation(anchors: Protocol[]): LooResult {
  const predModel: number[] = [];
  const predNaive: number[] = [];
  const actual: number[] = [];
  for (let i = 0; i < anchors.length; i++) {
    const train = anchors.filter((_, j) => j !== i);
    const fit = fitOls(train);
    const corr = categoryCorrections(train, fit);
    const p = anchors[i];
    const y = Math.log10(p.mcap_usd as number);
    predModel.push(predictLog(p, fit, corr));
    predNaive.push(baseLog(fit, p.tvl_usd));
    actual.push(y);
  }
  const modelAbs = predModel.map((v, i) => Math.abs(v - actual[i]));
  const naiveAbs = predNaive.map((v, i) => Math.abs(v - actual[i]));
  return { model: scores(predModel, actual), naive: scores(predNaive, actual), modelAbs, naiveAbs };
}

// Walk-forward: dated anchors in listing order (listed_at, then slug),
// cut into five buckets of 19; each step trains on the earlier buckets
// and predicts the next one, for 76 test predictions in total. This is
// the honest test for a launch radar — it only ever predicts protocols
// listed after everything it was trained on.
export function walkForwardValidation(dated: Protocol[]): LooResult {
  const sorted = dated.slice().sort((a, b) => {
    const da = a.listed_at as string;
    const db = b.listed_at as string;
    const d = da < db ? -1 : (da > db ? 1 : 0);
    if (d !== 0) return d;
    return a.slug < b.slug ? -1 : (a.slug > b.slug ? 1 : 0);
  });
  const bucket = 19;
  const predModel: number[] = [];
  const predNaive: number[] = [];
  const actual: number[] = [];
  for (let k = 1; k <= 4; k++) {
    const train = sorted.slice(0, k * bucket);
    const test = sorted.slice(k * bucket, (k + 1) * bucket);
    const fit = fitOls(train);
    const corr = categoryCorrections(train, fit);
    for (const p of test) {
      predModel.push(predictLog(p, fit, corr));
      predNaive.push(baseLog(fit, p.tvl_usd));
      actual.push(Math.log10(p.mcap_usd as number));
    }
  }
  const modelAbs = predModel.map((v, i) => Math.abs(v - actual[i]));
  const naiveAbs = predNaive.map((v, i) => Math.abs(v - actual[i]));
  return { model: scores(predModel, actual), naive: scores(predNaive, actual), modelAbs, naiveAbs };
}

// Paired bootstrap on the mean absolute-error gap (model minus naive):
// resample the per-anchor gaps with replacement, take the mean each
// time, and report the 95% percentile interval. If the interval covers
// zero, the error gap is noise, even when the rank correlation favours
// the model.
export function pairedBootstrapCI(
  modelAbs: number[],
  naiveAbs: number[],
  seed: number,
  reps: number,
): { mean: number; lo: number; hi: number } {
  const n = modelAbs.length;
  const gaps = modelAbs.map((v, i) => v - naiveAbs[i]);
  const rng = mulberry32(seed);
  const means: number[] = [];
  for (let r = 0; r < reps; r++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += gaps[Math.floor(rng() * n)];
    means.push(s / n);
  }
  means.sort((a, b) => a - b);
  const mean = gaps.reduce((a, b) => a + b, 0) / n;
  return {
    mean,
    lo: means[Math.floor(0.025 * reps)],
    hi: means[Math.min(reps - 1, Math.ceil(0.975 * reps) - 1)],
  };
}

// ---------------------------------------------------------------------------
// Bootstrap rank ranges (v2)
// ---------------------------------------------------------------------------
//
// Refit the resid_cat model on anchors resampled with replacement, re-score
// every board row, and record the rank each row takes under each refit.
// The reported range is the 90% central interval (5th to 95th percentile)
// of those ranks, so a reader can see how much of a row's rank is the
// model and how much is sampling noise in the 128 anchors. Same seed and
// PRNG as the paired bootstrap, so the ranges are byte-identical on every
// run.
//
// The resampling is stratified by category: anchors are drawn within
// their own family, so each family's size stays as the snapshot has it.
// That is the right design for this model — the correction IS a
// within-family median, and a global resample would let whole families
// vanish from a refit and measure a different model, not the noise in
// this one. Wide ranges that survive stratification (a family with only
// three anchors, or an implied value sitting in a dense pack of rivals)
// are real, and the board shows them as they are.

export function bootstrapRankRanges(
  rows: { slug: string; tvl_usd: number; category: string | null }[],
  anchors: Protocol[],
  seed: number,
  reps: number,
): Record<string, RankRange> {
  const rng = mulberry32(seed);
  // Group anchors by family, in first-seen order; the draw order below
  // follows this grouping, which is part of what makes the ranges
  // reproducible.
  const byFamily = new Map<string, Protocol[]>();
  for (const p of anchors) {
    const key = categoryKey(p);
    const arr = byFamily.get(key);
    if (arr) arr.push(p);
    else byFamily.set(key, [p]);
  }
  const families = Array.from(byFamily.values());
  const collected: number[][] = rows.map(() => []);
  for (let r = 0; r < reps; r++) {
    const sample: Protocol[] = [];
    for (const fam of families) {
      for (let i = 0; i < fam.length; i++) sample.push(fam[Math.floor(rng() * fam.length)]);
    }
    const fit = fitOls(sample);
    const corr = categoryCorrections(sample, fit);
    const scored = rows.map((row, i) => ({
      i,
      slug: row.slug,
      log: predictLog(
        {
          slug: row.slug, name: '', category: row.category, chains: [],
          tvl_usd: row.tvl_usd, change_7d: null, mcap_usd: null,
          listed_at: null, gecko_id: null, symbol: null,
        },
        fit,
        corr,
      ),
    }));
    scored.sort((a, b) => {
      if (b.log !== a.log) return b.log - a.log;
      return a.slug < b.slug ? -1 : 1;
    });
    for (let pos = 0; pos < scored.length; pos++) collected[scored[pos].i].push(pos + 1);
  }
  const out: Record<string, RankRange> = {};
  for (let i = 0; i < rows.length; i++) {
    const rs = collected[i].slice().sort((a, b) => a - b);
    const lo = rs[Math.floor(0.05 * (reps - 1))];
    const hi = rs[Math.ceil(0.95 * (reps - 1))];
    out[rows[i].slug] = { lo, hi };
  }
  return out;
}

// Summary of the rank ranges for the validation section: how wide the
// typical range is, how wide the top 10's ranges are, and how many of
// the top 10 stay inside the top 20 under refits.
export function summariseRankRanges(
  ranges: Record<string, RankRange>,
  orderedSlugs: string[],
): { refits: number; medianWidth: number; top10MedianWidth: number; top10StayTop20: number; within10: number } {
  const widths = orderedSlugs.map((s) => ranges[s].hi - ranges[s].lo);
  const sorted = widths.slice().sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  const top10 = widths.slice(0, 10).slice().sort((a, b) => a - b);
  const top10Med = top10[Math.floor(top10.length / 2)];
  let stay = 0;
  for (let i = 0; i < 10; i++) if (ranges[orderedSlugs[i]].hi <= 20) stay++;
  let within10 = 0;
  for (const w of widths) if (w <= 10) within10++;
  return { refits: 0, medianWidth: med, top10MedianWidth: top10Med, top10StayTop20: stay, within10 };
}

// ---------------------------------------------------------------------------
// Diagnostic: the model that was NOT chosen
// ---------------------------------------------------------------------------

// Solve a small dense linear system by Gaussian elimination with partial
// pivoting (Gauss-Jordan form: every other row is cleared as each column
// is processed). Only used by the 4-variable diagnostic fit.
function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => row.concat([b[i]]));
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    const tmp = M[col];
    M[col] = M[piv];
    M[piv] = tmp;
    const d = M[col][col];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / d;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / M[i][i]);
}

// Diagnostic OLS: log10(mcap) ~ 1 + log10(TVL) + growth + log10(age).
// Growth and age are the rubric's other two signals; the diagnostic shows
// they carry no out-of-sample signal on this snapshot (bootstrap CIs cross
// zero), which is why the board model does not lean on them.
export function diagnosticFit(
  anchors: Protocol[],
  asOf: Date,
  fallbackAge: number,
): { intercept: number; tvl: number; growth: number; age: number } {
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

export function diagnosticBootstrap(
  anchors: Protocol[],
  asOf: Date,
  fallbackAge: number,
  seed: number,
  reps: number,
): { growthCi: [number, number]; ageCi: [number, number]; growthMean: number; ageMean: number } {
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
  gs.sort((a, b) => a - b);
  as.sort((a, b) => a - b);
  const lo = Math.floor(0.05 * reps);
  const hi = Math.min(reps - 1, Math.ceil(0.95 * reps) - 1);
  return {
    growthCi: [gs[lo], gs[hi]],
    ageCi: [as[lo], as[hi]],
    growthMean: gs.reduce((a, b) => a + b, 0) / reps,
    ageMean: as.reduce((a, b) => a + b, 0) / reps,
  };
}

// ---------------------------------------------------------------------------
// Board eligibility
// ---------------------------------------------------------------------------

// Board eligibility: pre-token, not a wrapped/staked/bridged product of a
// token that already trades, no versioned name, no exchange-prefixed name.
// This is the watchlist rule without the $50M floor, so the board holds the
// whole 40-row watchlist plus the early protocols below the floor.
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIXES = [
  'Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini',
];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function isBoardEligible(p: Protocol): boolean {
  // Already has a token on record (a Gecko id or a symbol): not pre-token.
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
  return snapshot.protocols.filter((p) => {
    if (wl.has(p.slug)) return true;
    if (p.tvl_usd >= snapshot.floor_usd) return false;
    return isBoardEligible(p);
  });
}

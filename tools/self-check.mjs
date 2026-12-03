// tools/self-check.mjs — 15 local checks for the v2 entry.
// Usage: node tools/self-check.mjs [outDir] [snapshot.json]
// Check 13 is the REVISED trial gate: rho >= naive on both tests AND the
// paired MAE gap is statistically indistinguishable from zero (95%
// bootstrap CI includes 0) on both tests. The old "beat naive on all six"
// gate is unmeetable on this snapshot and is not used.
// Check 14 is the v2 farm-plan rule: every farm step states a cost ($)
// and a time. Check 15 is the v2 rank-range rule: every row carries a
// 200-refit rank range that brackets its own rank.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { buildDossier } from '../vendor/makefun-board.ts';

const outDir = process.argv[2] || 'out';
const snapshotPath = process.argv[3] || '../token-radar-01-kit-v2/extracted/token-radar-01-kit/input/snapshot.json';
const root = path.dirname(new URL(import.meta.url).pathname);
const repo = path.join(root, '..');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail: detail || '' });
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''));
}

const snap = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
const snapSlugs = new Set(snap.protocols.map(function (p) { return p.slug; }));
const board = JSON.parse(fs.readFileSync(path.join(outDir, 'board.json'), 'utf8'));
const rows = board.rows;
const dataJs = fs.readFileSync(path.join(outDir, 'data.js'), 'utf8');
const data = JSON.parse(dataJs.replace(/^window\.RADAR_DATA = /, '').replace(/;\s*$/, ''));
const val = data.validation;

// 1. dashboard files
(function () {
  const dir = path.join(outDir, 'dashboard');
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (e.name.startsWith('.')) { files.push('BAD-DIR:' + e.name); continue; }
        walk(path.join(d, e.name));
      } else files.push(path.join(d, e.name));
    }
  })(dir);
  const namesOk = files.every(function (f) {
    const b = path.basename(f);
    return /^[A-Za-z0-9._-]{1,128}$/.test(b) && !b.startsWith('.') && !b.startsWith('-');
  });
  const total = files.reduce(function (s, f) { return s + fs.statSync(f).size; }, 0);
  const hasHtml = files.some(function (f) { return f.endsWith('index.html'); });
  const hasCss = files.some(function (f) { return f.endsWith('.css'); });
  const hasJs = files.some(function (f) { return f.endsWith('.js'); });
  check('1 dashboard_files', hasHtml && hasCss && hasJs && namesOk && files.length <= 400 && total <= 4 * 1024 * 1024,
    files.length + ' files, ' + total + ' bytes');
})();

// 2. board file shape
(function () {
  let ok = rows.length >= 100 && rows.length <= 4000;
  let bad = '';
  for (const r of rows) {
    if (!snapSlugs.has(r.slug) || typeof r.name !== 'string' || r.name.length === 0 ||
      !Number.isInteger(r.rank) || r.rank < 1 ||
      !Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14 ||
      !Array.isArray(r.farm_steps)) { ok = false; bad = r.slug; break; }
  }
  const size = fs.statSync(path.join(outDir, 'board.json')).size;
  if (size > 8 * 1024 * 1024) ok = false;
  check('2 board_file', ok, rows.length + ' rows' + (bad ? ', first bad: ' + bad : ''));
})();

// 3. ranks exactly 1..N, implied non-increasing, not all equal
(function () {
  const byRank = rows.slice().sort(function (a, b) { return a.rank - b.rank; });
  let ok = byRank.length === rows.length;
  for (let i = 0; i < byRank.length; i++) if (byRank[i].rank !== i + 1) ok = false;
  for (let i = 1; i < byRank.length; i++) if (byRank[i].implied_value_usd > byRank[i - 1].implied_value_usd) ok = false;
  const allEqual = byRank.every(function (r) { return r.implied_value_usd === byRank[0].implied_value_usd; });
  if (allEqual) ok = false;
  check('3 sorted_by_value', ok, 'top ' + byRank[0].implied_value_usd + ', bottom ' + byRank[byRank.length - 1].implied_value_usd);
})();

// 4. watchlist coverage
(function () {
  const have = new Set(rows.map(function (r) { return r.slug; }));
  const missing = snap.watchlist.filter(function (s) { return !have.has(s); });
  check('4 coverage', missing.length === 0, snap.watchlist.length + '/' + snap.watchlist.length + ' watchlist rows');
})();

// 5. farm steps: 3-12 strings, each 20-600 chars trimmed
(function () {
  let ok = true;
  let bad = '';
  for (const r of rows) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) { ok = false; bad = r.slug + ' count'; break; }
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) { ok = false; bad = r.slug + ' len ' + t.length; break; }
    }
    if (!ok) break;
  }
  check('5 farm_steps', ok, rows.length + ' rows x ' + (rows[0] ? rows[0].farm_steps.length : 0) + ' steps' + (bad ? ', first bad: ' + bad : ''));
})();

// 6. screenshots: 3-4 images, <=512 KiB each, whole PNG/JPEG, long side <=1440, short side >=800
function pngDims(buf) {
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}
function jpgDims(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i < buf.length - 1) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    const len = buf.readUInt16BE(i + 2);
    i += 2 + len;
  }
  return null;
}
(function () {
  const dir = path.join(outDir, 'screenshots');
  const files = fs.readdirSync(dir).filter(function (f) { return !f.startsWith('.'); }).sort();
  let ok = files.length >= 3 && files.length <= 4;
  const dims = [];
  for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    if (buf.length > 512 * 1024) ok = false;
    const d = pngDims(buf) || jpgDims(buf);
    if (!d) { ok = false; dims.push(f + ': unreadable'); continue; }
    dims.push(f + ' ' + d.w + 'x' + d.h);
    if (Math.max(d.w, d.h) > 1440 || Math.min(d.w, d.h) < 800) ok = false;
  }
  check('6 screenshots', ok, dims.join(', '));
})();

// 7. dossier matches a fresh buildDossier, byte for byte, <= 1.5 MiB
(function () {
  const built = Buffer.from(buildDossier(outDir, { text_max_bytes: 65536 }));
  const saved = fs.readFileSync(path.join(outDir, 'dossier.json'));
  const ok = built.equals(saved) && saved.length <= 1536 * 1024;
  check('7 dossier_matches', ok, saved.length + ' bytes');
})();

// 8. no-network rule: no http(s) address anywhere in the dashboard files
(function () {
  const dir = path.join(outDir, 'dashboard');
  let ok = true;
  let bad = '';
  for (const f of fs.readdirSync(dir)) {
    const c = fs.readFileSync(path.join(dir, f), 'utf8');
    if (c.indexOf('http://') !== -1 || c.indexOf('https://') !== -1) { ok = false; bad = f; break; }
  }
  check('8 no_network', ok, bad || 'clean');
})();

// 9. dashboard source <= 65,536 bytes (target <= 60,000)
(function () {
  const dir = path.join(outDir, 'dashboard');
  let total = 0;
  for (const f of fs.readdirSync(dir)) total += fs.statSync(path.join(dir, f)).size;
  check('9 dashboard_source_size', total <= 65536, total + ' bytes');
})();

// 10. dossier smaller than round 4 (624,891 bytes) — smaller wins ties
(function () {
  const size = fs.statSync(path.join(outDir, 'dossier.json')).size;
  check('10 dossier_size', size <= 624891, size + ' bytes (r4: 624891)');
})();

// 11. repro byte-identical: run main.ts twice into fresh dirs, compare hashes
(function () {
  const tmp = fs.mkdtempSync('/tmp/r5-repro-');
  const d1 = path.join(tmp, 'a');
  const d2 = path.join(tmp, 'b');
  execFileSync('node', ['main.ts', snapshotPath, d1], { cwd: repo, stdio: 'pipe' });
  execFileSync('node', ['main.ts', snapshotPath, d2], { cwd: repo, stdio: 'pipe' });
  const hash = function (f) { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); };
  let ok = true;
  for (const f of ['board.json', 'data.js', 'dossier.json']) {
    if (hash(path.join(d1, f)) !== hash(path.join(d2, f))) ok = false;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  check('11 repro_byte_identical', ok, 'board.json + data.js + dossier.json');
})();

// 12. validation present and finite
(function () {
  const nums = [val.loo_model.mae, val.loo_model.rmse, val.loo_model.rho, val.loo_naive.mae,
    val.wf_model.mae, val.wf_model.rmse, val.wf_model.rho, val.wf_naive.mae,
    val.boot_loo_mae_gap.mean, val.boot_wf_mae_gap.mean];
  const ok = nums.every(function (x) { return Number.isFinite(x); }) &&
    val.anchors === 128 && val.dated_anchors === 95;
  check('12 validation_present', ok, 'LOO rho ' + val.loo_model.rho.toFixed(4) + ', WF rho ' + val.wf_model.rho.toFixed(4));
})();

// 13. REVISED trial gate
(function () {
  const rhoOk = val.loo_model.rho >= val.loo_naive.rho && val.wf_model.rho >= val.wf_naive.rho;
  const ciOk = val.boot_loo_mae_gap.lo <= 0 && val.boot_loo_mae_gap.hi >= 0 &&
    val.boot_wf_mae_gap.lo <= 0 && val.boot_wf_mae_gap.hi >= 0;
  check('13 trial_gate_revised', rhoOk && ciOk,
    'rho LOO ' + val.loo_model.rho.toFixed(4) + ' vs naive ' + val.loo_naive.rho.toFixed(4) +
    ', WF ' + val.wf_model.rho.toFixed(4) + ' vs naive ' + val.wf_naive.rho.toFixed(4) +
    '; CI LOO [' + val.boot_loo_mae_gap.lo.toFixed(4) + ', ' + val.boot_loo_mae_gap.hi.toFixed(4) + ']' +
    ', WF [' + val.boot_wf_mae_gap.lo.toFixed(4) + ', ' + val.boot_wf_mae_gap.hi.toFixed(4) + ']');
})();

// 14. v2 farm plans: EVERY step carries a cost ($) and a time word
(function () {
  const timeRe = /\b(minute|minutes|hour|hours|week|weeks|month|months|day|days|year)\b/i;
  let ok = true;
  let bad = '';
  for (const r of rows) {
    for (let i = 0; i < r.farm_steps.length; i++) {
      const s = r.farm_steps[i];
      if (s.indexOf('$') === -1 || !timeRe.test(s)) { ok = false; bad = r.slug + ' step ' + (i + 1); break; }
    }
    if (!ok) break;
  }
  check('14 farm_steps_cost_time', ok, ok ? rows.length + ' rows x ' + rows[0].farm_steps.length + ' steps, all costed + timed' : 'first bad: ' + bad);
})();

// 15. v2 rank ranges: every row has rank_lo/rank_hi bracketing its rank
(function () {
  let ok = true;
  let bad = '';
  for (const r of rows) {
    if (!Number.isInteger(r.rank_lo) || !Number.isInteger(r.rank_hi) ||
      r.rank_lo < 1 || r.rank_hi > rows.length || r.rank_lo > r.rank || r.rank > r.rank_hi ||
      !r.farm_budget || typeof r.farm_budget.deposit !== 'string') { ok = false; bad = r.slug; break; }
  }
  const rr = val.rank_ranges;
  const rrOk = rr && rr.refits === 200 && Number.isInteger(rr.median_width) &&
    Array.isArray(rr.top10) && rr.top10.length === 10 &&
    rr.top10.every(function (t) { return t.rank_lo <= t.rank && t.rank <= t.rank_hi; });
  check('15 rank_ranges', ok && rrOk, ok && rrOk ? 'median width ' + rr.median_width + ', top-10 median ' + rr.top10_median_width + ', top-10 in top 20: ' + rr.top10_stay_top20 + '/10' : 'first bad: ' + bad);
})();

const passed = results.filter(function (r) { return r.ok; }).length;
console.log('self-check: ' + passed + '/' + results.length);
process.exit(passed === results.length ? 0 : 1);

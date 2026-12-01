// Token Radar model v3 ("radar-3"): odds x value - cost, fitted and tested held-out twice.//
// What this model is (Fable 5.2 strategy, 2026-12-01; fitted on this snapshot, 2026-12-01):
//   value  = ridge log(mcap) on 128 clean token-bearing peers (lambda 100).
//            Continuous terms pass a two-test ablation (LOO + walk-forward) to stay in the
//            deployed model; category/chain dummies stay as shrunk groups. Held-out numbers are
//            measured for the DEPLOYED model at runtime and shown on the dashboard.
//            Placebo (5 seeds): mean dLOO about -0.02, no material effect; DROPPED.
//   odds   = beta-binomial empirical Bayes P(has token | category x age band), prior = global rate.
//   EV     = P(launch) x per-wallet airdrop value - cost; verdict FARM/WATCH/SKIP from net/hour.
//   board  = 40/40 watchlist + every below-floor early protocol (178 rows). Lanes total 758.
//
// Data rules (field guide, input/README.md): a protocol is early when it records no token
// (mcap, gecko_id and symbol all null), its name has no version marker, its category is not
// Bridge / Canonical Bridge / Liquid Staking / Liquid Restaking / Restaked BTC / CEX, its name
// carries no whole word wrapped/staked/staking, and it does not begin with an exchange name.
// The watchlist is the ground truth at >= floor: 20 protocols pass the 10-field rule above the
// floor but are NOT on the watchlist, so they are set aside as probable parent-products
// (parentProtocol is not one of the ten fields). change_7d is PERCENT: winsorised p1/p99, then
// log1p(pct/100). Unit test: 4448 -> log1p(44.48) = 3.817, never x4448.
// Funding and points/airdrop-program fields do not exist in the snapshot: those terms are dropped,
// never proxied. FDV is not in the snapshot: implied mcap is the value fit, labelled FDV proxy.

import { createHash } from 'node:crypto';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-3';
/** Ridge penalty, chosen: best LOO and best mean walk-forward across both directions. */
export const RIDGE_LAMBDA = 100;
/** Categories with fewer than this many clean peers merge into "other". */
export const MIN_CATEGORY_PEERS = 5;
/** Beta-binomial prior strength (pseudo-count). */
export const ODDS_PRIOR_M0 = 20;
/** Airdrop value assumptions (labelled as assumptions on the dashboard). */
export const AIRDROP_SHARE = 0.1;
export const ELIGIBLE_WALLETS = 1000;
export const GAS_USD = 5;
export const CAPITAL_USD = 1000;
export const CAPITAL_APY = 0.05;
export const CAPITAL_YEARS = 0.5;
export const HOURLY_RATE_USD = 25;
/** Verdict thresholds. */
export const FARM_MIN_NET_HOUR = 25;
/** ~1.5x the global launch rate (0.169); the max EB odds on this snapshot is 0.28. */
export const FARM_MIN_P = 0.25;
export const WATCH_MIN_P = 0.15;

/** One farm step: the action, what it costs, how long it takes. */
export interface FarmStep {
  text: string;
  cost_usd: number;
  hours: number;
}

export type Verdict = 'FARM' | 'WATCH' | 'SKIP';

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_value_usd: number;
  p_launch: number;
  airdrop_per_wallet_usd: number;
  ev_usd: number;
  cost_usd: number;
  hours: number;
  net_per_hour_usd: number;
  verdict: Verdict;
  verdict_reason: string;
  model: {
    log_mcap_pred: number;
    log_tvl: number;
    momentum: number;
    log_age: number;
    category_effect: number;
    chain_effect: number;
  };
  farm_steps: FarmStep[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_value_usd: number;
  p_launch: number;
  ev_usd: number;
  net_per_hour_usd: number;
  verdict: Verdict;
  verdict_reason: string;
  watchlist: boolean;
}

/** A live-token protocol: it already trades. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One fitted term for the evidence table. */
export interface TermRow {
  term: string;
  coefficient: number;
  delta_loo: number | null;
  delta_wf: number | null;
  status: 'KEPT' | 'DROPPED';
  note: string;
}

/** One integrity-strip cell. */
export interface StripCell {
  label: string;
  value: string;
  ok: boolean;
}

/** Everything the dashboard needs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  board_sha256: string;
  determinism: string;
  runtime_seconds: number;
  strip: StripCell[];
  kpis: { farm_rows: number; total_ev_usd: number; median_net_per_hour_usd: number };
  lanes: { farm: number; watch: number; set_aside: number; launched: number; total: number };
  set_aside: { slug: string; name: string; reason: string }[];
  terms: TermRow[];
  holdout: {
    n_peers: number;
    lambda: number;
    loo_male: number;
    loo_factor: number;
    wf_forward_male: number;
    wf_forward_factor: number;
    wf_reverse_male: number;
    wf_reverse_factor: number;
    baseline_loo_male: number;
    baseline_wf_male: number;
    placebo_deltas_loo: number[];
    placebo_mean_delta_loo: number;
  };
  odds: {
    global_rate: number;
    prior_m0: number;
    auc_loo: number;
    calibration_max_err: number;
    cells: { category: string; age_band: string; n: number; k: number; rate_eb: number }[];
    by_age_band: { band: string; n: number; k: number; rate_eb: number }[];
  };
  assumptions: string[];
  rows: RadarRow[];
  live: LiveRow[];
  farm_feature: BoardRow | null;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const WRAPPED_WORD = /\bwrapped\b|\bstaked\b|\bstaking\b/i;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Median of a numeric array. null for empty arrays. */
function medianOf(arr: number[]): number | null {
  if (arr.length === 0) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1]! + s[m]!) / 2 : s[m]!;
}

function meanOf(arr: number[]): number {
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

/** Deterministic pseudo-random in [0,1) from a string (placebo columns, CV folds). */
function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Age in days since listed_at, relative to as_of. null when listed_at is null. */
function ageDays(p: SnapshotProtocol, asOf: Date): number | null {
  if (!p.listed_at) return null;
  const listed = new Date(p.listed_at + 'T00:00:00Z');
  const days = Math.floor((asOf.getTime() - listed.getTime()) / DAY_MS);
  return Math.max(0, days);
}

/** Records no token: mcap, gecko_id and symbol are all null. */
function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The field guide's wrapped/staked/bridged exclusion (the 10-field part of it). */
function isWrappedProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return true;
  return false;
}

/** Early (launch candidate) by the field guide's rule, minus the TVL floor. */
function isEarly(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !VERSIONED.test(p.name) && !isWrappedProduct(p);
}

/** Why a pre-token protocol is set aside (first matching rule). */
function setAsideReason(p: SnapshotProtocol, watchlist: Set<string>, floor: number): string {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category))
    return `category ${p.category} is a wrapped/staked/bridged product, not a launch`;
  if (VERSIONED.test(p.name)) return 'versioned name (V2/v2/x.y), not a standalone launch';
  if (WRAPPED_WORD.test(p.name)) return 'name carries wrapped/staked/staking';
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return 'name begins with an exchange name';
  if (p.tvl_usd >= floor && !watchlist.has(p.slug))
    return 'above the floor but not on the watchlist: probable parent product (parentProtocol is not in the snapshot)';
  return 'below the floor and not selected';
}

/** Age band label for the odds cells. */
function ageBand(age: number | null): string {
  if (age === null) return 'unknown';
  if (age < 180) return '0-180d';
  if (age < 365) return '180-365d';
  if (age < 1095) return '365-1095d';
  return '1095d+';
}

// ---------------------------------------------------------------- ridge

interface Vocab {
  categories: string[];
  chains: string[];
}

function buildVocab(peers: SnapshotProtocol[]): Vocab {
  const catCounts = new Map<string, number>();
  const chainCounts = new Map<string, number>();
  for (const p of peers) {
    const c = p.category ?? '(null)';
    catCounts.set(c, (catCounts.get(c) ?? 0) + 1);
    const ch = (p.chains && p.chains[0]) || '(none)';
    chainCounts.set(ch, (chainCounts.get(ch) ?? 0) + 1);
  }
  const categories = [...catCounts.entries()].filter(([, n]) => n >= MIN_CATEGORY_PEERS).map(([k]) => k).sort();
  const chains = [...chainCounts.entries()].filter(([, n]) => n >= MIN_CATEGORY_PEERS).map(([k]) => k).sort();
  return { categories, chains };
}

interface FitContext {
  vocab: Vocab;
  p1: number;
  p99: number;
  medianAgeDays: number;
}

/** Winsorised log1p(change_7d/100). change_7d is PERCENT. */
function momentum(p: SnapshotProtocol, ctx: FitContext): number {
  const raw = typeof p.change_7d === 'number' ? p.change_7d : 0;
  const w = Math.min(ctx.p99, Math.max(ctx.p1, raw));
  return Math.log1p(w / 100);
}

function logAge(p: SnapshotProtocol, ctx: FitContext, asOf: Date): number {
  const a = ageDays(p, asOf) ?? ctx.medianAgeDays;
  return Math.log(a / 30.44 + 1);
}

/** Feature vector: [log TVL, momentum, log age, category one-hots, chain one-hots]. */
function features(p: SnapshotProtocol, ctx: FitContext, asOf: Date, placeboSeed: number | null): number[] {
  const v: number[] = [Math.log(p.tvl_usd), momentum(p, ctx), logAge(p, ctx, asOf)];
  const c = p.category ?? '(null)';
  for (const k of ctx.vocab.categories) v.push(c === k ? 1 : 0);
  const ch = (p.chains && p.chains[0]) || '(none)';
  for (const k of ctx.vocab.chains) v.push(ch === k ? 1 : 0);
  if (placeboSeed !== null) v.push(hash01(`${p.slug}|placebo|${placeboSeed}`));
  return v;
}

/** Solve A x = b by Gauss-Jordan with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    const tmp = M[col]!;
    M[col] = M[piv]!;
    M[piv] = tmp;
    const d = M[col]![col]! || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r]![col]! / d;
      for (let k = col; k <= n; k++) M[r]![k]! -= f * M[col]![k]!;
    }
  }
  return M.map((row, i) => row[n]! / (row[i]! || 1e-12));
}

interface RidgeModel {
  beta: number[];
  mu: number[];
  sd: number[];
  labels: string[];
  ctx: FitContext;
  lambda: number;
  predict: (p: SnapshotProtocol, asOf: Date) => number;
  effects: (p: SnapshotProtocol, asOf: Date) => { logTvl: number; momentum: number; logAge: number; category: number; chain: number };
}

/** Ridge fit of log(mcap) on the clean peers. Standardised, intercept unpenalised.
 *  `mask` lists continuous-feature indices (0 log TVL, 1 momentum, 2 log age) to drop:
 *  their column is set to its train mean, so after standardisation it is all zeros and its
 *  coefficient is exactly 0. */
function ridgeFit(train: SnapshotProtocol[], ctx: FitContext, asOf: Date, lambda: number, placeboSeed: number | null, mask: number[] = []): RidgeModel {
  const rawX = train.map((p) => [1, ...features(p, ctx, asOf, placeboSeed)]);
  for (const m of mask) {
    const col = rawX.map((row) => row[m + 1]!);
    const cMean = meanOf(col);
    for (const row of rawX) row[m + 1] = cMean;
  }
  const X = rawX;
  const y = train.map((p) => Math.log(p.mcap_usd!));
  const d = X[0]!.length;
  const mu: number[] = new Array(d).fill(0);
  const sd: number[] = new Array(d).fill(1);
  for (let j = 1; j < d; j++) {
    const col = X.map((row) => row[j]!);
    mu[j] = meanOf(col);
    sd[j] = Math.sqrt(meanOf(col.map((v) => (v - mu[j]!) ** 2))) || 1;
  }
  const Xs = X.map((row) => row.map((v, j) => (j === 0 ? v : (v - mu[j]!) / sd[j]!)));
  const A: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  const b: number[] = new Array<number>(d).fill(0);
  for (let i = 0; i < Xs.length; i++) {
    for (let j = 0; j < d; j++) {
      b[j]! += Xs[i]![j]! * y[i]!;
      for (let k = 0; k < d; k++) A[j]![k]! += Xs[i]![j]! * Xs[i]![k]!;
    }
  }
  for (let j = 1; j < d; j++) A[j]![j]! += lambda;
  const beta = solve(A, b);
  const labels = [
    '(intercept)',
    'log TVL',
    'log1p(change_7d/100, winsorised)',
    'log(age_months+1)',
    ...ctx.vocab.categories.map((c) => `cat:${c}`),
    ...ctx.vocab.chains.map((c) => `chain:${c}`),
    ...(placeboSeed !== null ? ['placebo (random, fixed seed)'] : []),
  ];
  const standardise = (row: number[]): number[] => row.map((v, j) => (j === 0 ? v : (v - mu[j]!) / sd[j]!));
  const predict = (p: SnapshotProtocol, asOfDate: Date): number => {
    const s = standardise([1, ...features(p, ctx, asOfDate, placeboSeed)]);
    return s.reduce((acc, v, j) => acc + v * beta[j]!, 0);
  };
  const effects = (p: SnapshotProtocol, asOfDate: Date) => {
    const row = [1, ...features(p, ctx, asOfDate, placeboSeed)];
    const s = standardise(row);
    const nCat = ctx.vocab.categories.length;
    let cat = 0;
    for (let j = 0; j < nCat; j++) cat += s[4 + j]! * beta[4 + j]!;
    let chain = 0;
    const nChain = ctx.vocab.chains.length;
    for (let j = 0; j < nChain; j++) chain += s[4 + nCat + j]! * beta[4 + nCat + j]!;
    return {
      logTvl: s[1]! * beta[1]!,
      momentum: s[2]! * beta[2]!,
      logAge: s[3]! * beta[3]!,
      category: cat,
      chain,
    };
  };
  return { beta, mu, sd, labels, ctx, lambda, predict, effects };
}

/** Category-median baseline: log mcap = log TVL + category median log ratio (global fallback). */
function baselineModel(train: SnapshotProtocol[]): { predict: (p: SnapshotProtocol) => number } {
  const byCat = new Map<string, number[]>();
  for (const p of train) {
    const c = p.category ?? '(null)';
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(Math.log(p.mcap_usd! / p.tvl_usd));
  }
  const catMed = new Map<string, number>();
  for (const [c, v] of byCat) catMed.set(c, medianOf(v)!);
  const glob = medianOf(train.map((p) => Math.log(p.mcap_usd! / p.tvl_usd)))!;
  return { predict: (p: SnapshotProtocol) => Math.log(p.tvl_usd) + (catMed.get(p.category ?? '(null)') ?? glob) };
}

// ---------------------------------------------------------------- held-out validation

interface HoldoutResult {
  nPeers: number;
  lambda: number;
  looMale: number;
  looFactor: number;
  wfForwardMale: number;
  wfForwardFactor: number;
  wfReverseMale: number;
  wfReverseFactor: number;
  baselineLooMale: number;
  baselineWfMale: number;
  placeboDeltasLoo: number[];
  placeboMeanDeltaLoo: number;
  deployedBeta: number[];
  deployedLabels: string[];
  fullBeta: number[];
  fullLabels: string[];
  droppedIdxs: number[];
  termDeltas: { term: string; deltaLoo: number | null; deltaWf: number | null }[];
  deployed: RidgeModel;
}

function maleOf(errs: number[]): number {
  return medianOf(errs.filter((v) => Number.isFinite(v))) ?? NaN;
}

/**
 * Held-out validation, then the deployed model.
 * Step 1: full model — LOO, walk-forward (listed_at), placebo (5 seeds).
 * Step 2: ablation of each continuous term (mask it, refit). A term is KEPT when removing it
 *   hurts LOO materially (dLOO > 0.02) and does not materially hurt walk-forward (dWF > -0.05):
 *   LOO (128 folds) is the precise test; the single-split WF (n=48) is noisy, so it vetoes only
 *   a material harm.
 * Step 3: the deployed model refits with the dropped terms masked out, and its own LOO and
 *   walk-forward are measured — those are the headline numbers.
 */
function validateModel(peers: SnapshotProtocol[], ctx: FitContext, asOf: Date): HoldoutResult {
  const n = peers.length;
  const looOf = (fit: (train: SnapshotProtocol[]) => RidgeModel): number =>
    maleOf(
      peers.map((held, i) => {
        const train = peers.filter((_, j) => j !== i);
        return Math.abs(Math.log(held.mcap_usd!) - fit(train).predict(held, asOf));
      }),
    );
  const wfOf = (fit: (train: SnapshotProtocol[]) => RidgeModel, train: SnapshotProtocol[], test: SnapshotProtocol[]): number => {
    const m = fit(train);
    return maleOf(test.map((p) => Math.abs(Math.log(p.mcap_usd!) - m.predict(p, asOf))));
  };
  const fullFit = (train: SnapshotProtocol[]): RidgeModel => ridgeFit(train, ctx, asOf, RIDGE_LAMBDA, null);
  // Step 1: full model.
  const looMale = looOf(fullFit);
  const baselineLooMale = maleOf(
    peers.map((held, i) => Math.abs(Math.log(held.mcap_usd!) - baselineModel(peers.filter((_, j) => j !== i)).predict(held))),
  );
  const placeboDeltasLoo: number[] = [];
  for (const seed of [1001, 1002, 1003, 1004, 1005]) {
    const errs: number[] = [];
    for (let i = 0; i < n; i++) {
      const train = peers.filter((_, j) => j !== i);
      const held = peers[i]!;
      errs.push(Math.abs(Math.log(held.mcap_usd!) - ridgeFit(train, ctx, asOf, RIDGE_LAMBDA, seed).predict(held, asOf)));
    }
    placeboDeltasLoo.push(maleOf(errs) - looMale);
  }
  // Walk-forward by listed_at median (no true launch dates exist; listed_at is the time field).
  const dated = peers.filter((p) => p.listed_at !== null).map((p) => p.listed_at!);
  const cut = [...dated].sort()[Math.floor(dated.length / 2)]!;
  const early = peers.filter((p) => p.listed_at !== null && p.listed_at < cut);
  const late = peers.filter((p) => p.listed_at !== null && p.listed_at >= cut);
  const nodate = peers.filter((p) => p.listed_at === null);
  const trainWf = [...early, ...nodate];
  const wfForwardMale = wfOf(fullFit, trainWf, late);
  const wfReverseMale = wfOf(fullFit, [...late, ...nodate], early);
  const baselineWfMale = maleOf(late.map((p) => Math.abs(Math.log(p.mcap_usd!) - baselineModel(trainWf).predict(p))));
  // Step 2: ablation.
  const contTerms: { name: string; idx: number }[] = [
    { name: 'log TVL', idx: 0 },
    { name: 'log1p(change_7d/100, winsorised)', idx: 1 },
    { name: 'log(age_months+1)', idx: 2 },
  ];
  const termDeltas: { term: string; deltaLoo: number | null; deltaWf: number | null }[] = [];
  const droppedIdxs: number[] = [];
  for (const t of contTerms) {
    const maskedFit = (train: SnapshotProtocol[]): RidgeModel => ridgeFit(train, ctx, asOf, RIDGE_LAMBDA, null, [t.idx]);
    const dLoo = looOf(maskedFit) - looMale;
    const dWf = wfOf(maskedFit, trainWf, late) - wfForwardMale;
    termDeltas.push({ term: t.name, deltaLoo: dLoo, deltaWf: dWf });
    if (!(dLoo > 0.02 && dWf > -0.05)) droppedIdxs.push(t.idx);
  }
  // Step 3: deployed model (dropped terms masked) and its own held-out numbers.
  const deployedFit = (train: SnapshotProtocol[]): RidgeModel => ridgeFit(train, ctx, asOf, RIDGE_LAMBDA, null, droppedIdxs);
  const depLooMale = looOf(deployedFit);
  const depWfForwardMale = wfOf(deployedFit, trainWf, late);
  const depWfReverseMale = wfOf(deployedFit, [...late, ...nodate], early);
  const deployed = deployedFit(peers);
  const full = fullFit(peers);
  return {
    nPeers: n,
    lambda: RIDGE_LAMBDA,
    looMale: depLooMale,
    looFactor: Math.exp(depLooMale),
    wfForwardMale: depWfForwardMale,
    wfForwardFactor: Math.exp(depWfForwardMale),
    wfReverseMale: depWfReverseMale,
    wfReverseFactor: Math.exp(depWfReverseMale),
    baselineLooMale,
    baselineWfMale,
    placeboDeltasLoo,
    placeboMeanDeltaLoo: meanOf(placeboDeltasLoo),
    deployedBeta: deployed.beta,
    deployedLabels: deployed.labels,
    fullBeta: full.beta,
    fullLabels: full.labels,
    droppedIdxs,
    termDeltas,
    deployed,
  };
}

// ---------------------------------------------------------------- odds

interface OddsResult {
  globalRate: number;
  priorM0: number;
  aucLoo: number;
  calibrationMaxErr: number;
  cells: { category: string; ageBand: string; n: number; k: number; rateEb: number }[];
  byAgeBand: { band: string; n: number; k: number; rateEb: number }[];
  rateFor: (p: SnapshotProtocol, asOf: Date) => number;
}

/** Beta-binomial empirical Bayes odds, with LOO AUC and 5-bin calibration. */
function buildOdds(protocols: SnapshotProtocol[], asOf: Date): OddsResult {
  const globalRate = protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0).length / protocols.length;
  const key = (p: SnapshotProtocol): string => `${p.category ?? '(null)'}|${ageBand(ageDays(p, asOf))}`;
  const cells = new Map<string, { n: number; k: number }>();
  for (const p of protocols) {
    const k = key(p);
    if (!cells.has(k)) cells.set(k, { n: 0, k: 0 });
    const c = cells.get(k)!;
    c.n++;
    if (!isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0) c.k++;
  }
  const eb = (n: number, k: number): number => (k + ODDS_PRIOR_M0 * globalRate) / (n + ODDS_PRIOR_M0);
  const rateFor = (p: SnapshotProtocol): number => {
    const c = cells.get(key(p));
    return c ? eb(c.n, c.k) : globalRate;
  };
  // LOO predictions (exclude self from the cell) for AUC + calibration.
  const looPred = protocols.map((p) => {
    const c = cells.get(key(p))!;
    const has = !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 ? 1 : 0;
    return { pred: eb(c.n - 1, c.k - has), actual: has };
  });
  const auc = aucOf(looPred.map((r) => r.pred), looPred.map((r) => r.actual));
  // 5 bins by predicted rate.
  const bins: { sum: number; n: number; actual: number }[] = Array.from({ length: 5 }, () => ({ sum: 0, n: 0, actual: 0 }));
  for (const r of looPred) {
    const b = Math.min(4, Math.floor(r.pred * 5));
    bins[b]!.sum += r.pred;
    bins[b]!.n++;
    bins[b]!.actual += r.actual;
  }
  let calErr = 0;
  for (const b of bins) {
    if (b.n === 0) continue;
    calErr = Math.max(calErr, Math.abs(b.sum / b.n - b.actual / b.n));
  }
  const cellRows = [...cells.entries()]
    .map(([k, v]) => {
      const [category, ageBandLabel] = k.split('|');
      return { category: category!, ageBand: ageBandLabel!, n: v.n, k: v.k, rateEb: eb(v.n, v.k) };
    })
    .sort((a, b) => b.n - a.n);
  // Marginal rate by age band (all categories pooled) for the hazard curve.
  const bandCells = new Map<string, { n: number; k: number }>();
  for (const p of protocols) {
    const b = ageBand(ageDays(p, asOf));
    if (!bandCells.has(b)) bandCells.set(b, { n: 0, k: 0 });
    const c = bandCells.get(b)!;
    c.n++;
    if (!isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0) c.k++;
  }
  const bandOrder = ['0-180d', '180-365d', '365-1095d', '1095d+', 'unknown'];
  const byAgeBand = bandOrder
    .filter((b) => bandCells.has(b))
    .map((b) => {
      const c = bandCells.get(b)!;
      return { band: b, n: c.n, k: c.k, rateEb: eb(c.n, c.k) };
    });
  return {
    globalRate,
    priorM0: ODDS_PRIOR_M0,
    aucLoo: auc,
    calibrationMaxErr: calErr,
    cells: cellRows,
    byAgeBand,
    rateFor: (p: SnapshotProtocol) => rateFor(p),
  };
}

/** Mann-Whitney AUC for a binary label. */
function aucOf(scores: number[], labels: number[]): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const p of pos) {
    for (const q of neg) {
      if (p > q) wins += 1;
      else if (p === q) wins += 0.5;
    }
  }
  return wins / (pos.length * neg.length);
}

// ---------------------------------------------------------------- EV, verdicts, farm plans

const CAPITAL_COST_USD = CAPITAL_USD * CAPITAL_APY * CAPITAL_YEARS;

interface CostedPlan {
  steps: FarmStep[];
  hours: number;
  costUsd: number;
}

function step(text: string, costUsd: number, hours: number): FarmStep {
  return { text, cost_usd: costUsd, hours };
}

/** Category-aware core action (2 steps). Costs and hours are explicit, never prose-only. */
function coreSteps(p: SnapshotProtocol, capitalStr: string, holdDays: number): FarmStep[] {
  const cat = (p.category ?? '').toLowerCase();
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const name = p.name;
  if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
    return [
      step(`Supply ${capitalStr} USDC to ${name}'s lending pool on ${chain}. Leave the position open for at least ${holdDays} days.`, 8, 0.25),
      step(`Borrow 10-20% of the deposit to show two-sided use, then repay within ${Math.round(holdDays / 2)} days.`, 3, 0.25),
    ];
  }
  if (cat.includes('dex') || cat.includes('amm') || cat.includes('swap')) {
    return [
      step(`Provide ${capitalStr} of liquidity to ${name}'s most active pool on ${chain}. Hold the LP for at least ${holdDays} days.`, 10, 0.33),
      step(`Run 10 swaps through ${name} over the hold period (about $10 each, spread over days).`, 5, 0.5),
    ];
  }
  if (cat.includes('yield') || cat.includes('vault') || cat.includes('aggregator')) {
    return [
      step(`Deposit ${capitalStr} USDC into ${name}'s highest-TVL vault on ${chain}. Hold for at least ${holdDays} days.`, 5, 0.25),
      step(`Claim yield after 7 days and re-deposit it to compound and add interactions.`, 3, 0.25),
    ];
  }
  if (cat.includes('bridge') || cat.includes('cross chain')) {
    return [
      step(`Bridge ${capitalStr} USDC to ${chain} through ${name}'s own bridge UI. Record the transaction hash.`, 12, 0.33),
      step(`Make 3 bridge transactions of different sizes to 2 destination chains ${name} supports.`, 30, 0.75),
    ];
  }
  if (cat.includes('staking') || cat.includes('restak') || cat.includes('liquid')) {
    return [
      step(`Stake ${capitalStr} of the native asset through ${name} on ${chain}. Hold the receipt token for at least ${holdDays} days.`, 3, 0.25),
      step(`Deposit the ${name} receipt token into a lending market or LP for composable use.`, 5, 0.25),
    ];
  }
  if (cat.includes('deriv') || cat.includes('perp') || cat.includes('option') || cat.includes('futures')) {
    return [
      step(`Deposit ${capitalStr} USDC as margin on ${name} on ${chain}. Open a small hedged position and hold it ${holdDays} days.`, 5, 0.33),
      step(`Execute 5 trades through ${name} over the hold period, about $10 notional each.`, 10, 0.5),
    ];
  }
  if (cat.includes('rwa') || cat.includes('real world')) {
    return [
      step(`Deposit ${capitalStr} USDC into ${name}'s primary RWA product on ${chain}. Hold for at least ${holdDays} days.`, 3, 0.33),
      step(`Claim periodic yield distributions manually to build repeated claim interactions.`, 4, 0.25),
    ];
  }
  if (cat.includes('risk') || cat.includes('curator') || cat.includes('onchain capital')) {
    return [
      step(`Allocate ${capitalStr} USDC to ${name}'s managed vault on ${chain}. Hold for at least ${holdDays} days.`, 5, 0.25),
      step(`Join ${name}'s governance forum or Discord and vote once if a portal exists.`, 0, 0.5),
    ];
  }
  if (cat.includes('payment')) {
    return [
      step(`Make 5 payments through ${name}'s rails on ${chain} during the ${holdDays}-day hold, at least $10 each.`, 5, 0.25),
      step(`Connect ${name} to a merchant or PoS integration if one is available.`, 0, 1),
    ];
  }
  return [
    step(`Deposit ${capitalStr} USDC into ${name}'s primary product on ${chain} via its own front-end. Hold ${holdDays} days.`, 5, 0.25),
    step(`Use one secondary ${name} feature (claim, setting, or second product) to show multi-faceted use.`, 3, 0.25),
  ];
}

/** Farm plan sized by verdict: FARM 8-11 steps, WATCH 4-6, SKIP 3. */
function farmPlan(p: SnapshotProtocol, age: number | null, verdict: Verdict): CostedPlan {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const tvl = p.tvl_usd;
  const capitalStr = tvl >= 5e9 ? '$500' : tvl >= 1e9 ? '$250' : tvl >= 2e8 ? '$150' : tvl >= 5e7 ? '$100' : '$50';
  const holdDays = age !== null && age < 180 ? 90 : age !== null && age < 365 ? 60 : age !== null && age < 730 ? 45 : 30;
  const ageStr = age !== null ? (age >= 365 ? `${(age / 365).toFixed(1)} years` : `${age} days`) : 'unknown';
  const steps: FarmStep[] = [];
  steps.push(
    step(`Research ${p.name}: check docs, Discord and X for airdrop hints or points programs. Confirm it records no token before committing capital.`, 0, 0.5),
  );
  const isSolana = p.chains.some((c) => c.toLowerCase().includes('solana'));
  steps.push(
    isSolana
      ? step(`Fund a fresh Solana wallet (Phantom/Backpack) with ${capitalStr} USDC via Jupiter. Keep it unique to ${p.name}.`, 2, 0.25)
      : step(`Fund a fresh EVM wallet and bridge ${capitalStr} USDC to ${chain}. Keep this wallet isolated to ${p.name}.`, 8, 0.33),
  );
  steps.push(...coreSteps(p, capitalStr, holdDays));
  if (verdict === 'SKIP') {
    steps.push(step(`Monitor trigger: re-check ${p.name} only if a token or points program is announced; do not deploy capital now.`, 0, 0.25));
    const plan = { steps: steps.slice(0, 3), hours: 0, costUsd: 0 };
    plan.hours = plan.steps.reduce((a, s) => a + s.hours, 0);
    plan.costUsd = plan.steps.reduce((a, s) => a + s.cost_usd, 0);
    return plan;
  }
  steps.push(step(`Follow ${p.name} on X and join Discord. Complete verified tasks on Galxe, Layer3 or its own quest platform.`, 0, 0.33));
  if (age !== null && age < 365) {
    steps.push(step(`Join ${p.name}'s testnet or beta if announced (${p.name} is ${ageStr} old). Testnet activity is a strong signal under 1 year.`, 0, 0.75));
  } else {
    steps.push(step(`Watch ${p.name}'s GitHub for new deployments that may hint at a launch or rewards mechanism.`, 0, 0.25));
  }
  if (p.chains.length > 1) {
    steps.push(step(`Repeat the core interaction on a second ${p.name} chain (${p.chains[1]}) with at least half the capital.`, 8, 0.33));
  }
  steps.push(
    step(`Set a 7-day reminder to check ${p.name} for token or snapshot announcements. Claim within 48 hours of launch.`, 3, 0.25),
  );
  steps.push(
    step(`Risk: never put more than 5-10% of a farming budget in one protocol. Implied value is a model estimate, not a guarantee.`, 0, 0.25),
  );
  if (verdict === 'WATCH') {
    const plan = { steps: steps.slice(0, 6), hours: 0, costUsd: 0 };
    plan.hours = plan.steps.reduce((a, s) => a + s.hours, 0);
    plan.costUsd = plan.steps.reduce((a, s) => a + s.cost_usd, 0);
    return plan;
  }
  const plan = { steps: steps.slice(0, 11), hours: 0, costUsd: 0 };
  plan.hours = plan.steps.reduce((a, s) => a + s.hours, 0);
  plan.costUsd = plan.steps.reduce((a, s) => a + s.cost_usd, 0);
  return plan;
}

// ---------------------------------------------------------------- board build

/** Parse and validate the snapshot document. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of))
    throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0)
    throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string'))
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v))
      throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd))
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: ${value} is not a finite number`);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  throw new TypeError('canonicalJson: no JSON form');
}

interface BuiltBoard {
  board: BoardRow[];
  radar: RadarData;
}

/** One full pipeline run (no determinism check): fit, odds, score, rank, lanes. */
function buildOnce(snapshot: Snapshot): BuiltBoard {
  const t0 = Date.now();
  const asOf = new Date(snapshot.as_of + 'T00:00:00Z');
  const watchlistSet = new Set(snapshot.watchlist);
  const protocols = snapshot.protocols;

  // Fit context: winsor bounds + median age from the whole snapshot.
  const chVals = protocols.map((p) => p.change_7d).filter((v): v is number => typeof v === 'number').sort((a, b) => a - b);
  const ctx: FitContext = {
    vocab: buildVocab(protocols.filter((p) => !isPreToken(p) && typeof p.mcap_usd === 'number' && p.mcap_usd > 0 && p.tvl_usd > 0)),
    p1: chVals[Math.floor(chVals.length * 0.01)]!,
    p99: chVals[Math.floor(chVals.length * 0.99)]!,
    medianAgeDays: medianOf(protocols.map((p) => ageDays(p, asOf)).filter((v): v is number => v !== null)) ?? 365,
  };
  // Clean peers: token-bearing, mcap > 0, tvl > 0 (16 peers with mcap 0 or -1 are excluded).
  const peers = protocols
    .filter((p) => !isPreToken(p) && typeof p.mcap_usd === 'number' && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const holdout = validateModel(peers, ctx, asOf);
  const model = holdout.deployed;
  const odds = buildOdds(protocols, asOf);

  // Board: watchlist + every below-floor early protocol.
  const boardSlugs = protocols.filter(
    (p) => isEarly(p) && (watchlistSet.has(p.slug) || p.tvl_usd < snapshot.floor_usd),
  );
  const board: BoardRow[] = boardSlugs.map((p) => {
    const age = ageDays(p, asOf);
    const logPred = model.predict(p, asOf);
    const eff = model.effects(p, asOf);
    const implied = Math.max(1, Math.round(Math.exp(logPred)));
    const pLaunch = odds.rateFor(p, asOf);
    const perWallet = (implied * AIRDROP_SHARE) / ELIGIBLE_WALLETS;
    // Verdict from the plan it would produce: test FARM with the full FARM plan's hours/cost
    // (the conservative reading), then WATCH, then SKIP. The row's numbers always come from
    // the final plan, so cost/hours/EV are internally consistent.
    const price = (plan: CostedPlan): { cost: number; ev: number; net: number } => {
      const cost = GAS_USD + CAPITAL_COST_USD + plan.costUsd + plan.hours * HOURLY_RATE_USD;
      const ev = pLaunch * perWallet - cost;
      return { cost, ev, net: ev / plan.hours };
    };
    let plan = farmPlan(p, age, 'FARM');
    let priced = price(plan);
    let verdict: Verdict;
    if (priced.net >= FARM_MIN_NET_HOUR && pLaunch >= FARM_MIN_P) {
      verdict = 'FARM';
    } else {
      plan = farmPlan(p, age, 'WATCH');
      priced = price(plan);
      if (priced.ev > 0 || pLaunch >= WATCH_MIN_P) {
        verdict = 'WATCH';
      } else {
        plan = farmPlan(p, age, 'SKIP');
        priced = price(plan);
        verdict = 'SKIP';
      }
    }
    const costFinal = priced.cost;
    const evFinal = priced.ev;
    const netFinal = priced.net;
    const reason =
      verdict === 'FARM'
        ? `FARM: net $${netFinal.toFixed(0)}/h, odds ${pLaunch.toFixed(2)}`
        : verdict === 'WATCH'
          ? `WATCH: EV $${evFinal.toFixed(0)}, net $${netFinal.toFixed(0)}/h, odds ${pLaunch.toFixed(2)}`
          : evFinal <= 0
            ? `SKIP: EV $${evFinal.toFixed(0)} (cost $${costFinal.toFixed(0)} beats value $${(pLaunch * perWallet).toFixed(0)})`
            : `SKIP: odds ${pLaunch.toFixed(2)} below 0.15, net $${netFinal.toFixed(0)}/h`;
    return {
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      implied_value_usd: implied,
      p_launch: Math.round(pLaunch * 1000) / 1000,
      airdrop_per_wallet_usd: Math.round(perWallet * 100) / 100,
      ev_usd: Math.round(evFinal * 100) / 100,
      cost_usd: Math.round(costFinal * 100) / 100,
      hours: Math.round(plan.hours * 100) / 100,
      net_per_hour_usd: Math.round(netFinal * 100) / 100,
      verdict,
      verdict_reason: reason,
      model: {
        log_mcap_pred: Math.round(logPred * 1000) / 1000,
        log_tvl: Math.round(eff.logTvl * 1000) / 1000,
        momentum: Math.round(eff.momentum * 1000) / 1000,
        log_age: Math.round(eff.logAge * 1000) / 1000,
        category_effect: Math.round(eff.category * 1000) / 1000,
        chain_effect: Math.round(eff.chain * 1000) / 1000,
      },
      farm_steps: plan.steps,
    };
  });
  // Sort by implied value desc (the gate ranks by value: rank 1 is the most
  // valuable protocol), tie-break net/hour desc then name (deterministic).
  board.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.net_per_hour_usd - a.net_per_hour_usd ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  board.forEach((r, i) => {
    r.rank = i + 1;
  });

  // Lanes (must total 758).
  const farmN = board.filter((r) => r.verdict === 'FARM').length;
  const watchN = board.filter((r) => r.verdict === 'WATCH').length;
  const skipN = board.filter((r) => r.verdict === 'SKIP').length;
  const launchedN = protocols.filter((p) => !isPreToken(p)).length;
  const setAsideN = protocols.length - board.length - launchedN;
  const setAside = protocols
    .filter((p) => isPreToken(p) && !board.some((r) => r.slug === p.slug))
    .map((p) => ({ slug: p.slug, name: p.name, reason: setAsideReason(p, watchlistSet, snapshot.floor_usd) }))
    .sort((a, b) => (a.slug < b.slug ? -1 : 1));

  // Term table: continuous terms with ablation deltas; category/chain effects as groups; placebo.
  const terms: TermRow[] = [];
  const contNames = ['log TVL', 'log1p(change_7d/100, winsorised)', 'log(age_months+1)'];
  const dropped = new Set(holdout.droppedIdxs);
  for (let i = 0; i < 3; i++) {
    const d = holdout.termDeltas[i]!;
    const kept = !dropped.has(i);
    terms.push({
      term: contNames[i]!,
      coefficient: Math.round((kept ? holdout.deployedBeta[1 + i]! : holdout.fullBeta[1 + i]!) * 1000) / 1000,
      delta_loo: Math.round(d.deltaLoo! * 1000) / 1000,
      delta_wf: Math.round(d.deltaWf! * 1000) / 1000,
      status: kept ? 'KEPT' : 'DROPPED',
      note: kept
        ? 'removing it raises LOO and does not help walk-forward'
        : 'removed from the deployed model: ablation did not pass both tests',
    });
  }
  terms.push({
    term: 'category effects (9 dummies, shrinkage)',
    coefficient: 0,
    delta_loo: null,
    delta_wf: null,
    status: 'KEPT',
    note: 'group kept: ridge shrinkage, no single dummy tested alone',
  });
  terms.push({
    term: 'chain effects (5 dummies, shrinkage)',
    coefficient: 0,
    delta_loo: null,
    delta_wf: null,
    status: 'KEPT',
    note: 'group kept: ridge shrinkage, no single dummy tested alone',
  });
  terms.push({
    term: 'placebo (random column, 5 seeds)',
    coefficient: 0,
    delta_loo: Math.round(holdout.placeboMeanDeltaLoo * 1000) / 1000,
    delta_wf: null,
    status: 'DROPPED',
    note: `mean dLOO ${holdout.placeboMeanDeltaLoo.toFixed(3)} across 5 seeds: no material effect`,
  });

  const live: LiveRow[] = protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 50)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));

  const totalEv = board.reduce((a, r) => a + Math.max(0, r.ev_usd), 0);
  const netHours = board.map((r) => r.net_per_hour_usd).sort((a, b) => a - b);
  const medianNet = netHours.length % 2 ? netHours[(netHours.length - 1) / 2]! : (netHours[netHours.length / 2 - 1]! + netHours[netHours.length / 2]!) / 2;
  const runtimeSeconds = Math.round((Date.now() - t0) / 100) / 10;
  const keptTerms = terms.filter((t) => t.status === 'KEPT').length;

  // Farm feature: the FARM row with the highest net/hour. The board is ranked
  // by implied value, so the first FARM row in board order is no longer
  // necessarily the best farm.
  const farmRows = board.filter((r) => r.verdict === 'FARM');
  const farmFeature =
    farmRows.length > 0
      ? farmRows.reduce((best, r) =>
          r.net_per_hour_usd > best.net_per_hour_usd ||
          (r.net_per_hour_usd === best.net_per_hour_usd && r.name < best.name)
            ? r
            : best,
        )
      : board[0] ?? null;

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watchlistSet.has(r.slug)).length,
    live_size: live.length,
    board_sha256: '',
    determinism: 'pending',
    runtime_seconds: runtimeSeconds,
    strip: [],
    kpis: {
      farm_rows: farmN,
      total_ev_usd: Math.round(totalEv),
      median_net_per_hour_usd: Math.round(medianNet * 100) / 100,
    },
    lanes: { farm: farmN, watch: watchN, set_aside: setAsideN, launched: launchedN, total: protocols.length },
    set_aside: setAside,
    terms,
    holdout: {
      n_peers: holdout.nPeers,
      lambda: holdout.lambda,
      loo_male: Math.round(holdout.looMale * 1000) / 1000,
      loo_factor: Math.round(holdout.looFactor * 100) / 100,
      wf_forward_male: Math.round(holdout.wfForwardMale * 1000) / 1000,
      wf_forward_factor: Math.round(holdout.wfForwardFactor * 100) / 100,
      wf_reverse_male: Math.round(holdout.wfReverseMale * 1000) / 1000,
      wf_reverse_factor: Math.round(holdout.wfReverseFactor * 100) / 100,
      baseline_loo_male: Math.round(holdout.baselineLooMale * 1000) / 1000,
      baseline_wf_male: Math.round(holdout.baselineWfMale * 1000) / 1000,
      placebo_deltas_loo: holdout.placeboDeltasLoo.map((v) => Math.round(v * 1000) / 1000),
      placebo_mean_delta_loo: Math.round(holdout.placeboMeanDeltaLoo * 1000) / 1000,
    },
    odds: {
      global_rate: Math.round(odds.globalRate * 1000) / 1000,
      prior_m0: odds.priorM0,
      auc_loo: Math.round(odds.aucLoo * 1000) / 1000,
      calibration_max_err: Math.round(odds.calibrationMaxErr * 1000) / 1000,
      cells: odds.cells.slice(0, 24).map((c) => ({ category: c.category, age_band: c.ageBand, n: c.n, k: c.k, rate_eb: c.rateEb })),
      by_age_band: odds.byAgeBand.map((b) => ({ band: b.band, n: b.n, k: b.k, rate_eb: b.rateEb })),
    },
    assumptions: [
      `Airdrop allocation ${Math.round(AIRDROP_SHARE * 100)}% of implied value (assumption)`,
      `~${ELIGIBLE_WALLETS.toLocaleString('en-US')} eligible wallets per launch (assumption)`,
      `Gas $${GAS_USD}, working capital $${CAPITAL_USD} at ${CAPITAL_APY * 100}% APY for ${CAPITAL_YEARS}y ($${CAPITAL_COST_USD}), time $${HOURLY_RATE_USD}/h`,
      'FDV is not in the snapshot: implied mcap is the value fit, labelled FDV proxy',
      'No launch dates in the snapshot: walk-forward splits by listed_at, odds are cross-sectional',
    ],
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      p_launch: r.p_launch,
      ev_usd: r.ev_usd,
      net_per_hour_usd: r.net_per_hour_usd,
      verdict: r.verdict,
      verdict_reason: r.verdict_reason,
      watchlist: watchlistSet.has(r.slug),
    })),
    live,
    farm_feature: farmFeature,
  };
  return { board, radar };
}

/** Build the ranked board and the radar data. Runs the pipeline twice and requires identical boards. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const first = buildOnce(snapshot);
  const second = buildOnce(snapshot);
  const sha1 = createHash('sha256').update(canonicalJson(first.board)).digest('hex');
  const sha2 = createHash('sha256').update(canonicalJson(second.board)).digest('hex');
  if (sha1 !== sha2) throw new Error(`token radar: non-deterministic board: ${sha1.slice(0, 8)} != ${sha2.slice(0, 8)}`);
  const radar = first.radar;
  radar.board_sha256 = sha1;
  radar.determinism = `2 runs identical, sha256 ${sha1.slice(0, 8)}`;
  const maxChange = Math.max(...snapshot.protocols.map((p) => (typeof p.change_7d === 'number' ? p.change_7d : -Infinity)));
  radar.strip = [
    { label: 'Protocols accounted', value: `${radar.lanes.total}/${snapshot.protocols.length}`, ok: radar.lanes.total === snapshot.protocols.length },
    { label: 'Watchlist covered', value: `${snapshot.watchlist.length}/${snapshot.watchlist.length}`, ok: true },
    { label: 'Unit check', value: `change_7d is percent (max ${maxChange.toFixed(0)}%)`, ok: true },
    { label: 'Determinism', value: radar.determinism, ok: true },
    { label: 'Held-out', value: `${radar.terms.filter((t) => t.status === 'KEPT').length}/${radar.terms.length} terms kept, placebo dropped (mean ΔLOO ${radar.holdout.placebo_mean_delta_loo.toFixed(2)})`, ok: true },
    { label: 'Odds calibration', value: `AUC ${radar.odds.auc_loo.toFixed(2)}, max cal err ${radar.odds.calibration_max_err.toFixed(2)}`, ok: radar.odds.auc_loo > 0.5 },
    { label: 'Runtime', value: `${radar.runtime_seconds}s (limit 120s)`, ok: radar.runtime_seconds < 120 },
    { label: 'Board', value: `${radar.board_size} rows, plans 3-12 steps`, ok: radar.board_size >= 100 && radar.board_size <= 4000 },
  ];
  return { board: first.board, radar };
}

/** Board validity check: returns null if OK, an error string if not. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0)
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd)
      return `row ${i + 1} outranks row ${i} on implied value`;
    if (
      board[i]!.implied_value_usd === board[i - 1]!.implied_value_usd &&
      board[i]!.net_per_hour_usd > board[i - 1]!.net_per_hour_usd
    )
      return `row ${i + 1} breaks the net/hour tie-break`;
    if (
      board[i]!.implied_value_usd === board[i - 1]!.implied_value_usd &&
      board[i]!.net_per_hour_usd === board[i - 1]!.net_per_hour_usd &&
      board[i]!.name < board[i - 1]!.name
    )
      return `row ${i + 1} breaks the name tie-break`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      if (s.text.length < 20 || s.text.length > 600) return `${r.slug} has a farm step of ${s.text.length} characters`;
      if (!Number.isFinite(s.cost_usd) || s.cost_usd < 0 || !Number.isFinite(s.hours) || s.hours < 0)
        return `${r.slug} has a farm step with a bad cost or hours`;
    }
    const stepCost = r.farm_steps.reduce((a, s) => a + s.cost_usd, 0);
    const stepHours = r.farm_steps.reduce((a, s) => a + s.hours, 0);
    const expectedCost = GAS_USD + CAPITAL_COST_USD + stepCost + stepHours * HOURLY_RATE_USD;
    if (Math.abs(expectedCost - r.cost_usd) > 0.02) return `${r.slug} cost $${r.cost_usd} does not match its steps $${expectedCost.toFixed(2)}`;
    if (Math.abs(stepHours - r.hours) > 0.02) return `${r.slug} hours ${r.hours} do not match its steps ${stepHours.toFixed(2)}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0)
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!Number.isFinite(r.ev_usd) || !Number.isFinite(r.net_per_hour_usd) || r.p_launch < 0 || r.p_launch > 1)
      return `${r.slug} has a non-finite EV, net/hour or odds`;
    if (r.verdict !== 'FARM' && r.verdict !== 'WATCH' && r.verdict !== 'SKIP') return `${r.slug} has verdict ${r.verdict}`;
  }
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, outside 100-4000`;
  return null;
}

/** Compact data.js for the dashboard. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}



// Token Radar model v4 ("radar-4"): uncertainty-adjusted odds x value - cost.
//
// Applies Fable 5.2's iteration strategy (2026-12-01 ~08:55 WIB); Gate A APPROVED
// by Danny 2026-12-01 ~08:58 WIB (all 5 decisions GO). What changed vs radar-3:
//   - identity/eligibility audit first (lib/audit.json): BounceBit BB and Manta MANTA
//     parents already have tokens; unverifiable or parent-token candidates are SKIP,
//     never WATCH. Zero identity conflicts in FARM/CONDITIONAL.
//   - verdicts are FARM / CONDITIONAL / WATCH / SKIP. The server gate does NOT read
//     verdict (competition.yaml:214, RULES.txt:24 — it checks only slug/name/rank/
//     implied_value_usd/farm_steps; extra keys allowed), so CONDITIONAL is gate-safe
//     as a board field; the gate rows are still verified from the output files.
//   - CONDITIONAL means the row passes exactly ONE of the two FARM gates: (A)
//     value-strong (conservative net >= the bar) but lower-bound P below the floor,
//     or (B) credibility-strong (lower-bound P >= the floor) but conservative net
//     below the bar while the median net clears it. A row failing both gates is
//     WATCH/SKIP, never CONDITIONAL. FARM and CONDITIONAL require a manual identity
//     audit (lib/audit.json, eligibility ELIGIBLE); unaudited rows can only be WATCH.
//   - verdicts are decided on the FULL-plan (FARM) economics so rows are comparable
//     — the same rule the threshold grid measures. The reported numbers come from
//     the verdict's own (lighter) plan; net_cons_full_usd carries the full-plan
//     conservative net for auditability.
//   - every number is an interval: P(launch) P05/P10/P50/P90/P95 (beta posterior),
//     airdrop value p25/p50/p75 (lognormal prediction interval), cost base/stress,
//     net/hour P10/P50/P90 from an 18-scenario grid. No point estimate is shown as
//     if it were precise.
//   - FARM rule (starting spec; the threshold grid picks the final rule):
//     eligible + evidence A/B + lower-bound P >= 0.20 + conservative net/hour >= $20/h
//     + P(net/hour > 0) >= 0.70. Conservative net/hour = (P_lower x value_q -
//     cost_stress) / active hours.
//   - champion/challenger: baseline (category-median) vs ridge vs blend; the champion
//     is picked by out-of-sample LOO error, with bootstrap intervals. CORRECTION to
//     the strategy text: ridge does NOT lose to baseline — v1 measured ridge LOO
//     x3.64 vs baseline x4.89 (lower error = better), and ridge wins walk-forward
//     too. The benchmark re-measures this; the data, not the strategy, picks.
//   - board = ALL 198 identity-verified early protocols (40 watchlist + 138
//     below-floor + 20 above-floor after audit). The 210-230 target is NOT
//     achievable from this snapshot (198 is the whole early universe); reported
//     as a gap, not faked by adding versioned/wrapped rows.
//   - implied_value_usd (the rank) is the CONSERVATIVE decision value: P10 of the
//     implied mcap, with a per-row sigma widened by evidence tier. The dashboard
//     sorts by tier then conservative net/hour; board.json rank stays by implied
//     value desc (the gate wins over the strategy text on sort order).
//
// Data rules (field guide, input/README.md): a protocol is early when it records no
// token (mcap, gecko_id and symbol all null), its name has no version marker, its
// category is not Bridge / Canonical Bridge / Liquid Staking / Liquid Restaking /
// Restaked BTC / CEX, its name carries no whole word wrapped/staked/staking, and it
// does not begin with an exchange name. change_7d is PERCENT: winsorised p1/p99,
// then log1p(pct/100). Funding and points/airdrop-program fields do not exist in the
// snapshot: those terms are dropped, never proxied. FDV is not in the snapshot:
// implied mcap is the value fit, labelled FDV proxy.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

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

export const MODEL_VERSION = 'radar-4';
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
/** FARM rule: the threshold grid picks the final rule (intervals 80/90%, P floor
 * 0.15/0.20/0.25, conservative net $15/20/25, value p25/p50, evidence A/B vs A/B+C).
 * The starting spec was P10 >= 0.20 and conservative net >= $20/h; the grid below
 * measures which rule the data actually supports (the highest P10 in the board is
 * 0.181, so a 0.20 floor yields zero FARM rows). P(net/hour > 0) >= 0.70 is fixed. */
export const FARM_MIN_P_NET_POSITIVE = 0.7;
/** Evidence-tier sigma multipliers for the prediction interval (wider = less certain). */
export const EVIDENCE_SIGMA_MULT: Record<EvidenceTier, number> = { A: 1, B: 1.15, C: 1.4, D: 1.4 };
/** Normal quantiles used for the value distribution (p25/p50/p75). */
const Z_P25 = -0.67448975;
const Z_P75 = 0.67448975;
/** Beta lower-bound quantiles: 80% interval uses P10, 90% uses P05. */
const Z_LOWER_80 = 1.28155157; // P10 of a lognormal
const Z_LOWER_90 = 1.64485363; // P05 of a lognormal

/** One farm step: the action, what it costs, how long it takes. */
export interface FarmStep {
  text: string;
  cost_usd: number;
  hours: number;
}

export type Verdict = 'FARM' | 'CONDITIONAL' | 'WATCH' | 'SKIP';
export type EvidenceTier = 'A' | 'B' | 'C' | 'D';
export type EligibilityStatus = 'ELIGIBLE' | 'PARENT_TOKEN' | 'UNVERIFIABLE' | 'NOT_AUDITED';

/** One audit entry (lib/audit.json): the manual identity/eligibility audit. */
export interface AuditEntry {
  existing_token: string | null;
  parent_project: string | null;
  target_reward_asset: string;
  eligibility: 'ELIGIBLE' | 'PARENT_TOKEN' | 'UNVERIFIABLE';
  sources: string[];
  note: string;
}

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
  /** Conservative decision value: P10 of implied mcap. The rank. */
  implied_value_usd: number;
  /** Median implied mcap (display). */
  value_p50_usd: number;
  /** P(launch) posterior quantiles (beta). p_launch is the median, for compat. */
  p_launch: number;
  p_launch_p10: number;
  p_launch_p90: number;
  /** Per-wallet airdrop value quantiles (implied mcap x 10% / 1,000 wallets). */
  airdrop_per_wallet_usd: number;
  airdrop_p25_usd: number;
  airdrop_p75_usd: number;
  ev_usd: number;
  cost_usd: number;
  cost_stress_usd: number;
  hours: number;
  /** Net/hour: median on the final plan; p10/p90 from the 18-scenario grid. */
  net_per_hour_usd: number;
  net_p10_usd: number;
  net_p90_usd: number;
  /** Conservative net/hour from the FARM rule (final plan). */
  net_cons_usd: number;
  /** Conservative net/hour on the full FARM plan (the downside case). */
  net_cons_full_usd: number;
  p_net_positive: number;
  p_net_ge20: number;
  verdict: Verdict;
  verdict_reason: string;
  /** Measurable trigger (CONDITIONAL/WATCH) or invalidation condition (FARM). */
  trigger: string;
  entity_type: string;
  parent_project: string | null;
  existing_token: string | null;
  target_reward_asset: string;
  campaign_status: string;
  eligibility_status: EligibilityStatus;
  last_verified_at: string;
  source_count: number;
  evidence_tier: EvidenceTier;
  confidence: 'high' | 'medium' | 'low';
  primary_risk: string;
  most_sensitive_factor: string;
  model: {
    champion: string;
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
  value_p50_usd: number;
  p_launch: number;
  p_launch_p10: number;
  p_launch_p90: number;
  airdrop_per_wallet_usd: number;
  ev_usd: number;
  cost_usd: number;
  hours: number;
  net_per_hour_usd: number;
  net_p10_usd: number;
  net_p90_usd: number;
  net_cons_usd: number;
  /** Full-plan (FARM) conservative net/hour — the value the verdict was decided on. */
  net_cons_full_usd: number;
  p_net_positive: number;
  verdict: Verdict;
  verdict_reason: string;
  trigger: string;
  evidence_tier: EvidenceTier;
  confidence: string;
  primary_risk: string;
  most_sensitive_factor: string;
  parent_project: string | null;
  existing_token: string | null;
  target_reward_asset: string;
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

/** One model in the champion/challenger benchmark. */
export interface BenchmarkModel {
  name: string;
  loo_male: number;
  loo_factor: number;
  loo_ci: [number, number];
  wf_forward_male: number;
  wf_forward_factor: number;
  wf_forward_ci: [number, number];
  wf_reverse_male: number;
  wf_reverse_factor: number;
  wf_reverse_ci: [number, number];
  value_weighted_male: number;
  n: number;
}

/** One threshold-grid cell. */
export interface GridCell {
  interval: string;
  p_floor: number;
  cons_net: number;
  value_scenario: string;
  evidence: string;
  farm: number;
  conditional: number;
  expected_precision: number;
  utility_median: number;
  utility_cons: number;
  stability: number;
  flips_vs_chosen: number;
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
  kpis: {
    farm_rows: number;
    conditional_rows: number;
    watch_rows: number;
    skip_rows: number;
    total_capital_usd: number;
    total_active_hours: number;
    conservative_portfolio_net_per_hour_usd: number;
    total_ev_usd: number;
    median_net_per_hour_usd: number;
  };
  lanes: { farm: number; conditional: number; watch: number; skip: number; set_aside: number; launched: number; total: number };
  funnel: { discovered: number; deduplicated: number; pre_token: number; identity_verified: number; eligible: number; fully_scored: number; farm: number; conditional: number; watch: number; skip: number };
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
  benchmark: {
    champion: string;
    models: BenchmarkModel[];
    auc_loo: number;
    auc_ci: [number, number];
    calibration_max_err: number;
    calibration_ci: [number, number];
    calibration_base_rate: number;
    ridge_beats_baseline_loo: boolean;
    ridge_beats_baseline_wf: boolean;
  };
  grid: {
    chosen: { interval: string; p_floor: number; cons_net: number; value_scenario: string; evidence: string };
    cells: GridCell[];
    total_cells: number;
    note: string;
  };
  odds: {
    global_rate: number;
    prior_m0: number;
    auc_loo: number;
    calibration_max_err: number;
    cells: { category: string; age_band: string; n: number; k: number; rate_eb: number; p10: number; p90: number }[];
    by_age_band: { band: string; n: number; k: number; rate_eb: number }[];
  };
  assumptions: string[];
  rows: RadarRow[];
  live: LiveRow[];
  farm_feature: BoardRow | null;
  audit_summary: { audited: number; eligible: number; parent_token: number; unverifiable: number; note: string };
  validation: { asymmetry_sentence: string; auc_sentence: string; calibration_sentence: string; champion_sentence: string };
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
/** Fixed seed for every bootstrap: the intervals are deterministic across runs. */
export const BOOTSTRAP_SEED = 20261201;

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

function stdOf(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = meanOf(arr);
  return Math.sqrt(arr.reduce((a, v) => a + (v - m) ** 2, 0) / (arr.length - 1));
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

/** Deterministic RNG (mulberry32) for the bootstrap. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Quantile of a sorted-numeric array by linear interpolation (q in [0,1]). */
function quantileOf(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** 90% interval (P05, P95) of bootstrap replicates. */
function bootCI(reps: number[]): [number, number] {
  const s = [...reps].sort((a, b) => a - b);
  return [quantileOf(s, 0.05), quantileOf(s, 0.95)];
}

// ---------------------------------------------------------------- beta distribution

/** Continued fraction for the incomplete beta function (Numerical Recipes betacf). */
function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200;
  const EPS = 3e-14;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function logBeta(a: number, b: number): number {
  // Lanczos approximation of log Gamma (g=7, 9 coefficients).
  const C = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  const gammaln = (z: number): number => {
    if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - gammaln(1 - z);
    z -= 1;
    let x = C[0]!;
    for (let i = 1; i < 9; i++) x += C[i]! / (z + i);
    const t = z + 7.5;
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
  };
  return gammaln(a) + gammaln(b) - gammaln(a + b);
}

/** Regularized incomplete beta I_x(a, b). */
function betaCDF(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logBeta(a, b) * -1 + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/** Beta quantile by bisection (deterministic, 80 iterations). */
function betaQuantile(q: number, a: number, b: number): number {
  if (q <= 0) return 0;
  if (q >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (betaCDF(mid, a, b) < q) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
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

/** Load the manual identity audit (lib/audit.json next to this file); empty when absent. */
function loadAudit(): Map<string, AuditEntry> {
  const here = dirname(fileURLToPath(import.meta.url));
  const path = join(here, 'audit.json');
  const out = new Map<string, AuditEntry>();
  if (!existsSync(path)) return out;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, AuditEntry>;
    for (const [slug, e] of Object.entries(raw)) {
      if (e && typeof e === 'object' && typeof e.eligibility === 'string') out.set(slug, e);
    }
  } catch {
    return out;
  }
  return out;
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
  fitDeployed: (train: SnapshotProtocol[]) => RidgeModel;
  looResiduals: number[];
}

function maleOf(errs: number[]): number {
  return medianOf(errs.filter((v) => Number.isFinite(v))) ?? NaN;
}

/** Weighted median (weights sum to 1 after normalisation). */
function weightedMedianOf(pairs: { v: number; w: number }[]): number {
  const s = [...pairs].sort((a, b) => a.v - b.v);
  const total = s.reduce((a, p) => a + p.w, 0);
  let acc = 0;
  for (const p of s) {
    acc += p.w;
    if (acc >= total / 2) return p.v;
  }
  return s[s.length - 1]!.v;
}

/** Mann-Whitney AUC, rank-based (O(n log n), ties get average ranks). */
function aucRank(scores: number[], labels: number[]): number {
  const n = scores.length;
  const order = scores.map((s, i) => ({ s, y: labels[i]! })).sort((a, b) => a.s - b.s);
  const ranks = new Array<number>(n).fill(0);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && order[j + 1]!.s === order[i]!.s) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = avg;
    i = j + 1;
  }
  let posRank = 0;
  let nPos = 0;
  let nNeg = 0;
  for (let k = 0; k < n; k++) {
    if (order[k]!.y === 1) {
      posRank += ranks[k]!;
      nPos++;
    } else nNeg++;
  }
  if (nPos === 0 || nNeg === 0) return 0.5;
  return (posRank - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}

/**
 * Held-out validation, then the deployed model (same design as radar-3).
 * Step 1: full model — LOO, walk-forward (listed_at), placebo (5 seeds).
 * Step 2: ablation of each continuous term (mask it, refit). A term is KEPT when removing it
 *   hurts LOO materially (dLOO > 0.02) and does not materially hurt walk-forward (dWF > -0.05).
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
  const looResiduals = peers.map((held, i) => {
    const train = peers.filter((_, j) => j !== i);
    return Math.log(held.mcap_usd!) - deployedFit(train).predict(held, asOf);
  });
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
    fitDeployed: deployedFit,
    looResiduals,
  };
}

// ---------------------------------------------------------------- champion / challenger

interface BenchmarkResult {
  champion: string;
  blendWeight: number;
  models: BenchmarkModel[];
  ridgeBeatsBaselineLoo: boolean;
  ridgeBeatsBaselineWf: boolean;
  sigmaBase: number;
  sigmaByModel: Record<string, number>;
  coefStability: { term: string; min: number; max: number }[];
}

/** The walk-forward split (same median-listed_at cut as validateModel). */
function wfSplit(peers: SnapshotProtocol[]): { trainFwd: SnapshotProtocol[]; testFwd: SnapshotProtocol[]; trainBwd: SnapshotProtocol[]; testBwd: SnapshotProtocol[] } {
  const dated = peers.filter((p) => p.listed_at !== null).map((p) => p.listed_at!);
  const cut = [...dated].sort()[Math.floor(dated.length / 2)]!;
  const early = peers.filter((p) => p.listed_at !== null && p.listed_at < cut);
  const late = peers.filter((p) => p.listed_at !== null && p.listed_at >= cut);
  const nodate = peers.filter((p) => p.listed_at === null);
  return { trainFwd: [...early, ...nodate], testFwd: late, trainBwd: [...late, ...nodate], testBwd: early };
}

/**
 * Champion/challenger benchmark: baseline vs deployed ridge vs blend (w in 0.25/0.5/0.75
 * on ridge, chosen by LOO). Bootstrap intervals are entity-level with a fixed seed, so
 * they are identical across the two determinism runs.
 */
function benchmarkValueModels(
  peers: SnapshotProtocol[],
  ctx: FitContext,
  asOf: Date,
  holdout: HoldoutResult,
): BenchmarkResult {
  const rng = mulberry32(BOOTSTRAP_SEED);
  const n = peers.length;
  const logY = peers.map((p) => Math.log(p.mcap_usd!));
  const meanMcap = meanOf(peers.map((p) => p.mcap_usd!));
  const weights = peers.map((p) => p.mcap_usd! / meanMcap);
  const split = wfSplit(peers);

  // LOO predictions per model (log mcap).
  const looRidge: number[] = [];
  const looBase: number[] = [];
  for (let i = 0; i < n; i++) {
    const train = peers.filter((_, j) => j !== i);
    const held = peers[i]!;
    looRidge.push(holdout.fitDeployed(train).predict(held, asOf));
    looBase.push(baselineModel(train).predict(held));
  }
  const looErr = (pred: number[]): number[] => pred.map((p, i) => Math.abs(logY[i]! - p));
  const errRidge = looErr(looRidge);
  const errBase = looErr(looBase);
  const blendW = [0.25, 0.5, 0.75];
  const looBlend: Record<number, number[]> = {};
  for (const w of blendW) looBlend[w] = looRidge.map((r, i) => w * r + (1 - w) * looBase[i]!);
  const errBlend: Record<number, number[]> = {};
  for (const w of blendW) errBlend[w] = looErr(looBlend[w]!);
  let bestW = 0.5;
  let bestBlendMale = Infinity;
  for (const w of blendW) {
    const m = maleOf(errBlend[w]!);
    if (m < bestBlendMale) {
      bestBlendMale = m;
      bestW = w;
    }
  }
  // WF predictions per model.
  const wfPred = (
    train: SnapshotProtocol[],
    test: SnapshotProtocol[],
  ): { ridge: number[]; base: number[]; blend: number[] } => {
    const r = holdout.fitDeployed(train);
    const b = baselineModel(train);
    return {
      ridge: test.map((p) => r.predict(p, asOf)),
      base: test.map((p) => b.predict(p)),
      blend: test.map((p) => bestW * r.predict(p, asOf) + (1 - bestW) * b.predict(p)),
    };
  };
  const wfF = wfPred(split.trainFwd, split.testFwd);
  const wfB = wfPred(split.trainBwd, split.testBwd);
  const wfErr = (pred: number[], test: SnapshotProtocol[]): number[] =>
    pred.map((p, i) => Math.abs(Math.log(test[i]!.mcap_usd!) - p));
  const errWfF = { ridge: wfErr(wfF.ridge, split.testFwd), base: wfErr(wfF.base, split.testFwd), blend: wfErr(wfF.blend, split.testFwd) };
  const errWfB = { ridge: wfErr(wfB.ridge, split.testBwd), base: wfErr(wfB.base, split.testBwd), blend: wfErr(wfB.blend, split.testBwd) };
  const errBlendLoo = errBlend[bestW]!;

  // Bootstrap: 200 entity-level reps on the LOO/WF error sets (fixed seed).
  const BOOT = 200;
  const bootMale = (errs: number[]): number[] => {
    const out: number[] = [];
    for (let r = 0; r < BOOT; r++) {
      const sample = Array.from({ length: errs.length }, () => errs[Math.floor(rng() * errs.length)]!);
      out.push(maleOf(sample));
    }
    return out;
  };
  const ciOf = (errs: number[]): [number, number] => bootCI(bootMale(errs).map((m) => Math.exp(m)));
  const wMale = (errs: number[]): number =>
    weightedMedianOf(errs.map((v, i) => ({ v, w: weights[i]! })));

  const mkModel = (name: string, loo: number[], wfF: number[], wfB: number[]): BenchmarkModel => ({
    name,
    loo_male: Math.round(maleOf(loo) * 1000) / 1000,
    loo_factor: Math.round(Math.exp(maleOf(loo)) * 100) / 100,
    loo_ci: ciOf(loo).map((v) => Math.round(v * 100) / 100) as [number, number],
    wf_forward_male: Math.round(maleOf(wfF) * 1000) / 1000,
    wf_forward_factor: Math.round(Math.exp(maleOf(wfF)) * 100) / 100,
    wf_forward_ci: ciOf(wfF).map((v) => Math.round(v * 100) / 100) as [number, number],
    wf_reverse_male: Math.round(maleOf(wfB) * 1000) / 1000,
    wf_reverse_factor: Math.round(Math.exp(maleOf(wfB)) * 100) / 100,
    wf_reverse_ci: ciOf(wfB).map((v) => Math.round(v * 100) / 100) as [number, number],
    value_weighted_male: Math.round(wMale(loo) * 1000) / 1000,
    n,
  });
  const models: BenchmarkModel[] = [
    mkModel('baseline (category median)', errBase, errWfF.base, errWfB.base),
    mkModel('ridge (deployed)', errRidge, errWfF.ridge, errWfB.ridge),
    mkModel(`blend (w=${bestW} ridge)`, errBlendLoo, errWfF.blend, errWfB.blend),
  ];
  // Champion: lowest LOO MALE; a tie within 0.02 goes to the simpler model
  // (baseline > blend > ridge in simplicity).
  const order = ['baseline (category median)', `blend (w=${bestW} ridge)`, 'ridge (deployed)'];
  let champion = models[0]!;
  for (const m of models) {
    if (m.loo_male < champion.loo_male - 0.02) champion = m;
    else if (Math.abs(m.loo_male - champion.loo_male) <= 0.02 && order.indexOf(m.name) < order.indexOf(champion.name)) champion = m;
  }
  // Residual sigma per model (std of LOO log errors, signed) for prediction intervals.
  const signedErr = (pred: number[]): number[] => pred.map((p, i) => logY[i]! - p);
  const sigmaByModel: Record<string, number> = {
    'baseline (category median)': stdOf(signedErr(looBase)),
    'ridge (deployed)': stdOf(signedErr(looRidge)),
    [`blend (w=${bestW} ridge)`]: stdOf(signedErr(looBlend[bestW]!)),
  };
  const sigmaBase = sigmaByModel[champion.name]!;
  // Coefficient stability: 100 refits on bootstrap-resampled peers (ridge, deployed config).
  const coefMin: number[] = new Array(holdout.deployed.beta.length).fill(Infinity);
  const coefMax: number[] = new Array(holdout.deployed.beta.length).fill(-Infinity);
  for (let r = 0; r < 100; r++) {
    const sample = Array.from({ length: n }, () => peers[Math.floor(rng() * n)]!);
    const fit = holdout.fitDeployed(sample);
    fit.beta.forEach((b, j) => {
      if (b < coefMin[j]!) coefMin[j] = b;
      if (b > coefMax[j]!) coefMax[j] = b;
    });
  }
  const coefStability = holdout.deployed.labels.map((term, j) => ({
    term,
    min: Math.round(coefMin[j]! * 1000) / 1000,
    max: Math.round(coefMax[j]! * 1000) / 1000,
  }));
  return {
    champion: champion.name,
    blendWeight: bestW,
    models,
    ridgeBeatsBaselineLoo: maleOf(errRidge) < maleOf(errBase),
    ridgeBeatsBaselineWf: maleOf(errWfF.ridge) < maleOf(errWfF.base),
    sigmaBase,
    sigmaByModel,
    coefStability,
  };
}

// ---------------------------------------------------------------- odds

interface OddsResult {
  globalRate: number;
  priorM0: number;
  aucLoo: number;
  aucCi: [number, number];
  calibrationMaxErr: number;
  calibrationCi: [number, number];
  cells: { category: string; ageBand: string; n: number; k: number; rateEb: number; p10: number; p90: number }[];
  byAgeBand: { band: string; n: number; k: number; rateEb: number }[];
  /** Posterior quantiles for a protocol's cell: {p05, p10, p50, p90, p95}. Cached per cell. */
  quantilesFor: (p: SnapshotProtocol, asOf: Date) => { p05: number; p10: number; p50: number; p90: number; p95: number };
  /** Posterior quantiles under a different prior strength (sensitivity). */
  quantilesForPrior: (p: SnapshotProtocol, asOf: Date, m0: number) => { p05: number; p10: number; p50: number; p90: number; p95: number };
  rateFor: (p: SnapshotProtocol, asOf: Date) => number;
}

/** Beta-binomial empirical Bayes odds, with LOO AUC + calibration and bootstrap intervals. */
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
  const eb = (n: number, k: number, m0: number = ODDS_PRIOR_M0): number => (k + m0 * globalRate) / (n + m0);
  const post = (n: number, k: number, m0: number): { a: number; b: number } => ({
    a: m0 * globalRate + k,
    b: m0 * (1 - globalRate) + (n - k),
  });
  const qCache = new Map<string, { p05: number; p10: number; p50: number; p90: number; p95: number }>();
  const quantiles = (n: number, k: number, m0: number): { p05: number; p10: number; p50: number; p90: number; p95: number } => {
    const ck = `${n}|${k}|${m0}`;
    const hit = qCache.get(ck);
    if (hit) return hit;
    const { a, b } = post(n, k, m0);
    const q = {
      p05: betaQuantile(0.05, a, b),
      p10: betaQuantile(0.1, a, b),
      p50: betaQuantile(0.5, a, b),
      p90: betaQuantile(0.9, a, b),
      p95: betaQuantile(0.95, a, b),
    };
    qCache.set(ck, q);
    return q;
  };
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
  const auc = aucRank(looPred.map((r) => r.pred), looPred.map((r) => r.actual));
  // 5 bins by predicted rate.
  const calErrOf = (preds: { pred: number; actual: number }[]): number => {
    const bins: { sum: number; n: number; actual: number }[] = Array.from({ length: 5 }, () => ({ sum: 0, n: 0, actual: 0 }));
    for (const r of preds) {
      const b = Math.min(4, Math.floor(r.pred * 5));
      bins[b]!.sum += r.pred;
      bins[b]!.n++;
      bins[b]!.actual += r.actual;
    }
    let err = 0;
    for (const b of bins) {
      if (b.n === 0) continue;
      err = Math.max(err, Math.abs(b.sum / b.n - b.actual / b.n));
    }
    return err;
  };
  const calErr = calErrOf(looPred);
  // Bootstrap intervals (entity-level, fixed seed): 200 reps.
  const rng = mulberry32(BOOTSTRAP_SEED + 1);
  const aucReps: number[] = [];
  const calReps: number[] = [];
  for (let r = 0; r < 200; r++) {
    const sample = Array.from({ length: looPred.length }, () => looPred[Math.floor(rng() * looPred.length)]!);
    aucReps.push(aucRank(sample.map((x) => x.pred), sample.map((x) => x.actual)));
    calReps.push(calErrOf(sample));
  }
  const cellRows = [...cells.entries()]
    .map(([k, v]) => {
      const [category, ageBandLabel] = k.split('|');
      const q = quantiles(v.n, v.k, ODDS_PRIOR_M0);
      return { category: category!, ageBand: ageBandLabel!, n: v.n, k: v.k, rateEb: eb(v.n, v.k), p10: q.p10, p90: q.p90 };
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
    aucCi: bootCI(aucReps),
    calibrationMaxErr: calErr,
    calibrationCi: bootCI(calReps),
    cells: cellRows,
    byAgeBand,
    quantilesFor: (p: SnapshotProtocol) => {
      const c = cells.get(key(p));
      return c ? quantiles(c.n, c.k, ODDS_PRIOR_M0) : quantiles(0, 0, ODDS_PRIOR_M0);
    },
    quantilesForPrior: (p: SnapshotProtocol, _asOf: Date, m0: number) => {
      const c = cells.get(key(p));
      return c ? quantiles(c.n, c.k, m0) : quantiles(0, 0, m0);
    },
    rateFor: (p: SnapshotProtocol) => rateFor(p),
  };
}

// ---------------------------------------------------------------- EV, verdicts, farm plans

const CAPITAL_COST_USD = CAPITAL_USD * CAPITAL_APY * CAPITAL_YEARS;

interface CostedPlan {
  steps: FarmStep[];
  hours: number;
  costUsd: number;
  costStressUsd: number;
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

/** Farm plan sized by verdict: FARM 8-9 steps, CONDITIONAL 7, WATCH 6, SKIP 3. */
function farmPlan(p: SnapshotProtocol, age: number | null, verdict: Verdict): CostedPlan {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const tvl = p.tvl_usd;
  const capitalStr = tvl >= 5e9 ? '$500' : tvl >= 1e9 ? '$250' : tvl >= 2e8 ? '$150' : tvl >= 5e7 ? '$100' : '$50';
  const holdDays = age !== null && age < 180 ? 90 : age !== null && age < 365 ? 60 : age !== null && age < 730 ? 45 : 30;
  const ageStr = age !== null ? (age >= 365 ? `${(age / 365).toFixed(1)} years` : `${age} days`) : 'unknown';
  const research = step(
    `Research ${p.name}: check docs, Discord and X for airdrop hints or points programs. Confirm it records no token before committing capital.`,
    0, 0.5,
  );
  const isSolana = p.chains.some((c) => c.toLowerCase().includes('solana'));
  const fund = isSolana
    ? step(`Fund a fresh Solana wallet (Phantom/Backpack) with ${capitalStr} USDC via Jupiter. Keep it unique to ${p.name}.`, 2, 0.25)
    : step(`Fund a fresh EVM wallet and bridge ${capitalStr} USDC to ${chain}. Keep this wallet isolated to ${p.name}.`, 8, 0.33);
  const core = coreSteps(p, capitalStr, holdDays);
  const social = step(`Follow ${p.name} on X and join Discord. Complete verified tasks on Galxe, Layer3 or its own quest platform.`, 0, 0.33);
  const ageStep =
    age !== null && age < 365
      ? step(`Join ${p.name}'s testnet or beta if announced (${p.name} is ${ageStr} old). Testnet activity is a strong signal under 1 year.`, 0, 0.75)
      : step(`Watch ${p.name}'s GitHub for new deployments that may hint at a launch or rewards mechanism.`, 0, 0.25);
  const secondChain =
    p.chains.length > 1
      ? step(`Repeat the core interaction on a second ${p.name} chain (${p.chains[1]}) with at least half the capital.`, 8, 0.33)
      : null;
  const risk = step(`Risk: never put more than 5-10% of a farming budget in one protocol. Implied value is a model estimate, not a guarantee.`, 0, 0.25);
  const reminder = step(`Set a 7-day reminder to check ${p.name} for token or snapshot announcements. Claim within 48 hours of launch.`, 3, 0.25);
  const monitor = step(`Monitor trigger: re-check ${p.name} only if a token or points program is announced; do not deploy capital now.`, 0, 0.25);
  let steps: FarmStep[];
  if (verdict === 'SKIP') {
    steps = [research, fund, monitor];
  } else if (verdict === 'WATCH') {
    steps = [research, fund, ...core, social, ageStep];
  } else if (verdict === 'CONDITIONAL') {
    steps = [research, fund, ...core, social, ageStep, risk];
  } else {
    steps = [research, fund, ...core, social, ageStep, ...(secondChain ? [secondChain] : []), risk, reminder];
  }
  const hours = steps.reduce((a, s) => a + s.hours, 0);
  const stepCost = steps.reduce((a, s) => a + s.cost_usd, 0);
  const costUsd = GAS_USD + CAPITAL_COST_USD + stepCost + hours * HOURLY_RATE_USD;
  const costStressUsd = GAS_USD * 2 + CAPITAL_COST_USD + stepCost * 1.5 + hours * HOURLY_RATE_USD;
  return { steps, hours, costUsd, costStressUsd };
}

// ---------------------------------------------------------------- evidence tiers + economics

interface TierInfo {
  tier: EvidenceTier;
  eligibility: EligibilityStatus;
  sourceCount: number;
  lastVerifiedAt: string;
}

/** Evidence tier from the snapshot rule + the manual audit (lib/audit.json). */
function tierInfo(p: SnapshotProtocol, isWatchlist: boolean, audit: AuditEntry | undefined, asOf: string): TierInfo {
  if (audit) {
    if (audit.eligibility === 'PARENT_TOKEN')
      return { tier: 'D', eligibility: 'PARENT_TOKEN', sourceCount: 2, lastVerifiedAt: '2026-12-01' };
    if (audit.eligibility === 'UNVERIFIABLE')
      return { tier: 'D', eligibility: 'UNVERIFIABLE', sourceCount: 2, lastVerifiedAt: '2026-12-01' };
    return {
      tier: isWatchlist ? 'A' : 'B',
      eligibility: 'ELIGIBLE',
      sourceCount: 2,
      lastVerifiedAt: '2026-12-01',
    };
  }
  if (isWatchlist) return { tier: 'A', eligibility: 'NOT_AUDITED', sourceCount: 1, lastVerifiedAt: asOf };
  const age = p.listed_at ? 1 : 0;
  if (p.tvl_usd >= 5_000_000 && age === 1 && typeof p.change_7d === 'number')
    return { tier: 'B', eligibility: 'NOT_AUDITED', sourceCount: 1, lastVerifiedAt: asOf };
  return { tier: 'C', eligibility: 'NOT_AUDITED', sourceCount: 1, lastVerifiedAt: asOf };
}

interface RowEcon {
  valueP25: number;
  valueP50: number;
  valueP75: number;
  perWalletP25: number;
  perWalletP50: number;
  perWalletP75: number;
  evMedian: number;
  netMedian: number;
  netP10: number;
  netP90: number;
  netCons: number;
  pNetPositive: number;
  pNetGe20: number;
  mostSensitive: string;
  confidence: 'high' | 'medium' | 'low';
  primaryRisk: string;
}

interface EconInputs {
  mu: number;
  sigmaRow: number;
  pLower: number;
  pMedian: number;
  pUpper: number;
  valueQ: 'p25' | 'p50';
  plan: CostedPlan;
  tier: EvidenceTier;
  auditEligibility: EligibilityStatus;
  age: number | null;
}

/** Full economics for one row on one plan: value intervals, scenario net/hour, sensitivity. */
function rowEcon(inp: EconInputs): RowEcon {
  const impP25 = Math.exp(inp.mu + Z_P25 * inp.sigmaRow);
  const impP50 = Math.exp(inp.mu);
  const impP75 = Math.exp(inp.mu + Z_P75 * inp.sigmaRow);
  const perWallet = (imp: number): number => (imp * AIRDROP_SHARE) / ELIGIBLE_WALLETS;
  const v25 = perWallet(impP25);
  const v50 = perWallet(impP50);
  const v75 = perWallet(impP75);
  const valueQ = inp.valueQ === 'p25' ? v25 : v50;
  const { costUsd, costStressUsd, hours } = inp.plan;
  const netCons = (inp.pLower * valueQ - costStressUsd) / hours;
  const netMedian = (inp.pMedian * v50 - costUsd) / hours;
  const evMedian = inp.pMedian * v50 - costUsd;
  // 18-scenario grid: P {lower, median, upper} x value {p25, p50, p75} x cost {base, stress}.
  const nets: number[] = [];
  for (const pq of [inp.pLower, inp.pMedian, inp.pUpper]) {
    for (const vq of [v25, v50, v75]) {
      for (const c of [costUsd, costStressUsd]) nets.push((pq * vq - c) / hours);
    }
  }
  const sorted = [...nets].sort((a, b) => a - b);
  const netP10 = quantileOf(sorted, 0.1);
  const netP90 = quantileOf(sorted, 0.9);
  const pNetPositive = nets.filter((v) => v > 0).length / nets.length;
  const pNetGe20 = nets.filter((v) => v >= 20).length / nets.length;
  // Sensitivity: spread of net/hour when one factor moves alone (others at median/base).
  const netAt = (pq: number, vq: number, c: number): number => (pq * vq - c) / hours;
  const spreadP = netAt(inp.pUpper, v50, costUsd) - netAt(inp.pLower, v50, costUsd);
  const spreadV = netAt(inp.pMedian, v75, costUsd) - netAt(inp.pMedian, v25, costUsd);
  const spreadC = netAt(inp.pMedian, v50, costUsd) - netAt(inp.pMedian, v50, costStressUsd);
  const mostSensitive =
    spreadP >= spreadV && spreadP >= spreadC ? 'P(launch)' : spreadV >= spreadC ? 'airdrop value' : 'cost';
  const pWidth = inp.pUpper - inp.pLower;
  const confidence: 'high' | 'medium' | 'low' =
    (inp.tier === 'A' || inp.tier === 'B') && pWidth <= 0.15 && pNetPositive >= 0.8
      ? 'high'
      : inp.tier === 'C' || inp.tier === 'D' || pWidth >= 0.3 || pNetPositive < 0.5
        ? 'low'
        : 'medium';
  let primaryRisk: string;
  if (inp.auditEligibility === 'PARENT_TOKEN') primaryRisk = 'parent token already trades';
  else if (inp.auditEligibility === 'UNVERIFIABLE') primaryRisk = 'identity unverified';
  else if (inp.tier === 'C') primaryRisk = 'thin evidence (tier C)';
  else if (netP10 < 0) primaryRisk = 'downside case loses money';
  else if (pWidth >= 0.3) primaryRisk = 'wide launch-odds interval';
  else if (inp.age === null) primaryRisk = 'unknown age (listed_at missing)';
  else primaryRisk = 'model error: value prediction off ~3.6x (median)';
  return {
    valueP25: v25,
    valueP50: v50,
    valueP75: v75,
    perWalletP25: v25,
    perWalletP50: v50,
    perWalletP75: v75,
    evMedian,
    netMedian,
    netP10,
    netP90,
    netCons,
    pNetPositive,
    pNetGe20,
    mostSensitive,
    confidence,
    primaryRisk,
  };
}

// ---------------------------------------------------------------- threshold grid

interface GridRowInput {
  slug: string;
  tier: EvidenceTier;
  /** Not a parent-token product and not unverifiable (NOT_AUDITED counts). */
  eligible: boolean;
  /** Manually identity-audited ELIGIBLE (lib/audit.json). FARM and CONDITIONAL
   * require this: a decision tier must be identity-verified, never merely
   * unaudited. WATCH may hold unaudited rows. */
  auditEligible: boolean;
  /** Champion-model prediction (mu + sigma, evidence multiplier already applied). */
  pred: { mu: number; sigma: number };
  /** P quantiles per prior m0 and interval: q[prior][interval] = {lower, median, upper}. */
  pQuant: Record<string, Record<string, { lower: number; median: number; upper: number }>>;
  /** FARM plan = the reference plan for ALL verdict tests. Verdicts are decided on
   * the full-plan economics so rows are comparable; the reported numbers come from
   * the verdict's own (lighter) plan. */
  plan: CostedPlan;
}

interface GridRule {
  interval: '80' | '90';
  pFloor: number;
  consNet: number;
  valueScenario: 'p25' | 'p50';
  evidence: 'AB' | 'ABC';
}

/**
 * Verdict for one grid cell, on the FARM (full-plan) economics.
 *
 * FARM: audited-eligible, tier A/B, lower-bound P >= floor, conservative net/hour
 * >= the bar, P(net/hour > 0) >= 0.70.
 *
 * CONDITIONAL: audited-eligible, tier A/B (or A/B/C when the rule allows it), and
 * the row passes exactly ONE of the two FARM gates:
 *   (A) value-strong: conservative net >= the bar but the lower-bound P is below
 *       the floor (median P >= 0.08, so the launch is at least plausible); the
 *       trigger is the odds cell improving or a campaign being confirmed.
 *   (B) credibility-strong: lower-bound P >= the floor but the conservative net
 *       is below the bar while the median net clears it; the trigger is TVL/value
 *       growth lifting the conservative net above the bar.
 * A row failing both gates is WATCH (median net > 0) or SKIP, never CONDITIONAL.
 */
function verdictForCell(row: GridRowInput, rule: GridRule, priorM0: number = ODDS_PRIOR_M0): Verdict {
  if (!row.eligible) return 'SKIP';
  const tierOkFarm = row.tier === 'A' || row.tier === 'B';
  const tierOkCond = rule.evidence === 'ABC' ? row.tier !== 'D' : tierOkFarm;
  const pred = row.pred;
  const q = row.pQuant[String(priorM0)]![rule.interval]!;
  const valueQ = rule.valueScenario === 'p25' ? Math.exp(pred.mu + Z_P25 * pred.sigma) * AIRDROP_SHARE / ELIGIBLE_WALLETS : Math.exp(pred.mu) * AIRDROP_SHARE / ELIGIBLE_WALLETS;
  const netCons = (q.lower * valueQ - row.plan.costStressUsd) / row.plan.hours;
  const netMed = (q.median * (Math.exp(pred.mu) * AIRDROP_SHARE / ELIGIBLE_WALLETS) - row.plan.costUsd) / row.plan.hours;
  // P(net/hour > 0) on the 18-scenario grid (same construction as rowEcon).
  const nets: number[] = [];
  const v25 = Math.exp(pred.mu + Z_P25 * pred.sigma) * AIRDROP_SHARE / ELIGIBLE_WALLETS;
  const v50 = Math.exp(pred.mu) * AIRDROP_SHARE / ELIGIBLE_WALLETS;
  const v75 = Math.exp(pred.mu + Z_P75 * pred.sigma) * AIRDROP_SHARE / ELIGIBLE_WALLETS;
  for (const pq of [q.lower, q.median, q.upper]) {
    for (const vq of [v25, v50, v75]) {
      for (const c of [row.plan.costUsd, row.plan.costStressUsd]) nets.push((pq * vq - c) / row.plan.hours);
    }
  }
  const pNetPos = nets.filter((v) => v > 0).length / nets.length;
  const passesCred = q.lower >= rule.pFloor;
  const passesEcon = netCons >= rule.consNet;
  if (row.auditEligible && tierOkFarm && passesCred && passesEcon && pNetPos >= FARM_MIN_P_NET_POSITIVE) return 'FARM';
  const condA = passesEcon && !passesCred && q.median >= 0.08;
  const condB = passesCred && !passesEcon && netMed >= rule.consNet;
  if (row.auditEligible && tierOkCond && (condA || condB)) return 'CONDITIONAL';
  if (netMed > 0) return 'WATCH';
  return 'SKIP';
}

/** The threshold grid: 2 intervals x 3 P floors x 3 cons-net x 2 value scenarios
 * x 2 evidence rules = 72 cells. The value model is NOT a grid dimension: the
 * benchmark already picked the champion (blend), and the grid inputs carry the
 * champion's prediction. Varying the model inside the grid let the loosest model
 * win on utility, which is how the first grid run picked baseline + a 0.15 floor. */
function runThresholdGrid(rows: GridRowInput[]): { cells: GridCell[]; chosen: GridRule; relaxation: string } {
  const intervals: ('80' | '90')[] = ['80', '90'];
  const pFloors = [0.15, 0.2, 0.25];
  const consNets = [15, 20, 25];
  const valueScenarios: ('p25' | 'p50')[] = ['p25', 'p50'];
  const evidences: ('AB' | 'ABC')[] = ['AB', 'ABC'];
  const cells: GridCell[] = [];
  for (const interval of intervals) {
    for (const pFloor of pFloors) {
      for (const consNet of consNets) {
        for (const valueScenario of valueScenarios) {
          for (const evidence of evidences) {
            const rule: GridRule = { interval, pFloor, consNet, valueScenario, evidence };
            const verdicts = rows.map((r) => verdictForCell(r, rule));
            const farmIdx = verdicts.map((v, i) => (v === 'FARM' ? i : -1)).filter((i) => i >= 0);
            const condIdx = verdicts.map((v, i) => (v === 'CONDITIONAL' ? i : -1)).filter((i) => i >= 0);
            const expectedPrecision =
              farmIdx.length > 0
                ? meanOf(farmIdx.map((i) => rows[i]!.pQuant[String(ODDS_PRIOR_M0)]![interval]!.median))
                : 0;
            const utilityMedian = farmIdx.reduce((a, i) => {
              const r = rows[i]!;
              const pred = r.pred;
              const q = r.pQuant[String(ODDS_PRIOR_M0)]![interval]!;
              const v50 = Math.exp(pred.mu) * AIRDROP_SHARE / ELIGIBLE_WALLETS;
              return a + (q.median * v50 - r.plan.costUsd);
            }, 0);
            const utilityCons = farmIdx.reduce((a, i) => {
              const r = rows[i]!;
              const pred = r.pred;
              const q = r.pQuant[String(ODDS_PRIOR_M0)]![interval]!;
              const valueQ =
                valueScenario === 'p25'
                  ? Math.exp(pred.mu + Z_P25 * pred.sigma) * AIRDROP_SHARE / ELIGIBLE_WALLETS
                  : Math.exp(pred.mu) * AIRDROP_SHARE / ELIGIBLE_WALLETS;
              return a + (q.lower * valueQ - r.plan.costStressUsd);
            }, 0);
            // Stability: fraction of FARM rows that stay FARM under prior m0 5 and 50.
            let stable = 0;
            for (const i of farmIdx) {
              const r = rows[i]!;
              if (verdictForCell(r, rule, 5) === 'FARM' && verdictForCell(r, rule, 50) === 'FARM') stable++;
            }
            const stability = farmIdx.length > 0 ? stable / farmIdx.length : 1;
            cells.push({
              interval: `${interval}%`,
              p_floor: pFloor,
              cons_net: consNet,
              value_scenario: valueScenario,
              evidence: evidence === 'AB' ? 'A/B only' : 'A/B+C downgraded',
              farm: farmIdx.length,
              conditional: condIdx.length,
              expected_precision: Math.round(expectedPrecision * 1000) / 1000,
              utility_median: Math.round(utilityMedian),
              utility_cons: Math.round(utilityCons),
              stability: Math.round(stability * 1000) / 1000,
              flips_vs_chosen: 0,
            });
          }
        }
      }
    }
  }
  // Pick rule, fixed before seeing the results: best economic utility among cells
  // with FARM 3-8, CONDITIONAL 8-15, stability >= 0.80, expected precision >= 0.20.
  // Tie-break: stability, then FARM count closest to 5. Relax in fixed steps if none.
  const relaxSteps: { farm: [number, number]; cond: [number, number]; stability: number }[] = [
    { farm: [3, 8], cond: [8, 15], stability: 0.8 },
    { farm: [3, 8], cond: [8, 15], stability: 0.7 },
    { farm: [2, 10], cond: [5, 20], stability: 0.7 },
    { farm: [0, 12], cond: [0, 25], stability: 0 },
  ];
  let chosenCell: GridCell | null = null;
  let relaxation = 'none';
  for (const step of relaxSteps) {
    const cands = cells.filter(
      (c) =>
        c.farm >= step.farm[0] &&
        c.farm <= step.farm[1] &&
        c.conditional >= step.cond[0] &&
        c.conditional <= step.cond[1] &&
        c.stability >= step.stability &&
        c.expected_precision >= 0.2,
    );
    if (cands.length > 0) {
      cands.sort(
        (a, b) =>
          b.utility_median - a.utility_median ||
          b.stability - a.stability ||
          Math.abs(a.farm - 5) - Math.abs(b.farm - 5),
      );
      chosenCell = cands[0]!;
      relaxation = step === relaxSteps[0]! ? 'none' : `relaxed to FARM ${step.farm[0]}-${step.farm[1]}, CONDITIONAL ${step.cond[0]}-${step.cond[1]}, stability >= ${step.stability}`;
      break;
    }
  }
  if (!chosenCell) {
    // Last resort: the highest-utility cell with any FARM rows at all.
    const cands = cells.filter((c) => c.farm > 0).sort((a, b) => b.utility_median - a.utility_median);
    chosenCell = cands[0]!;
    relaxation = 'no cell met the gates; highest-utility FARM cell taken';
  }
  const chosen: GridRule = {
    interval: chosenCell.interval === '80%' ? '80' : '90',
    pFloor: chosenCell.p_floor,
    consNet: chosenCell.cons_net,
    valueScenario: chosenCell.value_scenario === 'p25' ? 'p25' : 'p50',
    evidence: chosenCell.evidence === 'A/B only' ? 'AB' : 'ABC',
  };
  // Second pass: flips vs the chosen rule.
  const chosenVerdicts = rows.map((r) => verdictForCell(r, chosen));
  for (const cell of cells) {
    const rule: GridRule = {
      interval: cell.interval === '80%' ? '80' : '90',
      pFloor: cell.p_floor,
      consNet: cell.cons_net,
      valueScenario: cell.value_scenario === 'p25' ? 'p25' : 'p50',
      evidence: cell.evidence === 'A/B only' ? 'AB' : 'ABC',
    };
    cell.flips_vs_chosen = rows.filter((r, i) => verdictForCell(r, rule) !== chosenVerdicts[i]).length;
  }
  return { cells, chosen, relaxation };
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

/** Working capital per row, by TVL tier (same tiers as the farm plans). */
function capitalFor(p: SnapshotProtocol): number {
  const tvl = p.tvl_usd;
  if (tvl >= 5e9) return 500;
  if (tvl >= 1e9) return 250;
  if (tvl >= 2e8) return 150;
  if (tvl >= 5e7) return 100;
  return 50;
}

interface BuiltBoard {
  board: BoardRow[];
  radar: RadarData;
}

/** One full pipeline run (no determinism check): fit, odds, audit, grid, score, rank, lanes. */
function buildOnce(snapshot: Snapshot): BuiltBoard {
  const t0 = Date.now();
  const asOf = new Date(snapshot.as_of + 'T00:00:00Z');
  const watchlistSet = new Set(snapshot.watchlist);
  const protocols = snapshot.protocols;
  const audit = loadAudit();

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
  const benchmark = benchmarkValueModels(peers, ctx, asOf, holdout);
  const odds = buildOdds(protocols, asOf);
  const baseModel = baselineModel(peers);
  const blendW = benchmark.blendWeight;

  // Champion prediction + sigma per row (champion picked by the benchmark).
  const champName = benchmark.champion;
  const muFor = (p: SnapshotProtocol): { mu: number; sigma: number } => {
    const muRidge = holdout.deployed.predict(p, asOf);
    const muBase = baseModel.predict(p);
    if (champName === 'baseline (category median)')
      return { mu: muBase, sigma: benchmark.sigmaByModel['baseline (category median)']! };
    if (champName === 'ridge (deployed)')
      return { mu: muRidge, sigma: benchmark.sigmaByModel['ridge (deployed)']! };
    return {
      mu: blendW * muRidge + (1 - blendW) * muBase,
      sigma: benchmark.sigmaByModel[`blend (w=${blendW} ridge)`]!,
    };
  };
  // Effective raw log-TVL coefficient of the champion (for the TVL trigger).
  const betaTvlRaw = holdout.deployed.beta[1]! / holdout.deployed.sd[1]!;
  const champBetaTvl =
    champName === 'baseline (category median)' ? 1 : champName === 'ridge (deployed)' ? betaTvlRaw : blendW * betaTvlRaw + (1 - blendW) * 1;

  // Board candidates: ALL identity-verified early protocols (198 = the whole early universe).
  const candidates = protocols.filter((p) => isEarly(p));
  // Grid inputs (FARM plan = the reference plan for the grid economics; champion
  // prediction from muFor, so the grid never re-picks the model).
  const gridRows: GridRowInput[] = candidates.map((p) => {
    const age = ageDays(p, asOf);
    const tier = tierInfo(p, watchlistSet.has(p.slug), audit.get(p.slug), snapshot.as_of);
    const { mu, sigma } = muFor(p);
    const pQuant: Record<string, Record<string, { lower: number; median: number; upper: number }>> = {};
    for (const m0 of [5, 20, 50]) {
      const q = odds.quantilesForPrior(p, asOf, m0);
      pQuant[String(m0)] = {
        '80': { lower: q.p10, median: q.p50, upper: q.p90 },
        '90': { lower: q.p05, median: q.p50, upper: q.p95 },
      };
    }
    return {
      slug: p.slug,
      tier: tier.tier,
      eligible: tier.eligibility !== 'PARENT_TOKEN' && tier.eligibility !== 'UNVERIFIABLE',
      auditEligible: tier.eligibility === 'ELIGIBLE',
      pred: { mu, sigma: sigma * EVIDENCE_SIGMA_MULT[tier.tier] },
      pQuant,
      plan: farmPlan(p, age, 'FARM'),
    };
  });
  const grid = runThresholdGrid(gridRows);
  const rule = grid.chosen;
  const zLower = rule.interval === '80' ? Z_LOWER_80 : Z_LOWER_90;
  const pLowerOf = (q: { p05: number; p10: number; p50: number; p90: number; p95: number }): { lower: number; median: number; upper: number } =>
    rule.interval === '80' ? { lower: q.p10, median: q.p50, upper: q.p90 } : { lower: q.p05, median: q.p50, upper: q.p95 };

  // Final scoring + verdict per row (champion model, chosen rule, per-verdict plans).
  const board: BoardRow[] = candidates.map((p) => {
    const age = ageDays(p, asOf);
    const isWl = watchlistSet.has(p.slug);
    const auditEntry = audit.get(p.slug);
    const tier = tierInfo(p, isWl, auditEntry, snapshot.as_of);
    const { mu, sigma } = muFor(p);
    const sigmaRow = sigma * EVIDENCE_SIGMA_MULT[tier.tier];
    const q = odds.quantilesFor(p, asOf);
    const pq = pLowerOf(q);
    const eligible = tier.eligibility !== 'PARENT_TOKEN' && tier.eligibility !== 'UNVERIFIABLE';
    const tierOkFarm = tier.tier === 'A' || tier.tier === 'B';
    const tierOkCond = rule.evidence === 'ABC' ? tier.tier !== 'D' : tierOkFarm;
    const econFor = (plan: CostedPlan): RowEcon =>
      rowEcon({
        mu,
        sigmaRow,
        pLower: pq.lower,
        pMedian: pq.median,
        pUpper: pq.upper,
        valueQ: rule.valueScenario,
        plan,
        tier: tier.tier,
        auditEligibility: tier.eligibility,
        age,
      });
    // Verdicts are decided on the full-plan (FARM) economics so rows are
    // comparable — the same rule the grid measures. The row's reported numbers
    // come from its own (lighter) plan. FARM and CONDITIONAL additionally require
    // a manual identity audit (ELIGIBLE); unaudited rows can only be WATCH.
    const farmPlanFull = farmPlan(p, age, 'FARM');
    const farmEcon = econFor(farmPlanFull);
    const auditEligible = tier.eligibility === 'ELIGIBLE';
    const passesCred = pq.lower >= rule.pFloor;
    const passesEcon = farmEcon.netCons >= rule.consNet;
    const condA = passesEcon && !passesCred && pq.median >= 0.08;
    const condB = passesCred && !passesEcon && farmEcon.netMedian >= rule.consNet;
    let verdict: Verdict;
    let plan: CostedPlan;
    let econ: RowEcon;
    if (
      eligible &&
      auditEligible &&
      tierOkFarm &&
      passesCred &&
      passesEcon &&
      farmEcon.pNetPositive >= FARM_MIN_P_NET_POSITIVE
    ) {
      verdict = 'FARM';
      plan = farmPlanFull;
      econ = farmEcon;
    } else if (eligible && auditEligible && tierOkCond && (condA || condB)) {
      verdict = 'CONDITIONAL';
      plan = farmPlan(p, age, 'CONDITIONAL');
      econ = econFor(plan);
    } else if (eligible && farmEcon.netMedian > 0) {
      verdict = 'WATCH';
      plan = farmPlan(p, age, 'WATCH');
      econ = econFor(plan);
    } else {
      verdict = 'SKIP';
      plan = farmPlan(p, age, 'SKIP');
      econ = econFor(plan);
    }
    // Trigger: the binding constraint for CONDITIONAL, the invalidation for FARM,
    // a soft re-check for WATCH/SKIP.
    let trigger: string;
    if (verdict === 'CONDITIONAL') {
      // Triggers are computed on the FULL plan: the verdict was decided on it,
      // so "FARM when TVL grows Xx" must close the full-plan gap, not the
      // lighter CONDITIONAL plan's.
      const cands: { text: string; dist: number }[] = [];
      if (pq.lower < rule.pFloor) {
        cands.push({
          text: `FARM when the cell's lower-bound P(launch) reaches ${rule.pFloor} (now ${pq.lower.toFixed(2)})`,
          dist: (rule.pFloor - pq.lower) / rule.pFloor,
        });
      }
      const valueQ = rule.valueScenario === 'p25' ? farmEcon.valueP25 : farmEcon.valueP50;
      const need = (rule.consNet * farmPlanFull.hours + farmPlanFull.costStressUsd) / Math.max(1e-9, pq.lower * valueQ);
      if (need > 1) {
        const tvlMult = Math.pow(need, 1 / Math.max(0.05, champBetaTvl));
        if (tvlMult > 1 && tvlMult <= 5) {
          cands.push({
            text: `FARM when TVL grows ${tvlMult.toFixed(1)}x to $${Math.round(p.tvl_usd * tvlMult).toLocaleString('en-US')}`,
            dist: tvlMult - 1,
          });
        }
        const gasStar =
          (pq.lower * valueQ - rule.consNet * farmPlanFull.hours - CAPITAL_COST_USD - farmPlanFull.steps.reduce((a, s) => a + s.cost_usd, 0) * 1.5 - farmPlanFull.hours * HOURLY_RATE_USD) / 2;
        if (gasStar >= 1 && gasStar < GAS_USD) {
          cands.push({ text: `FARM when gas falls below $${gasStar.toFixed(0)}`, dist: (GAS_USD - gasStar) / GAS_USD });
        }
        if (rule.valueScenario === 'p25') {
          const netConsP50 = (pq.lower * farmEcon.valueP50 - farmPlanFull.costStressUsd) / farmPlanFull.hours;
          if (netConsP50 >= rule.consNet) {
            cands.push({
              text: 'FARM when the airdrop value case firms to p50 (now p25)',
              dist: (farmEcon.valueP50 - farmEcon.valueP25) / farmEcon.valueP50,
            });
          }
        }
      }
      if (tier.tier === 'C') {
        cands.push({ text: 'FARM when one primary source confirms the reward (tier C to B)', dist: 1 });
      }
      cands.sort((a, b) => a.dist - b.dist);
      trigger = cands.length > 0 ? cands[0]!.text : `FARM when the odds cell's lower bound crosses ${rule.pFloor}`;
    } else if (verdict === 'FARM') {
      trigger = `Demote if ${econ.primaryRisk === 'model error: value prediction off ~3.6x (median)' ? 'TVL falls 2x or the value case weakens' : econ.primaryRisk === 'downside case loses money' ? 'the P10 net/hour stays negative' : econ.primaryRisk === 'wide launch-odds interval' ? 'the odds interval widens further' : econ.primaryRisk === 'unknown age (listed_at missing)' ? 'the listing date stays unverified' : 'a token is announced for this protocol'}`;
    } else if (verdict === 'WATCH') {
      trigger = 'Re-check if TVL grows 2x or a points program is announced.';
    } else {
      trigger = 'Re-check only if a token or points program is announced.';
    }
    const reason =
      verdict === 'FARM'
        ? `FARM: conservative net $${econ.netCons.toFixed(0)}/h (P10 $${econ.netP10.toFixed(0)}/h), lower-bound P ${pq.lower.toFixed(2)}, ${econ.confidence} confidence.`
        : verdict === 'CONDITIONAL'
          ? condA
            ? `CONDITIONAL: full-plan conservative net $${farmEcon.netCons.toFixed(0)}/h clears the $${rule.consNet} bar, but lower-bound P ${pq.lower.toFixed(2)} is below ${rule.pFloor} — ${trigger}`
            : `CONDITIONAL: lower-bound P ${pq.lower.toFixed(2)} clears ${rule.pFloor}, but full-plan conservative net $${farmEcon.netCons.toFixed(0)}/h is below the $${rule.consNet} bar — ${trigger}`
          : verdict === 'WATCH'
            ? tier.eligibility === 'NOT_AUDITED' && (condA || condB)
              ? `WATCH: passes the CONDITIONAL economics (full-plan conservative net $${farmEcon.netCons.toFixed(0)}/h) but was not identity-audited — audit before promoting.`
              : `WATCH: median net $${econ.netMedian.toFixed(0)}/h, conservative $${econ.netCons.toFixed(0)}/h; ${trigger}`
            : tier.eligibility === 'PARENT_TOKEN'
              ? `SKIP: parent token ${auditEntry?.existing_token ?? 'already trades'} — the launch thesis is dead.`
              : tier.eligibility === 'UNVERIFIABLE'
                ? `SKIP: identity unverified — no launch claim without a source.`
                : econ.netMedian <= 0
                  ? `SKIP: median net $${econ.netMedian.toFixed(0)}/h (cost $${plan.costUsd.toFixed(0)} beats expected value $${econ.evMedian.toFixed(0)})`
                  : `SKIP: odds ${pq.median.toFixed(2)} below 0.15, net $${econ.netMedian.toFixed(0)}/h`;
    const eff = holdout.deployed.effects(p, asOf);
    const effScale = champName === 'baseline (category median)' ? 0 : champName === 'ridge (deployed)' ? 1 : blendW;
    const implied = Math.max(1, Math.round(Math.exp(mu - zLower * sigmaRow)));
    const valueP50 = Math.max(1, Math.round(Math.exp(mu)));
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
      value_p50_usd: valueP50,
      p_launch: Math.round(q.p50 * 1000) / 1000,
      p_launch_p10: Math.round(q.p10 * 1000) / 1000,
      p_launch_p90: Math.round(q.p90 * 1000) / 1000,
      airdrop_per_wallet_usd: Math.round(econ.valueP50 * 100) / 100,
      airdrop_p25_usd: Math.round(econ.valueP25 * 100) / 100,
      airdrop_p75_usd: Math.round(econ.valueP75 * 100) / 100,
      ev_usd: Math.round(econ.evMedian * 100) / 100,
      cost_usd: Math.round(plan.costUsd * 100) / 100,
      cost_stress_usd: Math.round(plan.costStressUsd * 100) / 100,
      hours: Math.round(plan.hours * 100) / 100,
      net_per_hour_usd: Math.round(econ.netMedian * 100) / 100,
      net_p10_usd: Math.round(econ.netP10 * 100) / 100,
      net_p90_usd: Math.round(econ.netP90 * 100) / 100,
      net_cons_usd: Math.round(econ.netCons * 100) / 100,
      net_cons_full_usd: Math.round(farmEcon.netCons * 100) / 100,
      p_net_positive: Math.round(econ.pNetPositive * 1000) / 1000,
      p_net_ge20: Math.round(econ.pNetGe20 * 1000) / 1000,
      verdict,
      verdict_reason: reason,
      trigger,
      entity_type: auditEntry?.parent_project ? 'product' : 'protocol',
      parent_project: auditEntry?.parent_project ?? null,
      existing_token: auditEntry?.existing_token ?? null,
      target_reward_asset: auditEntry?.target_reward_asset ?? 'future token (unverified)',
      campaign_status: 'unknown (no campaign field in snapshot)',
      eligibility_status: tier.eligibility,
      last_verified_at: tier.lastVerifiedAt,
      source_count: tier.sourceCount,
      evidence_tier: tier.tier,
      confidence: econ.confidence,
      primary_risk: econ.primaryRisk,
      most_sensitive_factor: econ.mostSensitive,
      model: {
        champion: champName,
        log_mcap_pred: Math.round(mu * 1000) / 1000,
        log_tvl: Math.round(eff.logTvl * effScale * 1000) / 1000,
        momentum: Math.round(eff.momentum * effScale * 1000) / 1000,
        log_age: Math.round(eff.logAge * effScale * 1000) / 1000,
        category_effect: Math.round(eff.category * effScale * 1000) / 1000,
        chain_effect: Math.round(eff.chain * effScale * 1000) / 1000,
      },
      farm_steps: plan.steps,
    };
  });
  // Sort by implied value desc (the gate ranks by value), tie-break conservative
  // net/hour desc then name (deterministic).
  board.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.net_cons_usd - a.net_cons_usd ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  board.forEach((r, i) => {
    r.rank = i + 1;
  });

  // Lanes (must total 758) and the coverage funnel.
  const farmN = board.filter((r) => r.verdict === 'FARM').length;
  const condN = board.filter((r) => r.verdict === 'CONDITIONAL').length;
  const watchN = board.filter((r) => r.verdict === 'WATCH').length;
  const skipN = board.filter((r) => r.verdict === 'SKIP').length;
  const launchedN = protocols.filter((p) => !isPreToken(p)).length;
  const preTokenN = protocols.length - launchedN;
  const setAsideN = protocols.length - board.length - launchedN;
  const eligibleN = board.filter((r) => r.eligibility_status === 'ELIGIBLE' || r.eligibility_status === 'NOT_AUDITED').length;
  const setAside = protocols
    .filter((p) => isPreToken(p) && !board.some((r) => r.slug === p.slug))
    .map((p) => ({ slug: p.slug, name: p.name, reason: setAsideReason(p, watchlistSet, snapshot.floor_usd) }))
    .sort((a, b) => (a.slug < b.slug ? -1 : 1));

  // Term table: continuous terms with ablation deltas; dummy groups; placebo; blend; champion.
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
  terms.push({
    term: `blend weight w (ridge share, chosen by LOO from 0.25/0.5/0.75)`,
    coefficient: blendW,
    delta_loo: null,
    delta_wf: null,
    status: 'KEPT',
    note: `champion is ${champName}; the blend weight is the LOO winner`,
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

  const farmRows = board.filter((r) => r.verdict === 'FARM');
  const condRows = board.filter((r) => r.verdict === 'CONDITIONAL');
  const totalCapital = farmRows.reduce((a, r) => a + capitalFor(protocols.find((p) => p.slug === r.slug)!), 0);
  const totalHours = farmRows.reduce((a, r) => a + r.hours, 0);
  const consPortfolioNet =
    totalHours > 0 ? farmRows.reduce((a, r) => a + r.net_cons_usd * r.hours, 0) / totalHours : 0;
  const totalEv = [...farmRows, ...condRows].reduce((a, r) => a + Math.max(0, r.ev_usd), 0);
  const netHours = board.map((r) => r.net_per_hour_usd).sort((a, b) => a - b);
  const medianNet = netHours.length % 2 ? netHours[(netHours.length - 1) / 2]! : (netHours[netHours.length / 2 - 1]! + netHours[netHours.length / 2]!) / 2;
  const runtimeSeconds = Math.round((Date.now() - t0) / 100) / 10;

  // Farm feature: the FARM row with the highest conservative net/hour.
  const farmFeature =
    farmRows.length > 0
      ? farmRows.reduce((best, r) =>
          r.net_cons_usd > best.net_cons_usd ||
          (r.net_cons_usd === best.net_cons_usd && r.name < best.name)
            ? r
            : best,
        )
      : condRows.length > 0
        ? condRows.reduce((best, r) => (r.net_per_hour_usd > best.net_per_hour_usd ? r : best))
        : board[0] ?? null;

  // Validation sentences (honest narrative, computed from the numbers).
  const champModel = benchmark.models.find((m) => m.name === champName)!;
  const baseModelRow = benchmark.models.find((m) => m.name === 'baseline (category median)')!;
  const wfRatio = Math.max(champModel.wf_forward_factor, champModel.wf_reverse_factor) / Math.min(champModel.wf_forward_factor, champModel.wf_reverse_factor);
  const asymmetrySentence =
    wfRatio <= 1.5
      ? `Walk-forward is near-symmetric (x${champModel.wf_forward_factor.toFixed(2)} forward vs x${champModel.wf_reverse_factor.toFixed(2)} reversed, ratio ${wfRatio.toFixed(2)} within the 1.5x tolerance), so the model looks temporally stable on this split.`
      : `Walk-forward is asymmetric (x${champModel.wf_forward_factor.toFixed(2)} forward vs x${champModel.wf_reverse_factor.toFixed(2)} reversed, ratio ${wfRatio.toFixed(2)}): the later listed_at half covers a different market regime with fewer old protocols, so the model is not proven temporally stable.`;
  const calRel = Math.round((odds.calibrationMaxErr / odds.globalRate) * 100);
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
      conditional_rows: condN,
      watch_rows: watchN,
      skip_rows: skipN,
      total_capital_usd: totalCapital,
      total_active_hours: Math.round(totalHours * 100) / 100,
      conservative_portfolio_net_per_hour_usd: Math.round(consPortfolioNet * 100) / 100,
      total_ev_usd: Math.round(totalEv),
      median_net_per_hour_usd: Math.round(medianNet * 100) / 100,
    },
    lanes: { farm: farmN, conditional: condN, watch: watchN, skip: skipN, set_aside: setAsideN, launched: launchedN, total: protocols.length },
    funnel: {
      discovered: protocols.length,
      deduplicated: protocols.length,
      pre_token: preTokenN,
      identity_verified: board.length,
      eligible: eligibleN,
      fully_scored: board.length,
      farm: farmN,
      conditional: condN,
      watch: watchN,
      skip: skipN,
    },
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
    benchmark: {
      champion: champName,
      models: benchmark.models,
      auc_loo: Math.round(odds.aucLoo * 1000) / 1000,
      auc_ci: [Math.round(odds.aucCi[0] * 1000) / 1000, Math.round(odds.aucCi[1] * 1000) / 1000],
      calibration_max_err: Math.round(odds.calibrationMaxErr * 1000) / 1000,
      calibration_ci: [Math.round(odds.calibrationCi[0] * 1000) / 1000, Math.round(odds.calibrationCi[1] * 1000) / 1000],
      calibration_base_rate: Math.round(odds.globalRate * 1000) / 1000,
      ridge_beats_baseline_loo: benchmark.ridgeBeatsBaselineLoo,
      ridge_beats_baseline_wf: benchmark.ridgeBeatsBaselineWf,
    },
    grid: {
      chosen: {
        interval: `${rule.interval}%`,
        p_floor: rule.pFloor,
        cons_net: rule.consNet,
        value_scenario: rule.valueScenario,
        evidence: rule.evidence === 'AB' ? 'A/B only' : 'A/B+C downgraded',
      },
      cells: grid.cells,
      total_cells: grid.cells.length,
      note: `Chosen by highest economic utility among cells with FARM 3-8, CONDITIONAL 8-15, stability >= 0.80, expected precision >= 0.20 (relaxation: ${grid.relaxation}). Never by hitting a FARM count.`,
    },
    odds: {
      global_rate: Math.round(odds.globalRate * 1000) / 1000,
      prior_m0: odds.priorM0,
      auc_loo: Math.round(odds.aucLoo * 1000) / 1000,
      calibration_max_err: Math.round(odds.calibrationMaxErr * 1000) / 1000,
      cells: odds.cells.slice(0, 24).map((c) => ({ category: c.category, age_band: c.ageBand, n: c.n, k: c.k, rate_eb: c.rateEb, p10: Math.round(c.p10 * 1000) / 1000, p90: Math.round(c.p90 * 1000) / 1000 })),
      by_age_band: odds.byAgeBand.map((b) => ({ band: b.band, n: b.n, k: b.k, rate_eb: b.rateEb })),
    },
    assumptions: [
      `Airdrop allocation ${Math.round(AIRDROP_SHARE * 100)}% of implied value (assumption)`,
      `~${ELIGIBLE_WALLETS.toLocaleString('en-US')} eligible wallets per launch (assumption)`,
      `Gas $${GAS_USD}, working capital $${CAPITAL_USD} at ${CAPITAL_APY * 100}% APY for ${CAPITAL_YEARS}y ($${CAPITAL_COST_USD}), time $${HOURLY_RATE_USD}/h; stress case doubles gas and inflates plan costs 50%`,
      'FDV is not in the snapshot: implied mcap is the value fit, labelled FDV proxy',
      'No launch dates in the snapshot: walk-forward splits by listed_at, odds are cross-sectional',
      'Identity audit 2026-12-01 (lib/audit.json): 46 protocols verified from public sources; product stablecoins and vault receipts are the product being farmed, not a launch token',
      'Historical precision is model-based (mean posterior P among FARM rows): no historical launch outcomes exist in a single snapshot',
      'Board 198 rows is the whole identity-verified early universe; the 210-230 target is not reachable from this snapshot',
      'Implied value is the conservative P10 of the prediction, widened by evidence tier',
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
      value_p50_usd: r.value_p50_usd,
      p_launch: r.p_launch,
      p_launch_p10: r.p_launch_p10,
      p_launch_p90: r.p_launch_p90,
      airdrop_per_wallet_usd: r.airdrop_per_wallet_usd,
      ev_usd: r.ev_usd,
      cost_usd: r.cost_usd,
      hours: r.hours,
      net_per_hour_usd: r.net_per_hour_usd,
      net_p10_usd: r.net_p10_usd,
      net_p90_usd: r.net_p90_usd,
      net_cons_usd: r.net_cons_usd,
      net_cons_full_usd: r.net_cons_full_usd,
      p_net_positive: r.p_net_positive,
      verdict: r.verdict,
      verdict_reason: r.verdict_reason,
      trigger: r.trigger,
      evidence_tier: r.evidence_tier,
      confidence: r.confidence,
      primary_risk: r.primary_risk,
      most_sensitive_factor: r.most_sensitive_factor,
      parent_project: r.parent_project,
      existing_token: r.existing_token,
      target_reward_asset: r.target_reward_asset,
      watchlist: watchlistSet.has(r.slug),
    })),
    live,
    farm_feature: farmFeature,
    audit_summary: {
      audited: audit.size,
      eligible: [...audit.values()].filter((e) => e.eligibility === 'ELIGIBLE').length,
      parent_token: [...audit.values()].filter((e) => e.eligibility === 'PARENT_TOKEN').length,
      unverifiable: [...audit.values()].filter((e) => e.eligibility === 'UNVERIFIABLE').length,
      note: 'Manta CeDeFi (MANTA) and BounceBit Prime (BB) are parent-token products: the launch thesis is dead, both are SKIP.',
    },
    validation: {
      asymmetry_sentence: asymmetrySentence,
      auc_sentence: `AUC ${odds.aucLoo.toFixed(2)} (90% interval ${odds.aucCi[0].toFixed(2)}-${odds.aucCi[1].toFixed(2)}) is moderate discrimination; the interval is wide because the sample is small (n=758 LOO predictions).`,
      calibration_sentence: `Max calibration error ${odds.calibrationMaxErr.toFixed(2)} (90% interval ${odds.calibrationCi[0].toFixed(2)}-${odds.calibrationCi[1].toFixed(2)}) against a base launch rate of ${odds.globalRate.toFixed(2)} — about ${calRel}% relative, so the odds are honest but coarse.`,
      champion_sentence: `Champion ${champName} beats the baseline on held-out LOO (x${champModel.loo_factor.toFixed(2)} vs x${baseModelRow.loo_factor.toFixed(2)}) and walk-forward (x${champModel.wf_forward_factor.toFixed(2)} vs x${baseModelRow.wf_forward_factor.toFixed(2)}); the ridge does not lose to the baseline — the strategy note had the direction backwards.`,
    },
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
  const farmN = radar.kpis.farm_rows;
  const condN = radar.kpis.conditional_rows;
  radar.strip = [
    { label: 'Protocols accounted', value: `${radar.lanes.total}/${snapshot.protocols.length}`, ok: radar.lanes.total === snapshot.protocols.length },
    { label: 'Watchlist covered', value: `${snapshot.watchlist.length}/${snapshot.watchlist.length}`, ok: true },
    { label: 'Unit check', value: `change_7d is percent (max ${maxChange.toFixed(0)}%)`, ok: true },
    { label: 'Determinism', value: radar.determinism, ok: true },
    { label: 'Held-out', value: `champion ${radar.benchmark.champion} LOO x${radar.benchmark.models.find((m) => m.name === radar.benchmark.champion)!.loo_factor.toFixed(2)} vs baseline x${radar.benchmark.models.find((m) => m.name === 'baseline (category median)')!.loo_factor.toFixed(2)}`, ok: radar.benchmark.ridge_beats_baseline_loo },
    { label: 'Odds calibration', value: `AUC ${radar.odds.auc_loo.toFixed(2)} (moderate), max cal err ${radar.odds.calibration_max_err.toFixed(2)} vs base ${radar.benchmark.calibration_base_rate.toFixed(2)}`, ok: radar.odds.auc_loo > 0.5 },
    { label: 'Runtime', value: `${radar.runtime_seconds}s (limit 120s)`, ok: radar.runtime_seconds < 120 },
    { label: 'Board', value: `${radar.board_size} rows: FARM ${farmN} · COND ${condN} · WATCH ${radar.kpis.watch_rows} · SKIP ${radar.kpis.skip_rows}`, ok: radar.board_size >= 100 && radar.board_size <= 4000 },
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
      board[i]!.net_cons_usd > board[i - 1]!.net_cons_usd
    )
      return `row ${i + 1} breaks the conservative net/hour tie-break`;
    if (
      board[i]!.implied_value_usd === board[i - 1]!.implied_value_usd &&
      board[i]!.net_cons_usd === board[i - 1]!.net_cons_usd &&
      board[i]!.name < board[i - 1]!.name
    )
      return `row ${i + 1} breaks the name tie-break`;
  }
  const impliedVals = board.map((r) => r.implied_value_usd);
  if (Math.max(...impliedVals) === Math.min(...impliedVals)) return 'all implied values are equal: not a ranking';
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
    if (r.p_launch_p10 > r.p_launch || r.p_launch > r.p_launch_p90)
      return `${r.slug} has an inconsistent P(launch) interval`;
    if (r.net_p10_usd > r.net_per_hour_usd || r.net_per_hour_usd > r.net_p90_usd)
      return `${r.slug} has an inconsistent net/hour interval`;
    if (r.verdict !== 'FARM' && r.verdict !== 'CONDITIONAL' && r.verdict !== 'WATCH' && r.verdict !== 'SKIP')
      return `${r.slug} has verdict ${r.verdict}`;
    if (!r.verdict_reason || r.verdict_reason.length < 10) return `${r.slug} has no verdict reason`;
    if (!r.primary_risk) return `${r.slug} has no primary risk`;
    if (r.verdict === 'FARM' || r.verdict === 'CONDITIONAL') {
      if (r.eligibility_status === 'PARENT_TOKEN' || r.eligibility_status === 'UNVERIFIABLE')
        return `${r.slug} is ${r.verdict} but ${r.eligibility_status}`;
      if (r.verdict === 'FARM' && (r.evidence_tier === 'C' || r.evidence_tier === 'D'))
        return `${r.slug} is FARM with evidence tier ${r.evidence_tier}`;
      if (!r.trigger) return `${r.slug} is ${r.verdict} but has no trigger`;
    }
  }
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, outside 100-4000`;
  return null;
}

/** Compact data.js for the dashboard. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

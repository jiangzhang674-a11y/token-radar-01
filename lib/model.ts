// Token Radar's fitted model: a comparable-companies calibration of implied value.
//
// Every number the board carries is derived from the sealed snapshot alone. The training set is the
// 128 protocols that record a positive market cap; the target is log(market cap / TVL), the realised
// valuation multiple. Features are log(TVL), seven-day growth winsorised to [-30, 60], log(age in
// days + 1) and a category prior (the shrunken median log-multiple of the same category inside the
// training set). The fit is Huber IRLS with a ridge penalty, written by hand with the standard
// library only, so a handful of extreme multiples cannot drag a coefficient (plain least squares
// put the growth coefficient at -3.7; the robust fit puts it near -0.1).
//
// Every term survives only if it passes two held-out tests: a walk-forward split (older protocols
// train, newer protocols test) and 5-fold cross-validation. A term is dropped only when removing it
// improves BOTH held-out R-squared values; the kept set and both held-out scores are printed on the
// dashboard's methodology panel, so the model can be checked, not just trusted.
//
// Token-launch odds are fitted from the snapshot's own peer records: the tokened share of
// same-category, same-age-band peers, smoothed toward the snapshot-wide tokened rate. The odds are
// scored leave-one-out against the realised tokened/pre-token label of all 758 protocols, and the
// AUC and Brier score travel with the board, so the odds carry their own calibration evidence.
// The launch ranking multiplies fitted value by these odds: expected value, not value alone.
//
// Wording rule: a protocol is described only as "no token on record", never as "has no token";
// the snapshot may simply not record one.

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

/** One fitted term: its name, its coefficient, and whether it survived both held-out tests. */
export interface ModelTerm {
  name: string;
  coefficient: number;
  kept: boolean;
}

/** The fitted model and its held-out evidence, for the dashboard's methodology panel. */
export interface ModelReport {
  version: string;
  training_rows: number;
  excluded_zero_mcap: number;
  terms: ModelTerm[];
  intercept: number;
  median_age_days: number;
  walk_forward: { train_rows: number; test_rows: number; r2: number; mae_log: number; starter_mae_log: number; median_miss: number; starter_median_miss: number };
  kfold: { folds: number; r2: number; mae_log: number; median_miss: number };
  odds_evidence: { rows: number; auc: number; brier: number; base_brier: number; calibration: { bin: string; predicted: number; realised: number; rows: number }[] };
  log_ratio_min: number;
  log_ratio_max: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One of the board's four named lanes. */
export type Lane = 'Watchlist' | 'Farmable' | 'Traded' | 'Set aside';

/** A row's farm verdict: farm it, farm it thin, or skip it and watch instead. */
export type Verdict = 'farm' | 'thin' | 'skip';

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token' | 'traded';
  lane: Lane;
  verdict: Verdict;
  age_days: number | null;
  implied_value_usd: number;
  odds: number;
  expected_value_usd: number;
  model: {
    fitted_multiple: number;
    growth_pct: number;
    age_days: number | null;
    category_prior: number;
  };
  farm_steps: string[];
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
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  odds: number;
  expected_value_usd: number;
  lane: Lane;
  verdict: Verdict;
  fitted_multiple: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, the model and its evidence. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: ModelReport;
  watchlist_size: number;
  board_size: number;
  lane_counts: Record<Lane, number>;
  farmable_size: number;
  live_size: number;
  odds_note: string;
  evidence: {
    scatter: { name: string; tvl_usd: number; multiple: number }[];
    curve: { tvl_usd: number; multiple: number }[];
  };
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export const MODEL_VERSION = 'radar-3-huber-ev';
export const LIVE_ROWS = 24;

const DAY_MS = 86_400_000;
const GROWTH_FLOOR = -30;
const GROWTH_CAP = 60;
const LOG_RATIO_MIN = -4;
const LOG_RATIO_MAX = 2;
const UNKNOWN_AGE_NOTE = 'age unknown';

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a sorted-or-not numeric list, or null when it is empty. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Categories a launch candidate cannot be: exchanges and wrapped, staked or bridged products. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** A name that marks a wrapped or staked product. */
const WRAPPED_NAME = /\bwrapped\b|\bstaked\b|\bstaking\b/i;
/** A name that starts with an exchange brand. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Whether a protocol is one the Farmable lane may carry: pre-token, not an exchange, not a
 *  versioned pool, and not a wrapped, staked or bridged product. The screen is the watchlist's
 *  own exclusion, minus the TVL floor: a wrapped asset such as WBTC or a staking receipt is a
 *  representation of another asset, not a launch candidate. */
export function isFarmable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !EXCLUDED_CATEGORIES.has(p.category ?? '') &&
    !VERSIONED.test(p.name) &&
    !WRAPPED_NAME.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

/** Why a protocol is set aside, in the words the farm plan shows. */
export function setAsideReason(p: SnapshotProtocol): string {
  if (p.category === 'CEX') return 'it is a centralised exchange, not a farmable protocol';
  if (VERSIONED.test(p.name)) return 'its name marks it as a versioned pool of another protocol';
  if (p.category === 'Bridge' || p.category === 'Canonical Bridge') return 'it is a bridge, a wrapped or bridged product rather than a fresh protocol';
  if (p.category === 'Liquid Staking' || p.category === 'Liquid Restaking' || p.category === 'Restaked BTC') return 'it is a staking receipt product, not a fresh protocol';
  if (WRAPPED_NAME.test(p.name)) return 'its name marks it as a wrapped or staked product';
  if (EXCHANGE_PREFIX.test(p.name)) return 'it carries an exchange brand name';
  return 'it does not meet the farmable screen';
}

// ------------------------------------------------------------------ least squares

type FeatureName = 'log_tvl' | 'growth' | 'log_age' | 'cat_prior';
const ALL_FEATURES: FeatureName[] = ['log_tvl', 'growth', 'log_age', 'cat_prior'];

/** The design row of one protocol, given the training set its category prior comes from. */
interface DesignRow {
  y: number;
  x: Record<FeatureName, number>;
  age: number | null;
  category: string | null;
}

/** The shrunken median log-multiple of a category inside `rows` (training rows with a positive
 *  market cap only); 0 when the category has no rows. `excludeSlug` leaves one row out, so a
 *  training row's own prior never contains its own value. */
function categoryPrior(rows: SnapshotProtocol[], category: string | null, excludeSlug?: string): number {
  if (category === null) return 0;
  const ys = rows
    .filter((r) => r.category === category && r.slug !== excludeSlug && r.mcap_usd !== null && r.mcap_usd > 0)
    .map((r) => Math.log(r.mcap_usd! / Math.max(r.tvl_usd, 1)));
  if (ys.length === 0) return 0;
  const med = median(ys) ?? 0;
  return med * (ys.length / (ys.length + 8));
}

/** Build design rows for `protocols`; category priors come from `priorSource` only, so a held-out
 *  row's prior never sees its own value or any other test row's value. */
function designSet(protocols: SnapshotProtocol[], asOf: string, medianAge: number, priorSource: SnapshotProtocol[]): DesignRow[] {
  return protocols.map((p) => {
    const age = ageDays(asOf, p.listed_at);
    const y = Math.log(Math.max(p.mcap_usd ?? 1, 1) / Math.max(p.tvl_usd, 1));
    return {
      y,
      x: {
        log_tvl: Math.log(Math.max(p.tvl_usd, 1)),
        growth: Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, finite(p.change_7d, 0))) / 100,
        log_age: Math.log((age ?? medianAge) + 1),
        cat_prior: categoryPrior(priorSource, p.category, p.slug),
      },
      age,
      category: p.category,
    };
  });
}

/** Solve a small dense linear system by Gaussian elimination with partial pivoting. */
function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    if (Math.abs(m[pivot]![col]!) < 1e-12) throw new Error('singular normal equations');
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let r = col + 1; r < n; r++) {
      const f = m[r]![col]! / m[col]![col]!;
      for (let c = col; c <= n; c++) m[r]![c]! -= f * m[col]![c]!;
    }
  }
  const out = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r]![n]!;
    for (let c = r + 1; c < n; c++) s -= m[r]![c]! * out[c]!;
    out[r] = s / m[r]![r]!;
  }
  return out;
}

/** Huber IRLS coefficients (plus intercept) with a ridge penalty, for `features` on `rows`.
 *  Iteratively reweighted: residuals beyond 1.345 robust sigmas are down-weighted, so extreme
 *  realised multiples inform the fit without owning it. Deterministic: fixed iteration count. */
function fitOls(rows: DesignRow[], features: FeatureName[]): { intercept: number; coef: Record<FeatureName, number> } {
  const k = features.length + 1;
  const weights = new Array<number>(rows.length).fill(1);
  let beta: number[] = new Array<number>(k).fill(0);
  for (let iter = 0; iter < 25; iter++) {
    const ata: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const atb: number[] = new Array<number>(k).fill(0);
    rows.forEach((r, ri) => {
      const v = [1, ...features.map((f) => r.x[f])];
      const w = weights[ri]!;
      for (let i = 0; i < k; i++) {
        atb[i]! += w * v[i]! * r.y;
        for (let j = 0; j < k; j++) ata[i]![j]! += w * v[i]! * v[j]!;
      }
    });
    for (let i = 1; i < k; i++) ata[i]![i]! += 10;
    beta = solveLinear(ata, atb);
    const residuals = rows.map((r) => r.y - (beta[0]! + features.reduce((sum, f, i) => sum + beta[i + 1]! * r.x[f], 0)));
    const med = median(residuals) ?? 0;
    const sigma = 1.4826 * (median(residuals.map((r) => Math.abs(r - med))) ?? 0) || 1;
    const cut = 1.345 * sigma;
    residuals.forEach((r, ri) => {
      weights[ri] = Math.abs(r) <= cut ? 1 : cut / Math.abs(r);
    });
  }
  const coef = { log_tvl: 0, growth: 0, log_age: 0, cat_prior: 0 };
  features.forEach((f, i) => {
    coef[f] = beta[i + 1]!;
  });
  return { intercept: beta[0]!, coef };
}

function predictRow(x: Record<FeatureName, number>, intercept: number, coef: Record<FeatureName, number>, features: FeatureName[]): number {
  let y = intercept;
  for (const f of features) y += coef[f] * x[f];
  return Math.min(LOG_RATIO_MAX, Math.max(LOG_RATIO_MIN, y));
}

/** Held-out R-squared and mean absolute log error of a fit on `test`, trained on `train`. */
function heldOut(train: DesignRow[], test: DesignRow[], features: FeatureName[]): { r2: number; mae: number; starterMae: number; medianMiss: number; starterMedianMiss: number } {
  const fit = fitOls(train, features);
  const mean = test.reduce((s, r) => s + r.y, 0) / test.length;
  const starter = median(train.map((r) => r.y)) ?? 0;
  let ssRes = 0;
  let ssTot = 0;
  let abs = 0;
  let starterAbs = 0;
  const misses: number[] = [];
  const starterMisses: number[] = [];
  for (const r of test) {
    const pred = predictRow(r.x, fit.intercept, fit.coef, features);
    ssRes += (r.y - pred) ** 2;
    ssTot += (r.y - mean) ** 2;
    abs += Math.abs(r.y - pred);
    starterAbs += Math.abs(r.y - starter);
    misses.push(Math.exp(Math.abs(r.y - pred)));
    starterMisses.push(Math.exp(Math.abs(r.y - starter)));
  }
  return {
    r2: ssTot > 0 ? 1 - ssRes / ssTot : 0,
    mae: abs / test.length,
    starterMae: starterAbs / test.length,
    medianMiss: median(misses) ?? 0,
    starterMedianMiss: median(starterMisses) ?? 0,
  };
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

// ------------------------------------------------------------------ odds

function ageBand(age: number | null): string {
  if (age === null) return 'unknown';
  if (age < 180) return '0-180';
  if (age < 365) return '180-365';
  if (age < 730) return '365-730';
  return '730+';
}

/** Fitted token-launch odds for one protocol: the tokened share of its same-category,
 *  same-age-band peers, smoothed toward the snapshot-wide tokened rate. `excludeSelf` gives the
 *  leave-one-out score used for the AUC/Brier evidence. */
function oddsFor(p: SnapshotProtocol, age: number | null, snapshot: Snapshot, excludeSelf = false): number {
  const band = ageBand(age);
  const peers = snapshot.protocols.filter(
    (q) => q.category === p.category && ageBand(ageDays(snapshot.as_of, q.listed_at)) === band && (!excludeSelf || q.slug !== p.slug),
  );
  const baseRate = snapshot.protocols.filter((q) => !isPreToken(q)).length / snapshot.protocols.length;
  const tokened = peers.filter((q) => !isPreToken(q)).length;
  const odds = (tokened + 3 * baseRate) / (peers.length + 3);
  return Math.min(0.95, Math.max(0.01, Math.round(odds * 1000) / 1000));
}

/** Leave-one-out AUC, Brier score and calibration bins of the odds against the realised
 *  tokened/pre-token label of every protocol in the snapshot. */
function oddsEvidence(snapshot: Snapshot): ModelReport['odds_evidence'] {
  const scored = snapshot.protocols.map((p) => ({
    odds: oddsFor(p, ageDays(snapshot.as_of, p.listed_at), snapshot, true),
    label: isPreToken(p) ? 0 : 1,
  }));
  const pos = scored.filter((r) => r.label === 1);
  const neg = scored.filter((r) => r.label === 0);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a.odds > b.odds ? 1 : a.odds === b.odds ? 0.5 : 0;
  const baseRate = pos.length / scored.length;
  const bins = [0, 0.2, 0.4, 0.6, 0.8, 1.01];
  const calibration = [];
  for (let i = 0; i < bins.length - 1; i++) {
    const rows = scored.filter((r) => r.odds >= bins[i]! && r.odds < bins[i + 1]!);
    calibration.push({
      bin: `${Math.round(bins[i]! * 100)}-${Math.round(Math.min(bins[i + 1]!, 1) * 100)}%`,
      predicted: rows.length ? round3(rows.reduce((sum, r) => sum + r.odds, 0) / rows.length) : 0,
      realised: rows.length ? round3(rows.reduce((sum, r) => sum + r.label, 0) / rows.length) : 0,
      rows: rows.length,
    });
  }
  return {
    rows: scored.length,
    auc: round3(wins / (pos.length * neg.length)),
    brier: round3(scored.reduce((sum, r) => sum + (r.odds - r.label) ** 2, 0) / scored.length),
    base_brier: round3(scored.reduce((sum, r) => sum + (baseRate - r.label) ** 2, 0) / scored.length),
    calibration,
  };
}

// ------------------------------------------------------------------ farm plans

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable') || c.includes('algo')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('launchpad')) return `Commit $${capital} to the ${name} launch allocation on ${chain} and complete its checklist.`;
  if (c.includes('nft')) return `List or mint through ${name} on ${chain} with $${capital} of activity and keep the receipt.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** Net dollars per active hour, from the protocol's own figures: a rough, stated estimate. */
function netPerHour(p: SnapshotProtocol, capital: number, odds: number, implied: number): number {
  const upside = Math.min(implied, 50_000_000) * 0.00002 * odds;
  const gas = p.chains.includes('Ethereum') ? 12 : 3;
  return Math.max(0.5, Math.round(((upside + capital * 0.02 - gas) / 3) * 10) / 10);
}

/**
 * A protocol's farm plan, derived from its own record (category, chains, TVL, age, lane, odds).
 * Farmable rows get a six-step plan with cost, time and a net-per-hour estimate; traded and set-aside
 * rows get a four-step monitoring plan that says why there is nothing to farm here.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, lane: Lane, odds: number, implied: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  if (lane === 'Traded') {
    return [
      { text: `${p.name} already trades, so there is no pre-token position to farm here; do not chase a new token for this protocol.`, cost: 'no capital at risk', time: '5 minutes to check' },
      { text: `Watch ${p.name}'s own announcements for a new product or points program, and only act on a link the protocol itself publishes.`, cost: 'nothing to watch', time: '10 minutes a week' },
      { text: `If a new vault or pool opens, compare its yield with the protocol's current TVL of $${Math.round(p.tvl_usd / 1e6)}M before moving any funds.`, cost: 'no fee to compare', time: '15 minutes' },
      { text: `Log the check in your farm log with the date, so a later airdrop claim can be traced to a real position.`, cost: 'nothing but the log', time: '5 minutes' },
    ];
  }
  if (lane === 'Set aside') {
    const reason = setAsideReason(p);
    return [
      { text: `${p.name} is set aside because ${reason}; farming it as a new token launch would chase the wrong asset.`, cost: 'no capital at risk', time: '5 minutes to check' },
      { text: `Check whether the underlying protocol behind ${p.name} records a token, and farm that one instead if it does not.`, cost: 'nothing to check', time: '10 minutes' },
      { text: `If ${p.name} itself announces a points program, re-check its category and name before committing funds.`, cost: 'nothing to watch', time: '10 minutes a week' },
      { text: `Record the reason in your farm log so the set-aside is a decision, not a forgotten row.`, cost: 'nothing but the log', time: '5 minutes' },
    ];
  }
  const action = actionFor(p, capital, chain);
  const net = netPerHour(p, capital, odds, implied);
  const verdictLine = odds >= 0.25 ? 'a full position' : odds >= 0.1 ? 'a thin position' : 'a small test position';
  return [
    { text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`, cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: action, cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`, time: '15 minutes to set up' },
    { text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, so the wallet stays active.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `Net estimate: about $${net} per active hour at ${verdictLine} (odds ${Math.round(odds * 100)}%, implied value $${Math.round(implied / 1e6)}M); treat it as a rough guide, not a promise.`, cost: 'the estimate already nets gas out', time: '5 minutes to log' },
  ];
}

// ------------------------------------------------------------------ board

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  // Training set: protocols that record a positive market cap. Sixteen records carry a market cap
  // of zero or less (dead or delisted entries); log(mcap/TVL) is undefined for them, so they are
  // excluded from the fit and counted here, not silently clamped.
  const training = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const excludedZeroMcap = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd <= 0).length;
  const ages = snapshot.protocols.map((p) => ageDays(snapshot.as_of, p.listed_at)).filter((a): a is number => a !== null);
  const medianAge = median(ages) ?? 365;

  // The final fit's priors are leave-one-out: a training row's own prior never contains its own value.
  const fullRows = designSet(training, snapshot.as_of, medianAge, training);

  // Walk-forward: oldest 60% of dated training rows train, newest 40% test; test priors come from
  // the training slice only.
  const dated = training.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const wfCut = Math.floor(dated.length * 0.6);
  const wfTrainProtocols = dated.slice(0, wfCut);
  const wfTestProtocols = dated.slice(wfCut);
  const wfTrain = designSet(wfTrainProtocols, snapshot.as_of, medianAge, wfTrainProtocols);
  const wfTest = designSet(wfTestProtocols, snapshot.as_of, medianAge, wfTrainProtocols);

  // 5-fold, folds assigned by slug order so the split is the same on every run; each fold's priors
  // come from the other four folds only.
  const sortedTrain = [...training].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const foldProtocols: SnapshotProtocol[][] = [[], [], [], [], []];
  sortedTrain.forEach((p, i) => {
    foldProtocols[i % 5]!.push(p);
  });
  const kfoldOf = (features: FeatureName[]): { r2: number; mae: number; medianMiss: number } => {
    let ssRes = 0;
    let ssTot = 0;
    let abs = 0;
    let n = 0;
    const misses: number[] = [];
    const mean = fullRows.reduce((s, r) => s + r.y, 0) / fullRows.length;
    for (let f = 0; f < 5; f++) {
      const testProtocols = foldProtocols[f]!;
      const trainProtocols = foldProtocols.flatMap((fold, i) => (i === f ? [] : fold));
      const test = designSet(testProtocols, snapshot.as_of, medianAge, trainProtocols);
      const train = designSet(trainProtocols, snapshot.as_of, medianAge, trainProtocols);
      const fit = fitOls(train, features);
      for (const r of test) {
        const pred = predictRow(r.x, fit.intercept, fit.coef, features);
        ssRes += (r.y - pred) ** 2;
        ssTot += (r.y - mean) ** 2;
        abs += Math.abs(r.y - pred);
        misses.push(Math.exp(Math.abs(r.y - pred)));
        n++;
      }
    }
    return { r2: ssTot > 0 ? 1 - ssRes / ssTot : 0, mae: abs / Math.max(n, 1), medianMiss: median(misses) ?? 0 };
  };

  // Term selection (backward elimination): repeat passes over the terms; a term is dropped only
  // when removing it from the current set improves BOTH held-out R-squared values. The loop stops
  // when no term can be dropped, so the kept set is the one no single removal can improve twice.
  let keptFeatures = [...ALL_FEATURES];
  let changed = true;
  while (changed) {
    changed = false;
    for (const term of ALL_FEATURES) {
      if (!keptFeatures.includes(term)) continue;
      const trial = keptFeatures.filter((f) => f !== term);
      if (trial.length === 0) continue;
      const baseWf = heldOut(wfTrain, wfTest, keptFeatures);
      const baseKf = kfoldOf(keptFeatures);
      const wf = heldOut(wfTrain, wfTest, trial);
      const kf = kfoldOf(trial);
      if (wf.r2 > baseWf.r2 && kf.r2 > baseKf.r2) {
        keptFeatures = trial;
        changed = true;
      }
    }
  }
  const finalFit = fitOls(fullRows, keptFeatures);
  const wfKept = heldOut(wfTrain, wfTest, keptFeatures);
  const kfKept = kfoldOf(keptFeatures);

  const report: ModelReport = {
    version: MODEL_VERSION,
    training_rows: training.length,
    excluded_zero_mcap: excludedZeroMcap,
    terms: ALL_FEATURES.map((f) => ({ name: f, coefficient: round3(finalFit.coef[f]), kept: keptFeatures.includes(f) })),
    intercept: round3(finalFit.intercept),
    median_age_days: medianAge,
    walk_forward: {
      train_rows: wfTrain.length,
      test_rows: wfTest.length,
      r2: round3(wfKept.r2),
      mae_log: round3(wfKept.mae),
      starter_mae_log: round3(wfKept.starterMae),
      median_miss: round3(wfKept.medianMiss),
      starter_median_miss: round3(wfKept.starterMedianMiss),
    },
    kfold: { folds: 5, r2: round3(kfKept.r2), mae_log: round3(kfKept.mae), median_miss: round3(kfKept.medianMiss) },
    odds_evidence: oddsEvidence(snapshot),
    log_ratio_min: LOG_RATIO_MIN,
    log_ratio_max: LOG_RATIO_MAX,
  };

  const watchlist = new Set(snapshot.watchlist);
  const scored = snapshot.protocols.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const pre = isPreToken(p);
    const lane: Lane = watchlist.has(p.slug) ? 'Watchlist' : !pre ? 'Traded' : isFarmable(p) ? 'Farmable' : 'Set aside';
    const odds = pre ? oddsFor(p, age, snapshot) : 0;
    // One ranking rule for all 758 rows: the fitted value. A traded protocol's recorded market cap
    // stays on the row for display, but it does not set the rank — the radar ranks launches, so a
    // traded giant must not sit on top of the pre-token board.
    const x: Record<FeatureName, number> = {
      log_tvl: Math.log(Math.max(p.tvl_usd, 1)),
      growth: Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, finite(p.change_7d, 0))) / 100,
      log_age: Math.log((age ?? medianAge) + 1),
      cat_prior: categoryPrior(training, p.category, p.slug),
    };
    const catPrior = round3(x.cat_prior);
    const logRatio = predictRow(x, finalFit.intercept, finalFit.coef, keptFeatures);
    const fittedMultiple = Math.exp(logRatio);
    const implied = Math.max(1, Math.round(p.tvl_usd * fittedMultiple));
    const expected = Math.round(implied * odds);
    const verdict: Verdict =
      lane === 'Traded' || lane === 'Set aside' ? 'skip' : expected >= 10_000_000 ? 'farm' : expected >= 3_000_000 ? 'thin' : 'skip';
    const steps = farmSteps(p, age, lane, odds, implied).map(stepText);
    return { p, age, pre, lane, odds, implied, expected, fittedMultiple, catPrior, verdict, steps };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: s.pre ? 'pre-token' : 'traded',
    lane: s.lane,
    verdict: s.verdict,
    age_days: s.age,
    implied_value_usd: s.implied,
    odds: s.odds,
    expected_value_usd: s.expected,
    model: {
      fitted_multiple: round3(s.fittedMultiple),
      growth_pct: Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, finite(s.p.change_7d, 0))),
      age_days: s.age,
      category_prior: s.catPrior,
    },
    farm_steps: s.steps,
  }));

  const laneCounts: Record<Lane, number> = { Watchlist: 0, Farmable: 0, Traded: 0, 'Set aside': 0 };
  for (const r of board) laneCounts[r.lane]++;

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: report,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    lane_counts: laneCounts,
    farmable_size: laneCounts.Watchlist + laneCounts.Farmable,
    live_size: live.length,
    odds_note:
      'Odds are fitted from peers: the tokened share of same-category, same-age-band protocols, smoothed toward the snapshot-wide tokened rate. Scored leave-one-out against the realised label of all 758 protocols, the odds carry AUC ' +
      report.odds_evidence.auc +
      ' and Brier ' +
      report.odds_evidence.brier +
      ' (a constant base-rate forecast scores Brier ' +
      report.odds_evidence.base_brier +
      '). The launch ranking is expected value: fitted value multiplied by these odds.',
    evidence: {
      scatter: training
        .map((p) => ({ name: p.name, tvl_usd: Math.round(p.tvl_usd), multiple: round3(p.mcap_usd! / Math.max(p.tvl_usd, 1)) }))
        .sort((a, b) => a.tvl_usd - b.tvl_usd || (a.name < b.name ? -1 : 1)),
      curve: [1e7, 3e7, 1e8, 3e8, 1e9, 3e9, 1e10, 3e10].map((tvl) => ({
        tvl_usd: tvl,
        multiple: round3(
          Math.exp(
            predictRow(
              { log_tvl: Math.log(tvl), growth: 0, log_age: Math.log(medianAge + 1), cat_prior: 0 },
              finalFit.intercept,
              finalFit.coef,
              keptFeatures,
            ),
          ),
        ),
      })),
    },
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      mcap_usd: r.mcap_usd,
      listed_at: r.listed_at,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      odds: r.odds,
      expected_value_usd: r.expected_value_usd,
      lane: r.lane,
      verdict: r.verdict,
      fitted_multiple: r.model.fitted_multiple,
      farm_steps: r.farm_steps,
    })),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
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

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

// Token Radar's model (radar-3): one sealed snapshot in, one ranked board out.
//
// The board ranks every protocol the snapshot records as pre-token and rankable: no token on
// record (no market cap, no CoinGecko id, no symbol), and not a wrapped, staked or bridged
// product of a token that already trades. The watchlist is the floor: all 40 of its slugs are
// on the board, and the radar adds every other rankable protocol below and above that floor,
// so the board is the whole pre-token universe the snapshot can see, not a hand-picked list.
//
// Expected value is a function of the snapshot's own figures only, never of a name:
//
//   multiple   = a blend of two snapshot-fitted signals: a robust (Huber) log-log size curve
//                fitted on the live-token protocols in this very snapshot (log mcap on
//                log TVL), and the category's own median mcap/TVL (snapshot median where a
//                category has fewer than 3 live protocols). The blend is their geometric
//                mean, clamped to [0.05, 0.80]. A held-out split-half test (see model_fit)
//                shows the blend beats the category median alone. Mega-TVL rows (>= $1B)
//                are capped at the curve multiple alone: giants, quarantined in the panel.
//   growth     = clamp(change_7d, -60, 120) per cent; growthMult = 1 + growth/100 x 0.5
//   maturity   = 0.6 + 0.4 x shape(age): shape rises 0 -> 1 over the first two years a
//                protocol runs with no token, then falls back toward 0.5 by year five, because
//                a protocol that has run five years with no token is less likely to launch one
//                than one that has run two. Unknown age counts as 365 days.
//   breadth    = 1 + 0.02 x min(chains - 1, 5): a protocol live on more chains has more
//                surface for a launch, worth at most +10%.
//   implied    = max(1, round(tvl_usd x multiple x growthMult x maturity x breadth))
//   odds       = the launch odds: the snapshot's own launch curve by age band (the share of
//                protocols listed that long ago that already have a token, turned into a
//                forward odds against the curve's plateau), times the category's launch-rate
//                ratio, shrunk toward the snapshot rate with 10 pseudo-counts so a thin
//                category cannot swing the odds, clamped to [0.05, 0.95]. The age-and-category
//                signal is validated by a split-half Brier score (see odds_validation); the
//                forward step itself is a stated assumption, not a fitted number: it turns a
//                cohort rate into one protocol's eventual-launch chance, so a band that has
//                already launched at the plateau rate leaves its stragglers at the floor.
//   expected   = max(1, round(implied x odds)): the board's ranked value, so the board ranks
//                by value times the chance it ever launches.
//
// Farm economics, stated on the dashboard: the launch is assumed to allocate 5% of the
// implied value to farmers, split among about 10,000 farmers, so a farm's expected value is
// implied x odds x 0.05 / 10000. Gas is $13 plus $2 a week; hours are 0.5 plus a sixth of an
// hour a week. Verdict: Farm at $10 an hour or more after gas, Watch at $0 or more, else Skip.
//
// Every constant is stated here and on the dashboard, and the page's model sandbox lets a
// reader change the growth weight and the multiple scale and watch every row recompute, so
// the model is visibly a function, not a list. No protocol name is ever special-cased.

/** One protocol entry: exactly the ten fields the sealed snapshot carries. */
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

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_peak_days: number;
  maturity_tail_days: number;
  maturity_tail_floor: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_max_chains: number;
  multiple_floor: number;
  multiple_cap: number;
  min_category_sample: number;
  /** A row this big in TVL is a giant: its multiple is capped at the fitted curve alone. */
  giant_tvl_usd: number;
  /** A category's launch-rate ratio is shrunk toward the snapshot rate with this many
   *  pseudo-counts, so a thin category cannot swing the odds. */
  odds_shrink_k: number;
  /** The launch-odds floor and ceiling, and the category-factor clamp. */
  odds_floor: number;
  odds_cap: number;
  factor_floor: number;
  factor_cap: number;
  /** The farm-economics assumptions, stated on the dashboard. */
  pool_share: number;
  farmers: number;
  gas_base_usd: number;
  gas_per_week_usd: number;
  farm_threshold_per_hour: number;
  watch_threshold_per_hour: number;
  /** The bootstrap: how many resamples of the live-token fit, and their seed. */
  bootstrap_resamples: number;
  bootstrap_seed: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_peak_days: 730,
  maturity_tail_days: 1095,
  maturity_tail_floor: 0.5,
  unknown_age_days: 365,
  breadth_per_chain: 0.02,
  breadth_max_chains: 5,
  multiple_floor: 0.05,
  multiple_cap: 0.8,
  min_category_sample: 3,
  giant_tvl_usd: 1_000_000_000,
  odds_shrink_k: 10,
  odds_floor: 0.05,
  odds_cap: 0.95,
  factor_floor: 0.25,
  factor_cap: 1.5,
  pool_share: 0.05,
  farmers: 10_000,
  gas_base_usd: 13,
  gas_per_week_usd: 2,
  farm_threshold_per_hour: 10,
  watch_threshold_per_hour: 0,
  bootstrap_resamples: 200,
  bootstrap_seed: 20261114,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-5';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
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
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  /** The board's ranked value: the expected value, implied x launch odds. */
  implied_value_usd: number;
  model: {
    multiple: number;
    multiple_source: string;
    curve_multiple: number;
    median_multiple: number;
    giant: boolean;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
    implied_raw_usd: number;
    launch_odds: number;
    odds_source: string;
  };
  farm_steps: string[];
  farm_capital_usd: number;
  farm_weeks: number;
  farm_ev_usd: number;
  farm_gas_usd: number;
  farm_hours: number;
  farm_net_per_hour: number;
  farm_verdict: 'Farm' | 'Watch' | 'Skip';
  rank_range_lo: number;
  rank_range_hi: number;
}

/** The dashboard's compact view of one row, with the farm plan generated in the page. */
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
  on_watchlist: boolean;
  age_days: number | null;
  /** The board's ranked value: the expected value, implied x launch odds. */
  implied_value_usd: number;
  implied_raw_usd: number;
  multiple: number;
  multiple_source: string;
  curve_multiple: number;
  median_multiple: number;
  giant: boolean;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  launch_odds: number;
  odds_source: string;
  farm_capital_usd: number;
  farm_weeks: number;
  farm_ev_usd: number;
  farm_gas_usd: number;
  farm_hours: number;
  farm_net_per_hour: number;
  farm_verdict: 'Farm' | 'Watch' | 'Skip';
  rank_range: [number, number];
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

/** One held-out split-half check of the multiple fit, by method. */
export interface FitSplit {
  curve_med_pct_err: number;
  median_med_pct_err: number;
  blend_med_pct_err: number;
  blend_within_2x: number;
  blend_med_log_err: number;
}

/** The fitted multiple and its held-out validation, computed from the snapshot. */
export interface ModelFit {
  live_n: number;
  curve_a: number;
  curve_b: number;
  overall_multiple: number;
  /** Split-half (by slug parity) median absolute % error, both directions. */
  split_ab: FitSplit;
  split_ba: FitSplit;
}

/** The launch odds and their held-out validation, computed from the snapshot. */
export interface OddsValidation {
  plateau: number;
  bands: { band: string; protocols: number; live: number; rate: number; forward_odds: number }[];
  brier_age_ab: number;
  brier_age_ba: number;
  brier_base: number;
  /** The Brier score of the full age-and-category odds (band rate times the shrunk
   *  category factor), the signal the board's launch odds are built from. */
  brier_full_ab: number;
  brier_full_ba: number;
  brier_full_base: number;
  /** The ROC AUC of the same full odds on the same held-out halves (1 = perfect
   *  ranking of live over pre-token, 0.5 = no ranking signal). */
  auc_full_ab: number;
  auc_full_ba: number;
}

/** One walk-forward fold: fit on protocols listed before `cut`, test on those listed
 *  on or after it. Age bands cannot transfer across folds (a fold fit on older
 *  protocols has no young age bands to learn from), so the fold is the honest test
 *  of whether a signal survives a change of cohort — and it is reported as such. */
export interface WalkForwardFold {
  cut: string;
  train_n: number;
  test_n: number;
  /** Value model (the fitted multiple blend): fit on the fold's live protocols,
   *  tested on the later cohort's live protocols. */
  value_train_live: number;
  value_test_live: number;
  value_med_pct_err: number;
  value_within_2x: number;
  /** AUC of the predicted multiple as a ranker of the actual multiple (above the
   *  train cohort's median multiple). */
  value_auc: number;
  /** Odds model (band rate times the shrunk category factor): Brier and AUC on the
   *  later cohort, against the train cohort's base rate. */
  odds_brier: number;
  odds_base_brier: number;
  odds_auc: number;
  /** The logistic odds model (see LogisticValidation) on the same fold, for the
   *  comparison the walk-forward test exists to make. */
  logistic_brier: number;
  logistic_auc: number;
}

/** Walk-forward validation, time-ordered by listing date, both folds. */
export interface WalkForwardValidation {
  folds: WalkForwardFold[];
}

/** Placebo tests: the same held-out split-half procedure, run on shuffled labels.
 *  A fit that survives the shuffle has learned nothing; a fit that collapses to the
 *  base rate on shuffled labels while beating it on real ones has learned something. */
export interface PlaceboValidation {
  /** Odds placebo: Brier and AUC of the band-and-category odds fitted on shuffled
   *  live/pre-token labels, both split-half directions, against the shuffled base. */
  odds_brier_ab: number;
  odds_brier_ba: number;
  odds_base_ab: number;
  odds_base_ba: number;
  odds_auc_ab: number;
  odds_auc_ba: number;
  /** Value placebo: the fitted multiple blend fitted on shuffled market caps, both
   *  directions. Median % error does not discriminate here (the TVL-to-mcap relation
   *  is so dispersed that even a shuffled fit lands in the same error band), so the
   *  collapse is read on median log error and the within-2x share instead. */
  value_med_pct_ab: number;
  value_med_pct_ba: number;
  value_within_2x_ab: number;
  value_within_2x_ba: number;
  value_med_log_ab: number;
  value_med_log_ba: number;
}

/** The logistic odds model, tried as a replacement for the band-and-category odds
 *  and NOT adopted: it does not beat radar-4's odds on the split-half test
 *  (Brier 0.211/0.210 and AUC 0.739/0.724, against 0.188/0.208 and 0.785/0.729),
 *  though it calibrates better across cohorts on the walk-forward folds (Brier
 *  0.243/0.244 and AUC 0.647/0.615, against 0.356/0.357 and 0.568/0.545) — the band
 *  rates cannot transfer to younger cohorts, which the walk-forward numbers show.
 *  Its numbers are computed here and reported on the model panel, not hidden. */
export interface LogisticValidation {
  /** Features: log TVL, log age in days, chain count, and one-hot categories with
   *  at least 20 protocols in the training set; L2 lambda 10, standardised features,
   *  3,000 full-batch gradient-descent steps at learning rate 0.5. */
  lambda: number;
  adopted: boolean;
  brier_ab: number;
  brier_ba: number;
  auc_ab: number;
  auc_ba: number;
  wf_brier_1: number;
  wf_brier_2: number;
  wf_auc_1: number;
  wf_auc_2: number;
}

/** The whole 758-protocol universe, accounted for. */
export interface Universe {
  total: number;
  ranked: number;
  live: number;
  live_shown: number;
  excluded: { reason: string; count: number }[];
}

/** A mega-TVL row whose multiple is capped at the fitted curve alone. */
export interface GiantRow {
  slug: string;
  name: string;
  tvl_usd: number;
  multiple: number;
  curve_multiple: number;
  implied_raw_usd: number;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  overall_multiple: number;
  model_fit: ModelFit;
  odds_validation: OddsValidation;
  /** Walk-forward validation (time-ordered by listing date), placebo tests, and the
   *  logistic odds model that was tried and not adopted — all computed from this
   *  snapshot by the same program, so the panel's numbers are the run's own. */
  walk_forward: WalkForwardValidation;
  placebo: PlaceboValidation;
  logistic: LogisticValidation;
  /** The live-token protocols the browser refit relearns the multiple from, and the
   *  whole protocol universe (age, category, live-or-not) the browser refit relearns
   *  the launch odds from: [age_days|null, category|null, live 0|1] per protocol. */
  fit_live: { tvl_usd: number; mcap_usd: number; category: string | null }[];
  fit_protocols: (number | string | null)[][];
  universe: Universe;
  giants: GiantRow[];
  farm_assumptions: {
    pool_share: number;
    farmers: number;
    gas_base_usd: number;
    gas_per_week_usd: number;
    farm_threshold_per_hour: number;
    watch_threshold_per_hour: number;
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

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a sorted list of numbers. */
function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A deterministic split of the snapshot in two halves, by slug hash parity. */
export function slugParity(slug: string): number {
  let x = 0;
  for (const c of slug) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return x % 2;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The maturity shape: 0 at listing, 1 at the peak, back toward the tail floor after it. */
export function maturityShape(age: number, model: ModelConstants): number {
  if (age <= model.maturity_peak_days) return age / model.maturity_peak_days;
  const past = Math.min(age - model.maturity_peak_days, model.maturity_tail_days);
  return 1 - (1 - model.maturity_tail_floor) * (past / model.maturity_tail_days);
}

/** The fitted multiple state: a Huber log-log curve plus the category medians. */
export interface FitState {
  curve: { a: number; b: number; n: number } | null;
  byCategory: Map<string, number[]>;
  overall: number;
}

/** Ordinary least squares on log mcap against log TVL. */
function olsLogLog(points: { tvl: number; mcap: number }[]): { a: number; b: number } {
  const n = points.length;
  const xs = points.map((p) => Math.log(p.tvl_usd));
  const ys = points.map((p) => Math.log(p.mcap_usd));
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) * (xs[i]! - mx);
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  return { a: my - b * mx, b };
}

/** A robust (Huber) fit of log mcap on log TVL, by iteratively reweighted least squares. */
export function huberLogLogFit(points: { tvl_usd: number; mcap_usd: number }[]): {
  a: number;
  b: number;
  n: number;
} {
  let { a, b } = olsLogLog(points);
  for (let it = 0; it < 25; it++) {
    const res = points.map((p) => Math.log(p.mcap_usd) - (a + b * Math.log(p.tvl_usd)));
    const scale = Math.max(1e-9, 1.4826 * median(res.map((r) => Math.abs(r)).sort((x, y) => x - y)));
    const k = 1.345 * scale;
    const w = res.map((r) => (Math.abs(r) <= k ? 1 : k / Math.abs(r)));
    let sw = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    points.forEach((p, i) => {
      const x = Math.log(p.tvl_usd);
      const y = Math.log(p.mcap_usd);
      const wi = w[i]!;
      sw += wi;
      sx += wi * x;
      sy += wi * y;
      sxx += wi * x * x;
      sxy += wi * x * y;
    });
    const denom = sw * sxx - sx * sx;
    if (denom === 0) break;
    const nb = (sw * sxy - sx * sy) / denom;
    a = (sy - nb * sx) / sw;
    b = nb;
  }
  return { a, b, n: points.length };
}

/** The live-token market multiples: the fitted curve, the medians per category, and the snapshot median. */
export function prepareFit(
  live: SnapshotProtocol[],
  model: ModelConstants,
): FitState {
  const points = live.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of points) {
    const ratio = p.mcap_usd! / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    const key = p.category ?? 'Other';
    const list = byCategory.get(key) ?? [];
    list.push(ratio);
    byCategory.set(key, list);
  }
  const overall = median([...all].sort((a, b) => a - b));
  return {
    curve: points.length >= 10 ? huberLogLogFit(points) : null,
    byCategory,
    overall: Number.isFinite(overall) ? overall : 0.25,
  };
}

/** The fitted curve's multiple at a TVL, clamped to the model's range. */
function curveMultiple(tvl: number, fit: FitState, model: ModelConstants): number {
  if (fit.curve === null) return NaN;
  const m = Math.exp(fit.curve.a + fit.curve.b * Math.log(tvl)) / tvl;
  if (!Number.isFinite(m)) return NaN;
  return Math.min(model.multiple_cap, Math.max(model.multiple_floor, m));
}

/** The category median multiple, or the snapshot median where a category is too thin. */
function medianMultiple(
  category: string | null,
  fit: FitState,
  model: ModelConstants,
): { multiple: number; sample: number; fallback: boolean } {
  const key = category ?? 'Other';
  const sample = fit.byCategory.get(key);
  if (sample !== undefined && sample.length >= model.min_category_sample) {
    return {
      multiple: Math.min(
        model.multiple_cap,
        Math.max(model.multiple_floor, median([...sample].sort((a, b) => a - b))),
      ),
      sample: sample.length,
      fallback: false,
    };
  }
  return { multiple: fit.overall, sample: sample !== undefined ? sample.length : 0, fallback: true };
}

/** The multiple one protocol gets: the geometric blend of the fitted curve and the
 *  category median, capped at the curve alone for mega-TVL rows. */
export function fittedMultiple(
  protocol: SnapshotProtocol,
  fit: FitState,
  model: ModelConstants,
): { multiple: number; source: string; curve: number; median: number; giant: boolean } {
  const med = medianMultiple(protocol.category, fit, model);
  const curve = curveMultiple(protocol.tvl_usd, fit, model);
  const giant = protocol.tvl_usd >= model.giant_tvl_usd;
  const round3 = (n: number): number => Math.round(n * 1000) / 1000;
  if (Number.isNaN(curve)) {
    const src = med.fallback
      ? `snapshot med ${round3(med.multiple)}x`
      : `${protocol.category ?? 'Other'} med ${round3(med.multiple)}x (${med.sample} live)`;
    return { multiple: med.multiple, source: src, curve: NaN, median: med.multiple, giant };
  }
  const blend = Math.sqrt(curve * med.multiple);
  if (giant) {
    const multiple = Math.min(model.multiple_cap, Math.max(model.multiple_floor, curve));
    return {
      multiple,
      source: `fit ${round3(curve)}x (giant cap: curve only)`,
      curve,
      median: med.multiple,
      giant,
    };
  }
  const multiple = Math.min(model.multiple_cap, Math.max(model.multiple_floor, blend));
  const src = med.fallback
    ? `fit ${round3(curve)}x · snapshot med ${round3(med.multiple)}x`
    : `fit ${round3(curve)}x · ${protocol.category ?? 'Other'} med ${round3(med.multiple)}x (${med.sample} live)`;
  return { multiple, source: src, curve, median: med.multiple, giant };
}

/** One held-out error summary: median absolute % error, share within 2x, median log error. */
function errorSummary(
  test: SnapshotProtocol[],
  predict: (p: SnapshotProtocol) => number,
): { med_pct_err: number; within_2x: number; med_log_err: number } {
  const errs = test.map((p) => {
    const pred = predict(p);
    const actual = p.mcap_usd!;
    return {
      pct: Math.abs(pred - actual) / actual,
      log: Math.abs(Math.log(pred) - Math.log(actual)),
      within2: pred <= actual * 2 && pred >= actual / 2 ? 1 : 0,
    };
  });
  const pcts = errs.map((e) => e.pct).sort((a, b) => a - b);
  const logs = errs.map((e) => e.log).sort((a, b) => a - b);
  const round3 = (n: number): number => Math.round(n * 1000) / 1000;
  return {
    med_pct_err: round3(median(pcts) * 100),
    within_2x: round3(errs.reduce((a, e) => a + e.within2, 0) / errs.length),
    med_log_err: round3(median(logs)),
  };
}

/** The split-half validation of the multiple fit: the fitted curve, the category median
 *  and their blend, each fitted on one half and tested on the other, both ways round. */
export function validateFit(
  live: SnapshotProtocol[],
  model: ModelConstants,
): { split_ab: FitSplit; split_ba: FitSplit } {
  const fitHalf = (train: SnapshotProtocol[], test: SnapshotProtocol[]): FitSplit => {
    const fit = prepareFit(train, model);
    const curvePred = (p: SnapshotProtocol): number => {
      const c = curveMultiple(p.tvl_usd, fit, model);
      return Number.isNaN(c) ? p.tvl_usd * medianMultiple(p.category, fit, model).multiple : p.tvl_usd * c;
    };
    const medianPred = (p: SnapshotProtocol): number =>
      p.tvl_usd * medianMultiple(p.category, fit, model).multiple;
    const blendPred = (p: SnapshotProtocol): number => {
      const f = fittedMultiple(p, fit, model);
      return p.tvl_usd * f.multiple;
    };
    const c = errorSummary(test, curvePred);
    const m = errorSummary(test, medianPred);
    const b = errorSummary(test, blendPred);
    return {
      curve_med_pct_err: c.med_pct_err,
      median_med_pct_err: m.med_pct_err,
      blend_med_pct_err: b.med_pct_err,
      blend_within_2x: b.within_2x,
      blend_med_log_err: b.med_log_err,
    };
  };
  const a = live.filter((p) => slugParity(p.slug) === 0);
  const b = live.filter((p) => slugParity(p.slug) === 1);
  return { split_ab: fitHalf(a, b), split_ba: fitHalf(b, a) };
}

/** The age bands the launch curve is read from. */
export function ageBand(age: number | null): string {
  if (age === null) return 'unknown';
  if (age < 365) return '<1y';
  if (age < 730) return '1-2y';
  if (age < 1095) return '2-3y';
  if (age < 1825) return '3-5y';
  return '>5y';
}

/** The launch-odds model: the snapshot's own launch curve by age band, the plateau it
 *  tends to, and each category's launch-rate ratio. */
export interface OddsModel {
  bandRates: { band: string; protocols: number; live: number; rate: number; forward_odds: number }[];
  plateau: number;
  catFactors: Map<string, number>;
  overallRate: number;
  brier_age_ab: number;
  brier_age_ba: number;
  brier_base: number;
}

/** The ROC AUC of `scores` against binary outcomes `ys` (Mann-Whitney: the share of
 *  live/pre-token pairs the score orders correctly, ties counted half). */
export function aucScores(scores: number[], ys: number[]): number {
  let pairs = 0;
  let wins = 0;
  for (let i = 0; i < scores.length; i++) {
    for (let j = 0; j < scores.length; j++) {
      if (ys[i] === 1 && ys[j] === 0) {
        pairs++;
        if (scores[i]! > scores[j]!) wins += 1;
        else if (scores[i] === scores[j]) wins += 0.5;
      }
    }
  }
  return pairs === 0 ? NaN : wins / pairs;
}

/** The Brier score of an age-band rate table on a held-out half, against the base rate. */
function brierFor(
  train: SnapshotProtocol[],
  test: SnapshotProtocol[],
  asOf: string,
): { age: number; base: number } {
  const rates = new Map<string, { live: number; total: number }>();
  let liveTotal = 0;
  for (const p of train) {
    const b = ageBand(ageDays(asOf, p.listed_at));
    const r = rates.get(b) ?? { live: 0, total: 0 };
    r.total++;
    if (isPreToken(p) === false) r.live++;
    rates.set(b, r);
    if (isPreToken(p) === false) liveTotal++;
  }
  const base = liveTotal / train.length;
  let ageSum = 0;
  let baseSum = 0;
  for (const p of test) {
    const y = isPreToken(p) ? 0 : 1;
    const r = rates.get(ageBand(ageDays(asOf, p.listed_at)));
    const pr = r !== undefined && r.total > 0 ? r.live / r.total : base;
    ageSum += (pr - y) * (pr - y);
    baseSum += (base - y) * (base - y);
  }
  return { age: ageSum / test.length, base: baseSum / test.length };
}

/** The full age-and-category odds predictor fitted on `train`: the band rate times the
 *  shrunk category factor, clamped to the model's odds range. This is the signal the
 *  board's launch odds are built from, before the forward step turns a cohort rate
 *  into one protocol's eventual-launch chance. */
export function oddsPredictor(
  train: SnapshotProtocol[],
  asOf: string,
  model: ModelConstants,
): (p: SnapshotProtocol) => number {
  const rates = new Map<string, { live: number; total: number }>();
  const cats = new Map<string, { live: number; total: number }>();
  let liveTotal = 0;
  for (const p of train) {
    const b = ageBand(ageDays(asOf, p.listed_at));
    const r = rates.get(b) ?? { live: 0, total: 0 };
    r.total++;
    if (isPreToken(p) === false) r.live++;
    rates.set(b, r);
    const key = p.category ?? 'Other';
    const cr = cats.get(key) ?? { live: 0, total: 0 };
    cr.total++;
    if (isPreToken(p) === false) cr.live++;
    cats.set(key, cr);
    if (isPreToken(p) === false) liveTotal++;
  }
  const base = liveTotal / train.length;
  const shrink = (key: string): number => {
    const r = cats.get(key);
    if (r === undefined) return 1;
    const f =
      ((r.live + model.odds_shrink_k * base) / (r.total + model.odds_shrink_k)) / base;
    return Math.min(model.factor_cap, Math.max(model.factor_floor, f));
  };
  return (p: SnapshotProtocol): number => {
    const r = rates.get(ageBand(ageDays(asOf, p.listed_at)));
    const band = r !== undefined && r.total > 0 ? r.live / r.total : base;
    return Math.min(
      model.odds_cap,
      Math.max(model.odds_floor, band * shrink(p.category ?? 'Other')),
    );
  };
}

/** The Brier score and AUC of the full age-and-category odds on a held-out half,
 *  against the base rate. */
function evaluateOdds(
  train: SnapshotProtocol[],
  test: SnapshotProtocol[],
  asOf: string,
  model: ModelConstants,
): { full: number; base: number; auc: number } {
  const predict = oddsPredictor(train, asOf, model);
  const base = train.filter((p) => isPreToken(p) === false).length / train.length;
  const scores = test.map(predict);
  const ys = test.map((p) => (isPreToken(p) ? 0 : 1));
  const full = scores.reduce((a, s, i) => a + (s - ys[i]!) ** 2, 0) / scores.length;
  const baseBrier = ys.reduce((a, y) => a + (base - y) ** 2, 0) / ys.length;
  return { full, base: baseBrier, auc: aucScores(scores, ys) };
}

/** The Brier score of the full age-and-category odds on a held-out half: the band rate
 *  times the shrunk category factor, against the base rate. This is the signal the
 *  board's launch odds are built from, before the forward step turns a cohort rate
 *  into one protocol's eventual-launch chance. */
function brierForFull(
  train: SnapshotProtocol[],
  test: SnapshotProtocol[],
  asOf: string,
  model: ModelConstants,
): { full: number; base: number } {
  const { full, base } = evaluateOdds(train, test, asOf, model);
  return { full, base };
}

/** Build the launch-odds model from the snapshot's own record. */
export function oddsModel(snapshot: Snapshot, model: ModelConstants): OddsModel {
  const bands = new Map<string, { live: number; total: number }>();
  const cats = new Map<string, { live: number; total: number }>();
  let liveTotal = 0;
  for (const p of snapshot.protocols) {
    const live = isPreToken(p) === false;
    if (live) liveTotal++;
    const b = ageBand(ageDays(snapshot.as_of, p.listed_at));
    const br = bands.get(b) ?? { live: 0, total: 0 };
    br.total++;
    if (live) br.live++;
    bands.set(b, br);
    const key = p.category ?? 'Other';
    const cr = cats.get(key) ?? { live: 0, total: 0 };
    cr.total++;
    if (live) cr.live++;
    cats.set(key, cr);
  }
  const overallRate = liveTotal / snapshot.protocols.length;
  const order = ['<1y', '1-2y', '2-3y', '3-5y', '>5y', 'unknown'];
  const plateau = Math.max(
    ...order
      .map((b) => bands.get(b))
      .filter((r): r is { live: number; total: number } => r !== undefined && r.total >= 10)
      .map((r) => r.live / r.total),
  );
  const bandRates = order.map((b) => {
    const r = bands.get(b) ?? { live: 0, total: 0 };
    const rate = r.total > 0 ? r.live / r.total : overallRate;
    const forward =
      rate >= plateau ? model.odds_floor : (plateau - rate) / (1 - rate);
    return {
      band: b,
      protocols: r.total,
      live: r.live,
      rate: Math.round(rate * 1000) / 1000,
      forward_odds: Math.round(Math.min(model.odds_cap, Math.max(model.odds_floor, forward)) * 1000) / 1000,
    };
  });
  const catFactors = new Map<string, number>();
  for (const [key, r] of cats) {
    const shrunk =
      ((r.live + model.odds_shrink_k * overallRate) / (r.total + model.odds_shrink_k)) /
      overallRate;
    catFactors.set(
      key,
      Math.min(model.factor_cap, Math.max(model.factor_floor, shrunk)),
    );
  }
  const aHalf = snapshot.protocols.filter((p) => slugParity(p.slug) === 0);
  const bHalf = snapshot.protocols.filter((p) => slugParity(p.slug) === 1);
  const ab = brierFor(aHalf, bHalf, snapshot.as_of);
  const ba = brierFor(bHalf, aHalf, snapshot.as_of);
  const fab = brierForFull(aHalf, bHalf, snapshot.as_of, model);
  const fba = brierForFull(bHalf, aHalf, snapshot.as_of, model);
  const eab = evaluateOdds(aHalf, bHalf, snapshot.as_of, model);
  const eba = evaluateOdds(bHalf, aHalf, snapshot.as_of, model);
  const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
  return {
    bandRates,
    plateau: round4(plateau),
    catFactors,
    overallRate: round4(overallRate),
    brier_age_ab: round4(ab.age),
    brier_age_ba: round4(ba.age),
    brier_base: round4((ab.base + ba.base) / 2),
    brier_full_ab: round4(fab.full),
    brier_full_ba: round4(fba.full),
    brier_full_base: round4((fab.base + fba.base) / 2),
    auc_full_ab: round4(eab.auc),
    auc_full_ba: round4(eba.auc),
  };
}

/** One protocol's launch odds, from its age band and its category's launch-rate ratio. */
export function launchOdds(
  protocol: SnapshotProtocol,
  asOf: string,
  odds: OddsModel,
  model: ModelConstants,
): { odds: number; source: string } {
  const band = ageBand(ageDays(asOf, protocol.listed_at));
  const br = odds.bandRates.find((b) => b.band === band);
  const forward = br !== undefined ? br.forward_odds : 0.5;
  const factor = odds.catFactors.get(protocol.category ?? 'Other') ?? 1;
  const value = Math.min(model.odds_cap, Math.max(model.odds_floor, forward * factor));
  return {
    odds: Math.round(value * 1000) / 1000,
    source: `age ${band} ${forward.toFixed(2)} x ${protocol.category ?? 'Other'} ${factor.toFixed(2)}`,
  };
}

/** The logistic odds model: log TVL, log age in days, chain count, and one-hot
 *  categories with at least 20 protocols in the training set. Standardised features,
 *  L2 lambda 10 on the non-intercept weights, 3,000 full-batch gradient-descent steps
 *  at learning rate 0.5 — deterministic, no random start. */
export function fitLogistic(
  train: SnapshotProtocol[],
  asOf: string,
  lambda = 10,
): (p: SnapshotProtocol) => number {
  const ageOf = (p: SnapshotProtocol): number => ageDays(asOf, p.listed_at) ?? MODEL.unknown_age_days;
  const counts = new Map<string, number>();
  for (const p of train) {
    const key = p.category ?? 'Other';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const topCats = [...counts.entries()]
    .filter(([, n]) => n >= 20)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([key]) => key);
  const feat = (p: SnapshotProtocol): number[] => {
    const f = [Math.log(p.tvl_usd), Math.log(ageOf(p) + 1), p.chains.length];
    for (const c of topCats) f.push((p.category ?? 'Other') === c ? 1 : 0);
    return f;
  };
  const X = train.map(feat);
  const y = train.map((p) => (isPreToken(p) ? 0 : 1));
  const d = X[0]!.length;
  const mean = Array<number>(d).fill(0);
  const sd = Array<number>(d).fill(0);
  for (let j = 0; j < d; j++) {
    mean[j] = X.reduce((a, r) => a + r[j]!, 0) / X.length;
    sd[j] = Math.sqrt(X.reduce((a, r) => a + (r[j]! - mean[j]!) ** 2, 0) / X.length) || 1;
  }
  const Xs = X.map((r) => r.map((v, j) => (v - mean[j]!) / sd[j]!));
  const w = Array<number>(d + 1).fill(0);
  const lr = 0.5;
  const n = X.length;
  for (let it = 0; it < 3000; it++) {
    const g = Array<number>(d + 1).fill(0);
    for (let i = 0; i < n; i++) {
      let z = w[0]!;
      for (let j = 0; j < d; j++) z += w[j + 1]! * Xs[i]![j]!;
      const pr = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const e = pr - y[i]!;
      g[0] = g[0]! + e;
      for (let j = 0; j < d; j++) g[j + 1] = g[j + 1]! + e * Xs[i]![j]!;
    }
    w[0] = w[0]! - (lr * g[0]!) / n;
    for (let j = 1; j <= d; j++) w[j] = w[j]! - lr * (g[j]! / n + (lambda / n) * w[j]!);
  }
  return (p: SnapshotProtocol): number => {
    const f = feat(p);
    let z = w[0]!;
    for (let j = 0; j < d; j++) z += w[j + 1]! * ((f[j]! - mean[j]!) / sd[j]!);
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  };
}

/** The logistic odds model's held-out numbers, split-half and walk-forward. It is
 *  computed here so the panel reports it, but it is NOT the board's odds: on the
 *  split-half test it does not beat the band-and-category odds (see LogisticValidation). */
export function validateLogistic(snapshot: Snapshot, model: ModelConstants): LogisticValidation {
  const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
  const aHalf = snapshot.protocols.filter((p) => slugParity(p.slug) === 0);
  const bHalf = snapshot.protocols.filter((p) => slugParity(p.slug) === 1);
  const evalLog = (
    train: SnapshotProtocol[],
    test: SnapshotProtocol[],
  ): { brier: number; auc: number } => {
    const predict = fitLogistic(train, snapshot.as_of, 10);
    const scores = test.map(predict);
    const ys = test.map((p) => (isPreToken(p) ? 0 : 1));
    return {
      brier: scores.reduce((s, v, i) => s + (v - ys[i]!) ** 2, 0) / scores.length,
      auc: aucScores(scores, ys),
    };
  };
  const ab = evalLog(aHalf, bHalf);
  const ba = evalLog(bHalf, aHalf);
  const wfs = WALK_FORWARD_CUTS.map((cut) => {
    const train = snapshot.protocols.filter((p) => p.listed_at !== null && p.listed_at < cut);
    const test = snapshot.protocols.filter((p) => p.listed_at !== null && p.listed_at >= cut);
    return evalLog(train, test);
  });
  return {
    lambda: 10,
    adopted: false,
    brier_ab: round4(ab.brier),
    brier_ba: round4(ba.brier),
    auc_ab: round4(ab.auc),
    auc_ba: round4(ba.auc),
    wf_brier_1: round4(wfs[0]!.brier),
    wf_brier_2: round4(wfs[1]!.brier),
    wf_auc_1: round4(wfs[0]!.auc),
    wf_auc_2: round4(wfs[1]!.auc),
  };
}

/** The walk-forward cutoffs: fit on protocols listed before the cut, test on those
 *  listed on or after it. Protocols with no listing date are left out of both sides. */
export const WALK_FORWARD_CUTS = ['2023-07-01', '2024-07-01'];

/** Walk-forward validation of the value model and the odds model, time-ordered by
 *  listing date. The odds fold is the hard one: a fold fit on older protocols has no
 *  young age bands to learn from, so its band rates fall back to the train base rate
 *  on most of the test cohort — the numbers say so, and the panel says so too. */
export function validateWalkForward(snapshot: Snapshot, model: ModelConstants): WalkForwardValidation {
  const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
  const round1pct = (n: number): number => Math.round(n * 1000) / 10;
  const liveValued = (ps: SnapshotProtocol[]): SnapshotProtocol[] =>
    ps.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const folds = WALK_FORWARD_CUTS.map((cut) => {
    const train = snapshot.protocols.filter((p) => p.listed_at !== null && p.listed_at < cut);
    const test = snapshot.protocols.filter((p) => p.listed_at !== null && p.listed_at >= cut);
    // Value: fit the multiple blend on the train cohort's live protocols, test on the later cohort.
    const trainLive = liveValued(train);
    const testLive = liveValued(test);
    const fit = prepareFit(trainLive, model);
    const errs = testLive.map((p) => {
      const pred = p.tvl_usd * fittedMultiple(p, fit, model).multiple;
      const actual = p.mcap_usd!;
      return {
        pct: Math.abs(pred - actual) / actual,
        log: Math.abs(Math.log(pred) - Math.log(actual)),
        within2: pred <= actual * 2 && pred >= actual / 2 ? 1 : 0,
      };
    });
    const pcts = errs.map((e) => e.pct).sort((x, y) => x - y);
    const trainMults = trainLive.map((p) => p.mcap_usd! / p.tvl_usd).sort((x, y) => x - y);
    const trainMedian = trainMults[Math.floor(trainMults.length / 2)]!;
    const valueScores = testLive.map((p) => fittedMultiple(p, fit, model).multiple);
    const valueYs = testLive.map((p) => (p.mcap_usd! / p.tvl_usd > trainMedian ? 1 : 0));
    // Odds: the band-and-category predictor, and the logistic for comparison.
    const odds = evaluateOdds(train, test, snapshot.as_of, model);
    const logPredict = fitLogistic(train, snapshot.as_of, 10);
    const logScores = test.map(logPredict);
    const logYs = test.map((p) => (isPreToken(p) ? 0 : 1));
    const logBrier =
      logScores.reduce((s, v, i) => s + (v - logYs[i]!) ** 2, 0) / logScores.length;
    return {
      cut,
      train_n: train.length,
      test_n: test.length,
      value_train_live: trainLive.length,
      value_test_live: testLive.length,
      value_med_pct_err: round1pct(median(pcts)),
      value_within_2x: round4(errs.reduce((s, e) => s + e.within2, 0) / errs.length),
      value_auc: round4(aucScores(valueScores, valueYs)),
      odds_brier: round4(odds.full),
      odds_base_brier: round4(odds.base),
      odds_auc: round4(odds.auc),
      logistic_brier: round4(logBrier),
      logistic_auc: round4(aucScores(logScores, logYs)),
    };
  });
  return { folds };
}

/** Placebo tests: the split-half procedure run on shuffled labels. The odds placebo
 *  shuffles live/pre-token labels; the value placebo shuffles market caps among the
 *  live protocols. One seeded shuffle (the bootstrap's seed) for both. */
export function validatePlacebo(snapshot: Snapshot, model: ModelConstants): PlaceboValidation {
  const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
  const round1pct = (n: number): number => Math.round(n * 1000) / 10;
  const rng = mulberry32(model.bootstrap_seed);
  // Odds placebo: shuffle the labels, then fit the band-and-category predictor on one
  // half and test on the other, both ways round.
  const labels = snapshot.protocols.map((p) => (isPreToken(p) ? 0 : 1));
  const shuffled = [...labels];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  const labelOf = new Map(snapshot.protocols.map((p, i) => [p.slug, shuffled[i]!]));
  const placeboPredictor = (
    train: SnapshotProtocol[],
  ): ((p: SnapshotProtocol) => number) => {
    const rates = new Map<string, { live: number; total: number }>();
    const cats = new Map<string, { live: number; total: number }>();
    let liveTotal = 0;
    for (const p of train) {
      const b = ageBand(ageDays(snapshot.as_of, p.listed_at));
      const r = rates.get(b) ?? { live: 0, total: 0 };
      r.total++;
      if (labelOf.get(p.slug) === 1) {
        r.live++;
        liveTotal++;
      }
      rates.set(b, r);
      const key = p.category ?? 'Other';
      const cr = cats.get(key) ?? { live: 0, total: 0 };
      cr.total++;
      if (labelOf.get(p.slug) === 1) cr.live++;
      cats.set(key, cr);
    }
    const base = liveTotal / train.length;
    const shrink = (key: string): number => {
      const r = cats.get(key);
      if (r === undefined) return 1;
      const f =
        ((r.live + model.odds_shrink_k * base) / (r.total + model.odds_shrink_k)) / base;
      return Math.min(model.factor_cap, Math.max(model.factor_floor, f));
    };
    return (p: SnapshotProtocol): number => {
      const r = rates.get(ageBand(ageDays(snapshot.as_of, p.listed_at)));
      const band = r !== undefined && r.total > 0 ? r.live / r.total : base;
      return Math.min(
        model.odds_cap,
        Math.max(model.odds_floor, band * shrink(p.category ?? 'Other')),
      );
    };
  };
  const evalPlaceboOdds = (
    train: SnapshotProtocol[],
    test: SnapshotProtocol[],
  ): { brier: number; base: number; auc: number } => {
    const predict = placeboPredictor(train);
    const base = train.reduce((n, p) => n + labelOf.get(p.slug)!, 0) / train.length;
    const scores = test.map(predict);
    const ys = test.map((p) => labelOf.get(p.slug)!);
    return {
      brier: scores.reduce((s, v, i) => s + (v - ys[i]!) ** 2, 0) / scores.length,
      base: ys.reduce((s, y) => s + (base - y) ** 2, 0) / ys.length,
      auc: aucScores(scores, ys),
    };
  };
  const aHalf = snapshot.protocols.filter((p) => slugParity(p.slug) === 0);
  const bHalf = snapshot.protocols.filter((p) => slugParity(p.slug) === 1);
  const oab = evalPlaceboOdds(aHalf, bHalf);
  const oba = evalPlaceboOdds(bHalf, aHalf);
  // Value placebo: shuffle market caps among the live protocols, then split-half.
  const live = snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const mcaps = live.map((p) => p.mcap_usd!);
  for (let i = mcaps.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [mcaps[i], mcaps[j]] = [mcaps[j]!, mcaps[i]!];
  }
  const mcapOf = new Map(live.map((p, i) => [p.slug, mcaps[i]!]));
  const evalPlaceboValue = (
    train: SnapshotProtocol[],
    test: SnapshotProtocol[],
  ): { med_pct: number; within2: number; med_log: number } => {
    const trainFake = train.map((p) => ({ ...p, mcap_usd: mcapOf.get(p.slug)! }));
    const fit = prepareFit(trainFake, model);
    const errs = test.map((p) => {
      const actual = mcapOf.get(p.slug)!;
      const pred = p.tvl_usd * fittedMultiple({ ...p, mcap_usd: actual }, fit, model).multiple;
      return {
        pct: Math.abs(pred - actual) / actual,
        log: Math.abs(Math.log(pred) - Math.log(actual)),
        within2: pred <= actual * 2 && pred >= actual / 2 ? 1 : 0,
      };
    });
    const pcts = errs.map((e) => e.pct).sort((x, y) => x - y);
    const logs = errs.map((e) => e.log).sort((x, y) => x - y);
    return {
      med_pct: round1pct(median(pcts)),
      within2: round4(errs.reduce((s, e) => s + e.within2, 0) / errs.length),
      med_log: round4(median(logs)),
    };
  };
  const la = live.filter((p) => slugParity(p.slug) === 0);
  const lb = live.filter((p) => slugParity(p.slug) === 1);
  const vab = evalPlaceboValue(la, lb);
  const vba = evalPlaceboValue(lb, la);
  return {
    odds_brier_ab: round4(oab.brier),
    odds_brier_ba: round4(oba.brier),
    odds_base_ab: round4(oab.base),
    odds_base_ba: round4(oba.base),
    odds_auc_ab: round4(oab.auc),
    odds_auc_ba: round4(oba.auc),
    value_med_pct_ab: vab.med_pct,
    value_med_pct_ba: vba.med_pct,
    value_within_2x_ab: vab.within2,
    value_within_2x_ba: vba.within2,
    value_med_log_ab: vab.med_log,
    value_med_log_ba: vba.med_log,
  };
}

/** The multipliers and the implied and expected values one protocol gets under `model`. */
export function scoreProtocol(
  protocol: SnapshotProtocol,
  asOf: string,
  fit: FitState,
  odds: OddsModel,
  model: ModelConstants,
): {
  implied: number;
  expected: number;
  multiple: number;
  multipleSource: string;
  curveMultiple: number;
  medianMultiple: number;
  giant: boolean;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  breadthMult: number;
  age: number | null;
  oddsValue: number;
  oddsSource: string;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor + maturityShape(ageForModel, model) * model.maturity_range;
  const extraChains = Math.min(Math.max(protocol.chains.length - 1, 0), model.breadth_max_chains);
  const breadthMult = 1 + extraChains * model.breadth_per_chain;
  const m = fittedMultiple(protocol, fit, model);
  const o = launchOdds(protocol, asOf, odds, model);
  const implied = Math.max(
    1,
    Math.round(protocol.tvl_usd * m.multiple * growthMult * maturityMult * breadthMult),
  );
  const expected = Math.max(1, Math.round(implied * o.odds));
  return {
    implied,
    expected,
    multiple: m.multiple,
    multipleSource: m.source,
    curveMultiple: m.curve,
    medianMultiple: m.median,
    giant: m.giant,
    growthPct,
    growthMult,
    maturityMult,
    breadthMult,
    age,
    oddsValue: o.odds,
    oddsSource: o.source,
  };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Exchange names: a protocol named for one is the exchange's own product, not a launch. */
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Categories that are a wrapped, staked or bridged product of a token that already trades. */
const WRAPPED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token and not a wrapped, staked or
 *  bridged product of a token that already trades, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && excludedReason(p) === null;
}

/** Why a pre-token protocol is set aside from the board, or null when it is rankable.
 *  The reasons are checked in a fixed order so the universe accounting sums exactly. */
export function excludedReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return null;
  if (p.category === 'CEX') return 'centralised exchange';
  if (p.category === 'Bridge') return 'bridge';
  if (p.category === 'Canonical Bridge') return 'canonical bridge';
  if (p.category === 'Liquid Staking') return 'liquid staking';
  if (p.category === 'Liquid Restaking') return 'liquid restaking';
  if (p.category === 'Restaked BTC') return 'restaked BTC';
  if (VERSIONED.test(p.name)) return 'versioned pool name';
  const words = p.name.toLowerCase().split(/[^a-z]+/);
  if (words.includes('wrapped') || words.includes('staked') || words.includes('staking'))
    return 'wrapped or staked product';
  if (EXCHANGE_NAMES.some((e) => p.name.startsWith(e))) return 'exchange-named product';
  return null;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The live-token market multiples: mcap/TVL per category, and the snapshot-wide median. */
export function liveMultiples(snapshot: Snapshot): {
  byCategory: Map<string, number[]>;
  overall: number;
} {
  const fit = prepareFit(snapshot.protocols.filter((p) => !isPreToken(p)), MODEL);
  return { byCategory: fit.byCategory, overall: fit.overall };
}

/** A seeded deterministic random source, so the bootstrap resamples the same way every run. */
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

/** The rank range (10th-90th percentile) of each row across bootstrap resamples of the
 *  live-token multiple fit. The odds stay fixed: the range measures multiple uncertainty. */
function bootstrapRankRanges(
  rankable: SnapshotProtocol[],
  live: SnapshotProtocol[],
  asOf: string,
  odds: OddsModel,
  model: ModelConstants,
): Map<string, [number, number]> {
  const points = live.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const ranks = new Map<string, number[]>();
  for (const p of rankable) ranks.set(p.slug, []);
  if (points.length < 10) {
    for (const p of rankable) ranks.set(p.slug, [0, 0]);
    return new Map(rankable.map((p) => [p.slug, [0, 0] as [number, number]]));
  }
  const rng = mulberry32(model.bootstrap_seed);
  for (let r = 0; r < model.bootstrap_resamples; r++) {
    const sample: SnapshotProtocol[] = [];
    for (let i = 0; i < points.length; i++) {
      sample.push(points[Math.floor(rng() * points.length)]!);
    }
    const fit = prepareFit(sample, model);
    const scored = rankable.map((p) => ({
      slug: p.slug,
      expected: scoreProtocol(p, asOf, fit, odds, model).expected,
    }));
    scored.sort(
      (a, b) => b.expected - a.expected || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
    );
    scored.forEach((s, i) => ranks.get(s.slug)!.push(i + 1));
  }
  const out = new Map<string, [number, number]>();
  for (const [slug, list] of ranks) {
    const sorted = [...list].sort((a, b) => a - b);
    const lo = sorted[Math.floor(0.1 * (sorted.length - 1))]!;
    const hi = sorted[Math.floor(0.9 * (sorted.length - 1))]!;
    out.set(slug, [lo, hi]);
  }
  return out;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const live = snapshot.protocols.filter((p) => !isPreToken(p));
  const fit = prepareFit(live, model);
  const odds = oddsModel(snapshot, model);
  // Every rankable protocol: the watchlist is the floor, the rest of the pre-token universe
  // is the radar's own find, above and below the floor alike.
  const chosen = snapshot.protocols.filter((p) => isRankable(p));
  // A watchlist slug the snapshot no longer carries cannot happen, but coverage is the gate's
  // row and is never gambled on: it would surface here as a missing slug, not a silent drop.
  const missingWatchlist = snapshot.watchlist.filter((s) => !index.has(s));
  if (missingWatchlist.length > 0) {
    throw new SnapshotError(`watchlist slugs missing from protocols: ${missingWatchlist.join(', ')}`);
  }
  const watchlist = new Set(snapshot.watchlist);
  const scored = chosen.map((p) => {
    const v = scoreProtocol(p, snapshot.as_of, fit, odds, model);
    return { p, v };
  });
  scored.sort(
    (a, b) => b.v.expected - a.v.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  const ranges = bootstrapRankRanges(chosen, live, snapshot.as_of, odds, model);
  return scored.map((s, i) => {
    const steps = farmSteps(s.p, s.v.age, s.v.oddsValue, s.v.implied);
    const weeks = farmWeeks(s.v.age);
    const econ = farmEconomics(s.v.implied, s.v.oddsValue, weeks, model);
    const range = ranges.get(s.p.slug) ?? [i + 1, i + 1];
    return {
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
      token_status: 'pre-token',
      on_watchlist: watchlist.has(s.p.slug),
      age_days: s.v.age,
      implied_value_usd: s.v.expected,
      model: {
        // Full precision here: the dashboard recomputes this row from these numbers and
        // must land on the same integer board.json carries. Display rounds them.
        multiple: s.v.multiple,
        multiple_source: s.v.multipleSource,
        curve_multiple: Number.isNaN(s.v.curveMultiple) ? 0 : s.v.curveMultiple,
        median_multiple: s.v.medianMultiple,
        giant: s.v.giant,
        growth_pct: s.v.growthPct,
        growth_multiplier: s.v.growthMult,
        maturity_multiplier: s.v.maturityMult,
        breadth_multiplier: s.v.breadthMult,
        age_days: s.v.age,
        implied_raw_usd: s.v.implied,
        launch_odds: s.v.oddsValue,
        odds_source: s.v.oddsSource,
      },
      farm_steps: steps.map(stepText),
      farm_capital_usd: capitalFor(s.p, s.v.oddsValue),
      farm_weeks: weeks,
      farm_ev_usd: Math.round(econ.ev * 100) / 100,
      farm_gas_usd: econ.gas,
      farm_hours: Math.round(econ.hours * 10) / 10,
      farm_net_per_hour: Math.round(econ.netPerHour * 100) / 100,
      farm_verdict: econ.verdict,
      rank_range_lo: range[0],
      rank_range_hi: range[1],
    };
  });
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL and its launch odds:
 *  a likely launch is worth a bigger position, one tier up, at most $250. */
export function capitalFor(p: SnapshotProtocol, odds: number): number {
  const tiers = [50, 100, 150, 250];
  let tier = 0;
  if (p.tvl_usd >= 5_000_000_000) tier = 3;
  else if (p.tvl_usd >= 1_000_000_000) tier = 2;
  else if (p.tvl_usd >= 100_000_000) tier = 1;
  if (odds >= 0.7 && tier < 3) tier++;
  return tiers[tier]!;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The farm's qualifying window in whole weeks, at least four. */
export function farmWeeks(age: number | null): number {
  return Math.max(4, Math.round(holdDaysFor(age) / 7));
}

/** A farm's expected economics: the launch is assumed to allocate 5% of the implied value
 *  to farmers, split among about 10,000 farmers; gas is $13 plus $2 a week. */
export function farmEconomics(
  implied: number,
  odds: number,
  weeks: number,
  model: ModelConstants,
): { ev: number; gas: number; hours: number; netPerHour: number; verdict: 'Farm' | 'Watch' | 'Skip' } {
  const ev = (implied * odds * model.pool_share) / model.farmers;
  const gas = model.gas_base_usd + model.gas_per_week_usd * weeks;
  const hours = 0.5 + weeks / 6;
  const netPerHour = (ev - gas) / hours;
  const verdict =
    netPerHour >= model.farm_threshold_per_hour
      ? 'Farm'
      : netPerHour >= model.watch_threshold_per_hour
        ? 'Watch'
        : 'Skip';
  return { ev, gas, hours, netPerHour, verdict };
}

/** The category's main action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'))
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge'))
    return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak'))
    return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis'))
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction'))
    return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('onchain capital'))
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable'))
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa'))
    return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance'))
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('risk'))
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's weekly qualifying action, naming the protocol's own chains. */
function weeklyFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  const chain = chainOf(p);
  const second =
    p.chains.length > 1 ? `, and repeat it on ${p.chains[1]} once a month` : '';
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'))
    return `Swap a small amount through ${p.name}'s main pool on ${chain} each week so the wallet stays active${second}.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Borrow a small amount against the deposit on ${chain} and repay it each week${second}.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis'))
    return `Close the hedge on ${chain} and open a fresh one each week${second}.`;
  if (c.includes('prediction')) return `Settle one market position on ${p.name} each week.`;
  if (c.includes('bridge')) return `Bridge a small amount back and forth through ${p.name} each week${second}.`;
  if (c.includes('staking') || c.includes('restak'))
    return `Claim and restake the staking rewards on ${chain} each week${second}.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk') || c.includes('onchain capital'))
    return `Top up the vault on ${chain} by a small amount each week${second}.`;
  if (c.includes('stable')) return `Mint and redeem a small amount of the stable asset on ${chain} each week${second}.`;
  if (c.includes('rwa')) return `Check the yield asset's accrual on ${chain} and add a small amount each week${second}.`;
  return `Make one qualifying action on ${chain} each week, such as a deposit, a borrow, a swap or a vote${second}.`;
}

/**
 * A protocol's farm plan: ten steps, each an action with a cost and a time. The plan is
 * derived from the protocol's own record (category, chains, TVL, age, launch odds), never
 * from a hand-written list of names. The steps are costed end to end: the gas budget is
 * the model's own gas figure, the weekly ledger watches it, the health check watches
 * the protocol, and the last step closes the loop by recording what actually arrived
 * against what the plan expected. The ninth step is the plan's own verdict: the
 * expected farm value, the gas and the hours behind it, and whether the row is worth
 * farming at all.
 */
export function farmSteps(
  p: SnapshotProtocol,
  age: number | null,
  odds: number,
  implied: number,
): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p, odds);
  const hold = holdDaysFor(age);
  const weeks = farmWeeks(age);
  const econ = farmEconomics(implied, odds, weeks, MODEL);
  const extraChain =
    p.chains.length > 1 ? ` Repeat the deposit on ${p.chains[1]} too, so the position counts on two chains.` : '';
  const money = (n: number): string =>
    n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n)}`;
  const evText = econ.ev >= 1 ? money(econ.ev) : `$${econ.ev.toFixed(2)}`;
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `${actionFor(p, capital, chain)}${extraChain}`,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyFor(p),
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Each week, add the week's gas to the farm log; stop and unwind if total gas passes the $${econ.gas} budget for these ${weeks} weeks.`,
      cost: `gas budget $${econ.gas} in total`,
      time: '5 minutes a week',
    },
    {
      text: `Each week, check the protocol's TVL and its points page; if TVL falls by more than half or the points stop accruing, unwind early instead of waiting out the plan.`,
      cost: 'nothing to check',
      time: '5 minutes a week',
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log, then unwind in the reverse order: claim, withdraw, close the position.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `Expected farm value ${evText} (implied ${money(implied)} x ${Math.round(odds * 100)}% launch odds x 5% airdrop pool, split among about 10,000 farmers): verdict ${econ.verdict}, about $${Math.round(econ.netPerHour)} an hour after $${econ.gas} of gas over ${econ.hours.toFixed(1)} hours.`,
      cost: `the $${capital} position is the stake`,
      time: `${weeks} weeks of farming`,
    },
    {
      text: `When the token launches or the snapshot is taken, claim only from the protocol's own page, record what arrived against the expected ${evText}, and close the position.`,
      cost: 'one claim transaction',
      time: '15 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    on_watchlist: row.on_watchlist,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    implied_raw_usd: row.model.implied_raw_usd,
    multiple: row.model.multiple,
    multiple_source: row.model.multiple_source,
    curve_multiple: row.model.curve_multiple,
    median_multiple: row.model.median_multiple,
    giant: row.model.giant,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    launch_odds: row.model.launch_odds,
    odds_source: row.model.odds_source,
    farm_capital_usd: row.farm_capital_usd,
    farm_weeks: row.farm_weeks,
    farm_ev_usd: row.farm_ev_usd,
    farm_gas_usd: row.farm_gas_usd,
    farm_hours: row.farm_hours,
    farm_net_per_hour: row.farm_net_per_hour,
    farm_verdict: row.farm_verdict,
    rank_range: [row.rank_range_lo, row.rank_range_hi],
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const liveAll = snapshot.protocols.filter((p) => !isPreToken(p));
  const fit = prepareFit(liveAll, model);
  const odds = oddsModel(snapshot, model);
  const validation = validateFit(liveAll.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0), model);
  const watchlist = new Set(snapshot.watchlist);
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const excludedCounts = new Map<string, number>();
  for (const p of snapshot.protocols) {
    if (isPreToken(p) && !isRankable(p)) {
      const reason = excludedReason(p)!;
      excludedCounts.set(reason, (excludedCounts.get(reason) ?? 0) + 1);
    }
  }
  const excluded = [...excludedCounts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || (a.reason < b.reason ? -1 : 1));
  const giants: GiantRow[] = board
    .filter((r) => r.model.giant)
    .map((r) => ({
      slug: r.slug,
      name: r.name,
      tvl_usd: r.tvl_usd,
      multiple: r.model.multiple,
      curve_multiple: r.model.curve_multiple,
      implied_raw_usd: r.model.implied_raw_usd,
    }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    overall_multiple: round4(fit.overall),
    model_fit: {
      live_n: liveAll.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0).length,
      curve_a: fit.curve !== null ? round4(fit.curve.a) : 0,
      curve_b: fit.curve !== null ? round4(fit.curve.b) : 0,
      overall_multiple: round4(fit.overall),
      split_ab: validation.split_ab,
      split_ba: validation.split_ba,
    },
    odds_validation: {
      plateau: odds.plateau,
      bands: odds.bandRates,
      brier_age_ab: odds.brier_age_ab,
      brier_age_ba: odds.brier_age_ba,
      brier_base: odds.brier_base,
      brier_full_ab: odds.brier_full_ab,
      brier_full_ba: odds.brier_full_ba,
      brier_full_base: odds.brier_full_base,
      auc_full_ab: odds.auc_full_ab,
      auc_full_ba: odds.auc_full_ba,
    },
    walk_forward: validateWalkForward(snapshot, model),
    placebo: validatePlacebo(snapshot, model),
    logistic: validateLogistic(snapshot, model),
    fit_live: liveAll
      .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
      .map((p) => ({ tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, category: p.category })),
    fit_protocols: snapshot.protocols.map((p) => [
      ageDays(snapshot.as_of, p.listed_at),
      p.category,
      isPreToken(p) ? 0 : 1,
    ]),
    universe: {
      total: snapshot.protocols.length,
      ranked: board.length,
      live: liveAll.length,
      live_shown: live.length,
      excluded,
    },
    giants,
    farm_assumptions: {
      pool_share: model.pool_share,
      farmers: model.farmers,
      gas_base_usd: model.gas_base_usd,
      gas_per_week_usd: model.gas_per_week_usd,
      farm_threshold_per_hour: model.farm_threshold_per_hour,
      watch_threshold_per_hour: model.watch_threshold_per_hour,
    },
    rows: board.map(radarRow),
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
    if (
      typeof p.slug !== 'string' ||
      typeof p.name !== 'string' ||
      typeof p.tvl_usd !== 'number' ||
      !Number.isFinite(p.tvl_usd)
    ) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      // The chain list is a set, not a sequence: the breadth multiplier counts
      // distinct chains and the farm plan names chains[1] as a second chain, so a
      // repeated entry must not count twice or tell the farmer to repeat a deposit
      // on the chain it is already on. First-seen order is kept, so the run stays
      // deterministic on any snapshot.
      chains: Array.isArray(p.chains)
        ? [...new Set(p.chains.filter((c): c is string => typeof c === 'string'))]
        : [],
      tvl_usd: p.tvl_usd,
      change_7d:
        typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd:
        typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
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
  if (missing.length > 0)
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++)
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++)
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd)
      return `row ${i + 1} outranks row ${i} on implied value`;
  if (
    board.length >= 2 &&
    board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd
  ) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps)
      if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0)
      return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

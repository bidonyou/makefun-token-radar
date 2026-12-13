// The token radar's model, radar-2: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds the
// 160 pre-token protocols below the floor with the strongest implied value: the early rows the radar
// exists to find. A protocol is pre-token when its record carries no token (no market cap, no
// CoinGecko id, no symbol); the snapshot's live-token protocols are kept apart and shown with the
// market's own values, never mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures, through five factors:
//
//   peer multiple  = the median mcap/TVL of the token-bearing protocols in the same category
//                    (at least 3 peers, else the global median; clamped to [0.02, 2.0], so one
//                    outlier category cannot set the price for the rest)
//   tvl factor     = (tvl_usd / 100,000,000) ^ (0.85 - 1): value grows sublinearly with size, so a
//                    protocol ten times as big is not worth ten times as much
//   growth         = 1 + 0.35 * tanh(clamp(change_7d, -40, 80) / 60): seven-day growth, dampened
//                    and saturating, so a one-week spike cannot double a valuation
//   maturity       = 0.75 + 0.45 * (1 - exp(-age_days / 540)): the longer a protocol has run with
//                    no token, the more pent-up value, saturating after about a year and a half
//   chain breadth  = 1 + 0.03 * min(chains - 1, 5): each extra chain adds a little, capped
//
//   implied = max(1, round(peer_multiple * tvl_usd * tvl_factor * growth * maturity * chains))
//
// No protocol name is ever special-cased: the same function scores every row, and the peer table is
// built from the snapshot itself at run time.
//
// Radar-3 adds a second layer that never touches the implied value above, so the dashboard's own
// recompute still lands on the same whole dollar. Each row now also carries:
//
//   confidence            = a 0..100 score for how much of the model's evidence the snapshot
//                           actually records: growth reported, age known, enough same-category
//                           peers to trust the multiple, a named category, more than one chain,
//                           and a category-momentum reading available. A row built on thin
//                           evidence scores low even when its implied value is high.
//   value_drivers         = the implied value as a waterfall in whole dollars: the peer-priced
//                           base, then what the TVL factor, the growth factor, the maturity
//                           factor and the chain factor each add or subtract, summing to the total.
//   concentration_penalty = how much of the protocol's footprint sits on one chain, estimated
//                           from its chain count (a single-chain protocol is fully concentrated).
//                           It is a diagnostic haircut shown beside the row, not a factor in the
//                           implied value: the snapshot carries no per-chain TVL to price it with.
//   category_momentum     = the median seven-day TVL change of the token-bearing protocols in
//                           the row's own category, so a reader sees whether the row's peers are
//                           growing or shrinking around it.
//   launch_readiness      = High / Medium / Low from the protocol's age, its TVL and its
//                           seven-day growth: old, large and growing reads High; young, small or
//                           shrinking reads Low. Readiness is about how seasoned the record is,
//                           never a prediction that a token will be issued.
//
// The farm plan grows with the protocol too: one step per major chain it runs on, naming that
// chain's bridge, deposit or position action, plus a risk note where the protocol runs on a
// single chain and a bad day on that chain is a bad day for the whole position.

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

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  peer_min_peers: number;
  multiple_floor: number;
  multiple_cap: number;
  tvl_elasticity: number;
  tvl_reference_usd: number;
  growth_weight: number;
  growth_scale: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_scale_days: number;
  unknown_age_days: number;
  chain_step: number;
  chain_max_extra: number;
  /** Confidence points: growth reported, age known, strong peer set, named category, multi-chain, momentum known. */
  confidence_growth_known: number;
  confidence_age_known: number;
  confidence_strong_peers: number;
  confidence_named_category: number;
  confidence_multi_chain: number;
  confidence_momentum_known: number;
  /** Concentration penalty for a protocol on exactly one chain, scaled down as chains are added. */
  concentration_single_chain: number;
  /** Launch-readiness cutoffs: age in days, TVL in dollars, seven-day growth in per cent. */
  readiness_high_age_days: number;
  readiness_high_tvl_usd: number;
  readiness_high_growth_pct: number;
  readiness_medium_age_days: number;
  readiness_medium_tvl_usd: number;
  readiness_medium_growth_pct: number;
  /** How many extra chains past the first two get their own farm step. */
  farm_extra_chain_steps: number;
}

export const MODEL: ModelConstants = {
  peer_min_peers: 3,
  multiple_floor: 0.02,
  multiple_cap: 2.0,
  tvl_elasticity: 0.85,
  tvl_reference_usd: 100_000_000,
  growth_weight: 0.35,
  growth_scale: 60,
  growth_floor: -40,
  growth_cap: 80,
  maturity_floor: 0.75,
  maturity_range: 0.45,
  maturity_scale_days: 540,
  unknown_age_days: 365,
  chain_step: 0.03,
  chain_max_extra: 5,
  confidence_growth_known: 25,
  confidence_age_known: 20,
  confidence_strong_peers: 25,
  confidence_named_category: 10,
  confidence_multi_chain: 10,
  confidence_momentum_known: 10,
  concentration_single_chain: 0.3,
  readiness_high_age_days: 365,
  readiness_high_tvl_usd: 100_000_000,
  readiness_high_growth_pct: 0,
  readiness_medium_age_days: 180,
  readiness_medium_tvl_usd: 25_000_000,
  readiness_medium_growth_pct: -10,
  farm_extra_chain_steps: 2,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-3';

/** How many pre-token protocols below the watchlist floor the early radar carries. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** The implied value as a waterfall in whole dollars: each factor's own addition, summing to the total. */
export interface ValueDrivers {
  base_usd: number;
  tvl_factor_usd: number;
  growth_usd: number;
  maturity_usd: number;
  chain_usd: number;
  total_usd: number;
}

/** How seasoned a protocol's record is: old, large and growing reads High. */
export type LaunchReadiness = 'High' | 'Medium' | 'Low';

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
  age_days: number | null;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    tvl_factor: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    age_days: number | null;
  };
  confidence: number;
  value_drivers: ValueDrivers;
  concentration_penalty: number;
  category_momentum_pct: number | null;
  launch_readiness: LaunchReadiness;
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with its farm plan and model factors. */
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
  peer_multiple: number;
  tvl_factor: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  confidence: number;
  value_drivers: ValueDrivers;
  concentration_penalty: number;
  category_momentum_pct: number | null;
  launch_readiness: LaunchReadiness;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  watchlist: string[];
  board_size: number;
  early_size: number;
  live_size: number;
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

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The peer table: for each category, the median market-cap-to-TVL ratio of the token-bearing
 * protocols in it (only categories with at least `peer_min_peers` peers get their own multiple;
 * the rest fall back to the global median), clamped so one outlier category cannot price the rest.
 * Built from the snapshot itself, never from a hand-written list.
 */
export function peerMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): { byCategory: Map<string, number>; global: number } {
  const ratiosByCategory = new Map<string, number[]>();
  const allRatios: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    allRatios.push(ratio);
    const key = p.category ?? 'Other';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  const clamp = (n: number): number => Math.min(model.multiple_cap, Math.max(model.multiple_floor, n));
  const global = allRatios.length > 0 ? clamp(median(allRatios)) : 0.25;
  const byCategory = new Map<string, number>();
  for (const [category, ratios] of ratiosByCategory) {
    if (ratios.length >= model.peer_min_peers) byCategory.set(category, clamp(median(ratios)));
  }
  return { byCategory, global };
}

/** The peer multiple one protocol gets: its category's median, or the global median. */
export function peerMultipleFor(p: SnapshotProtocol, peers: { byCategory: Map<string, number>; global: number }): number {
  return peers.byCategory.get(p.category ?? 'Other') ?? peers.global;
}

/** The five factors and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  peers: { byCategory: Map<string, number>; global: number },
  model: ModelConstants = MODEL,
): { implied: number; peerMultiple: number; tvlFactor: number; growthPct: number; growthMult: number; maturityMult: number; chainMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  // Each factor is rounded to four decimals before it is used, so the dashboard's own recompute
  // from the factors board.json carries lands on the same whole dollar.
  const peerMultiple = round4(peerMultipleFor(protocol, peers));
  const tvlFactor = round4(Math.pow(Math.max(protocol.tvl_usd, 1) / model.tvl_reference_usd, model.tvl_elasticity - 1));
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = round4(1 + model.growth_weight * Math.tanh(growthPct / model.growth_scale));
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = round4(model.maturity_floor + model.maturity_range * (1 - Math.exp(-Math.max(ageForModel, 0) / model.maturity_scale_days)));
  const extraChains = Math.min(Math.max(protocol.chains.length - 1, 0), model.chain_max_extra);
  const chainMult = round4(1 + model.chain_step * extraChains);
  const implied = Math.max(1, Math.round(peerMultiple * protocol.tvl_usd * tvlFactor * growthMult * maturityMult * chainMult));
  return { implied, peerMultiple, tvlFactor, growthPct, growthMult, maturityMult, chainMult, age };
}

/** How many token-bearing protocols each category contributes as pricing peers. */
export function categoryPeerCounts(snapshot: Snapshot): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const key = p.category ?? 'Other';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * The category-momentum table: for each category, the median seven-day TVL change of the
 * token-bearing protocols in it (only protocols that report a change count), plus the global
 * median across all of them. A category whose live tokens are growing is a rising tide for
 * the pre-token protocols in it; one whose tokens are shrinking is a headwind.
 */
export function categoryMomentum(snapshot: Snapshot): { byCategory: Map<string, number>; global: number | null } {
  const changesByCategory = new Map<string, number[]>();
  const allChanges: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.change_7d === null || !Number.isFinite(p.change_7d)) continue;
    allChanges.push(p.change_7d);
    const key = p.category ?? 'Other';
    const list = changesByCategory.get(key) ?? [];
    list.push(p.change_7d);
    changesByCategory.set(key, list);
  }
  const global = allChanges.length > 0 ? round4(median(allChanges)) : null;
  const byCategory = new Map<string, number>();
  for (const [category, changes] of changesByCategory) {
    if (changes.length >= 1) byCategory.set(category, round4(median(changes)));
  }
  return { byCategory, global };
}

/** The momentum reading one protocol gets: its category's median, or the global median. */
export function momentumFor(p: SnapshotProtocol, table: { byCategory: Map<string, number>; global: number | null }): number | null {
  return table.byCategory.get(p.category ?? 'Other') ?? table.global;
}

/**
 * The concentration penalty: the share of the protocol's footprint that sits on its busiest
 * chain, estimated as one over its chain count because the snapshot carries no per-chain TVL.
 * A protocol on one chain scores the full single-chain penalty; each extra chain dilutes it.
 * This is a diagnostic shown beside the row, never a factor in the implied value.
 */
export function concentrationPenalty(p: SnapshotProtocol, model: ModelConstants = MODEL): number {
  const chains = Math.max(p.chains.length, 1);
  return round4(model.concentration_single_chain / chains);
}

/**
 * The confidence score, 0..100: how much of the model's evidence the snapshot actually
 * records for this protocol. Growth reported, age known, a peer set big enough to trust the
 * multiple, a named category, more than one chain, and a momentum reading available. The
 * weights add to 100, so a row with every fact recorded scores 100 and one with none scores 0.
 */
export function confidenceFor(
  p: SnapshotProtocol,
  age: number | null,
  peerCount: number,
  momentum: number | null,
  model: ModelConstants = MODEL,
): number {
  let score = 0;
  if (p.change_7d !== null && Number.isFinite(p.change_7d)) score += model.confidence_growth_known;
  if (age !== null) score += model.confidence_age_known;
  if (peerCount >= model.peer_min_peers) score += model.confidence_strong_peers;
  if (p.category !== null && p.category.trim().length > 0) score += model.confidence_named_category;
  if (p.chains.length >= 2) score += model.confidence_multi_chain;
  if (momentum !== null) score += model.confidence_momentum_known;
  return Math.min(100, Math.max(0, score));
}

/**
 * The implied value as a waterfall in whole dollars. The factors multiply, so each step's
 * contribution is what that factor adds to (or subtracts from) the running total: the
 * peer-priced base first, then the TVL factor, the growth factor, the maturity factor and
 * the chain factor, each applied to the total the previous step produced. The five
 * contributions sum to the implied value the model writes, before its final max(1, round).
 */
export function valueDriversFor(v: {
  implied: number;
  peerMultiple: number;
  tvlFactor: number;
  growthMult: number;
  maturityMult: number;
  chainMult: number;
  tvl_usd: number;
}): ValueDrivers {
  const base = v.peerMultiple * v.tvl_usd;
  const afterTvl = base * v.tvlFactor;
  const afterGrowth = afterTvl * v.growthMult;
  const afterMaturity = afterGrowth * v.maturityMult;
  const afterChain = afterMaturity * v.chainMult;
  return {
    base_usd: Math.round(base),
    tvl_factor_usd: Math.round(afterTvl - base),
    growth_usd: Math.round(afterGrowth - afterTvl),
    maturity_usd: Math.round(afterMaturity - afterGrowth),
    chain_usd: Math.round(afterChain - afterMaturity),
    total_usd: Math.max(1, Math.round(afterChain)),
  };
}

/**
 * Launch readiness from the protocol's own record: old, large and growing reads High;
 * middling on age, size or growth reads Medium; young, small or shrinking reads Low.
 * A protocol whose listing date is unknown is read at the model's unknown age, the same
 * assumption the maturity factor makes, so the two never disagree about how old it is.
 */
export function launchReadiness(
  p: SnapshotProtocol,
  age: number | null,
  growthPct: number,
  model: ModelConstants = MODEL,
): LaunchReadiness {
  const ageForTier = age ?? model.unknown_age_days;
  const high =
    ageForTier >= model.readiness_high_age_days &&
    p.tvl_usd >= model.readiness_high_tvl_usd &&
    growthPct >= model.readiness_high_growth_pct;
  if (high) return 'High';
  const medium =
    ageForTier >= model.readiness_medium_age_days &&
    p.tvl_usd >= model.readiness_medium_tvl_usd &&
    growthPct >= model.readiness_medium_growth_pct;
  return medium ? 'Medium' : 'Low';
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const peers = peerMultiples(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug it names is on the board.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined && isRankable(p)) chosen.set(slug, p);
  }
  // The early radar: the pre-token protocols below the floor with the strongest implied value.
  // Ranked by the model, not by raw TVL: a smaller protocol growing fast can outrank a bigger
  // stagnant one. Never a replacement for a watchlist row: a chosen protocol stays chosen.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .map((p) => ({ p, value: impliedValue(p, snapshot.as_of, peers, model).implied }))
    .sort((a, b) => b.value - a.value || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const e of early) chosen.set(e.p.slug, e.p);

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, peers, model);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  // The radar-3 layer: peer counts and category momentum come from the snapshot itself, and
  // every row's confidence, drivers, concentration, momentum and readiness are derived from
  // them and from the row's own factors. None of it changes the implied value above.
  const peerCounts = categoryPeerCounts(snapshot);
  const momentumTable = categoryMomentum(snapshot);
  return scored.map((s, i) => {
    const momentum = momentumFor(s.p, momentumTable);
    const peerCount = peerCounts.get(s.p.category ?? 'Other') ?? 0;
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
      token_status: 'pre-token' as const,
      age_days: s.age,
      implied_value_usd: s.implied,
      model: {
        peer_multiple: round4(s.peerMultiple),
        tvl_factor: round4(s.tvlFactor),
        growth_pct: round4(s.growthPct),
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        chain_multiplier: round4(s.chainMult),
        age_days: s.age,
      },
      confidence: confidenceFor(s.p, s.age, peerCount, momentum, model),
      value_drivers: valueDriversFor({ implied: s.implied, peerMultiple: s.peerMultiple, tvlFactor: s.tvlFactor, growthMult: s.growthMult, maturityMult: s.maturityMult, chainMult: s.chainMult, tvl_usd: s.p.tvl_usd }),
      concentration_penalty: concentrationPenalty(s.p, model),
      category_momentum_pct: momentum,
      launch_readiness: launchReadiness(s.p, s.age, s.growthPct, model),
      farm_steps: farmSteps(s.p, s.age).map(stepText),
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

/** The second chain a protocol names, or null when it runs on one chain only. */
function secondChainOf(p: SnapshotProtocol): string | null {
  return p.chains.length > 1 ? p.chains[1]! : null;
}

/** Whether the protocol's main chain is a high-gas chain (Ethereum mainnet). */
function isHighGas(p: SnapshotProtocol): boolean {
  return chainOf(p) === 'Ethereum';
}

/** How much capital one farm position needs, from the protocol's own TVL tier. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** The gas line for one transaction on the protocol's main chain. */
function gasLine(p: SnapshotProtocol): string {
  return isHighGas(p)
    ? 'about $5 to $15 of gas on Ethereum mainnet, so batch your actions into one trip'
    : 'under $1 of gas on this chain';
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's main action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and borrow $20 of a stablecoin against it, then repay the borrow within a week.`;
  if (c.includes('dex')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain}, in the pair the pool's own page lists first, and keep the position open.`;
  if (c.includes('yield aggregator') || c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} of USDC into a ${name} vault on ${chain} and keep the vault shares in the same wallet.`;
  if (c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return `Deposit $${capital} of USDC into ${name}'s highest-TVL strategy on ${chain} and keep the position open.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${capital} of USDC into ${chain} through ${name}, then use the bridged funds in one app on ${chain} instead of bridging straight back.`;
  if (c.includes('restak') || c.includes('liquid staking') || c.includes('staking')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token in the same wallet.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} on ${chain}, open one small hedged position, and close it within a week.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and take one small position in a market that closes within two weeks.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the same wallet.`;
  if (c.includes('rwa') || c.includes('basis trading')) return `Mint $${capital} of the protocol's yield-bearing asset on ${chain} and hold it in the same wallet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} for a protocol you already use, and keep the policy active.`;
  if (c.includes('payment')) return `Pay one real invoice or subscription of at least $${Math.min(capital, 25)} through ${name} on ${chain}, then keep a small balance in the wallet.`;
  if (c.includes('launchpad')) return `Stake $${capital} of the chain's asset in ${name}'s launch pool on ${chain} and join one sale allocation.`;
  if (c.includes('nft')) return `Buy one floor item of at least $${Math.min(capital, 25)} on ${name} on ${chain} and list it for sale at your cost.`;
  if (c.includes('ai agent') || c.includes('decentralized ai')) return `Spend $${Math.min(capital, 25)} running one agent task on ${name} on ${chain}, then keep the wallet funded for a second run.`;
  if (c.includes('privacy')) return `Run one private transfer of $${Math.min(capital, 25)} through ${name} on ${chain} and keep the receipt.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s index token on ${chain} and hold it in the same wallet.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's weekly activity, so the plan is not the same sentence for every protocol. */
function weeklyFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'Adjust the position once a week: add $10 of collateral, borrow $5, or repay $5, so the wallet shows repeated use.';
  if (c.includes('dex')) return 'Swap $10 through the pool once a week, alternating direction, so the wallet shows repeated use.';
  if (c.includes('bridge') || c.includes('cross chain')) return 'Bridge $10 back and forth once a week, and use the bridged funds in one app each time.';
  if (c.includes('restak') || c.includes('liquid staking') || c.includes('staking')) return 'Add $10 of stake once a week, or restake the rewards the position earns, so the wallet shows repeated use.';
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return 'Open and close one small trade a week, keeping the size under $25, so the wallet shows repeated use.';
  if (c.includes('prediction')) return 'Take one small position a week in a market closing soon, keeping each stake under $10.';
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('farm')) return 'Claim the vault rewards once a week and redeposit them, so the wallet shows repeated use.';
  if (c.includes('rwa') || c.includes('basis trading')) return 'Check the yield accrual once a week and top the position up by $10 when it pays out.';
  return 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.';
}

/**
 * One farm step for a single extra chain, naming that chain and the action that puts the
 * wallet on it. The first extra chain gets a bridge step (the wallet has to arrive there),
 * the next gets a deposit step (put capital to work on it), and any further chain gets a
 * position step (hold something there so the wallet is not a one-trip visitor).
 */
function chainStepFor(p: SnapshotProtocol, chain: string, capital: number, which: number): FarmStep {
  const half = Math.max(10, Math.round(capital / 2));
  if (which === 0) {
    return {
      text: `Bridge $${half} of USDC to ${chain} through ${p.name}'s own bridge route, then leave the bridged funds on ${chain} for at least a week instead of bridging straight back.`,
      cost: `$${half} of capital and under $2 of bridge fees`,
      time: '15 minutes',
    };
  }
  if (which === 1) {
    return {
      text: `Deposit $${half} of USDC into ${p.name} on ${chain}, the protocol's fourth chain, and keep that deposit in the same wallet as the main-chain position.`,
      cost: `$${half} of capital and under $1 of gas on ${chain}`,
      time: '10 minutes',
    };
  }
  return {
    text: `Open a second small position of $${half} in ${p.name} on ${chain}, so the wallet holds an active position on that chain too, and check it once a week with the others.`,
    cost: `$${half} of capital and under $1 of gas on ${chain}`,
    time: '10 minutes a week',
  };
}

/**
 * The concentration risk note: a protocol that runs on a single chain has no fallback when
 * that chain congests, halts or reprices gas, so the plan says so plainly and sizes the
 * position down. A multi-chain protocol never needs this step.
 */
function riskStepFor(p: SnapshotProtocol, capital: number): FarmStep {
  const chain = chainOf(p);
  return {
    text: `Single-chain risk: ${p.name} runs only on ${chain}, so a halt, an outage or a gas spike on ${chain} hits the whole position at once. Keep this farm at or below $${capital} and never put funds here that you need back this week.`,
    cost: 'no extra cost, it sizes the position down',
    time: '5 minutes to size the position',
  };
}

/**
 * A protocol's farm plan: six steps, seven when it runs on more than one chain. Every step is
 * derived from the protocol's own record (category, chains, TVL, age), never from a hand-written
 * list of names, and every step states what it costs and how long it takes.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const second = secondChainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasLine(p);
  const steps: FarmStep[] = [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm on ${chain}, and keep its seed phrase offline on paper.`,
      cost: gas,
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and ${gas}`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyFor(p),
      cost: isHighGas(p) ? 'about $3 of gas a week' : 'about $0.50 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot, and do not withdraw everything at once.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page from its official site and claim only from the link it publishes; never pay a fee to claim and never follow a claim link from a direct message.`,
      cost: 'no fee to check',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction hash in a farm log, so you can repeat the position, prove the activity, or unwind it without guessing.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
  if (second !== null) {
    steps.splice(2, 0, {
      text: `Repeat the same deposit with $${Math.round(capital / 2)} on ${second}, the protocol's second chain, so the wallet is active on more than one chain it supports.`,
      cost: `$${Math.round(capital / 2)} of capital and under $1 of gas`,
      time: '10 minutes',
    });
  }
  // One step per further major chain, naming that chain, up to the model's cap: a protocol
  // on four chains gets a bridge step for its third chain and a deposit step for its fourth,
  // so the plan follows the protocol's real footprint instead of stopping at two chains.
  const extraChains = p.chains.slice(2, 2 + MODEL.farm_extra_chain_steps);
  extraChains.forEach((chain, i) => {
    steps.splice(3 + i, 0, chainStepFor(p, chain, capital, i));
  });
  // A single-chain protocol carries a concentration risk the plan must name: one chain's bad
  // day is the whole position's bad day, so the step sizes the farm down and says why.
  if (p.chains.length <= 1) {
    steps.push(riskStepFor(p, capital));
  }
  return steps;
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

/** A board row's compact form for data.js, with its farm plan and model factors. */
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
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    peer_multiple: row.model.peer_multiple,
    tvl_factor: row.model.tvl_factor,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    chain_multiplier: row.model.chain_multiplier,
    confidence: row.confidence,
    value_drivers: row.value_drivers,
    concentration_penalty: row.concentration_penalty,
    category_momentum_pct: row.category_momentum_pct,
    launch_readiness: row.launch_readiness,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist: [...snapshot.watchlist],
    board_size: board.length,
    early_size: early,
    live_size: live.length,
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
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!Number.isFinite(r.confidence) || r.confidence < 0 || r.confidence > 100) return `${r.slug} has confidence ${r.confidence}`;
    const drivers = r.value_drivers;
    const driverSum = drivers.base_usd + drivers.tvl_factor_usd + drivers.growth_usd + drivers.maturity_usd + drivers.chain_usd;
    if (Math.abs(driverSum - drivers.total_usd) > 5) return `${r.slug} has value drivers summing to ${driverSum}, not ${drivers.total_usd}`;
    if (drivers.total_usd !== r.implied_value_usd) return `${r.slug} has value drivers totalling ${drivers.total_usd}, not its implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/**
 * Blind-bid (FAB) dollars as a trade asset.
 *
 * MFL takes them in a trade as `BB_<amount>` (`tradeProposal`, `pendingTrades`)
 * in a league that bids for waivers. Trading them is a commissioner setting MFL
 * does not put on the `league` export, so the builder offers FAB in every
 * budget league and MFL's own answer decides: a league with it switched off
 * gets MFL's message back on Send.
 *
 * Browser-safe: the builder's client script imports this.
 */
import { bidBalance, formatBidAmount, isBidMultiple, readBidRules } from './waiver-claim';

export interface TradeFab {
  /** Smallest step the league bids in: 1, or 0.01 in a cents league. */
  increment: number;
  /** A full season's budget, the yardstick for the balance bar. 0 when unknown. */
  budget: number;
  /** Dollars left, by franchise id. */
  balances: Record<string, number>;
}

/**
 * What a league can trade in FAB, off the live `league` export, or null.
 *
 * A salary league's blind bids are its cap money (TheLeague), not a separate
 * pot anyone could hand over, so it has none to trade.
 */
export function readTradeFab(league: Record<string, any> | null | undefined): TradeFab | null {
  if (!league) return null;
  const rules = readBidRules(league);
  if (!rules.blindBid || String(league.usesSalaries ?? '0') === '1') return null;
  const raw = league.franchises?.franchise;
  const franchises = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const balances: Record<string, number> = {};
  for (const f of franchises) {
    if (f?.id != null && f.bbidAvailableBalance != null) balances[String(f.id)] = bidBalance(f.bbidAvailableBalance);
  }
  if (Object.keys(balances).length === 0) return null;
  return { increment: rules.increment, budget: bidBalance(league.bbidSeasonLimit), balances };
}

/** The dollars in a `BB_` code, or null for any other asset. */
export function fabAmount(code: string): number | null {
  const match = /^BB_(\d+(?:\.\d+)?)$/.exec(code.trim());
  return match ? Number(match[1]) : null;
}

export function fabCode(amount: number, increment: number): string {
  return `BB_${formatBidAmount(amount, increment)}`;
}

/** "$20", "$12.50", "$1,000"; TheLeague's cap-sized bids keep "$425K" and "$1.2M". */
export function formatFabDollars(amount: number): string {
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(1)}M`;
  if (amount >= 100_000) return `$${Math.round(amount / 1_000).toLocaleString('en-US')}K`;
  const cents = Number.isInteger(amount) ? 0 : 2;
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: cents, maximumFractionDigits: cents })}`;
}

/** Why this amount can't be offered, in the owner's words, or null when it can. */
export function fabProblem(amount: number, balance: number, increment: number): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter a dollar amount.';
  if (!isBidMultiple(amount, increment)) {
    return increment === 1 ? 'Use whole dollars.' : `Use steps of ${formatFabDollars(increment)}.`;
  }
  if (amount > balance) return `Only ${formatFabDollars(balance)} left.`;
  return null;
}

/** FAB on the builder's 0-200 scale: a full season budget is worth 100. */
export function fabValue(amount: number, budget: number): number {
  return budget > 0 ? Math.round((Math.min(amount, budget) / budget) * 100) : 0;
}

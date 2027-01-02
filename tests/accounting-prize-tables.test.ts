/** The registry's half of accounting: which leagues have it, and their prize tables. */
import { describe, it, expect } from 'vitest';
import { getLeaguePayouts, leagueHasFeature } from '../src/config/leagues';

describe('registry wiring', () => {
  it('enables accounting only where the league collects dues', () => {
    expect(leagueHasFeature('theleague', 'accounting')).toBe(true);
    expect(leagueHasFeature('afl-fantasy', 'accounting')).toBe(true);
    expect(leagueHasFeature('best-ball-1', 'accounting')).toBe(false);
  });

  it('gives every accounting league a prize table with stable keys', () => {
    for (const slug of ['theleague', 'afl-fantasy'] as const) {
      const payouts = getLeaguePayouts(slug);
      expect(payouts, slug).toBeTruthy();
      const keys = payouts!.prizes.map((prize) => prize.key);
      // Keys are the ledger's idempotency handle — a duplicate would make two
      // prizes indistinguishable in a plan.
      expect(new Set(keys).size, slug).toBe(keys.length);
      for (const prize of payouts!.prizes) {
        expect(prize.amount, `${slug}/${prize.key}`).toBeGreaterThan(0);
        expect(prize.label.length, `${slug}/${prize.key}`).toBeGreaterThan(0);
      }
    }
  });

  it("matches TheLeague's prize table to the constitution", () => {
    const prizes = Object.fromEntries(
      getLeaguePayouts('theleague')!.prizes.map((prize) => [prize.key, prize.amount])
    );
    expect(prizes).toMatchObject({
      champion: 300,
      second: 150,
      third: 100,
      fourth: 50,
      fifth: 45,
      sixth: 25,
      'weekly-high': 3,
    });
  });

  it("matches the AFL's prize table to the constitution", () => {
    const prizes = Object.fromEntries(
      getLeaguePayouts('afl-fantasy')!.prizes.map((prize) => [prize.key, prize.amount])
    );
    expect(prizes).toMatchObject({
      'afl-championship': 300,
      'al-champion': 150,
      'nl-champion': 150,
      'division-title': 150,
      'wild-card': 100,
      'premier-league': 225,
      'dleague-champion': 50,
      nit: 50,
    });
  });
});

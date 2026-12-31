import { describe, it, expect } from 'vitest';
import { fabAmount, fabCode, fabProblem, fabValue, formatFabDollars, readTradeFab } from '../src/utils/trade-fab';
import { counterOfferQuery, readOfferCodes } from '../src/utils/trade-builder-link';
import { getTeamMaps, processTrades } from '../src/pages/api/trades/pending';
import { LEAGUES } from '../src/config/leagues';
import { isTradeAssetCode } from '../src/utils/mfl-trade-ops';

const league = (over = {}) => ({
  currentWaiverType: 'BBID_FCFS', usesSalaries: '0', bbidIncrement: '0.01', bbidSeasonLimit: '100',
  franchises: { franchise: [{ id: '0001', bbidAvailableBalance: '62.50' }, { id: '0002', bbidAvailableBalance: '0' }] },
  ...over,
});

describe('which leagues can trade FAB', () => {
  it('reads balances, step and budget off the live league export', () => {
    expect(readTradeFab(league())).toEqual({ increment: 0.01, budget: 100, balances: { '0001': 62.5, '0002': 0 } });
  });
  it('is off without blind bidding, in a salary league, and when the read failed', () => {
    expect(readTradeFab(league({ currentWaiverType: 'WAIVERS_FCFS' }))).toBeNull();
    expect(readTradeFab(league({ usesSalaries: '1' }))).toBeNull();
    expect(readTradeFab(null)).toBeNull();
  });
});

describe('a FAB amount', () => {
  it('round-trips through the code MFL takes', () => {
    for (const [amount, step, code] of [[20, 1, 'BB_20'], [12.5, 0.01, 'BB_12.50']] as const) {
      expect(fabCode(amount, step)).toBe(code);
      expect(fabAmount(code)).toBe(amount);
      expect(isTradeAssetCode(code)).toBe(true);
    }
    expect(fabAmount('FP_0001_2027_1')).toBeNull();
    expect(fabAmount('13604')).toBeNull();
  });
  it('prints as money: a $20 offer used to read "$0K BBID"', () => {
    expect([20, 12.5, 1000, 425_000, 1_200_000].map(formatFabDollars)).toEqual(['$20', '$12.50', '$1,000', '$425K', '$1.2M']);
  });
  it('is refused when it is not money the team has', () => {
    expect(fabProblem(20, 62.5, 1)).toBeNull();
    expect(fabProblem(62.5, 62.5, 0.01)).toBeNull();
    expect(fabProblem(63, 62.5, 1)).toBe('Only $62.50 left.');
    expect(fabProblem(2.5, 62.5, 1)).toBe('Use whole dollars.');
    for (const bad of [0, -5, NaN]) expect(fabProblem(bad, 62.5, 1)).toBe('Enter a dollar amount.');
  });
  it('counts on the balance bar by its share of a season budget', () => {
    expect([fabValue(50, 100), fabValue(1000, 1000), fabValue(10, 0)]).toEqual([50, 100, 0]);
  });
});

describe('a counteroffer opens with the offer in it', () => {
  it('names the sender, and keeps the sides the answering owner sees', () => {
    const received = { offeredBy: '0002', willGiveUp: '14777,FP_0001_2027_1', willReceive: '13604,BB_20' };
    expect(Object.fromEntries(new URLSearchParams(counterOfferQuery(received)))).toEqual({
      to: '0002', give: '14777,FP_0001_2027_1', get: '13604,BB_20',
    });
  });
  it('reads an approval-queue row from the viewer’s side too', () => {
    const maps = getTeamMaps(LEAGUES.theleague.id);
    const name = maps.teamLookup.get('0002')!.name;
    const rows = [
      { offeredto: '0001', description: `${name} proposed a trade to X`, will_give_up: '1,', will_receive: 'BB_20,' },
      { offeredto: '0001', description: `${name} proposed a trade to X`, franchise1_gave_up: 'BB_20', franchise2_gave_up: '1' },
      { offeredto: '0002', franchise1_gave_up: '1', franchise2_gave_up: 'BB_20' },
    ];
    for (const t of processTrades(rows, '0001', new Map(), maps)) {
      expect([t.willGiveUp, t.willReceive]).toEqual(['1', 'BB_20']);
      expect(t.resolvedAssets.willReceive[0].label).toBe('$20 FAB');
    }
  });
  it('counts what can no longer be traded instead of dropping it quietly', () => {
    expect(readOfferCodes('13604, 99,13604,', (c) => c === '13604')).toEqual({ codes: ['13604'], missing: 1 });
    expect(readOfferCodes(null, () => true)).toEqual({ codes: [], missing: 0 });
  });
});

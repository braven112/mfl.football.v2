import { describe, it, expect, vi, beforeEach } from 'vitest';

// An in-memory stand-in for the slice of Upstash the queue uses.
const store = new Map<string, unknown>();
const sets = new Map<string, Set<string>>();
const fakeRedis = {
  get: async (k: string) => store.get(k) ?? null,
  set: async (k: string, v: unknown) => { store.set(k, v); return 'OK'; },
  del: async (k: string) => { store.delete(k); return 1; },
  sadd: async (k: string, m: string) => { (sets.get(k) ?? sets.set(k, new Set()).get(k)!).add(m); return 1; },
  srem: async (k: string, m: string) => { sets.get(k)?.delete(m); return 1; },
  smembers: async (k: string) => [...(sets.get(k) ?? [])],
};
vi.mock('../src/utils/redis-client', () => ({ getRedis: async () => fakeRedis }));

const submit = vi.fn();
vi.mock('../src/utils/lineup-write', () => ({ submitLineupToMfl: (...a: unknown[]) => submit(...a) }));
const push = vi.fn(async (..._args: unknown[]) => ({ sent: 1, failed: 0, pruned: 0, total: 1 }));
vi.mock('../src/utils/push-sender', () => ({ sendPushToFranchise: (...a: unknown[]) => push(...a) }));

import {
  cancelQueuedLineup,
  changedOnMflSince,
  isTransientSubmitFailure,
  processQueuedLineups,
  queueLineup,
  readQueuedLineup,
  retryOutcome,
  RETRY_SPACING_MS,
} from '../src/utils/lineup-retry-queue';

const input = {
  week: 16, starters: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], leagueId: '19621', year: 2026,
  ownerCookie: 'secret-cookie', mflHost: 'www44.myfantasyleague.com', franchiseId: '0001',
};

/** What MFL's weeklyResults export says franchise 0001 is starting; null = unreachable. */
let onMfl: string[] | null = null;
vi.stubGlobal('fetch', async () => {
  if (!onMfl) throw new Error('timeout');
  return Response.json({ weeklyResults: { week: '16', matchup: [{ franchise: [
    { id: '0001', starters: `${onMfl.join(',')},`, player: onMfl.map((id) => ({ id, status: 'starter' })) },
    { id: '0002', starters: '' },
  ] }] } });
});

beforeEach(() => {
  onMfl = null;
  store.clear(); sets.clear(); submit.mockReset(); push.mockClear();
  process.env.JWT_SECRET = 'test-secret';
});

describe('which submit failures are worth re-sending (Brandon, 2026-12-22)', () => {
  it('re-sends only when MFL was unavailable', () => {
    expect(isTransientSubmitFailure({ ok: false, status: 500, error: 'Internal server error. Please try again.' })).toBe(true);
    // MFL said no: a retry can never succeed.
    expect(isTransientSubmitFailure({ ok: false, status: 422, error: 'IR', reason: 'ir-violation' })).toBe(false);
    // A staging deployment refusing to write is not an outage.
    expect(isTransientSubmitFailure({ ok: false, status: 503, error: 'blocked', blocked: true })).toBe(false);
    expect(isTransientSubmitFailure({ ok: true })).toBe(false);
  });

  it('ends an entry on any answer from MFL', () => {
    expect(retryOutcome({ ok: true })).toBe('sent');
    expect(retryOutcome({ ok: false, status: 422, error: 'locked' })).toBe('refused');
    expect(retryOutcome({ ok: false, status: 500, error: 'timeout' })).toBe('still-down');
  });
});

describe('the held lineup', () => {
  it('never exposes the MFL cookie to a page, and stores it sealed', async () => {
    expect(await queueLineup(input)).toBe(true);
    const view = await readQueuedLineup('19621', '0001');
    expect(view).toEqual({ week: 16, starters: input.starters, queuedAt: expect.any(String) });
    expect(JSON.stringify([...store.values()])).not.toContain('secret-cookie');
  });

  it('is sent when MFL is back, then cleared and the owner told', async () => {
    const t0 = new Date('2026-12-22T09:00:00Z');
    await queueLineup(input, t0);
    submit.mockResolvedValue({ ok: true });
    const tally = await processQueuedLineups(new Date(t0.getTime() + RETRY_SPACING_MS));
    expect(tally.sent).toBe(1);
    expect(submit.mock.calls[0][0]).toMatchObject({ ownerCookie: 'secret-cookie', starters: input.starters, week: 16 });
    expect(await readQueuedLineup('19621', '0001')).toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
    expect((push.mock.calls[0]![2] as { title: string }).title).toContain('lineup is set');
  });

  it('waits between sends, and keeps waiting while MFL is still down', async () => {
    const t0 = new Date('2026-12-22T09:00:00Z');
    await queueLineup(input, t0);
    expect((await processQueuedLineups(new Date(t0.getTime() + 30_000))).waiting).toBe(1);
    expect(submit).not.toHaveBeenCalled();
    submit.mockResolvedValue({ ok: false, status: 500, error: 'timeout' });
    expect((await processQueuedLineups(new Date(t0.getTime() + RETRY_SPACING_MS))).waiting).toBe(1);
    expect(await readQueuedLineup('19621', '0001')).not.toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it('drops a lineup MFL refuses and tells the owner it was not set', async () => {
    const t0 = new Date('2026-12-22T09:00:00Z');
    await queueLineup(input, t0);
    submit.mockResolvedValue({ ok: false, status: 422, error: 'A player is locked.' });
    expect((await processQueuedLineups(new Date(t0.getTime() + RETRY_SPACING_MS))).refused).toBe(1);
    expect(await readQueuedLineup('19621', '0001')).toBeNull();
    expect((push.mock.calls[0]![2] as { title: string }).title).toContain('was not set');
  });

  it('never revives a lineup the owner replaced while a send was in flight', async () => {
    const t0 = new Date('2026-12-22T09:00:00Z');
    await queueLineup(input, t0);
    submit.mockImplementation(async () => {
      await cancelQueuedLineup('19621', '0001'); // a newer submit went through
      return { ok: false, status: 500, error: 'timeout' };
    });
    await processQueuedLineups(new Date(t0.getTime() + RETRY_SPACING_MS));
    expect(await readQueuedLineup('19621', '0001')).toBeNull();
  });

  it('never drops a newer lineup held while the older one was being sent', async () => {
    const t0 = new Date('2026-12-22T09:00:00Z');
    const newer = [...input.starters].reverse();
    await queueLineup(input, t0);
    submit.mockImplementation(async () => {
      await queueLineup({ ...input, starters: newer }, new Date(t0.getTime() + 121_000));
      return { ok: true };
    });
    await processQueuedLineups(new Date(t0.getTime() + RETRY_SPACING_MS));
    expect((await readQueuedLineup('19621', '0001'))?.starters).toEqual(newer);
  });

  it('a cancelled lineup is never sent', async () => {
    await queueLineup(input);
    await cancelQueuedLineup('19621', '0001');
    await processQueuedLineups(new Date(Date.now() + RETRY_SPACING_MS * 2));
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('a newer lineup saved on MFL itself', () => {
  const t0 = new Date('2026-12-22T09:00:00Z');
  const base = ['1', '2', '3', '4', '5', '6', '7', '8', '10'];
  const newer = ['1', '2', '3', '4', '5', '6', '7', '8', '11'];

  it('wins over the held one, and the owner is told', async () => {
    await queueLineup({ ...input, baseStarters: base }, t0);
    onMfl = newer;
    expect((await processQueuedLineups(new Date(t0.getTime() + RETRY_SPACING_MS))).superseded).toBe(1);
    expect(submit).not.toHaveBeenCalled();
    expect(await readQueuedLineup('19621', '0001')).toBeNull();
    expect((push.mock.calls[0]![2] as { title: string }).title).toContain('kept your newer');
  });

  it('is spotted from the first readable retry when the page never saw a base', async () => {
    await queueLineup(input, t0);
    onMfl = base;
    submit.mockResolvedValue({ ok: false, status: 500, error: 'timeout' });
    await processQueuedLineups(new Date(t0.getTime() + RETRY_SPACING_MS));
    onMfl = newer;
    expect((await processQueuedLineups(new Date(t0.getTime() + 2 * RETRY_SPACING_MS))).superseded).toBe(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('never blocks a send without evidence', () => {
    expect(changedOnMflSince(base, null, input.starters)).toBe(false);
    expect(changedOnMflSince(base, [], input.starters)).toBe(false);
    expect(changedOnMflSince(undefined, newer, input.starters)).toBe(false);
    expect(changedOnMflSince(base, [...base].reverse(), input.starters)).toBe(false);
    expect(changedOnMflSince(base, [...input.starters].reverse(), input.starters)).toBe(false);
  });
});

describe('the route', () => {
  it('queues a transient failure and clears the queue on success', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/utils/lineup-route.ts', 'utf8');
    expect(src).toContain('if (isTransientSubmitFailure(result))');
    expect(src).toContain('await cancelQueuedLineup(league.id, user.franchiseId);');
  });
});

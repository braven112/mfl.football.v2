/**
 * One MFL read per league-week for the whole site, and the last good scores
 * when MFL says no.
 *
 * ── WHY THIS EXISTS ───────────────────────────────────────────────────────
 * Playoff Saturday, 2026-12-19, Week 15: TheLeague's Live Scoring page said
 * "Couldn't read this league" (owner screenshot, 3:57 PM PT). MFL itself was
 * healthy — it answered an outside client in ~3s — but the production logs
 * showed our reads timing out, failing to connect and getting MFL's HTML
 * throttle page, from four regions at once (pdx1, sfo1, iad1, cle1).
 *
 * Three things in the read path made us the noisy client MFL throttles:
 *
 *  1. The 20s cache lived in ONE lambda. Every other instance asked MFL again,
 *     so the real request rate scaled with viewers, not with leagues.
 *  2. A playoff-week refresh was 8 requests for TheLeague (liveScoring, the
 *     bracket list, and all six brackets — three of which had not even
 *     started). The regular season costs one; this is why it kept happening
 *     on playoff Saturdays.
 *  3. A failure was retried instantly by every poll and nothing good was
 *     kept, so a throttle fed itself and a fresh page load had no scores.
 *
 * These tests pin the fix for each, so the next "Couldn't read this league"
 * is a real MFL outage and not us.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  clearLiveScoringPayloadCache,
  loadLiveScoringPayload,
  setLiveSharedStoreForTests,
} from '../src/utils/live-scoring-source';
import { STALE_HOLD_MS, resolvePanelViews, type PanelMemory } from '../src/utils/live/stale';
import { buildBoardFromSnapshot } from '../src/utils/live/read';
import { emptyLiveSnapshot } from '../src/utils/live-scoring-snapshot';
import { getLeagueBySlug } from '../src/config/leagues';

const LEAGUE = getLeagueBySlug('theleague')!;
type SharedStore = NonNullable<Parameters<typeof setLiveSharedStoreForTests>[0]>;
const ROOT = resolve(__dirname, '..');

/** A Redis stand-in with the two semantics the read relies on: NX and expiry. */
function fakeStore() {
  const data = new Map<string, { value: unknown; expiresAt: number }>();
  const store = {
    data,
    get: vi.fn(async (key: string) => {
      const e = data.get(key);
      if (!e || e.expiresAt <= Date.now()) return null;
      return structuredClone(e.value);
    }),
    set: vi.fn(async (key: string, value: unknown, opts?: { ex?: number; nx?: boolean }) => {
      const e = data.get(key);
      if (opts?.nx && e && e.expiresAt > Date.now()) return null;
      data.set(key, { value: structuredClone(value), expiresAt: Date.now() + (opts?.ex ?? 3600) * 1000 });
      return 'OK';
    }),
  };
  return store;
}

const liveBody = (score: string) => ({
  liveScoring: {
    matchup: [
      {
        franchise: [
          { id: '0001', score, gameSecondsRemaining: '1800', players: { player: [] } },
          { id: '0002', score: '10.00', gameSecondsRemaining: '1800', players: { player: [] } },
        ],
      },
    ],
  },
});

function respond(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}
const throttled = (): Response =>
  ({ ok: true, status: 200, json: async () => Promise.reject(new SyntaxError('<html>')) }) as unknown as Response;

function typesFetched(mock: ReturnType<typeof vi.fn>): string[] {
  return mock.mock.calls.map((c) => new URL(String(c[0])).searchParams.get('TYPE') ?? '');
}

/** Another lambda: same Redis, empty in-process cache. */
function anotherServer() {
  clearLiveScoringPayloadCache();
}

const read = (week = 3) => loadLiveScoringPayload({ leagueId: LEAGUE.id, year: 2026, week });

describe('the live read is shared across every server', () => {
  let store: ReturnType<typeof fakeStore>;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-19T23:57:00Z'));
    clearLiveScoringPayloadCache();
    store = fakeStore();
    setLiveSharedStoreForTests(store as unknown as SharedStore);
    fetchMock = vi.fn().mockImplementation(async () => respond(liveBody('50.00')));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    setLiveSharedStoreForTests(undefined);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ten servers reading the same league-week cost MFL ONE request', async () => {
    for (let i = 0; i < 10; i++) {
      anotherServer();
      const p = await read();
      expect(p.ok).toBe(true);
      expect(p.heldSince).toBeUndefined();
    }
    expect(typesFetched(fetchMock)).toEqual(['liveScoring']);
  });

  it('while one server refreshes, the others serve the shared copy instead of asking MFL', async () => {
    await read();
    vi.setSystemTime(Date.now() + 21_000); // copy stale, first claim (15s) expired
    anotherServer();
    await read(); // this server claims and refreshes
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Age the shared copy past the fresh window WITHOUT freeing the claim
    // the refresh above just took.
    const key = [...store.data.keys()].find((k) => k.startsWith('mfl:live:v1:') && !k.endsWith(':refresh'))!;
    (store.data.get(key)!.value as { at: number }).at -= 25_000;

    anotherServer();
    const p = await read();
    expect(fetchMock).toHaveBeenCalledTimes(2); // claim held → no MFL request
    expect(p.ok).toBe(true);
    expect(p.heldSince).toBeUndefined(); // 25s old is a normal refresh gap, not a held score
  });

  it('a failed refresh is followed by NO retry for the claim window, from any server', async () => {
    await read();
    fetchMock.mockImplementation(async () => throttled());
    vi.setSystemTime(Date.now() + 21_000);
    for (let i = 0; i < 5; i++) {
      anotherServer();
      await read();
    }
    // One good read, one failed refresh; the four servers after it waited out the claim.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('MFL refusing serves the last good scores, labelled with when they were read', async () => {
    const goodAt = Date.now();
    await read();
    fetchMock.mockImplementation(async () => throttled());
    vi.setSystemTime(goodAt + 2 * 60_000);
    anotherServer();
    const p = await read();
    expect(p.ok).toBe(true);
    expect(p.heldSince).toBe(goodAt);
    expect(p.scores['0001']).toBe(50);
  });

  it('a failure is never written over the last good copy', async () => {
    await read();
    const before = JSON.stringify([...store.data.entries()].filter(([k]) => !k.endsWith(':refresh')));
    fetchMock.mockImplementation(async () => throttled());
    vi.setSystemTime(Date.now() + 21_000);
    anotherServer();
    await read();
    const after = JSON.stringify([...store.data.entries()].filter(([k]) => !k.endsWith(':refresh')));
    expect(after).toBe(before);
  });

  it('past the five-minute hold, an outage is an outage again', async () => {
    const goodAt = Date.now();
    await read();
    fetchMock.mockImplementation(async () => throttled());
    vi.setSystemTime(goodAt + STALE_HOLD_MS + 1_000);
    anotherServer();
    const p = await read();
    expect(p.ok).toBe(false);
    expect(p.heldSince).toBeUndefined();
  });

  it('with no copy at all, a failure is still reported as a failure', async () => {
    fetchMock.mockImplementation(async () => throttled());
    const p = await read();
    expect(p.ok).toBe(false);
  });

  it('a broken Redis degrades to reading MFL directly, never to an error', async () => {
    setLiveSharedStoreForTests({
      get: async () => {
        throw new Error('ECONNRESET');
      },
      set: async () => {
        throw new Error('ECONNRESET');
      },
    });
    const p = await read();
    expect(p.ok).toBe(true);
    expect(typesFetched(fetchMock)).toEqual(['liveScoring']);
  });
});

describe('a playoff-week refresh costs one request, not eight', () => {
  const brackets = {
    playoffBrackets: {
      playoffBracket: [
        { id: '1', startWeek: '15' },
        { id: '2', startWeek: '17' },
        { id: '3', startWeek: '15' },
        { id: '7', startWeek: '16' },
      ],
    },
  };
  const bracket = (id: string) => ({
    playoffBracket: {
      bracket_id: id,
      playoffRound: [
        {
          week: '15',
          playoffGame: [{ home: { franchise_id: '0001', points: '' }, away: { franchise_id: '0002', points: '' } }],
        },
      ],
    },
  });
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-19T23:57:00Z'));
    clearLiveScoringPayloadCache();
    setLiveSharedStoreForTests(fakeStore() as unknown as SharedStore);
    fetchMock = vi.fn().mockImplementation(async (url: string) => {
      const u = new URL(url);
      const type = u.searchParams.get('TYPE');
      if (type === 'playoffBrackets') return respond(brackets);
      if (type === 'playoffBracket') return respond(bracket(u.searchParams.get('BRACKET_ID')!));
      return respond(liveBody('50.00'));
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    setLiveSharedStoreForTests(undefined);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('never asks for a bracket that has not started by this week', async () => {
    await read(15);
    const ids = fetchMock.mock.calls
      .map((c) => new URL(String(c[0])))
      .filter((u) => u.searchParams.get('TYPE') === 'playoffBracket')
      .map((u) => u.searchParams.get('BRACKET_ID'))
      .sort();
    expect(ids).toEqual(['1', '3']);
  });

  it('reuses the bracket games, so the next refresh is liveScoring alone', async () => {
    await read(15);
    fetchMock.mockClear();
    vi.setSystemTime(Date.now() + 21_000);
    clearLiveScoringPayloadCache(); // another server: shared bracket copy, no local one
    const p = await read(15);
    expect(typesFetched(fetchMock)).toEqual(['liveScoring']);
    expect(p.matchups).toEqual([{ home: '0001', away: '0002' }]);
  });
});

describe('a held read reaches the screen labelled', () => {
  it('buildBoardFromSnapshot carries heldSince onto the panel', () => {
    const snapshot = emptyLiveSnapshot();
    snapshot.matchups = [{ home: '0001', away: '0002' }];
    snapshot.scores = { '0001': 50, '0002': 10 };
    const board = buildBoardFromSnapshot({
      league: { id: LEAGUE.id, name: LEAGUE.name, slug: 'theleague' },
      week: 15,
      year: 2026,
      ok: true,
      snapshot,
      projections: new Map(),
      heldSince: 1234,
    });
    expect(board.panels[0].status).toBe('ok');
    expect(board.panels[0].heldSince).toBe(1234);
  });

  it('the island draws a server-held panel as held, counting from the read', () => {
    const memory = new Map<string, PanelMemory>();
    const panel = {
      leagueId: LEAGUE.id,
      leagueName: LEAGUE.name,
      slug: 'theleague' as const,
      registered: true,
      viewerFranchiseId: null,
      status: 'ok' as const,
      matchups: [],
      heldSince: 1_000,
    };
    const [view] = resolvePanelViews({ panels: [panel], week: 15, memory, now: 90_000 });
    expect(view.heldSince).toBe(1_000);
    expect(memory.get(`15:${LEAGUE.id}`)?.at).toBe(1_000);
  });
});

/**
 * New code must not grow its own `liveScoring` read beside the shared one.
 * A second reader is a second, uncached request stream to the host that
 * throttles us — the exact multiplier this file removes. The listed files
 * are reviewed exceptions, each with its reason.
 */
describe('every registry liveScoring read goes through loadLiveScoringPayload', () => {
  const ALLOWED: Record<string, string> = {
    'src/utils/live-scoring-source.ts': 'the shared read itself',
    'src/utils/broadcast-live-source.ts': 'OUTSIDE leagues only, read with the owner cookie',
    'src/utils/sunday-ticket-sources.ts': 'has its own Redis live cache',
    'src/utils/playoffs.ts': 'fetchLiveScoring: legacy, no callers',
    'src/utils/playoff-contest-read.ts': "a contest league's own MFL id, not a registry league",
    'src/utils/demo-mfl-standin.ts': 'demo stand-in, never reaches MFL',
  };

  function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|mjs|astro)$/.test(name) ? [p] : [];
    });
  }

  it('no file outside the allowlist builds a liveScoring export URL', () => {
    const offenders = walk(join(ROOT, 'src'))
      .map((p) => relative(ROOT, p).split('\\').join('/'))
      .filter((rel) => !(rel in ALLOWED))
      .filter((rel) => {
        // Code only: a doc comment describing the feed is not a read of it.
        const text = readFileSync(join(ROOT, rel), 'utf8')
          .split('\n')
          .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
          .join('\n');
        return /type:\s*['"]liveScoring['"]|TYPE=liveScoring|['"]liveScoring['"]\s*,\s*\{\s*L:/.test(text);
      });
    expect(offenders).toEqual([]);
  });
});

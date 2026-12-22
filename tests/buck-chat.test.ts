/**
 * Buck in the group chat (Brandon, 2026-12-12): history questions and claims
 * spotted in a league's GroupMe get a Buck answer, drafted for Brandon's
 * approval during the tuning trial.
 *
 * Two halves: the pure rules in src/utils/buck-chat/detect.mjs, and one run
 * of scripts/buck-chat-listen.ts end to end against in-memory Redis, a fake
 * GroupMe and a fake model, so the lane's routing (draft vs near miss vs data
 * gap, watermark, nothing posted in approve mode) is pinned.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MIN_CONFIDENCE,
  formatChatPost,
  gapFingerprint,
  gapIssue,
  parseDetection,
  parseJudge,
  worthClassifying,
} from '../src/utils/buck-chat/detect.mjs';

describe('worthClassifying', () => {
  it('skips bots, short chatter and bare links', () => {
    expect(worthClassifying({ sender_type: 'bot', text: 'has anyone ever started 0-5 and made it' })).toBe(false);
    expect(worthClassifying({ sender_type: 'user', text: 'lol nice' })).toBe(false);
    expect(worthClassifying({ sender_type: 'user', text: 'https://example.com/some/long/path' })).toBe(false);
    expect(worthClassifying({ sender_type: 'user', text: null })).toBe(false);
  });
  it('keeps a real sentence', () => {
    expect(worthClassifying({ sender_type: 'user', text: 'this has to be the first time 4 teams scored 150 and lost' })).toBe(true);
  });
});

describe('parseDetection', () => {
  const ids = ['1', '2', '3', '4'];
  const reply = `Here you go:
  [{"id":"1","kind":"claim","question":"How many times have 4+ teams scored 150 and lost in one week?","confidence":0.92},
   {"id":"2","kind":"none","question":"","confidence":0.9},
   {"id":"3","kind":"question","question":"Has any team started 0-5 and made the playoffs?","confidence":0.5},
   {"id":"99","kind":"question","question":"Unknown id should be dropped entirely","confidence":0.99},
   {"id":"4","kind":"question","question":"short","confidence":0.99}]`;

  it('keeps only known, confident, usable hits', () => {
    const hits = parseDetection(reply, ids);
    expect(hits.map((h) => h.id)).toEqual(['1']);
    expect(hits[0].kind).toBe('claim');
  });
  it('a lower bar gives the tuning view (near misses)', () => {
    const loose = parseDetection(reply, ids, 0.4);
    expect(loose.map((h) => h.id)).toEqual(['1', '3']);
    expect(loose.find((h) => h.id === '3')!.confidence).toBeLessThan(MIN_CONFIDENCE);
  });
  it('returns nothing for a malformed reply instead of guessing', () => {
    expect(parseDetection('no json here', ids)).toEqual([]);
    expect(parseDetection('[{oops', ids)).toEqual([]);
  });
});

describe('parseJudge', () => {
  it('reads a verdict', () => {
    expect(parseJudge('{"verdict":"no-data","missing":"Bench points are not tracked.","claimHolds":null}')).toEqual({
      verdict: 'no-data',
      missing: 'Bench points are not tracked.',
      claimHolds: null,
    });
  });
  it('treats anything unreadable as unclear — never as answered', () => {
    expect(parseJudge('sure!').verdict).toBe('unclear');
    expect(parseJudge('{"verdict":"yes"}').verdict).toBe('unclear');
  });
});

describe('formatChatPost', () => {
  const answer = 'Yes. It happened once before, in Week 9 of 2019.';
  it('quotes Buck word for word, with the link', () => {
    const post = formatChatPost({ kind: 'question', claimHolds: null, answer, url: 'https://www.theleague.us/history/ask/abc' });
    expect(post).toContain(answer);
    expect(post).toContain('Buck Archives');
    expect(post).toContain('https://www.theleague.us/history/ask/abc');
  });
  it('leads differently when a claim holds or falls', () => {
    expect(formatChatPost({ kind: 'claim', claimHolds: true, answer, url: null })).toMatch(/backs it up/);
    expect(formatChatPost({ kind: 'claim', claimHolds: false, answer, url: null })).toMatch(/Not so fast/);
  });
});

describe('data gaps', () => {
  it('fingerprints the same gap the same way', () => {
    expect(gapFingerprint('theleague', 'Bench points are NOT tracked.')).toBe(gapFingerprint('theleague', 'bench points are not tracked'));
    expect(gapFingerprint('theleague', 'x y z')).not.toBe(gapFingerprint('afl-fantasy', 'x y z'));
  });
  it('builds a public issue from the rewritten question only', () => {
    const issue = gapIssue({ leagueSlug: 'theleague', question: 'Q?', missing: 'M.', steps: ['step one'] });
    expect(issue.labels).toEqual(['buck-data-gap']);
    expect(issue.body).toContain('Q?');
    expect(issue.body).toContain('Open a PR to `main`');
    // The signature takes no chat text and no author: nothing private can leak into a public repo.
    expect(gapIssue.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// One run of the lane, end to end
// ---------------------------------------------------------------------------

function memoryRedis() {
  const kv = new Map<string, unknown>();
  const zsets = new Map<string, Map<string, number>>();
  const z = (k: string) => zsets.get(k) ?? (zsets.set(k, new Map()), zsets.get(k)!);
  return {
    kv,
    zsets,
    get: async (k: string) => (kv.has(k) ? kv.get(k) : null),
    set: async (k: string, v: unknown, o?: { nx?: boolean }) => {
      if (o?.nx && kv.has(k)) return null;
      kv.set(k, v);
      return 'OK';
    },
    mget: async (...ks: string[]) => ks.map((k) => (kv.has(k) ? kv.get(k) : null)),
    del: async (k: string) => kv.delete(k),
    incr: async (k: string) => {
      const n = (Number(kv.get(k)) || 0) + 1;
      kv.set(k, n);
      return n;
    },
    decr: async (k: string) => {
      const n = (Number(kv.get(k)) || 0) - 1;
      kv.set(k, n);
      return n;
    },
    expire: async () => 1,
    zadd: async (k: string, e: { score: number; member: string }) => z(k).set(e.member, e.score),
    zcard: async (k: string) => z(k).size,
    zremrangebyrank: async () => 0,
    zrange: async (k: string, _s: number, _e: number, o?: { rev?: boolean }) => {
      const ids = [...z(k).entries()].sort((a, b) => a[1] - b[1]).map(([m]) => m);
      return o?.rev ? ids.reverse() : ids;
    },
  };
}

const h = vi.hoisted(() => ({
  redis: null as any,
  pushes: [] as any[],
  issues: [] as any[],
  dispatches: [] as any[],
  asked: [] as string[],
  judge: 'answered' as 'answered' | 'no-data',
}));

vi.mock('../src/utils/redis-client', () => ({ getRedis: async () => h.redis }));
vi.mock('../src/utils/league-history/datasets', () => ({
  loadLeagueHistoryDataset: async () => ({
    history: { seasons: [{ teams: { '0001': { n: 'Pacific Pigskins', h: 'o1' } } }], owners: {} },
    players: {},
    moves: {},
    keepers: null,
    pickTrades: null,
  }),
  loadLeagueCompetitions: async () => null,
  loadLeagueSalaries: async () => null,
}));
vi.mock('../src/utils/owner-link-live', () => ({ loadLiveLeagueHistory: async (_s: string, x: unknown) => x }));
vi.mock('../src/utils/league-history/guest-mask', () => ({ teamNameMasker: () => null, maskValue: (v: unknown) => v }));
vi.mock('../src/utils/ai-usage', () => ({ recordAiUsage: async () => {} }));
vi.mock('../src/utils/league-history/ask-store', () => ({ saveAnswer: async () => ({ id: 'AbCdEfGhIj' }) }));
vi.mock('../src/utils/league-history/ask', () => ({
  askHistory: async (_slug: string, _d: unknown, q: string) => {
    h.asked.push(q);
    return { answer: 'Yes. Four teams did it in Week 6 of 2021.', table: null, steps: ['scanned every week'], asOf: '', records: [] };
  },
}));
vi.mock('../scripts/lib/push-fanout.mjs', () => ({ sendPushFanout: async (a: any) => void h.pushes.push(a) }));
vi.mock('../scripts/lib/schefter-groupme-budget.mjs', () => ({ isQuietHours: () => false }));
vi.mock('../src/utils/github-issues', () => ({
  createGitHubIssue: async (i: any) => (h.issues.push(i), { ok: true, number: 42, url: 'https://github.com/x/y/issues/42' }),
}));
vi.mock('../src/utils/workflow-dispatch', () => ({
  dispatchWorkflow: async (...a: any[]) => (h.dispatches.push(a), new Response(null, { status: 204 })),
}));
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = {
      create: async (body: any) => {
        const isJudge = String(body.system).includes('league historian actually answered');
        const text = isJudge
          ? h.judge === 'answered'
            ? '{"verdict":"answered","missing":"","claimHolds":false}'
            : '{"verdict":"no-data","missing":"Bench points are not tracked.","claimHolds":null}'
          : JSON.stringify([
              { id: 'm2', kind: 'claim', question: 'How many times have 4+ teams scored 150 and lost in one week?', confidence: 0.9 },
              { id: 'm3', kind: 'question', question: 'Has anyone won the title after starting 0-3?', confidence: 0.5 },
            ]);
        return { content: [{ type: 'text', text }] };
      },
    };
  },
}));

const MESSAGES = [
  { id: 'm1', created_at: Math.floor(Date.now() / 1000) - 60, name: 'Bot', text: 'Schefter here with breaking news on a trade', sender_type: 'bot' },
  { id: 'm2', created_at: Math.floor(Date.now() / 1000) - 30, name: 'Owner A', user_id: 'u1', text: 'this has to be the first time 4 teams scored 150 and lost', sender_type: 'user' },
  { id: 'm3', created_at: Math.floor(Date.now() / 1000) - 10, name: 'Owner B', user_id: 'u2', text: 'anyone ever win it all after starting 0-3?', sender_type: 'user' },
];

describe('scripts/buck-chat-listen.ts', () => {
  beforeEach(() => {
    vi.resetModules();
    h.redis = memoryRedis();
    h.pushes = [];
    h.issues = [];
    h.dispatches = [];
    h.asked = [];
    h.judge = 'answered';
    process.env.GROUPME_SERVICE_TOKEN = 'token';
    process.env.GROUPME_GROUP_ID = '111';
    process.env.GROUPME_AFL_GROUP_ID = '222';
    process.env.ANTHROPIC_API_KEY = 'key';
    vi.stubGlobal('fetch', async (url: URL | string) => {
      const u = String(url);
      if (u.includes('/groups/111/messages')) return new Response(JSON.stringify({ response: { messages: MESSAGES } }));
      if (u.includes('/groups/222/messages')) return new Response(null, { status: 304 });
      return new Response('{}');
    });
  });

  async function run() {
    const mod = await import('../scripts/buck-chat-listen.ts');
    await mod.main();
  }

  it('first run only sets the watermark — no backlog answers', async () => {
    await run();
    expect(h.redis.kv.get('buck-chat:theleague:last_id')).toBe('m3');
    expect(h.asked).toEqual([]);
  });

  it('drafts the confident hit for approval, keeps the near miss, posts nothing', async () => {
    h.redis.kv.set('buck-chat:theleague:last_id', 'm0');
    await run();
    expect(h.asked).toEqual(['How many times have 4+ teams scored 150 and lost in one week?']);
    const draft = JSON.parse(String(h.redis.kv.get('buck-chat:row:theleague-m2')));
    expect(draft.status).toBe('pending');
    expect(draft.post).toContain('Yes. Four teams did it in Week 6 of 2021.');
    expect(draft.post).toMatch(/Not so fast/);
    expect(draft.answerUrl).toContain('/history/ask/AbCdEfGhIj');
    const near = JSON.parse(String(h.redis.kv.get('buck-chat:row:theleague-m3')));
    expect(near.status).toBe('near-miss');
    expect(h.pushes).toHaveLength(1);
    expect(h.pushes[0].category).toBe('ops-buck-chat');
    expect(h.redis.kv.get('buck-chat:theleague:last_id')).toBe('m3');
    expect(h.issues).toEqual([]);
  });

  it('a data gap files one issue and starts one build session, once', async () => {
    h.judge = 'no-data';
    h.redis.kv.set('buck-chat:theleague:last_id', 'm0');
    await run();
    const row = JSON.parse(String(h.redis.kv.get('buck-chat:row:theleague-m2')));
    expect(row.status).toBe('data-gap');
    expect(row.issueUrl).toContain('/issues/42');
    expect(h.issues).toHaveLength(1);
    expect(h.issues[0].body).not.toContain('Owner A');
    expect(h.issues[0].body).not.toContain('this has to be the first time');
    expect(h.dispatches[0][0]).toBe('buck-data-gap.yml');
    expect(h.pushes).toEqual([]);
  });

  it('never re-drafts a message it has already seen', async () => {
    h.redis.kv.set('buck-chat:theleague:last_id', 'm0');
    await run();
    h.redis.kv.set('buck-chat:theleague:last_id', 'm0');
    await run();
    expect(h.asked).toHaveLength(1);
  });
});

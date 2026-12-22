/** docs/claude/rules/roger.md: a stored answer knows which rules it came from. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RulesQA } from '../src/types/rules-qa';
import { rulebookVersion } from '../src/utils/rulebook-text.mjs';

let stored: RulesQA[] = [];
const create = vi.fn(async () => ({ content: [{ type: 'text', text: 'Fresh answer.' }] }));

vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create }; } }));
vi.mock('../src/utils/auth', () => ({
  getAuthUser: () => ({ id: 'u1', name: 'Owner', franchiseId: '0002', leagueId: '13522' }),
  isCommissionerOrAdmin: () => false,
  isAuthorizedForLeague: () => true,
}));
vi.mock('../src/utils/redis-client', () => ({
  getRedis: async () => ({
    get: async () => stored,
    set: async (_key: string, value: RulesQA[]) => void (stored = value),
    incr: async () => 1,
    expire: async () => 1,
    del: async () => 1,
    srem: async () => 1,
    smembers: async () => [],
  }),
}));

import { createRulesQAHandlers } from '../src/utils/rules-qa-handlers';

const RULES = 'The salary cap is $45 million.';
const QUESTION = 'What is the salary cap?';
const handlers = createRulesQAHandlers({
  logTag: 'test',
  redisKey: 'k',
  rateLimitKeyPrefix: 'r',
  flagKeyPrefix: 'f',
  idPrefix: 'qa',
  leagueId: '13522',
  rulebook: RULES,
  systemPrompt: RULES,
  resolveTeamName: async () => 'Da Dangsters',
});
const answer = (rulebook?: string): RulesQA => ({
  id: 'old',
  question: QUESTION,
  answer: 'Old answer.',
  askedBy: { franchiseId: '0001', teamName: 'Pacific Pigskins' },
  createdAt: '2026-03-01T00:00:00.000Z',
  isPreSeeded: false,
  rulebook,
});
const call = async (method: 'GET' | 'POST') => {
  const request = new Request('https://example.com', {
    method,
    body: method === 'POST' ? JSON.stringify({ question: QUESTION }) : undefined,
  });
  return (await handlers[method]({ request } as never)).json();
};

beforeEach(() => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test');
  create.mockClear();
});
afterEach(() => void vi.unstubAllEnvs());

it('repeats an answer that came from the current rules', async () => {
  stored = [answer(rulebookVersion(RULES))];
  expect((await call('POST')).qa.answer).toBe('Old answer.');
  expect(create).not.toHaveBeenCalled();
  expect((await call('GET')).items[0].outdated).toBeUndefined();
});

it('marks an answer from older rules, and replaces it when the question is asked again', async () => {
  stored = [answer()];
  expect((await call('GET')).items[0].outdated).toBe(true);
  const body = await call('POST');
  expect(body).toMatchObject({ wasDuplicate: false, replacedId: 'old', qa: { answer: 'Fresh answer.' } });
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ askedBy: { teamName: 'Pacific Pigskins' }, rulebook: rulebookVersion(RULES) });
});

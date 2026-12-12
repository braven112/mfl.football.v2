/**
 * Buck in the group chat — the lane.
 *
 * Reads each league's GroupMe since its own watermark, asks a cheap model
 * which messages ask about (or make a checkable claim about) the league's own
 * history, has Buck Archives look each one up, and then:
 *
 *   - `buckChat: 'approve'` (today, both leagues): saves a DRAFT and pushes it
 *     to Brandon, who approves or skips it on /live/buck-chat. Nothing reaches
 *     the chat without his tap. The point of the trial is tuning (Brandon,
 *     2026-12-12), so near misses and unclear lookups are saved too.
 *   - `buckChat: 'auto'`: posts it straight away, under the same 3-a-day
 *     budget (src/utils/buck-chat/post.ts).
 *
 * When Buck comes up short because the record does not hold what was asked,
 * the lane files a GitHub issue describing the gap and starts the Buck data
 * gap workflow, where a Claude session builds the missing data or ability and
 * opens a PR to staging for Brandon to review. At most MAX_GAPS_PER_DAY a day
 * across every league, and each distinct gap once.
 *
 * Runs under vite-node (not tsx) because Buck's engine reads league data
 * through src/utils/league-data.ts, which uses `import.meta.glob`. It is a step
 * of the GroupMe Sync workflow, so it runs on every five-minute tick of the
 * Vercel cron, commits nothing, and costs no build.
 *
 * Usage: pnpm exec vite-node scripts/buck-chat-listen.ts [-- --dry-run]
 *
 * Env: GROUPME_SERVICE_TOKEN, the leagues' GroupMe group/bot ids, ANTHROPIC_API_KEY,
 * Redis (UPSTASH_* or KV_*), CRON_SECRET (push), GH_TOKEN (issue), GH_PAT (dispatch).
 */
import { SCHEFTER_LEAGUES } from './lib/schefter-leagues.mjs';
import { resolveLeagueGroupId } from './lib/groupme-groups.mjs';
import { franchiseMapKeys } from './roger-groupme-reply.mjs';
import { sendPushFanout } from './lib/push-fanout.mjs';
import { isQuietHours } from './lib/schefter-groupme-budget.mjs';
import { getLeagueBySlug, leagueUrl, SHARED_APP_ORIGIN } from '../src/config/leagues-data.mjs';
import { getRedis, type RedisClient } from '../src/utils/redis-client';
import { HAIKU_MODEL, HAIKU_THINKING, responseText } from '../src/utils/claude-models.mjs';
import { askHistory, type AskAsker, type AskData } from '../src/utils/league-history/ask';
import { saveAnswer } from '../src/utils/league-history/ask-store';
import { loadLeagueCompetitions, loadLeagueHistoryDataset, loadLeagueSalaries } from '../src/utils/league-history/datasets';
import { maskValue, teamNameMasker } from '../src/utils/league-history/guest-mask';
import { loadLiveLeagueHistory } from '../src/utils/owner-link-live';
import { recordAiUsage } from '../src/utils/ai-usage';
import { createGitHubIssue } from '../src/utils/github-issues';
import { dispatchWorkflow } from '../src/utils/workflow-dispatch';
import { INSIGHTS_OWNER } from '../src/utils/site-insights-model';
import {
  CONTEXT_MESSAGES,
  MAX_BATCH,
  MAX_DRAFTS_PER_DAY,
  MAX_GAPS_PER_DAY,
  MIN_CONFIDENCE,
  buildDetectPrompt,
  buildJudgePrompt,
  formatChatPost,
  gapFingerprint,
  gapIssue,
  parseDetection,
  parseJudge,
  worthClassifying,
} from '../src/utils/buck-chat/detect.mjs';
import {
  claimGap,
  draftsTodayKey,
  gapsTodayKey,
  ptDayKey,
  rowExists,
  rowIdFor,
  saveRow,
  takeDaily,
  watermarkKey,
  type BuckChatRow,
} from '../src/utils/buck-chat/store';
import { postBuckAnswer } from '../src/utils/buck-chat/post';

const GROUPME_API = 'https://api.groupme.com/v3';
const DRY_RUN = process.argv.includes('--dry-run');
/** Near misses below the bar but at least this sure are kept for tuning. */
const NEAR_MISS_FLOOR = 0.4;

type GroupMeMessage = {
  id: string;
  created_at: number;
  name?: string;
  text?: string | null;
  user_id?: string;
  sender_id?: string;
  sender_type?: string;
};

type AnthropicLike = { messages: { create: (body: any) => Promise<any> } };

const log = (...a: unknown[]) => console.log('[buck-chat]', ...a);
const warn = (...a: unknown[]) => console.warn('[buck-chat]', ...a);

function serviceToken(): string | null {
  return process.env.GROUPME_SERVICE_TOKEN || process.env.GROUPME_ACCESS_TOKEN || null;
}

/** Messages after `sinceId`, oldest first; or the newest page when there is no watermark yet. */
async function fetchMessages(groupId: string, sinceId: string | null): Promise<GroupMeMessage[] | null> {
  const token = serviceToken();
  if (!token) return null;
  const url = new URL(`${GROUPME_API}/groups/${groupId}/messages`);
  url.searchParams.set('token', token);
  url.searchParams.set('limit', '100');
  if (sinceId) url.searchParams.set('since_id', sinceId);
  try {
    const res = await fetch(url);
    if (res.status === 304) return [];
    if (!res.ok) {
      warn(`GroupMe fetch failed (${res.status})`);
      return null;
    }
    const data = (await res.json()) as { response?: { messages?: GroupMeMessage[] } };
    return [...(data.response?.messages ?? [])].sort((a, b) => a.created_at - b.created_at);
  } catch (err) {
    warn(`GroupMe fetch error: ${(err as Error).message}`);
    return null;
  }
}

async function franchiseOf(redis: RedisClient, navSlug: string, userId: string | undefined): Promise<string | null> {
  if (!userId) return null;
  for (const key of franchiseMapKeys(navSlug, userId)) {
    const raw = await redis.get(key).catch(() => null);
    if (raw != null && String(raw)) return String(raw);
  }
  return null;
}

let anthropic: AnthropicLike | null = null;
async function claude(): Promise<AnthropicLike> {
  if (anthropic) return anthropic;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  anthropic = new Anthropic({ apiKey }) as unknown as AnthropicLike;
  return anthropic;
}

async function haiku(system: string, user: string, maxTokens: number): Promise<string> {
  const client = await claude();
  const res = await client.messages.create({
    model: HAIKU_MODEL,
    thinking: HAIKU_THINKING,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
  });
  return responseText(res);
}

/** Buck's data for one league, loaded once per run and only when something needs it. */
const dataCache = new Map<string, Promise<AskData | null>>();
function askData(reg: any): Promise<AskData | null> {
  let p = dataCache.get(reg.slug);
  if (!p) {
    p = (async () => {
      const [loaded, competitions, salaries] = await Promise.all([
        loadLeagueHistoryDataset(reg.dataPath),
        loadLeagueCompetitions(reg.dataPath, reg.configPath),
        reg.features?.contracts ? loadLeagueSalaries(reg.dataPath) : Promise.resolve(null),
      ]);
      if (!loaded) return null;
      const history = await loadLiveLeagueHistory(reg.slug, loaded.history);
      return { ...loaded, history, competitions, salaries } as AskData;
    })();
    dataCache.set(reg.slug, p);
  }
  return p;
}

/** The asker's team, so "my team" in the rewritten question still means something to Buck. */
function teamOf(data: AskData | null, franchiseId: string | null): AskAsker | null {
  const team = franchiseId ? (data as any)?.history?.seasons?.at(-1)?.teams?.[franchiseId] : null;
  return team?.n ? { team: team.n, owner: null } : null;
}

/** The approval desk, on the shared host where /live pages live. */
function approvalUrl(rowId: string): string {
  const url = new URL('/live/buck-chat', SHARED_APP_ORIGIN);
  url.hash = rowId;
  return url.href;
}

async function notifyBrandon(row: BuckChatRow, leagueName: string): Promise<void> {
  const owner = getLeagueBySlug(INSIGHTS_OWNER.leagueSlug);
  if (!owner || DRY_RUN) return;
  await sendPushFanout({
    league: owner,
    category: 'ops-buck-chat',
    notifications: [
      {
        franchiseId: INSIGHTS_OWNER.franchiseId,
        title: `Buck has an answer for ${leagueName}`,
        body: row.question,
        // Absolute, like the league-story alert: the push lands on TheLeague's
        // browser, where a bare /live path would be rewritten under /theleague.
        url: approvalUrl(row.id),
        tag: `buck-chat-${row.id}`,
      },
    ],
  }).catch((err: Error) => warn(`push failed: ${err.message}`));
}

/** File the gap and start the build session, within the daily and once-per-gap limits. */
async function handleGap(redis: RedisClient, reg: any, row: BuckChatRow, steps: string[]): Promise<void> {
  if (!row.missing) return;
  const fingerprint = gapFingerprint(reg.slug, row.missing);
  if (DRY_RUN) {
    log(`  [dry-run] would file data gap: ${row.missing}`);
    return;
  }
  if (!(await claimGap(redis, fingerprint))) {
    log(`  data gap already filed: ${row.missing}`);
    return;
  }
  if (!(await takeDaily(redis, gapsTodayKey(ptDayKey()), MAX_GAPS_PER_DAY))) {
    // Give the fingerprint back so tomorrow's run can file it.
    await redis.del(`buck-chat:gap:${fingerprint}`).catch(() => {});
    log(`  data gap held: already ${MAX_GAPS_PER_DAY} build session(s) today`);
    return;
  }
  const issue = gapIssue({ leagueSlug: reg.slug, question: row.question, missing: row.missing, steps });
  const filed = await createGitHubIssue(issue);
  if (!filed.ok) {
    warn(`  could not file data gap issue: ${filed.error}`);
    row.error = `Issue not filed: ${filed.error}`;
    return;
  }
  row.issueUrl = filed.url;
  const res = await dispatchWorkflow('buck-data-gap.yml', { inputs: { issue: String(filed.number) } }).catch(
    (err: Error) => new Response(err.message, { status: 500 }),
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    warn(`  issue #${filed.number} filed but the build session did not start: ${res.status} ${text.slice(0, 200)}`);
    row.error = `Build session not started (HTTP ${res.status})`;
  } else {
    log(`  data gap → issue #${filed.number}, build session started`);
  }
}

async function scanLeague(redis: RedisClient, league: any): Promise<void> {
  const mode = league.features?.buckChat;
  if (mode !== 'approve' && mode !== 'auto') return;
  const reg = getLeagueBySlug(league.registrySlug);
  if (!reg) return;

  const { groupId } = await resolveLeagueGroupId({ league, redis });
  if (!groupId) {
    warn(`${reg.slug}: no GroupMe group resolved — skipping`);
    return;
  }

  const wmKey = watermarkKey(reg.slug);
  const raw = await redis.get(wmKey);
  const watermark = raw == null ? null : String(raw);
  const messages = await fetchMessages(groupId, watermark);
  if (!messages) return;
  if (messages.length === 0) return;

  // First run: start from now. Answering last week's backlog would reply to
  // conversations long over, and burn the day's budget doing it.
  if (!watermark) {
    if (!DRY_RUN) await redis.set(wmKey, messages[messages.length - 1].id);
    log(`${reg.slug}: watermark set to ${messages[messages.length - 1].id} (first run)`);
    return;
  }

  const humans = messages.filter((m) => m.sender_type !== 'bot' && m.sender_type !== 'system');
  // A message already on file (a re-run after a failed watermark write) is
  // not paid for twice.
  const fresh: GroupMeMessage[] = [];
  for (const m of humans.filter(worthClassifying)) {
    if (!(await rowExists(rowIdFor(reg.slug, m.id), redis))) fresh.push(m);
  }
  const candidates = fresh.slice(-MAX_BATCH);
  const newest = messages[messages.length - 1].id;
  log(`${reg.slug}: ${messages.length} new, ${candidates.length} worth a look`);

  if (candidates.length > 0) {
    const firstIdx = humans.indexOf(candidates[0]);
    const context = humans.slice(Math.max(0, firstIdx - CONTEXT_MESSAGES), firstIdx);
    const franchises = new Map<string, string | null>();
    for (const m of candidates) franchises.set(m.id, await franchiseOf(redis, league.slug, m.user_id ?? m.sender_id));
    const data = await askData(reg);
    const prompt = buildDetectPrompt({
      leagueName: reg.name,
      context: context.map((m) => ({ id: m.id, name: m.name ?? '', text: m.text ?? '' })),
      messages: candidates.map((m) => ({
        id: m.id,
        name: m.name ?? '',
        text: m.text ?? '',
        team: teamOf(data, franchises.get(m.id) ?? null)?.team ?? null,
      })),
    });

    let reply = '';
    try {
      reply = await haiku(prompt.system, prompt.user, 2000);
    } catch (err) {
      // Leave the watermark: the next run retries this batch.
      warn(`${reg.slug}: detector failed (${(err as Error).message}) — will retry`);
      return;
    }
    const ids = candidates.map((m) => m.id);
    const hits = parseDetection(reply, ids);
    // The same parse, with the bar lowered to the near-miss floor, for tuning.
    const nearMisses = parseDetection(reply, ids, NEAR_MISS_FLOOR).filter(
      (h) => h.confidence >= NEAR_MISS_FLOOR && h.confidence < MIN_CONFIDENCE,
    );

    for (const miss of nearMisses) {
      const msg = candidates.find((m) => m.id === miss.id)!;
      const id = rowIdFor(reg.slug, msg.id);
      if (await rowExists(id, redis)) continue;
      const row: BuckChatRow = {
        id,
        league: reg.slug,
        messageId: msg.id,
        author: msg.name ?? '',
        chatText: msg.text ?? '',
        sentAt: msg.created_at * 1000,
        kind: miss.kind,
        question: miss.question,
        confidence: miss.confidence,
        status: 'near-miss',
        createdAt: Date.now(),
      };
      if (!DRY_RUN) await saveRow(row, redis);
      log(`  near miss (${miss.confidence}): ${miss.question}`);
    }

    for (const hit of hits) {
      const msg = candidates.find((m) => m.id === hit.id)!;
      const id = rowIdFor(reg.slug, msg.id);
      if (await rowExists(id, redis)) continue;
      if (!DRY_RUN && !(await takeDaily(redis, draftsTodayKey(reg.slug, ptDayKey()), MAX_DRAFTS_PER_DAY))) {
        log(`  draft budget spent for today — skipping: ${hit.question}`);
        continue;
      }
      const row: BuckChatRow = {
        id,
        league: reg.slug,
        messageId: msg.id,
        author: msg.name ?? '',
        chatText: msg.text ?? '',
        sentAt: msg.created_at * 1000,
        kind: hit.kind,
        question: hit.question,
        confidence: hit.confidence,
        status: 'unclear',
        createdAt: Date.now(),
      };
      log(`  ${hit.kind} (${hit.confidence}): ${hit.question}`);
      await answerOne(redis, reg, row, data, franchises.get(msg.id) ?? null, mode);
    }
  }

  if (!DRY_RUN) await redis.set(wmKey, newest);
}

async function answerOne(
  redis: RedisClient,
  reg: any,
  row: BuckChatRow,
  data: AskData | null,
  franchiseId: string | null,
  mode: 'approve' | 'auto',
): Promise<void> {
  if (!data) {
    row.error = 'League history data not available';
    if (!DRY_RUN) await saveRow(row, redis);
    return;
  }
  let result;
  try {
    // Owners read as their team in every answer (Brandon, 2026-11-26) — the
    // same masker the Ask endpoint applies to what goes out.
    const mask = await teamNameMasker(reg.slug)?.catch(() => null);
    const out = <T,>(v: T): T => (mask ? maskValue(v, mask) : v);
    result = out(
      await askHistory(reg.slug, data, row.question, {
        asker: teamOf(data, franchiseId),
        onUsage: (u) => void recordAiUsage(reg.slug, u).catch(() => {}),
      }),
    );
  } catch (err) {
    row.error = `Buck failed: ${(err as Error).message}`;
    if (!DRY_RUN) await saveRow(row, redis);
    warn(`  ${row.error}`);
    return;
  }
  row.answer = result.answer;

  let judge: ReturnType<typeof parseJudge> = { verdict: 'unclear', missing: '', claimHolds: null };
  try {
    const p = buildJudgePrompt({ question: row.question, chatText: row.chatText, answer: result.answer, steps: result.steps });
    judge = parseJudge(await haiku(p.system, p.user, 400));
  } catch (err) {
    warn(`  judge failed: ${(err as Error).message}`);
  }
  row.claimHolds = judge.claimHolds;

  if (judge.verdict === 'no-data') {
    row.status = 'data-gap';
    row.missing = judge.missing || 'Buck could not find this in the record.';
    await handleGap(redis, reg, row, result.steps);
    if (!DRY_RUN) await saveRow(row, redis);
    return;
  }

  // Saved like any asked question, so the link opens the full answer and chart.
  if (!DRY_RUN) {
    const saved = await saveAnswer({
      league: reg.slug,
      question: row.question,
      ...result,
      parent: null,
      turns: [],
      askedBy: { franchiseId: franchiseId ?? '', name: null },
    }).catch(() => null);
    row.answerUrl = saved ? leagueUrl(reg, `/${reg.slug}/history/ask/${saved.id}`) : null;
  }
  row.post = formatChatPost({ kind: row.kind, claimHolds: row.claimHolds, answer: result.answer, url: row.answerUrl });

  if (judge.verdict !== 'answered') {
    row.status = 'unclear';
    if (!DRY_RUN) await saveRow(row, redis);
    return;
  }

  row.status = 'pending';
  if (DRY_RUN) {
    log(`  [dry-run] draft:\n${row.post}`);
    return;
  }
  await saveRow(row, redis);

  if (mode === 'auto' && !isQuietHours(new Date())) {
    const outcome = await postBuckAnswer(row);
    row.status = outcome.posted ? 'posted' : 'failed';
    if (!outcome.posted) row.error = outcome.reason;
    row.decidedAt = Date.now();
    await saveRow(row, redis);
    return;
  }
  // Approve mode: ask Brandon. Overnight drafts wait on the page without a buzz.
  if (!isQuietHours(new Date())) await notifyBrandon(row, reg.name);
}

export async function main() {
  const redis = await getRedis();
  if (!redis) {
    warn('No Redis — skipping');
    return;
  }
  if (!serviceToken()) {
    warn('GROUPME_SERVICE_TOKEN not set — skipping');
    return;
  }
  for (const league of SCHEFTER_LEAGUES) {
    try {
      await scanLeague(redis, league);
    } catch (err) {
      // One league's failure must not cost the other its run.
      warn(`${league.slug}: ${(err as Error).message}`);
    }
  }
}

// Imported by its test; run when invoked.
if (!process.env.VITEST) await main();

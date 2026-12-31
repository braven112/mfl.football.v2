/**
 * Where a league's team-logo drive is kept (Redis; the picture files are in
 * Blob). One hash of submissions and one look per league, keyed by slug
 * because every league has a franchise 0001. Neither expires.
 *
 * A read throws when Redis is configured but unreachable, so a page can say
 * "try again" instead of telling 99 owners their logo is missing.
 */
import { getRedis } from './redis-client';
import { cleanLook, DEFAULT_LOOK, type LogoLook, type LogoSubmission } from './team-logo-round';

const lookKey = (slug: string) => `team-logos:look:${slug}`;
const subsKey = (slug: string) => `team-logos:sent:${slug}`;

const parse = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const isSubmission = (v: unknown): v is LogoSubmission =>
  !!v && typeof (v as LogoSubmission).icon === 'string' && typeof (v as LogoSubmission).master === 'string';

export interface LogoDrive {
  look: LogoLook;
  /** False until the commissioner has saved a look once. */
  started: boolean;
  submissions: Record<string, LogoSubmission>;
}

export async function readLogoDrive(slug: string): Promise<LogoDrive> {
  const redis = await getRedis();
  if (!redis) return { look: DEFAULT_LOOK, started: false, submissions: {} };
  const [look, sent] = await Promise.all([redis.get<unknown>(lookKey(slug)), redis.hgetall<unknown>(subsKey(slug))]);
  const submissions: LogoDrive['submissions'] = {};
  for (const [fid, raw] of Object.entries(sent ?? {})) {
    const v = parse(raw);
    if (isSubmission(v)) submissions[fid] = v;
  }
  return { look: look ? cleanLook(parse(look)) : DEFAULT_LOOK, started: !!look, submissions };
}

/** False when storage is not configured. */
export async function writeLogoLook(slug: string, look: LogoLook): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return false;
  await redis.set(lookKey(slug), JSON.stringify(look));
  return true;
}

/** Save one or many teams' submissions. False when storage is not configured. */
export async function writeLogoSubmissions(slug: string, rows: Record<string, LogoSubmission>): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return false;
  if (Object.keys(rows).length) {
    await redis.hset(subsKey(slug), Object.fromEntries(Object.entries(rows).map(([fid, s]) => [fid, JSON.stringify(s)])));
  }
  return true;
}

/** Take a team's logo out of the drive, as if it was never sent. */
export async function removeLogoSubmission(slug: string, franchiseId: string): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return false;
  await redis.hdel(subsKey(slug), franchiseId);
  return true;
}

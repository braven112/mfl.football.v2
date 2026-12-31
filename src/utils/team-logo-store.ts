/**
 * Where a league's team-logo drive is kept (Redis; the picture files are in
 * Blob). One hash of submissions and one look per league, keyed by slug
 * because every league has a franchise 0001. Neither expires.
 *
 * A read throws when Redis is configured but unreachable, so a page can say
 * "try again" instead of telling 99 owners their logo is missing.
 */
import { getRedis } from './redis-client';
import { cleanLook, DEFAULT_LOOK, type LogoLook, type LogoSubmission, type MflPicture } from './team-logo-round';

const lookKey = (slug: string) => `team-logos:look:${slug}`;
/** Holiday logos (`holiday` = its id) wait in their own list, so a team's regular logo is never touched. */
const subsKey = (slug: string, holiday = '') => `team-logos:sent:${slug}${holiday && `:${holiday}`}`;
const mflKey = (slug: string) => `team-logos:mfl:${slug}`;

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
  /** What we have put on the league's MFL site. */
  onMfl: Record<string, MflPicture>;
}

export async function readLogoDrive(slug: string, holiday?: string): Promise<LogoDrive> {
  const redis = await getRedis();
  if (!redis) return { look: DEFAULT_LOOK, started: false, submissions: {}, onMfl: {} };
  const [look, sent, mfl] = await Promise.all([
    redis.get<unknown>(lookKey(slug)),
    redis.hgetall<unknown>(subsKey(slug, holiday)),
    redis.hgetall<unknown>(mflKey(slug)),
  ]);
  const submissions: LogoDrive['submissions'] = {};
  for (const [fid, raw] of Object.entries(sent ?? {})) {
    const v = parse(raw);
    if (isSubmission(v)) submissions[fid] = v;
  }
  const onMfl: LogoDrive['onMfl'] = {};
  for (const [fid, raw] of Object.entries(mfl ?? {})) {
    const v = parse(raw) as MflPicture | null;
    if (v?.art && v.was) onMfl[fid] = v;
  }
  return { look: look ? cleanLook(parse(look)) : DEFAULT_LOOK, started: !!look, submissions, onMfl };
}

/** False when storage is not configured. */
export async function writeLogoLook(slug: string, look: LogoLook): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return false;
  await redis.set(lookKey(slug), JSON.stringify(look));
  return true;
}

/** Save one or many teams' new submissions, over whatever was there. False when storage is not configured. */
export async function writeLogoSubmissions(slug: string, rows: Record<string, LogoSubmission>, holiday?: string): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return false;
  if (Object.keys(rows).length) {
    await redis.hset(subsKey(slug, holiday), Object.fromEntries(Object.entries(rows).map(([fid, s]) => [fid, JSON.stringify(s)])));
  }
  return true;
}

const UPDATE_IF_SAME = `
local done = {}
for i = 1, #ARGV, 3 do
  local now = redis.call('HGET', KEYS[1], ARGV[i])
  if now and string.find(now, ARGV[i + 1], 1, true) then
    redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 2])
    done[#done + 1] = ARGV[i]
  end
end
return done`;

/**
 * Change submissions already read, unless the owner has sent a newer logo in
 * the meantime: that one stays. Returns the teams changed, or null when storage
 * is not configured.
 */
export async function updateLogoSubmissions(slug: string, rows: Record<string, LogoSubmission>, holiday?: string): Promise<string[] | null> {
  const redis = await getRedis();
  if (!redis) return null;
  const args = Object.entries(rows).flatMap(([fid, s]) => [fid, `"icon":${JSON.stringify(s.icon)}`, JSON.stringify(s)]);
  // The client parses what it can as JSON, so an id may come back as a number.
  return args.length ? (await redis.eval<unknown[]>(UPDATE_IF_SAME, [subsKey(slug, holiday)], args)).map((id) => String(id).padStart(4, '0')) : [];
}

/** Take a team's logo out of the drive, as if it was never sent. */
export async function removeLogoSubmission(slug: string, franchiseId: string, holiday?: string): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return false;
  await redis.hdel(subsKey(slug, holiday), franchiseId);
  return true;
}

/** Record what went to MFL; null forgets a team. False when storage is not configured. */
export async function writeMflRecord(slug: string, rows: Record<string, MflPicture | null>): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return false;
  const keep = Object.entries(rows).filter((r): r is [string, MflPicture] => !!r[1]);
  const drop = Object.keys(rows).filter((id) => !rows[id]);
  if (keep.length) await redis.hset(mflKey(slug), Object.fromEntries(keep.map(([id, r]) => [id, JSON.stringify(r)])));
  if (drop.length) await redis.hdel(mflKey(slug), ...drop);
  return true;
}

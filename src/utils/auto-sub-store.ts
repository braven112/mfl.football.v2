/**
 * Auto-sub storage (Upstash Redis) — the owner's settings, their encrypted
 * MFL login, and the per-week record of what was already pushed.
 *
 * Keys are LEAGUE-SCOPED by MFL league id. Both leagues have a franchise
 * 0001, and one MFL account can own a team in each, so a key on franchise id
 * alone (the August auto-cut vault's shape) would let one league's swap run
 * on the other league's settings.
 *
 *   autosub:settings:{leagueId}:{fid}   AutoSubSettings
 *   autosub:cred:{leagueId}:{fid}       AES-256-GCM envelope of MFL_USER_ID
 *   autosub:enabled:{leagueId}          SET of franchise ids that opted in
 *   autosub:done:{leagueId}:{year}:w{week}   SET of already-reported outcomes
 *
 * Why store the login at all: MFL refuses a commissioner write for another
 * team while lockout is on ("Can not impersonate another franchise when
 * LOCKOUT is on"), and both leagues keep lockout on. So a swap can only be
 * made as the owner, with the owner's own cookie. Custody rules match
 * push-credentials.ts, whose root secret it shares (PUSH_CREDENTIAL_KEY, else
 * JWT_SECRET via HKDF — both already set in production, both scrubbed from
 * the demo) under its OWN HKDF label: encrypted at rest, bound to its league +
 * franchise by GCM AAD, never logged, never returned over HTTP, and deleted
 * when the owner opts out.
 *
 * Every function degrades to a no-op (null/false/empty) when Redis or the key
 * is missing, and never throws.
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { getRedis } from './redis-client';
import { encryptionKey as pushCredentialKey } from './push-credentials';
import { normalizeFranchiseId } from './franchise-id.mjs';

export interface AutoSubSettings {
  enabled: boolean;
  /** Starter player id → the backup the owner picked for him. */
  backups: Record<string, string>;
  updatedAt: string;
}

interface Envelope {
  v: 1;
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  data: string;
  capturedAt: string;
}

/** A backup map larger than this is not an owner's choices. */
export const MAX_BACKUPS = 40;

const fid = (franchiseId: string) => normalizeFranchiseId(franchiseId);
export const settingsKey = (leagueId: string, franchiseId: string) => `autosub:settings:${leagueId}:${fid(franchiseId)}`;
export const credKey = (leagueId: string, franchiseId: string) => `autosub:cred:${leagueId}:${fid(franchiseId)}`;
export const enabledSetKey = (leagueId: string) => `autosub:enabled:${leagueId}`;
export const doneKey = (leagueId: string, year: number, week: number) => `autosub:done:${leagueId}:${year}:w${week}`;

const EMPTY: AutoSubSettings = { enabled: false, backups: {}, updatedAt: '' };

/** Keep only `digits → digits` pairs, no self-backups, at most MAX_BACKUPS. */
export function sanitizeBackups(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_BACKUPS) break;
    if (!/^\d+$/.test(k) || typeof v !== 'string' || !/^\d+$/.test(v) || k === v) continue;
    out[k] = v;
  }
  return out;
}

export async function readSettings(leagueId: string, franchiseId: string): Promise<AutoSubSettings> {
  const redis = await getRedis();
  if (!redis) return { ...EMPTY };
  try {
    const raw = await redis.get<AutoSubSettings | string>(settingsKey(leagueId, franchiseId));
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!v || typeof v !== 'object') return { ...EMPTY };
    return {
      enabled: v.enabled === true,
      backups: sanitizeBackups(v.backups),
      updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : '',
    };
  } catch {
    return { ...EMPTY };
  }
}

export async function writeSettings(
  leagueId: string,
  franchiseId: string,
  settings: { enabled: boolean; backups: Record<string, string> },
): Promise<AutoSubSettings | null> {
  const redis = await getRedis();
  if (!redis) return null;
  const record: AutoSubSettings = {
    enabled: settings.enabled,
    backups: sanitizeBackups(settings.backups),
    updatedAt: new Date().toISOString(),
  };
  try {
    await redis.set(settingsKey(leagueId, franchiseId), record);
    if (record.enabled) await redis.sadd(enabledSetKey(leagueId), fid(franchiseId));
    else await redis.srem(enabledSetKey(leagueId), fid(franchiseId));
    return record;
  } catch {
    console.error('[auto-sub] settings write failed');
    return null;
  }
}

/** Franchise ids that turned auto-sub on in this league. */
export async function listEnabledFranchises(leagueId: string): Promise<string[]> {
  const redis = await getRedis();
  if (!redis) return [];
  try {
    const members = await redis.smembers(enabledSetKey(leagueId));
    return (members ?? []).map(String);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// The owner's MFL login
// ---------------------------------------------------------------------------

let cachedKey: { root: string; key: Buffer } | null = null;

/** Auto-sub's own key, derived from the site's credential root under its own label. */
function encryptionKey(): Buffer | null {
  const root = pushCredentialKey();
  if (!root) return null;
  const tag = root.toString('base64');
  if (cachedKey?.root === tag) return cachedKey.key;
  const key = Buffer.from(hkdfSync('sha256', root, 'mfl-football-autosub', 'autosub-credential-v1', 32));
  cachedKey = { root: tag, key };
  return key;
}

/** Whether the server can hold logins at all. */
export function isCredentialStoreConfigured(): boolean {
  return encryptionKey() !== null;
}

const aad = (leagueId: string, franchiseId: string) => Buffer.from(`${leagueId}:${fid(franchiseId)}`, 'utf8');

/** Encrypt and store. Returns the capture time, or null when nothing was stored. */
export async function storeCredential(leagueId: string, franchiseId: string, cookie: string): Promise<string | null> {
  try {
    if (!cookie) return null;
    const key = encryptionKey();
    if (!key) return null;
    const redis = await getRedis();
    if (!redis) return null;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad(leagueId, franchiseId));
    const data = Buffer.concat([cipher.update(cookie, 'utf8'), cipher.final()]);
    const capturedAt = new Date().toISOString();
    const env: Envelope = {
      v: 1,
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
      capturedAt,
    };
    await redis.set(credKey(leagueId, franchiseId), env);
    return capturedAt;
  } catch {
    console.error('[auto-sub] credential store failed');
    return null;
  }
}

/** Decrypt. SERVER-SIDE ONLY — the cookie must never cross an HTTP response. */
export async function readCredential(
  leagueId: string,
  franchiseId: string,
): Promise<{ cookie: string; capturedAt: string } | null> {
  try {
    const key = encryptionKey();
    if (!key) return null;
    const redis = await getRedis();
    if (!redis) return null;
    const env = await redis.get<Envelope>(credKey(leagueId, franchiseId));
    if (!env || typeof env !== 'object' || env.v !== 1 || env.alg !== 'aes-256-gcm') return null;
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(env.iv, 'base64'));
    decipher.setAAD(aad(leagueId, franchiseId));
    decipher.setAuthTag(Buffer.from(env.tag, 'base64'));
    const cookie = Buffer.concat([decipher.update(Buffer.from(env.data, 'base64')), decipher.final()]).toString('utf8');
    return { cookie, capturedAt: env.capturedAt };
  } catch {
    return null;
  }
}

export async function credentialCapturedAt(leagueId: string, franchiseId: string): Promise<string | null> {
  const redis = await getRedis();
  if (!redis) return null;
  try {
    const env = await redis.get<Envelope>(credKey(leagueId, franchiseId));
    return env && typeof env === 'object' && typeof env.capturedAt === 'string' ? env.capturedAt : null;
  } catch {
    return null;
  }
}

export async function deleteCredential(leagueId: string, franchiseId: string): Promise<void> {
  try {
    const redis = await getRedis();
    await redis?.del(credKey(leagueId, franchiseId));
  } catch {
    console.error('[auto-sub] credential delete failed');
  }
}

// ---------------------------------------------------------------------------
// Once-per-week outcome record
// ---------------------------------------------------------------------------

/**
 * Claim an outcome key for this week. True the FIRST time only, so a swap's
 * or a miss's push goes out once even though seven checkpoints look at the
 * same game. Fails OPEN (true) without Redis: a repeated push beats a silent
 * one when the lineup is at stake.
 */
export async function claimOutcome(leagueId: string, year: number, week: number, outcome: string): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return true;
  try {
    const key = doneKey(leagueId, year, week);
    const added = await redis.sadd(key, outcome);
    await redis.expire(key, 14 * 24 * 60 * 60);
    return Number(added) > 0;
  } catch {
    return true;
  }
}

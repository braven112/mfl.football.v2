/**
 * MFL Contract Writer
 *
 * Writes contract changes to MFL via the import?TYPE=salaries endpoint.
 * Includes pre-write backup, retry logic, and audit logging.
 *
 * CRITICAL: Always use APPEND=1 to prevent erasing all league salary data.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import { mflFetch, describeMflFailure } from './mfl-fetch';
import { LEAGUES, DEFAULT_LEAGUE_SLUG, defaultMflWriteHost } from '../config/leagues';
import { buildMflExportUrl } from './mfl-url';
import { getLeagueYearForMflId } from './league-year';

// Reads use api.myfantasyleague.com; commissioner writes fail on the api
// subdomain — see defaultMflWriteHost.
const MFL_READ_HOST = process.env.MFL_HOST || 'https://api.myfantasyleague.com';
const MFL_WRITE_HOST = defaultMflWriteHost();
const MFL_LEAGUE_ID = process.env.MFL_LEAGUE_ID || LEAGUES[DEFAULT_LEAGUE_SLUG].id;
/**
 * The one league every contract write in this module targets. Endpoints that
 * gate a contract action must gate on THIS id (isCommissionerOrAdminForLeague),
 * so the league they authorize is the league that gets written.
 */
export const CONTRACT_LEAGUE_ID = MFL_LEAGUE_ID;
// Cookie names match the actual MFL cookie names for clarity
const MFL_USER_ID = process.env.MFL_USER_ID || '';
const MFL_IS_COMMISH = process.env.MFL_IS_COMMISH || '';

const BACKUP_DIR = join(process.cwd(), LEAGUES[DEFAULT_LEAGUE_SLUG].dataPath, 'contract-backups');
const MAX_BACKUP_AGE_DAYS = 30;

export interface MFLCredentials {
  mflUserId: string;
  mflIsCommish?: string;
}

export interface ContractWriteParams {
  playerId: string;
  salary: string;
  contractYear: string;
  contractInfo: string;
}

export interface ContractWriteResult {
  success: boolean;
  error?: string;
  backupFile?: string;
  attempts: number;
  /** True when this deployment refused to send — see describeMflFailure. */
  blocked?: boolean;
}

interface MFLSalaryExport {
  salaries: {
    leagueUnit: {
      unit: string;
      player: Array<{
        id: string;
        salary: string;
        contractYear: string;
        contractInfo: string;
      }>;
    };
  };
}

/** The league's MFL year. The calendar year has no MFL league until the February rollover. */
function getYear(): string {
  return String(getLeagueYearForMflId(MFL_LEAGUE_ID));
}

function ensureBackupDir(): void {
  if (!existsSync(BACKUP_DIR)) {
    mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

/**
 * Export current salary data from MFL as a pre-write backup.
 * Returns the backup file path on success, null on failure.
 */
export async function createPreWriteBackup(credentials?: MFLCredentials): Promise<string | null> {
  // Must be the SAME credentials that will perform the write. The write path
  // accepts session cookies and falls back to env; if the backup read only ever
  // consulted env, a session-driven write on a box with no MFL_USER_ID set
  // would proceed with NO backup at all — silently, since this returns null.
  const userId = credentials?.mflUserId || MFL_USER_ID;

  if (!userId) {
    console.error('MFL_USER_ID not set, skipping backup');
    return null;
  }

  try {
    const year = getYear();
    const url = buildMflExportUrl({ type: 'salaries', leagueId: MFL_LEAGUE_ID, year, host: MFL_READ_HOST });

    // mflFetch, not bare fetch — undici drops Cookie on the api→www49 302 and
    // MFL answers "requires a logged in user" with a 200 that parses as empty.
    const response = await mflFetch({ url, method: 'GET', mflUserCookie: userId });

    if (!response.ok) {
      console.error(`Backup fetch failed: ${response.status} ${response.statusText}`);
      return null;
    }

    const data = await response.json();

    ensureBackupDir();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${timestamp}-pre-write.json`;
    const filepath = join(BACKUP_DIR, filename);

    writeFileSync(filepath, JSON.stringify(data, null, 2), 'utf-8');
    return filepath;
  } catch (error) {
    console.error('Failed to create pre-write backup:', error);
    return null;
  }
}

/**
 * Remove backup files older than MAX_BACKUP_AGE_DAYS.
 */
export function pruneOldBackups(): number {
  if (!existsSync(BACKUP_DIR)) return 0;

  const cutoff = Date.now() - MAX_BACKUP_AGE_DAYS * 24 * 60 * 60 * 1000;
  const files = readdirSync(BACKUP_DIR).filter(f => f.endsWith('.json'));
  let removed = 0;

  for (const file of files) {
    // Extract ISO timestamp from filename (e.g., "2026-02-28T10-00-00-000Z-pre-write.json")
    const dateStr = file.replace(/-pre-write\.json$/, '').replace(/-/g, (m, offset) => {
      // Re-convert filename-safe format back to ISO for parsing
      if (offset === 4 || offset === 7) return '-'; // year-month-day separators
      if (offset === 13) return ':'; // hour:minute
      if (offset === 16) return ':'; // minute:second
      if (offset === 19) return '.'; // second.ms
      return m;
    });
    const fileDate = new Date(dateStr).getTime();

    if (fileDate && fileDate < cutoff) {
      try {
        unlinkSync(join(BACKUP_DIR, file));
        removed++;
      } catch {
        // Skip files we can't delete
      }
    }
  }

  return removed;
}

/**
 * Fetch current salary data from MFL.
 * Returns a map of playerId → { salary, contractYear, contractInfo }.
 */
export async function fetchMFLSalaries(): Promise<Record<string, { salary: string; contractYear: string; contractInfo: string }> | null> {
  try {
    const year = getYear();
    const url = buildMflExportUrl({ type: 'salaries', leagueId: MFL_LEAGUE_ID, year, host: MFL_READ_HOST });

    // Owner-gated: an anonymous read returns a well-formed EMPTY payload with
    // HTTP 200. Returning {} here would be TRUTHY and slip past the caller's
    // `if (!salaries)` guard, so reconcile would report "no stuck declarations"
    // for a read that never happened. Null is the only honest answer.
    if (!MFL_USER_ID) {
      console.error('[mfl-writer] MFL_USER_ID not set — cannot read salaries');
      return null;
    }

    // mflFetch, not bare fetch — undici drops Cookie on the api→www49 302 and
    // MFL answers "requires a logged in user" with a 200 that parses as empty.
    const response = await mflFetch({ url, method: 'GET', mflUserCookie: MFL_USER_ID });

    if (!response.ok) return null;

    const data = await response.json() as MFLSalaryExport;
    const players = data?.salaries?.leagueUnit?.player ?? [];

    const contracts: Record<string, { salary: string; contractYear: string; contractInfo: string }> = {};
    for (const p of players) {
      contracts[p.id] = { salary: p.salary, contractYear: p.contractYear, contractInfo: p.contractInfo };
    }
    return contracts;
  } catch (err) {
    console.error('[mfl-writer] fetchMFLSalaries error:', err);
    return null;
  }
}

/**
 * Build the XML payload for MFL import?TYPE=salaries.
 *
 * CRITICAL: Always includes ALL current field values to prevent blanking.
 */
function buildSalaryXML(params: ContractWriteParams): string {
  const { playerId, salary, contractYear, contractInfo } = params;
  return (
    '<salaries><leagueUnit unit="LEAGUE">' +
    `<player id="${playerId}" salary="${salary}" contractYear="${contractYear}" contractInfo="${contractInfo}" />` +
    '</leagueUnit></salaries>'
  );
}

/**
 * Write a single player's contract data to MFL.
 * Includes pre-write backup and retry with exponential backoff.
 */
export async function writeContractToMFL(
  params: ContractWriteParams,
  credentials: MFLCredentials | undefined,
): Promise<ContractWriteResult> {
  // The caller's OWN MFL credentials, never the server's. An env fallback
  // here let any commissioner-role session omit its mfl_user_id cookie and
  // write TheLeague's salaries as the server's account. A write with no
  // credentials is refused; an operator restoring a backup passes the env
  // credentials explicitly (restoreFromBackup).
  const userId = credentials?.mflUserId || '';
  const commish = credentials?.mflIsCommish || '';

  if (!userId) {
    return {
      success: false,
      error: 'No MFL credentials available. Please log in again.',
      attempts: 0,
    };
  }

  // Create pre-write backup
  const backupFile = await createPreWriteBackup({ mflUserId: userId, mflIsCommish: commish });

  const year = getYear();
  // Commissioner writes MUST use www49 host (api subdomain rejects commissioner imports)
  const url = `${MFL_WRITE_HOST}/${year}/import?TYPE=salaries&L=${MFL_LEAGUE_ID}&APPEND=1`;
  const xmlData = buildSalaryXML(params);

  const bodyStr = new URLSearchParams({ DATA: xmlData }).toString();

  // Use mflFetch for manual redirect handling — native fetch strips Cookie on cross-origin 302s
  const delays = [500, 1500]; // Shorter backoff since auth failures are deterministic
  let lastError = '';

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      const response = await mflFetch({
        url,
        method: 'POST',
        mflUserCookie: userId,
        mflCommishCookie: commish || undefined,
        body: bodyStr,
      });

      if (response.ok) {
        const text = await response.text();
        // MFL returns XML; check for error indicators
        if (text.includes('error') || text.includes('Error')) {
          lastError = `MFL returned error response: ${text.slice(0, 200)}`;
          console.error(`[mfl-writer] attempt ${attempt + 1} failed:`, lastError);
        } else {
          console.log(`[mfl-writer] write succeeded on attempt ${attempt + 1}`);
          return {
            success: true,
            backupFile: backupFile || undefined,
            attempts: attempt + 1,
          };
        }
      } else {
        lastError = `HTTP ${response.status}: ${response.statusText}`;
        console.error(`[mfl-writer] attempt ${attempt + 1} failed:`, lastError);
      }
    } catch (error) {
      // A refusal is not a flaky network: retrying a deployment guard just
      // burns two backoffs and reports the wrong cause three times.
      const failure = describeMflFailure(error);
      if (failure.blocked) {
        return {
          success: false,
          error: failure.message,
          blocked: true,
          backupFile: backupFile || undefined,
          attempts: attempt + 1,
        };
      }
      lastError = failure.message;
      console.error(`[mfl-writer] attempt ${attempt + 1} error:`, lastError);
    }

    // Wait before retrying (skip wait after last attempt)
    if (attempt < delays.length) {
      await new Promise(resolve => setTimeout(resolve, delays[attempt]));
    }
  }

  return {
    success: false,
    error: `Failed after ${delays.length + 1} attempts: ${lastError}`,
    backupFile: backupFile || undefined,
    attempts: delays.length + 1,
  };
}

/**
 * Write multiple players' contract data in a single MFL call.
 * More efficient than individual calls when updating several players at once.
 */
export async function writeMultipleContractsToMFL(
  players: ContractWriteParams[],
  credentials: MFLCredentials | undefined,
): Promise<ContractWriteResult> {
  // The caller's OWN MFL credentials, never the server's. An env fallback
  // here let any commissioner-role session omit its mfl_user_id cookie and
  // write TheLeague's salaries as the server's account. A write with no
  // credentials is refused; an operator restoring a backup passes the env
  // credentials explicitly (restoreFromBackup).
  const userId = credentials?.mflUserId || '';
  const commish = credentials?.mflIsCommish || '';

  if (!userId) {
    return {
      success: false,
      error: 'No MFL credentials available. Please log in again.',
      attempts: 0,
    };
  }

  if (players.length === 0) {
    return { success: true, attempts: 0 };
  }

  const backupFile = await createPreWriteBackup({ mflUserId: userId, mflIsCommish: commish });

  const year = getYear();
  // Commissioner writes MUST use www49 host (api subdomain rejects commissioner imports)
  const url = `${MFL_WRITE_HOST}/${year}/import?TYPE=salaries&L=${MFL_LEAGUE_ID}&APPEND=1`;

  const playerXml = players
    .map(
      p =>
        `<player id="${p.playerId}" salary="${p.salary}" contractYear="${p.contractYear}" contractInfo="${p.contractInfo}" />`,
    )
    .join('');
  const xmlData = `<salaries><leagueUnit unit="LEAGUE">${playerXml}</leagueUnit></salaries>`;
  const bodyStr = new URLSearchParams({ DATA: xmlData }).toString();

  // Use mflFetch for manual redirect handling — native fetch strips Cookie on cross-origin 302s
  const delays = [500, 1500];
  let lastError = '';

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      const response = await mflFetch({
        url,
        method: 'POST',
        mflUserCookie: userId,
        mflCommishCookie: commish || undefined,
        body: bodyStr,
      });

      if (response.ok) {
        const text = await response.text();
        if (text.includes('error') || text.includes('Error')) {
          lastError = `MFL returned error response: ${text.slice(0, 200)}`;
          console.error(`[mfl-writer] batch attempt ${attempt + 1} failed:`, lastError);
        } else {
          console.log(`[mfl-writer] batch write succeeded on attempt ${attempt + 1}`);
          return {
            success: true,
            backupFile: backupFile || undefined,
            attempts: attempt + 1,
          };
        }
      } else {
        lastError = `HTTP ${response.status}: ${response.statusText}`;
        console.error(`[mfl-writer] batch attempt ${attempt + 1} failed:`, lastError);
      }
    } catch (error) {
      const failure = describeMflFailure(error);
      if (failure.blocked) {
        return {
          success: false,
          error: failure.message,
          blocked: true,
          backupFile: backupFile || undefined,
          attempts: attempt + 1,
        };
      }
      lastError = failure.message;
      console.error(`[mfl-writer] batch attempt ${attempt + 1} error:`, lastError);
    }

    if (attempt < delays.length) {
      await new Promise(resolve => setTimeout(resolve, delays[attempt]));
    }
  }

  return {
    success: false,
    error: `Failed after ${delays.length + 1} attempts: ${lastError}`,
    backupFile: backupFile || undefined,
    attempts: delays.length,
  };
}

/**
 * The league commissioner account's MFL credentials (server env), or null
 * when the deployment has none.
 *
 * THE ONE REQUEST-PATH EXCEPTION to "MFL writes use the caller's own
 * cookie". MFL accepts a salary import only from a commissioner login, so an
 * owner's own cookie cannot write their extension, and Brandon chose
 * (2026-11-14) to let a veteran extension go straight to MFL rather than wait
 * for the commissioner. Its only caller is `veteran-extension-filing.ts`,
 * which writes nothing the server did not derive itself: the live roster
 * contract, the Constitution's price, one per team per league year
 * (`tests/veteran-extension-filing.test.ts` pins that only it calls this).
 */
export function leagueCommissionerCredentials(): MFLCredentials | null {
  const userId = process.env.MFL_USER_ID || '';
  if (!userId) return null;
  return { mflUserId: userId, mflIsCommish: process.env.MFL_IS_COMMISH || undefined };
}

/**
 * Restore salary data from a backup file.
 * Reads the backup and writes each player's data back to MFL.
 *
 * An operator tool, not a request path: it is the one writer allowed to use
 * the server's env credentials, and it names them explicitly rather than
 * inheriting a fallback the request-driven writers no longer have.
 */
export async function restoreFromBackup(
  backupFilePath: string,
  credentials: MFLCredentials | undefined = MFL_USER_ID
    ? { mflUserId: MFL_USER_ID, mflIsCommish: MFL_IS_COMMISH || undefined }
    : undefined,
): Promise<ContractWriteResult> {
  try {
    const data = JSON.parse(readFileSync(backupFilePath, 'utf-8')) as MFLSalaryExport;
    const players = data.salaries?.leagueUnit?.player;

    if (!players || players.length === 0) {
      return { success: false, error: 'No player data found in backup', attempts: 0 };
    }

    const params: ContractWriteParams[] = players.map(p => ({
      playerId: p.id,
      salary: p.salary,
      contractYear: p.contractYear,
      contractInfo: p.contractInfo,
    }));

    return writeMultipleContractsToMFL(params, credentials);
  } catch (error) {
    return {
      success: false,
      error: `Failed to read backup: ${error instanceof Error ? error.message : String(error)}`,
      attempts: 0,
    };
  }
}

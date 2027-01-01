import { veteranExtensionEligibility, priceVeteranExtension } from './veteran-extension-rules';
import { getAugustCutdownDate } from './august-cutdown-date.mjs';
import { getContractWindow } from './contract-validation';
import { isFranchiseTagOpen } from './franchise-tag-window.mjs';
import { lateSeasonDropIds } from './late-season-drop.mjs';
import { calculateFranchiseTag, calculateVeteranExtension } from './salary-calculations';
import type {
  EligibilityResult,
  TransactionRecord,
  MFLRawTransaction,
  RosterPlayer,
  MFLPlayerInfo,
  TeamEligibilityResult,
} from '../types/contract-eligibility';

const HOUR_MS = 60 * 60 * 1000;

// https://www.theleague.us/rules#salary-caps-contracts
const IN_SEASON_DEADLINE_MS = 24 * HOUR_MS;
const OFFSEASON_DEADLINE_MS = 48 * HOUR_MS;
const URGENT_DEADLINE_MS = 4 * HOUR_MS;

const NEW_ACQUISITION_YEAR_OPTIONS = [1, 2, 3, 4, 5];
const ROOKIE_YEAR_OPTIONS = [1, 2, 3, 4];

const ROOKIE_EXTENSION_ADDED_YEARS = 2;
const MIN_YEARS_LEFT_BEFORE_YEAR_FOUR = 2;

export const ACQUISITION_TYPES = ['BBID_WAIVER', 'FREE_AGENT', 'AUCTION_WON'];

// https://github.com/braven112/mfl.football.v2/issues/1158
const NOTHING_CUT_ID = '0000';
const PRICED_MOVE = /^(?<addedId>\d+),?\|(?<price>\d+(?:\.\d*)?)\|(?<cuts>.*)$/;

interface ParsedMove {
  addedPlayerIds: string[];
  droppedPlayerIds: string[];
  bbidAmount?: number;
}

function playerIdsIn(segment: string): string[] {
  return segment
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^\d+$/.test(part) && part !== NOTHING_CUT_ID);
}

function parsePricedMove(move: string): ParsedMove | null {
  const match = move.match(PRICED_MOVE)?.groups;
  if (!match) return null;
  return {
    addedPlayerIds: [match.addedId],
    droppedPlayerIds: playerIdsIn(match.cuts),
    bbidAmount: parseInt(match.price, 10),
  };
}

function parseCutOnlyMove(move: string): ParsedMove | null {
  if (!move.startsWith('|')) return null;
  return { addedPlayerIds: [], droppedPlayerIds: move.split('|').flatMap(playerIdsIn), bbidAmount: undefined };
}

function parseTwoSegmentMove(move: string, transactionType?: string): ParsedMove | null {
  const segments = move.split('|');
  if (segments.length !== 2) return null;
  const [added, priceOrCuts] = segments;
  const addedPlayerIds = playerIdsIn(added);

  if (transactionType === 'AUCTION_WON') {
    const price = parseFloat(priceOrCuts);
    return {
      addedPlayerIds,
      droppedPlayerIds: [],
      bbidAmount: Number.isFinite(price) ? Math.trunc(price) : undefined,
    };
  }
  return { addedPlayerIds, droppedPlayerIds: playerIdsIn(priceOrCuts), bbidAmount: undefined };
}

export function parseTransactionString(move: string, transactionType?: string): ParsedMove {
  const nothingMoved: ParsedMove = { addedPlayerIds: [], droppedPlayerIds: [] };
  if (!move || move.trim() === '') return nothingMoved;

  return parsePricedMove(move)
    ?? parseCutOnlyMove(move)
    ?? parseTwoSegmentMove(move, transactionType)
    ?? nothingMoved;
}

export function parseTransactions(rawTransactions: MFLRawTransaction[]): TransactionRecord[] {
  return rawTransactions
    .filter((raw) => ACQUISITION_TYPES.includes(raw.type))
    .map((raw) => ({
      type: raw.type,
      franchise: raw.franchise,
      timestamp: parseInt(raw.timestamp, 10),
      ...parseTransactionString(raw.transaction, raw.type),
    }))
    .filter((record) => record.addedPlayerIds.length > 0);
}

export function findAcquisitionTransaction(
  playerId: string,
  franchiseId: string,
  transactionsNewestFirst: TransactionRecord[],
): TransactionRecord | null {
  return transactionsNewestFirst.find(
    (txn) => txn.franchise === franchiseId && txn.addedPlayerIds.includes(playerId),
  ) ?? null;
}

export function calculateDeadline(acquisitionTimestamp: number, now: Date = new Date()): number {
  const isInSeason = getContractWindow(now).windowType === 'in-season';
  return acquisitionTimestamp * 1000 + (isInSeason ? IN_SEASON_DEADLINE_MS : OFFSEASON_DEADLINE_MS);
}

export function isRookieContractStatus(contractInfo: string): boolean {
  return contractInfo === 'RC';
}

function hasFirstRoundTeamOption(contractInfo: string): boolean {
  return contractInfo === 'TO';
}

function isFranchiseTagged(contractInfo: string): boolean {
  return contractInfo === 'F';
}

export function isMFLRookie(player: MFLPlayerInfo | undefined, currentYear: number): boolean {
  if (!player) return false;
  return player.status === 'R' || player.draft_year === String(currentYear);
}

export interface SalaryAverages {
  franchiseSalaries?: Record<string, number>;
  extensionSalaries?: Record<string, number>;
  teamOptionSalaries?: Record<string, number>;
}

interface PlayerContract {
  base: EligibilityResult;
  position: string;
  playerInfo: MFLPlayerInfo | undefined;
  transactions: TransactionRecord[];
  currentYear: number;
  now: Date;
  salaryAverages: SalaryAverages | undefined;
}

function isRookieDeal({ base }: PlayerContract): boolean {
  return base.isRookieContract || hasFirstRoundTeamOption(base.contractInfo);
}

// https://www.theleague.us/rules#rookie-extensions
function rookieExtensionTerms({ base, position, salaryAverages }: PlayerContract) {
  const top5Average = salaryAverages?.extensionSalaries?.[position] ?? 0;
  if (top5Average <= 0) {
    return { extensionYears: base.currentYears + ROOKIE_EXTENSION_ADDED_YEARS };
  }
  const { newSalary, newYears } = calculateVeteranExtension(
    base.currentYears,
    position,
    ROOKIE_EXTENSION_ADDED_YEARS,
    base.currentSalary,
    { positions: { [position]: { top5Average } } },
  );
  return { extensionSalary: newSalary, extensionYears: newYears };
}

function newAcquisition({ base, transactions, now }: PlayerContract): EligibilityResult | null {
  const acquisition = findAcquisitionTransaction(base.playerId, base.franchiseId, transactions);
  if (!acquisition || base.isRookieContract) return null;

  const deadlineMs = calculateDeadline(acquisition.timestamp, now);
  if (now.getTime() > deadlineMs) return null;

  return {
    ...base,
    eligible: true,
    declarationType: 'new-acquisition',
    acquisitionTimestamp: acquisition.timestamp,
    deadlineTimestamp: Math.floor(deadlineMs / 1000),
    isExpired: false,
    yearOptions: [...NEW_ACQUISITION_YEAR_OPTIONS],
  };
}

function rookieOverride(contract: PlayerContract): EligibilityResult | null {
  const { base, playerInfo, currentYear, now } = contract;
  if (!isRookieDeal(contract) || !isMFLRookie(playerInfo, currentYear)) return null;

  const cutdownDate = getAugustCutdownDate(now.getFullYear());
  if (now >= cutdownDate || getContractWindow(now).windowType !== 'offseason') return null;

  return {
    ...base,
    eligible: true,
    declarationType: 'rookie-override',
    deadlineTimestamp: Math.floor(cutdownDate.getTime() / 1000),
    isExpired: false,
    yearOptions: [...ROOKIE_YEAR_OPTIONS],
  };
}

// https://www.theleague.us/rules#first-round-team-option
function teamOption(contract: PlayerContract): EligibilityResult | null {
  const { base, position, salaryAverages } = contract;
  const isBeforeYearFour = base.currentYears >= MIN_YEARS_LEFT_BEFORE_YEAR_FOUR;
  if (!hasFirstRoundTeamOption(base.contractInfo) || !isBeforeYearFour) return null;

  return {
    ...base,
    eligible: true,
    declarationType: 'team-option',
    teamOptionSalary: salaryAverages?.teamOptionSalaries?.[position] ?? 0,
    ...rookieExtensionTerms(contract),
  };
}

// https://www.theleague.us/rules#player-tags
function franchiseTag(contract: PlayerContract): EligibilityResult | null {
  const { base, position, now, salaryAverages } = contract;
  const isFinalYear = base.currentYears === 1;
  if (!isFinalYear || !isFranchiseTagOpen(now)) return null;
  if (isFranchiseTagged(base.contractInfo) || isRookieDeal(contract)) return null;

  const top3Average = salaryAverages?.franchiseSalaries?.[position] ?? 0;
  const price = calculateFranchiseTag(base.currentSalary, position, {
    positions: { [position]: { top3Average } },
  });

  return {
    ...base,
    eligible: true,
    declarationType: 'franchise-tag',
    tagSalary: price.newSalary,
    tagBasis: price.basis,
  };
}

// https://www.theleague.us/rules#veteran-extensions
function veteranExtension(contract: PlayerContract): EligibilityResult | null {
  const { base, position, currentYear, now, salaryAverages } = contract;
  if (!getContractWindow(now).inWindow || isRookieDeal(contract)) return null;

  const player = {
    contractYears: base.currentYears,
    contractInfo: base.contractInfo,
    salary: base.currentSalary,
    position,
  };
  const { eligible, yearChoices } = veteranExtensionEligibility(player, currentYear);
  if (!eligible) return null;

  const mostAddedYears = Math.max(...yearChoices);
  const top5Average = salaryAverages?.extensionSalaries?.[position] ?? 0;
  const price = top5Average > 0
    ? priceVeteranExtension(player, mostAddedYears, { positions: { [position]: { top5Average } } })
    : null;

  return {
    ...base,
    eligible: true,
    declarationType: 'veteran-extension',
    yearOptions: yearChoices.map((addedYears) => base.currentYears + addedYears),
    extensionSalary: price?.newSalary,
    extensionYears: base.currentYears + mostAddedYears,
  };
}

// https://www.theleague.us/rules#rookie-extensions
function rookieExtension(contract: PlayerContract): EligibilityResult | null {
  const { base, now } = contract;
  const hasYearsLeft = base.currentYears >= MIN_YEARS_LEFT_BEFORE_YEAR_FOUR;
  if (!base.isRookieContract || !hasYearsLeft) return null;
  if (getContractWindow(now).windowType !== 'offseason') return null;

  return {
    ...base,
    eligible: true,
    declarationType: 'rookie-extension',
    ...rookieExtensionTerms(contract),
  };
}

const DECLARATIONS_IN_PRIORITY_ORDER = [
  newAcquisition,
  rookieOverride,
  teamOption,
  franchiseTag,
  veteranExtension,
  rookieExtension,
];

export function getPlayerEligibility(
  playerId: string,
  franchiseId: string,
  rosterPlayer: RosterPlayer,
  transactions: TransactionRecord[],
  playerInfo: MFLPlayerInfo | undefined,
  currentYear: number,
  now: Date = new Date(),
  salaryAverages?: SalaryAverages,
  lateDropIds: ReadonlySet<string> = new Set(),
): EligibilityResult {
  const contractInfo = rosterPlayer.contractInfo || '';
  const base: EligibilityResult = {
    playerId,
    franchiseId,
    eligible: false,
    declarationType: null,
    currentYears: parseInt(rosterPlayer.contractYear, 10) || 1,
    currentSalary: parseFloat(rosterPlayer.salary) || 0,
    contractInfo,
    isRookieContract: isRookieContractStatus(contractInfo),
  };
  // https://www.theleague.us/rules#in-season-free-agent-blind-bidding-process
  // MFL already carries the default one-year deal, so nothing is left to declare.
  if (lateDropIds.has(playerId)) return base;

  const contract: PlayerContract = {
    base,
    position: (playerInfo?.position ?? '').toUpperCase(),
    playerInfo,
    transactions,
    currentYear,
    now,
    salaryAverages,
  };

  for (const declaration of DECLARATIONS_IN_PRIORITY_ORDER) {
    const result = declaration(contract);
    if (result) return result;
  }
  return base;
}

function isDeadlineUrgent({ deadlineTimestamp }: EligibilityResult, now: Date): boolean {
  return Boolean(deadlineTimestamp) && deadlineTimestamp! * 1000 - now.getTime() < URGENT_DEADLINE_MS;
}

export function getTeamEligibility(
  franchiseId: string,
  rosterPlayers: RosterPlayer[],
  rawTransactions: MFLRawTransaction[],
  playersMap: Map<string, MFLPlayerInfo>,
  currentYear: number,
  now: Date = new Date(),
  salaryAverages?: SalaryAverages,
): TeamEligibilityResult {
  const transactions = parseTransactions(rawTransactions);
  const lateDropIds = lateSeasonDropIds(rawTransactions, currentYear);
  const players = rosterPlayers.map((player) =>
    getPlayerEligibility(
      player.id, franchiseId, player, transactions, playersMap.get(player.id), currentYear, now, salaryAverages,
      lateDropIds,
    ),
  );
  const eligible = players.filter((player) => player.eligible);

  return {
    franchiseId,
    players,
    eligibleCount: eligible.length,
    urgentCount: eligible.filter((player) => isDeadlineUrgent(player, now)).length,
  };
}

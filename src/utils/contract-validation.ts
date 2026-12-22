/**
 * Contract Validation Utilities
 * Validates contract years against league rules and submission windows
 */

import type { ContractValidationResult, ContractValidationError } from '../types/contracts';
import type { DeclarationType } from '../types/contract-eligibility';
import { LEAGUES } from '../config/leagues';
import { getAugustCutdownDate } from './august-cutdown-date.mjs';

// League season starts on February 15th
const SEASON_START_MONTH = 2; // February (0-indexed would be 1, but JS uses 0-indexed, so 2 for March would be 2... actually Feb is 1)
const SEASON_START_DAY = 15;

/**
 * Check if current date is within offseason contract setting window
 * https://www.theleague.us/rules#important-dates
 */
function isInOffseasonWindow(now: Date = new Date()): boolean {
  const year = now.getFullYear();

  // Season start: February 15 at midnight PT
  const seasonStart = new Date(year, 1, 15, 0, 0, 0, 0); // Month 1 is February

  const seasonEnd = getAugustCutdownDate(year);

  return now >= seasonStart && now <= seasonEnd;
}

/**
 * Check if current date is within in-season window (Weeks 1-17)
 * For this simplified version, we'll assume in-season is Sept 1 - Feb 14
 * In production, you'd want to tie this to actual NFL schedule
 */
function isInSeasonWindow(now: Date = new Date()): boolean {
  const year = now.getFullYear();

  // In-season roughly: September 1 - February 14 (before season restarts)
  const seasonStartDate = new Date(year, 8, 1, 0, 0, 0, 0); // Sept 1
  const seasonEndDate = new Date(year + 1, 1, 14, 23, 59, 59, 999); // Feb 14 next year

  return now >= seasonStartDate && now <= seasonEndDate;
}

/**
 * Determine if we're currently in a valid contract setting window
 */
export function getContractWindow(now: Date = new Date()): {
  inWindow: boolean;
  windowType?: 'offseason' | 'in-season';
  reason?: string;
} {
  if (isInOffseasonWindow(now)) {
    return {
      inWindow: true,
      windowType: 'offseason',
    };
  }

  if (isInSeasonWindow(now)) {
    return {
      inWindow: true,
      windowType: 'in-season',
    };
  }

  return {
    inWindow: false,
    reason: 'Contract setting is only allowed during offseason (Feb 15 to the August roster cutdown) or in-season (Weeks 1-17)',
  };
}

// https://www.theleague.us/rules#salary-caps-contracts
const MAX_CONTRACT_YEARS = 5;
// https://www.theleague.us/rules#rookie-extensions
const MAX_YEARS_AFTER_ROOKIE_EXTENSION = 6;

/**
 * Validate contract years
 */
function validateContractYears(newYears: number, maxYears: number): ContractValidationError[] {
  const errors: ContractValidationError[] = [];

  if (!Number.isInteger(newYears)) {
    errors.push({
      field: 'contractYears',
      message: 'Contract years must be a whole number',
    });
  }

  if (newYears < 1) {
    errors.push({
      field: 'contractYears',
      message: 'Contract years must be at least 1',
    });
  }

  if (newYears > maxYears) {
    errors.push({
      field: 'contractYears',
      message: `Contract years cannot exceed ${maxYears}`,
    });
  }

  return errors;
}

/**
 * Validate league ID
 * Currently accepts league 13522 (The League) and 18202 (test)
 */
function validateLeagueId(leagueId: string): ContractValidationError[] {
  const errors: ContractValidationError[] = [];

  // Allow both production league and test league
  const ALLOWED_LEAGUES = [LEAGUES.theleague.id, '18202', '36189'];
  if (!ALLOWED_LEAGUES.includes(leagueId)) {
    errors.push({
      field: 'leagueId',
      message: `Contract management is only available for leagues: ${ALLOWED_LEAGUES.join(', ')}`,
    });
  }

  return errors;
}

/**
 * Complete validation of contract submission
 */
export function validateContractSubmission(
  leagueId: string,
  oldYears: number,
  newYears: number,
  playerId: string,
  franchiseId: string,
  options: {
    type?: DeclarationType;
    currentContractInfo?: string;
    now?: Date;
  } = {},
): ContractValidationResult {
  const { type, currentContractInfo, now = new Date() } = options;
  const errors: ContractValidationError[] = [];

  // Validate league
  errors.push(...validateLeagueId(leagueId));

  // Validate required fields
  if (!playerId || !franchiseId) {
    errors.push({
      field: 'player',
      message: 'Player and franchise information is required',
    });
  }

  // Validate that we're changing the contract
  if (oldYears === newYears) {
    errors.push({
      field: 'contractYears',
      message: 'New contract years must be different from current contract years',
    });
  }

  // Validate new contract years
  const maxYears = type === 'rookie-extension' ? MAX_YEARS_AFTER_ROOKIE_EXTENSION : MAX_CONTRACT_YEARS;
  errors.push(...validateContractYears(newYears, maxYears));

  // Check if in valid window
  const windowStatus = getContractWindow(now);

  if (type === 'team-option') {
    if (currentContractInfo !== 'TO') {
      errors.push({
        field: 'contractInfo',
        message: 'Team option is only available for TO contracts',
      });
    }

    if (oldYears < 2) {
      errors.push({
        field: 'contractYears',
        message: 'Team option must be exercised before the player begins Year 4',
      });
    }
  } else if (!windowStatus.inWindow) {
    errors.push({
      field: 'window',
      message: windowStatus.reason || 'Contract setting window is not currently open',
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    windowStatus,
  };
}

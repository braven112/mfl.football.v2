import fx from '../../tests/fixtures/playoff-scenarios/afl-fantasy-2026-w14.json';
import { playoffScenarios } from '../../src/utils/playoff-scenarios.mjs';
import type { PlayoffScenarioSet } from '../../src/types/schefter';

/** The AFL's real last week of 2026 (12 games, 4,096 outcomes), as the pages render it. */
const input = (fx as any).input;
const names: Record<string, string> = (fx as any).names;
export const aflScenarios: PlayoffScenarioSet = {
  ...(playoffScenarios(input) as any),
  groupNames: { '00': 'American League', '01': 'National League' },
  records: Object.fromEntries(input.teams.map((t: any) => [t.id, `${t.wins}-${t.losses}`])),
};
export const scenarioTeamOf = (id: string) => ({ name: names[id] ?? id, short: names[id] ?? id });

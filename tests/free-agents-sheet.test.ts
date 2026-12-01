import { describe, expect, it } from 'vitest';
import { buildFreeAgentSheetFields, liftFreeAgentRank } from '../src/utils/free-agents-sheet';

/** A row stub that answers `querySelector` from a selector → text map. */
function row(cells: Record<string, string>): ParentNode {
  return {
    querySelector: (sel: string) => (sel in cells ? { textContent: cells[sel] } : null),
  } as unknown as ParentNode;
}

describe('free-agents sheet', () => {
  it('opens the Roster sheet: Summary + Game log, on Summary', () => {
    const fields = buildFreeAgentSheetFields(row({}));
    expect(fields.tabbed).toBe(true);
    expect(fields.sheetTab).toBe('summary');
    expect(fields).not.toHaveProperty('salarySheet');
  });

  it('prefers the My Rank composite over the other ranking columns', () => {
    expect(liftFreeAgentRank(row({
      'td.col-ranking-composite': ' 12 ',
      'td.col-group--rankings': '40',
    }))).toBe('12');
  });

  it('falls back to the first ranking column', () => {
    expect(liftFreeAgentRank(row({ 'td.col-group--rankings': '40' }))).toBe('40');
  });

  it('treats a dash, an empty cell, or no row as no rank', () => {
    expect(liftFreeAgentRank(row({ 'td.col-ranking-composite': '-' }))).toBeNull();
    expect(liftFreeAgentRank(row({}))).toBeNull();
    expect(liftFreeAgentRank(null)).toBeNull();
  });
});

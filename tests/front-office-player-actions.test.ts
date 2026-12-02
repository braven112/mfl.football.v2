/**
 * Guards the Front Office hub's player-modal + manage/watch-kebab wiring on
 * TheLeague's side (the AFL's own KeeperPlanner/AflKeeperPlannerPanel wiring
 * is covered in tests/afl-keeper-planner-features.test.ts).
 *
 * FreeAgentNeedsCard carries no ⋮ action sheet of its own (Brandon,
 * 2026-12-01: "an extra action sheet we don't need"). A tap opens the
 * Roster-style player sheet, which offers Bid/Claim and Watch itself.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const PANEL_SRC = readFileSync(
  'src/components/shared/front-office-hub/FrontOfficePanel.astro',
  'utf-8',
);
const CARD_SRC = readFileSync('src/components/shared/FreeAgentNeedsCard.astro', 'utf-8');
const ROUTE_SRC = readFileSync('src/pages/theleague/front-office/index.astro', 'utf-8');

describe('TheLeaguePlannerPanel mounts the player modal + watch bridge once', () => {
  it('mounts PlayerDetailsModal and WatchListBridge with the league\'s own claim verb', () => {
    expect(PANEL_SRC).toMatch(/<PlayerDetailsModal hideContract=\{!contracts\} tabbed \/>/);
    // "TheLeague bids, the AFL claims — never normalize these." One panel
    // serves both, so the verb is chosen per league rather than hardcoded.
    expect(PANEL_SRC).toMatch(/claimVerb=\{claimVerb\}/);
    expect(PANEL_SRC).toMatch(/claimVerb =[\s\S]{0,80}?'Claim' : 'Bid'/);
  });

  it('renders FreeAgentNeedsCard with no separate action sheet', () => {
    expect(PANEL_SRC).not.toMatch(/<FreeAgentNeedsCard[^>]*showActions/);
  });

  it('threads signedIn from the route, derived from the viewer\'s own franchise, not the selected team', () => {
    // The panel derives it from the viewer's own franchise, which the route
    // resolves with franchiseIdForLeague — both leagues have a franchise 0001,
    // so a bare user.franchiseId would match the wrong league's owner.
    expect(ROUTE_SRC).toMatch(/franchiseIdForLeague\(user, league\.id\)/);
    const PANEL_DATA = readFileSync('src/utils/front-office-panel-data.ts', 'utf-8');
    expect(PANEL_DATA).toMatch(/signedIn = !!viewerFranchiseId/);
  });
});

describe('FreeAgentNeedsCard opens the player sheet, never a ⋮ sheet', () => {
  it('renders no kebab', () => {
    expect(CARD_SRC).not.toMatch(/pa-kebab/);
    expect(CARD_SRC).not.toMatch(/showActions/);
  });

  it('marks its rows claimable and opens the Free Agents sheet on tap', () => {
    expect(CARD_SRC).toMatch(/claimable: true/);
    expect(CARD_SRC).toMatch(/buildFreeAgentSheetFields/);
    expect(CARD_SRC).toMatch(/astro:page-load/);
  });
});

describe('Front Office sheets carry the page’s own actions', () => {
  const SHEET_SRC = readFileSync('src/utils/front-office-sheet.ts', 'utf-8');
  const OPENERS = [
    'src/components/shared/front-office-hub/FrontOfficePanel.astro',
    'src/components/shared/front-office-hub/NflCollegeStacks.astro',
    'src/components/shared/FranchiseOptions.astro',
    'src/components/shared/VeteranExtensionCandidates.astro',
  ];

  it('every Front Office opener enriches its sheet with buildFrontOfficeSheetFields', () => {
    for (const file of OPENERS) {
      expect(readFileSync(file, 'utf-8'), file).toMatch(/buildFrontOfficeSheetFields\(document, data[,)]/);
    }
  });

  it('extension and tag press the card’s own button; only Cut files from the sheet', () => {
    expect(SHEET_SRC).toMatch(/extend\.click\(\)/);
    expect(SHEET_SRC).toMatch(/btn\.click\(\)/);
    // The one write is the cut, and it is reached only through the sheet's
    // own second tap.
    expect(SHEET_SRC.match(/fetch\(/g)?.length).toBe(1);
    expect(SHEET_SRC).toMatch(/fetch\('\/api\/cut-player'/);
    expect(SHEET_SRC).toMatch(/actionId === 'fo-cut-confirm'/);
  });

  it('the Cuts card has no Cut button; Cut is the sheet’s primary from there', () => {
    const card = readFileSync('src/components/shared/front-office-hub/CutCandidatesCard.astro', 'utf-8');
    expect(card).not.toMatch(/fo-cut-btn/);
    expect(card).toMatch(/data-sheet-row/);
    const panel = readFileSync('src/components/shared/front-office-hub/FrontOfficePanel.astro', 'utf-8');
    expect(panel).toMatch(/primary: 'cut'/);
  });
});

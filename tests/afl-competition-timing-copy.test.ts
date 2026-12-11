/**
 * The AFL's Premier League / D-League is NOT decided when the regular season
 * ends. It is an all-play table that runs through Week 17
 * (afl.config.json#competitionSettings.cutoffWeek; docs/claude/afl-rules.md),
 * while the regular season and the conference seeds end at Week 14.
 *
 * In Dec 2026 the AFL homepage's Season Finale hero told every owner "Week 14
 * closes the regular season. Premier/D-League cutoff and conference seeds
 * lock." — a hand-typed sentence nobody checked against the config. The fix
 * builds the competition sentence from the config (profile facts
 * `competition`), and this guard:
 *
 *   1. renders the Season Finale hero and requires it to name the config's
 *      own last week, and never to say the split locks;
 *   2. scans the copy we write (calendar events, hero, Schefter/preview
 *      generators) for any sentence that ties the Premier League / D-League /
 *      promotion / relegation to locking or being decided at a week before
 *      the competition's last week, or at the end of the regular season.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getLeagueHeroProfile } from '../src/utils/league-hero/profiles';
import { regularSeasonEndsView } from '../src/utils/league-hero/views';
import { getLeagueConfig } from '../src/utils/league-config';
import { resolveCompetitionCutoffWeek } from '../src/utils/all-play.mjs';
import type { ResolvedLeagueEvent } from '../src/types/league-events';

const ROOT = join(__dirname, '..');
const settings = (getLeagueConfig('afl-fantasy') as any).competitionSettings;
const LAST_WEEK = resolveCompetitionCutoffWeek(settings, 2026);

const COMPETITION = /premier|d-league|dleague|relegat|promot/i;
const DECIDED = /\block|\blocks|\blocked|\bdecided|\bcutoff|\bset in stone|\bfinali[sz]ed|\bclinch/i;

function aflRegularSeasonEndsEvent(): ResolvedLeagueEvent {
  const events = JSON.parse(readFileSync(join(ROOT, 'src/data/afl-fantasy/league-events.json'), 'utf8')).events;
  const def = events.find((e: { id: string }) => e.id === 'afl-regular-season-ends');
  return {
    definition: def,
    startDate: new Date('2026-12-17T08:00:00Z'),
    isActive: false,
    isPast: false,
    isUrgent: true,
    daysUntilStart: 7,
    daysUntilStartCalendar: 7,
    actionLinks: [],
    resultLinks: [],
  } as unknown as ResolvedLeagueEvent;
}

describe('AFL Season Finale hero — the competition outlives the regular season', () => {
  it('the config says the competition runs past the regular season', () => {
    const profile = getLeagueHeroProfile('afl-fantasy');
    expect(LAST_WEEK).toBeGreaterThan(profile.facts.weeks.finalRegular);
    expect(profile.facts.competition?.lastWeek(new Date('2026-12-10T12:00:00Z'))).toBe(LAST_WEEK);
  });

  it("names the competition's real last week and never says the split locks", () => {
    const profile = getLeagueHeroProfile('afl-fantasy');
    const view = regularSeasonEndsView(aflRegularSeasonEndsEvent(), {
      profile,
      now: new Date('2026-12-10T12:00:00Z'),
      p: (path) => `/afl-fantasy${path}`,
    });
    expect(view.summary).toContain(`Week ${LAST_WEEK}`);
    expect(view.summary).toMatch(/Premier League/);
    for (const sentence of view.summary.split(/(?<=\.)\s+/)) {
      if (COMPETITION.test(sentence)) expect(sentence, sentence).not.toMatch(DECIDED);
    }
  });
});

/** Files whose prose reaches owners: calendars, hero code, writers' prompts. */
const SCAN_ROOTS = ['src/data/afl-fantasy/league-events.json', 'src/utils/league-hero', 'src/utils/league-event-hero-view.ts', 'scripts'];
const SCAN_EXT = /\.(json|ts|mjs|md|astro)$/;

function walk(path: string, out: string[]): void {
  const abs = join(ROOT, path);
  const st = statSync(abs, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isFile()) {
    if (SCAN_EXT.test(abs)) out.push(abs);
    return;
  }
  for (const name of readdirSync(abs)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    walk(join(path, name), out);
  }
}

describe('no copy says the Premier League / D-League is decided early', () => {
  const files: string[] = [];
  for (const r of SCAN_ROOTS) walk(r, files);

  it('scans something', () => expect(files.length).toBeGreaterThan(10));

  it('no sentence ties the split to locking before its last week', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      // Sentences inside string literals and prose; code comments are fine to
      // catch too — a comment asserting the wrong rule is how copy inherits it.
      for (const sentence of text.split(/(?<=[.!?])\s+|\n/)) {
        if (!COMPETITION.test(sentence) || !DECIDED.test(sentence)) continue;
        const weeks = [...sentence.matchAll(/week\s+(\d{1,2})/gi)].map((m) => Number(m[1]));
        const early = weeks.some((w) => w < LAST_WEEK) || /regular season/i.test(sentence);
        if (early) offenders.push(`${relative(ROOT, file)}: ${sentence.trim().slice(0, 160)}`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});

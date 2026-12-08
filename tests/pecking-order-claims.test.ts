import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
// @ts-ignore — .mjs
import { checkRankClaims, correctRankClaims, statRank } from '../src/utils/pecking-order-claims.mjs';
// @ts-ignore — .mjs
import { applyAIVoice, buildFactSheet } from '../scripts/lib/pecking-order-ai.mjs';

// The AFL's 2026 Week 13 column as published: Smokane FC and The Mariachi
// Ninjas were both "the best in the league" in all-play (Brandon, 2026-12-08).
const afl13 = JSON.parse(readFileSync('data/afl-fantasy/pecking-order/2026-13.json', 'utf8'));
const blurbOf = (fid: string) => afl13.rankings.find((r: any) => r.franchiseId === fid).blurb;

const row = (franchiseId: string, metrics: Record<string, number>, streak: any = null) => ({ franchiseId, metrics, streak });
const rows = [
  row('A', { allPlayPct: 0.783, rolling3Ppg: 117.6, seasonPpg: 149.1, avgMargin: 39.6 }, { type: 'W', length: 6 }),
  row('B', { allPlayPct: 0.736, rolling3Ppg: 139.4, seasonPpg: 139.3, avgMargin: 13.1 }, { type: 'W', length: 4 }),
  row('C', { allPlayPct: 0.709, rolling3Ppg: 123.6, seasonPpg: 137.4, avgMargin: 24.6 }, { type: 'L', length: 2 }),
  row('D', { allPlayPct: 0.263, rolling3Ppg: 91.7, seasonPpg: 100.7, avgMargin: -18.5 }, { type: 'L', length: 4 }),
  row('E', { allPlayPct: 0.301, rolling3Ppg: 80.4, seasonPpg: 104.8, avgMargin: -20.1 }, null),
];

describe('the published AFL Week 13 column', () => {
  it('gives "the league\'s best all-play mark" only to the real leader', () => {
    expect(correctRankClaims(blurbOf('0001'), '0001', afl13.rankings)).toBe(
      "Smokane FC slip to No. 3 despite the league's second-best all-play mark at 73.6%, and their scoring over the last three weeks ranks 11th.",
    );
    // The Mariachi Ninjas really are the best: untouched.
    expect(correctRankClaims(blurbOf('0015'), '0015', afl13.rankings)).toBe(blurbOf('0015'));
  });

  it('does not call a 22nd-place scoring figure "dead last"', () => {
    expect(correctRankClaims(blurbOf('0019'), '0019', afl13.rankings)).toMatch(/ranks 22nd\.$/);
  });

  it('leaves every true claim in the column alone', () => {
    for (const r of afl13.rankings) {
      if (['0001', '0019'].includes(r.franchiseId)) continue;
      expect(correctRankClaims(r.blurb, r.franchiseId, afl13.rankings), r.franchiseId).toBe(r.blurb);
    }
  });
});

describe('checkRankClaims — every shape, every stat', () => {
  const fix = (text: string, fid: string) => correctRankClaims(text, fid, rows);

  it('the league\'s best / worst ___', () => {
    expect(fix("B own the league's best all-play mark.", 'B')).toBe("B own the league's second-best all-play mark.");
    expect(fix("A own the league's best all-play mark.", 'A')).toBe("A own the league's best all-play mark.");
    expect(fix("E post the league's worst season PPG at 104.8.", 'E')).toBe("E post the league's second-worst season PPG at 104.8.");
  });

  it('___, the best in the league', () => {
    expect(fix('B carry a 73.6% all-play mark, the best in the league.', 'B')).toBe('B carry a 73.6% all-play mark, second-best in the league.');
    expect(fix('C hold a 24.6-point season scoring margin, the best in the league.', 'C')).toBe('C hold a 24.6-point season scoring margin, second-best in the league.');
  });

  it('league-best / league-leading / league-low', () => {
    expect(fix('A ride a league-leading 117.6 PPG over the last three weeks.', 'A')).toBe("A ride the league's third-best 117.6 PPG over the last three weeks.");
    expect(fix('D sit on a league-low 26.3% all-play.', 'D')).toBe('D sit on a league-low 26.3% all-play.');
    expect(fix('E sit on a league-low 30.1% all-play.', 'E')).toBe("E sit on the league's second-lowest 30.1% all-play.");
  });

  it('leads the league', () => {
    expect(fix('B lead the league with 139.4 PPG over the last three weeks.', 'B')).toBe('B lead the league with 139.4 PPG over the last three weeks.');
    expect(fix('C lead the league with 123.6 PPG over the last three weeks.', 'C')).toBe('C rank 2nd in the league with 123.6 PPG over the last three weeks.');
    expect(fix('C leads the league in all-play.', 'C')).toBe('C ranks 3rd in the league in all-play.');
  });

  it('ranks Nth / dead last', () => {
    expect(fix('their scoring over the last three weeks ranks 1st.', 'C')).toBe('their scoring over the last three weeks ranks 2nd.');
    expect(fix('their 91.7 PPG over the last three weeks ranks dead last.', 'D')).toBe('their 91.7 PPG over the last three weeks ranks 4th.');
    expect(fix('their 80.4 PPG over the last three weeks ranks dead last.', 'E')).toBe('their 80.4 PPG over the last three weeks ranks dead last.');
  });

  it('picks the stat the claim is about, not just the nearest number', () => {
    // the margin is named first, the scoring rank is about the last three weeks
    expect(fix('B are outscoring opponents by 13.1 a game, ranking 1st of 5 in scoring over the last three weeks.', 'B'))
      .toBe('B are outscoring opponents by 13.1 a game, ranking 1st of 5 in scoring over the last three weeks.');
  });

  it('leaves a single week\'s score alone (not a stat the column ranks)', () => {
    expect(fix('C dropped a league-high 199.29 points this week.', 'C')).toBe('C dropped a league-high 199.29 points this week.');
  });

  it('flags a false longest-streak claim it cannot rewrite', () => {
    expect(checkRankClaims('B ride the longest winning streak in the league.', 'B', rows).errors).toHaveLength(1);
    expect(checkRankClaims('A ride the longest winning streak in the league.', 'A', rows).errors).toHaveLength(0);
    // ties share the claim
    expect(checkRankClaims('D own the longest active losing streak.', 'D', rows).errors).toHaveLength(0);
  });

  it('ranks ties together', () => {
    const tied = [row('X', { allPlayPct: 0.7 }), row('Y', { allPlayPct: 0.7 }), row('Z', { allPlayPct: 0.5 })];
    expect(statRank(tied, 'Y', 'allPlayPct')).toEqual({ rank: 1, fromBottom: 2, size: 3 });
    expect(correctRankClaims("Y own the league's best all-play mark.", 'Y', tied)).toBe("Y own the league's best all-play mark.");
  });
});

describe('every published issue, every league', () => {
  // Running the check twice changes nothing: a corrected claim is a true one.
  it('is idempotent', () => {
    for (const league of ['theleague', 'afl-fantasy', 'sandbox', 'archies']) {
      const dir = `data/${league}/pecking-order`;
      let files: string[] = [];
      try { files = readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { continue; }
      for (const f of files) {
        const issue = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
        for (const r of issue.rankings) {
          if (!r.blurb) continue;
          const once = correctRankClaims(r.blurb, r.franchiseId, issue.rankings);
          expect(correctRankClaims(once, r.franchiseId, issue.rankings), `${league}/${f} ${r.franchiseId}`).toBe(once);
        }
      }
    }
  });
});

describe('the generator', () => {
  const teams = new Map<string, object>(afl13.rankings.map((r: any) => [r.franchiseId, { name: r.franchiseId === '0001' ? 'Smokane FC' : `Team ${r.franchiseId}` }]));

  it('corrects a false rank claim before it is published', () => {
    const { issue, report }: { issue: any; report: any } = applyAIVoice(afl13, { blurbs: { '0001': blurbOf('0001') } }, teams);
    expect(issue.rankings.find((r: any) => r.franchiseId === '0001').blurb).toContain("the league's second-best all-play mark");
    expect(report.blurbs.corrected).toHaveLength(1);
  });

  it('hands the writer every stat\'s rank and the league leaders', () => {
    const sheet = buildFactSheet({ issue: afl13, teams, leagueName: 'AFL' });
    expect(sheet).toMatch(/\| 2nd of 24 in all-play \|/);
    expect(sheet).toMatch(/All-play %: best: Team 0015;/);
    expect(sheet).toMatch(/LEAGUE RANK CLAIMS/);
  });
});

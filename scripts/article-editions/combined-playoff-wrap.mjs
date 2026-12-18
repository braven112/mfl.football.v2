/**
 * Wednesday wrap-up, combined-playoff edition (Archie's, Brandon 2026-12-18).
 *
 * The Saturday preview (combined-playoff-preview.mjs) is written before most
 * of the week is played, so its race board is a Saturday snapshot. This
 * column closes the week: the race with every playoff week so far FINAL, who
 * climbed, the money line, and the week's Skins result (who cleared the bar
 * and what each won, or the carryover) with next week's bar and pot.
 *
 *   - After a mid-playoff week: "Week N playoff wrap".
 *   - After the last playoff week: the final playoff results and prizes.
 *   - After the last Skins week (later than the playoffs for Archie's): the
 *     Skins final.
 *
 * It takes The Gauntlet's slot (`schedule-strength`, Wednesday 9 AM PT): a
 * combined-playoff league has no Gauntlet past its qualifying week, so the
 * runner (schefter-weekly-articles.mjs, `editionModule`) swaps this in. The
 * article id is its own. Shares the fact sheet, the visuals and the article
 * section with the preview, so both columns and the Playoff Standings page
 * agree on every number.
 */

import { buildCachedSystem } from '../article-utils/ai-client.mjs';
import { articlePrompt } from '../article-utils/article-prompts.mjs';
import { LEAGUES, DEFAULT_LEAGUE_SLUG, leagueUrl } from '../../src/config/leagues-data.mjs';
import * as preview from './combined-playoff-preview.mjs';

const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const pts = (n) => Number(n).toFixed(2);

export const config = {
  id: (year, week) => `sf_${year}_playoff_wrap_w${String(week).padStart(2, '0')}`,
  requiredData: ['weekly-results', 'players', 'league'],
  // Covers the week just finished (the runner's last completed week).
  previewsUpcomingWeek: false,
  liveScoring: false,
  postType: 'article',
  tier: 'standard',
  maxTokens: 4000,
};

/** Does this column cover `week` (a FINISHED week) for this league? */
export function editionApplies(league, week) {
  const reg = LEAGUES[league];
  const playoff = reg?.combinedPlayoff;
  if (!playoff || !Number.isFinite(week)) return false;
  const last = Math.max(...playoff.weeks, reg.skins?.lastWeek ?? 0);
  return week > playoff.qualifiersAfterWeek && week <= last;
}

export function guardSeason(week, _year, _now, { league } = {}) {
  return editionApplies(league, week);
}

export function buildFactSheet(data, week, year, projectRoot, opts = {}) {
  return preview.buildRaceFactSheet(data, week, year, projectRoot, { ...opts, mode: 'wrap' });
}

// The column's own text lives in the private pack (article-prompts.mjs).
export function getSystemPrompt({ league = DEFAULT_LEAGUE_SLUG, persona } = {}) {
  return buildCachedSystem(articlePrompt('combined-playoff-wrap', 'system'), { league, persona });
}

export function getUserPrompt(factSheet) {
  return articlePrompt('combined-playoff-wrap', 'user', { FACT_SHEET: factSheet });
}

export const validate = preview.validate;
export const correctionFor = preview.correctionFor;
export const relatedLinks = preview.relatedLinks;

export function buildPost(aiOutput, enrichment, articleId, opts = {}) {
  const post = preview.buildPost(aiOutput, enrichment, articleId, opts);
  const v = enrichment?.visuals;
  const skinsFinal = v?.skins && v.skins.week >= v.skins.lastWeek;
  post.linkLabel = v?.edition === 'wrap'
    ? 'Read the playoff wrap'
    : skinsFinal ? 'Read the Skins final' : 'Read the final playoff results';
  return post;
}

/** The chat line (Slack, where the league has one): the leader or the winner, the Skins result, the link. */
export function buildGroupMePromo(post, enrichment, { league = DEFAULT_LEAGUE_SLUG, teamNames } = {}) {
  const v = enrichment?.visuals;
  if (!v?.rows?.length) return null;
  const url = leagueUrl(LEAGUES[league], post.link);
  const nameOf = (id) => teamNames?.get?.(id) ?? enrichment?.names?.[id] ?? id;
  const s = v.skins;
  const skins = !s
    ? ''
    : s.overNow.length
      ? `; Skins: ${s.overNow.length === 1 ? `${nameOf(s.overNow[0].franchiseId)} took ${money(s.pot)}` : `${s.overNow.length} teams split ${money(s.pot)}`}`
      : `; Skins: nobody cleared ${pts(s.bar)}, ${money(s.pot)} carries over`;
  if (v.edition === 'wrap') return `🏆 Week ${v.week} wrap: ${nameOf(v.rows[0].id)} lead the playoff race at ${pts(v.rows[0].total)}${skins} ▸ ${url}`;
  if (s && s.week >= s.lastWeek && v.week > Math.max(...v.weeks)) return `💰 Week ${v.week}: the Skins final${skins} ▸ ${url}`;
  return `🏆 Playoffs final: ${nameOf(v.rows[0].id)} win it at ${pts(v.rows[0].total)}${skins} ▸ ${url}`;
}

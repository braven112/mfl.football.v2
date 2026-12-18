/**
 * A side with NO starters means MFL has no submitted lineup for it.
 *
 * Brandon (2026-12-17): show the lineup that was submitted; when nothing was,
 * show what MFL shows. MFL lists such a franchise's whole roster as
 * non-starters, so the drill-in says so in words and opens the bench, rather
 * than leaving that side of the pair blank with no reason given.
 */
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import LvMatchupDetail from '../src/components/shared/live/LvMatchupDetail';
import { LIVE_MATCHUP, LIVE_META } from '../stories/fixtures/live-kit';
import type { LiveMatchup } from '../src/types/live';

const noop = () => {};
const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/&#x27;/g, "'");

const render = (matchup: LiveMatchup, isFinal = false) =>
  text(renderToString(createElement(LvMatchupDetail, { matchup, meta: LIVE_META, isFinal, onBack: noop })));

const withoutLineup = (sides: Array<0 | 1>): LiveMatchup => ({
  ...LIVE_MATCHUP,
  sides: LIVE_MATCHUP.sides.map((t, i) =>
    sides.includes(i as 0 | 1)
      ? { ...t, players: [], bench: t.bench.length ? t.bench : t.players }
      : t,
  ) as LiveMatchup['sides'],
});

describe('LvMatchupDetail — no lineup submitted', () => {
  it('says nothing when both sides have starters', () => {
    const html = render(LIVE_MATCHUP);
    expect(html).not.toContain('lv-detail__nolineup');
  });

  it('names the one side with no starters and opens the bench', () => {
    const m = withoutLineup([1]);
    const name = m.sides[1].nameShort || m.sides[1].name;
    const html = render(m);
    expect(html).toContain(`${name} hasn't submitted a lineup yet.`);
    expect(html).toContain('aria-expanded="true"');
  });

  it('says neither when both sides have no starters', () => {
    const html = render(withoutLineup([0, 1]));
    expect(html).toContain('Neither team has submitted a lineup yet.');
  });

  it('stays quiet once the week is final', () => {
    const html = render(withoutLineup([0, 1]), true);
    expect(html).not.toContain('lv-detail__nolineup');
  });
});

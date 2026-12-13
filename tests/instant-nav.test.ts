import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cacheKey, isFresh, isWarmableLink, isWriteRequest, ENTRY_TTL_MS } from '../src/scripts/instant-nav';

/**
 * Instant navigation warms the next page on touchstart/hover and hands it to
 * the ClientRouter. These pin the link filter (never warm what the router would
 * not soft-load), the freshness window, and that every router layout mounts it.
 */

const here = { origin: 'https://theleague.us', pathname: '/standings', search: '' };

function anchor(href: string, attrs: Record<string, string> = {}): HTMLAnchorElement {
  const dataset: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('data-')) {
      dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
    }
  }
  return {
    href,
    target: attrs.target ?? '',
    dataset,
    hasAttribute: (n: string) => n in attrs,
    getAttribute: (n: string) => attrs[n] ?? null,
  } as unknown as HTMLAnchorElement;
}

describe('isWarmableLink', () => {
  it('warms a same-origin page link', () => {
    expect(isWarmableLink(anchor('https://theleague.us/rosters'), here)).toBe(true);
    expect(isWarmableLink(anchor('https://theleague.us/schedule?week=3'), here)).toBe(true);
  });

  it('skips the page already showing, including a hash jump on it', () => {
    expect(isWarmableLink(anchor('https://theleague.us/standings'), here)).toBe(false);
    expect(isWarmableLink(anchor('https://theleague.us/standings#east'), here)).toBe(false);
  });

  it('skips other origins, new tabs, downloads and the router opt-outs', () => {
    expect(isWarmableLink(anchor('https://www45.myfantasyleague.com/2026/home/13522'), here)).toBe(false);
    expect(isWarmableLink(anchor('https://theleague.us/rosters', { target: '_blank' }), here)).toBe(false);
    expect(isWarmableLink(anchor('https://theleague.us/rosters', { download: '' }), here)).toBe(false);
    expect(isWarmableLink(anchor('https://theleague.us/rosters', { 'data-astro-reload': '' }), here)).toBe(false);
    expect(isWarmableLink(anchor('https://theleague.us/rosters', { 'data-astro-prefetch': 'false' }), here)).toBe(false);
    expect(isWarmableLink(anchor('https://theleague.us/rosters', { rel: 'external' }), here)).toBe(false);
  });

  it('skips API routes and files', () => {
    expect(isWarmableLink(anchor('https://theleague.us/api/auth/logout'), here)).toBe(false);
    expect(isWarmableLink(anchor('https://theleague.us/assets/rules.pdf'), here)).toBe(false);
    expect(isWarmableLink(anchor('https://theleague.us/sitemap.xml'), here)).toBe(false);
  });

  it('handles a missing anchor', () => {
    expect(isWarmableLink(null, here)).toBe(false);
  });
});

describe('freshness', () => {
  it('keys on the URL without its fragment', () => {
    expect(cacheKey('https://theleague.us/rosters#0003')).toBe('https://theleague.us/rosters');
  });

  it('uses an entry only inside the TTL', () => {
    const entry = { startedAt: 1_000, response: Promise.resolve(null) };
    expect(isFresh(entry, 1_000 + ENTRY_TTL_MS - 1)).toBe(true);
    expect(isFresh(entry, 1_000 + ENTRY_TTL_MS)).toBe(false);
    expect(isFresh(undefined, 0)).toBe(false);
  });

  it('keeps the window short, so a warmed page cannot go stale', () => {
    expect(ENTRY_TTL_MS).toBeLessThanOrEqual(30_000);
  });
});

describe('isWriteRequest', () => {
  const origin = 'https://theleague.us';
  it('counts an owner action as a write', () => {
    expect(isWriteRequest('/api/lineup', { method: 'POST' }, origin)).toBe(true);
    expect(isWriteRequest('/api/watch-list', { method: 'DELETE' }, origin)).toBe(true);
  });
  it('ignores reads', () => {
    expect(isWriteRequest('/api/default-ranks', undefined, origin)).toBe(false);
    expect(isWriteRequest('/theleague/rosters', { method: 'GET' }, origin)).toBe(false);
  });
  it('ignores telemetry, which posts on its own clock', () => {
    expect(isWriteRequest('/_vercel/speed-insights/vitals', { method: 'POST' }, origin)).toBe(false);
    expect(isWriteRequest('https://theleague.us/_vercel/insights/view', { method: 'POST' }, origin)).toBe(false);
    expect(isWriteRequest('/api/track-visit?page=%2F', { method: 'POST' }, origin)).toBe(false);
    expect(isWriteRequest('/api/anything', { method: 'POST', keepalive: true }, origin)).toBe(false);
  });
});

describe('every ClientRouter layout mounts InstantNav', () => {
  for (const layout of ['TheLeagueLayout.astro', 'MflAppLayout.astro']) {
    it(layout, () => {
      const src = readFileSync(resolve(__dirname, '../src/layouts', layout), 'utf8');
      expect(src).toContain('<ClientRouter />');
      expect(src).toMatch(/<ClientRouter \/>\s*<InstantNav \/>/);
    });
  }
});

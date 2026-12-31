/**
 * The team-logo drive: the league's look, who may send and approve, and what
 * a publish hands to the branding workflow.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogoSubmission } from '../src/utils/team-logo-round';

const h = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  drive: { look: { style: '', ground: 'cutout', direction: '', due: '' }, started: true, submissions: {} as Record<string, unknown>, onMfl: {} as Record<string, unknown> },
  mfl: {} as Record<string, { name: string; icon: string; logo: string }>,
  writes: [] as string[],
  ignore: false,
  /** Teams whose pictures MFL answers OK to and never saves. */
  stuck: [] as string[],
  duringPublish: undefined as (() => void) | undefined,
  cookie: '',
  /** The list each read and write asked for: '' is the regular logos. */
  lists: [] as string[],
  published: [] as unknown[],
  puts: [] as string[],
}));
vi.mock('../src/utils/auth', async (load) => ({ ...(await load<object>()), getAuthUser: () => h.user }));
vi.mock('../src/utils/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock('../src/utils/branding-publish', () => ({ publishBrandingBatch: async (...a: unknown[]) => (h.published.push(a), h.duringPublish?.(), null) }));
vi.mock('@vercel/blob', () => ({ put: async (p: string) => (h.puts.push(p), { url: `https://abc.public.blob.vercel-storage.com/${p}` }) }));
vi.mock('../src/utils/team-logo-store', () => ({
  // A copy, as Redis gives: a later write must not reach what was already read.
  readLogoDrive: async (_s: string, holiday = '') => (h.lists.push(holiday), structuredClone(h.drive)),
  writeLogoLook: async (_s: string, look: typeof h.drive.look) => ((h.drive.look = look), true),
  writeLogoSubmissions: async (_s: string, rows: object, holiday = '') => (h.lists.push(holiday), Object.assign(h.drive.submissions, rows), true),
  updateLogoSubmissions: async (_s: string, rows: Record<string, { icon: string }>, holiday = '') => {
    h.lists.push(holiday);
    const now = h.drive.submissions as typeof rows;
    const same = Object.keys(rows).filter((id) => now[id]?.icon === rows[id].icon);
    for (const id of same) now[id] = rows[id];
    return same;
  },
  writeMflRecord: async (_s: string, rows: Record<string, unknown>) => {
    for (const [id, r] of Object.entries(rows)) r ? (h.drive.onMfl[id] = r) : delete h.drive.onMfl[id];
    return true;
  },
  removeLogoSubmission: async (_s: string, id: string) => (delete h.drive.submissions[id], true),
}));

// A stand-in MFL: it stores what an overlay import sends, or answers OK and ignores it.
vi.mock('../src/utils/mfl-fetch', async (load) => ({
  ...(await load<object>()),
  mflFetch: async ({ url, method, body }: { url: string; method: string; body?: string }) => {
    if (method === 'GET') {
      return Response.json({ league: { franchises: { franchise: Object.entries(h.mfl).map(([id, t]) => ({ id, ...t })) } } });
    }
    expect(url).toMatch(/^https:\/\/www48\.myfantasyleague\.com\/\d{4}\/import\?TYPE=franchises&L=10105&OVERLAY=1$/);
    const xml = new URLSearchParams(body).get('DATA')!;
    h.writes.push(xml);
    if (!h.ignore) for (const m of xml.matchAll(/id="(\d+)" icon="([^"]*)" logo="([^"]*)"/g)) if (!h.stuck.includes(m[1])) Object.assign(h.mfl[m[1]], { icon: m[2], logo: m[3] });
    return new Response('<status>OK</status>');
  },
}));

import { POST as admin } from '../src/pages/api/admin/team-logos';
import { POST as submit } from '../src/pages/api/team-logo/submit';
import { runBrandingBatch } from '../scripts/apply-branding-edit.mjs';
import { getLeagueBySlug } from '../src/config/leagues-data.mjs';
import { getLeagueTeamConfigs } from '../src/utils/league-team-brands';
import { cleanLook, findHoliday, holidayDates, holidayLook, inviteText, logoPatch, logoStatus, reminderText } from '../src/utils/team-logo-round';
import { buildSeasonalMarkCss } from '../src/utils/seasonal-mark-css';
import { declaredSize } from '../src/utils/logo-trace';
import { buildTeamLogoPrompt } from '../src/utils/team-logo-prompt';

const league = getLeagueBySlug('archies')!;
const OWNER = { id: 'a', name: 'Owner', role: 'owner', franchiseId: '0005', leagueId: league.id };
const COMMISH = { ...OWNER, name: 'Commish', role: 'commissioner', franchiseId: '0001' };
const call = async (route: typeof admin, body: unknown, slug = 'archies', holiday = '') => {
  const url = new URL(`http://x/api?league=${slug}${holiday && `&holiday=${holiday}`}`);
  const request = new Request(url, { method: 'POST', body: JSON.stringify(body), headers: h.cookie ? { cookie: h.cookie } : {} });
  const res = await route({ request, url } as Parameters<typeof admin>[0]);
  return { status: res.status, body: await res.json() };
};
const blob = (n: string) => `https://abc.public.blob.vercel-storage.com/branding/archies/${n}.webp`;
const sub = (over: Partial<LogoSubmission> = {}): LogoSubmission => ({
  icon: blob('i'), master: blob('m'), status: 'submitted', from: 'owner', at: '2027-01-01T00:00:00Z', ...over,
});
const art = async (svg: string, side: number) =>
  (await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${svg}</svg>`)).resize(side, side).png().toBuffer()).toString('base64');
const RING = '<circle cx="50" cy="50" r="44" fill="#fff"/><circle cx="50" cy="50" r="40" fill="#c8102e"/>';

beforeEach(() => {
  h.user = OWNER;
  h.drive.look = { style: '', ground: 'cutout', direction: '', due: '' };
  h.drive.submissions = {};
  h.drive.onMfl = {};
  h.mfl = {};
  h.writes = [];
  h.ignore = false;
  h.stuck = [];
  h.duringPublish = undefined;
  h.cookie = '';
  h.published = [];
  h.lists = [];
  h.puts = [];
  process.env.BLOB_READ_WRITE_TOKEN = 't';
});

describe('the look', () => {
  it('keeps only real styles and real dates', () => {
    expect(cleanLook({ style: 'nope', ground: 'x', due: '2027-02-31' })).toEqual({ style: '', ground: 'cutout', direction: '', due: '' });
    expect(cleanLook({ style: 'crest', ground: 'full', due: '2027-02-28', direction: 'x'.repeat(900) })).toMatchObject({ style: 'crest', ground: 'full', due: '2027-02-28' });
    expect(cleanLook({ direction: 'x'.repeat(900) }).direction.length).toBeLessThanOrEqual(200);
    expect(cleanLook(null).ground).toBe('cutout');
  });

  it("reaches every owner's prompt, over the owner's own style", () => {
    const look = { style: 'badge', ground: 'full', direction: 'Thick black outlines.' };
    const { prompt } = buildTeamLogoPrompt({ style: 'crest', kind: 'icon' }, 'Lions', look);
    expect(prompt).toBe(buildTeamLogoPrompt({ style: 'badge', kind: 'icon' }, 'Lions', look).prompt);
    expect(prompt).toContain('follow it closely: Thick black outlines. ');
    expect(prompt).toContain('fills the whole square');
    expect(prompt).not.toContain('Centered on a transparent background');
  });

  it('chat messages end on the link', () => {
    const look = cleanLook({ due: '2027-01-20' });
    const url = 'https://example.com/team-logo';
    expect(inviteText("Archie's", look, url)).toMatch(/by January 20\..*team-logo$/);
    expect(reminderText(['Lions', 'Bears'], look, url)).toMatch(/Lions, Bears\. They're due January 20\..*team-logo$/);
  });
});

describe('where a logo stands', () => {
  it('walks from not sent to live, and a publish that never landed can be retried', () => {
    const now = Date.parse('2027-01-02T00:00:00Z');
    expect(logoStatus(undefined, 'x', now)).toBe('missing');
    expect(logoStatus(sub(), 'x', now)).toBe('review');
    expect(logoStatus(sub({ status: 'returned' }), 'x', now)).toBe('returned');
    expect(logoStatus(sub({ status: 'approved' }), 'x', now)).toBe('approved');
    expect(logoStatus(sub({ status: 'approved', publishedAt: '2027-01-01T23:50:00Z' }), 'x', now)).toBe('publishing');
    expect(logoStatus(sub({ status: 'approved', publishedAt: '2027-01-01T20:00:00Z' }), 'x', now)).toBe('approved');
    expect(logoStatus(sub({ status: 'approved' }), blob('i'), now)).toBe('live');
    // It went live, then the commissioner put up another one: this one must not come back by itself.
    const out = sub({ status: 'approved', publishedAt: '2027-01-01T20:00:00Z', replaced: 'x' });
    expect(logoStatus(out, 'x', now)).toBe('approved');
    expect(logoStatus(out, blob('newer'), now)).toBe('changed');
  });

  it('a new logo with no dark version clears the old one', () => {
    expect(logoPatch(sub(), { iconDark: 'old' })).toEqual({ icon: blob('i'), iconDark: '' });
    expect(logoPatch(sub(), {})).toEqual({ icon: blob('i') });
  });
});

describe('sending', () => {
  it('needs a session in this league, and only takes your own team', async () => {
    h.user = null;
    expect((await call(submit, {})).status).toBe(401);
    h.user = { ...OWNER, leagueId: '13522' };
    expect((await call(submit, { franchiseId: '0005' })).status).toBe(403);
    h.user = OWNER;
    expect((await call(submit, { franchiseId: '0006' })).status).toBe(403);
    expect((await call(submit, { franchiseId: '0005' }, 'theleague')).status).toBe(403);
  });

  it('checks the pixels again, then saves for review; a commissioner skips review', async () => {
    const files = { icon: await art(RING, 512), master: await art(RING, 1024) };
    const ok = await call(submit, { franchiseId: '0005', ...files });
    // White ring on red: reads on the dark card by its edge, on white by its body.
    expect(ok).toMatchObject({ status: 200, body: { status: 'submitted' } });
    expect(h.puts).toHaveLength(2);
    expect(h.drive.submissions['0005']).toMatchObject({ status: 'submitted', from: 'owner' });
    h.user = COMMISH;
    expect((await call(submit, { franchiseId: '0006', ...files })).body.status).toBe('approved');
  });

  it('refuses a logo that fails, and a file that is not a picture', async () => {
    const square = '<rect width="100" height="100" fill="#111"/>' + RING;
    const bad = await call(submit, { franchiseId: '0005', icon: await art(square, 512), master: await art(square, 1024) });
    expect(bad.status).toBe(422);
    expect(bad.body.checks.some((c: { status: string }) => c.status === 'fail')).toBe(true);
    expect((await call(submit, { franchiseId: '0005', icon: 'aGk=', master: 'aGk=' })).status).toBe(400);
    expect(h.puts).toHaveLength(0);
  });

  it('reads a picture’s size from its header, so a huge one is refused before it is decoded', async () => {
    const base = sharp({ create: { width: 300, height: 200, channels: 4, background: '#c8102e80' } });
    for (const f of [base.clone().png(), base.clone().jpeg(), base.clone().webp(), base.clone().webp({ lossless: true }), base.clone().removeAlpha().webp()]) {
      expect(declaredSize(await f.toBuffer())).toEqual({ width: 300, height: 200 });
    }
    expect(declaredSize(new Uint8Array([0x89, 0x50]))).toBeNull();
    const huge = await sharp({ create: { width: 20, height: 20, channels: 4, background: '#fff' } }).png().toBuffer();
    huge.writeUInt32BE(20000, 16);
    expect((await call(submit, { franchiseId: '0005', icon: huge.toString('base64'), master: huge.toString('base64') })).status).toBe(400);
  });
});

describe('the commissioner', () => {
  it('is the only one who can approve or publish', async () => {
    expect((await call(admin, { action: 'publish' })).status).toBe(403);
    h.user = { ...COMMISH, leagueId: '13522' };
    expect((await call(admin, { action: 'publish' })).status).toBe(403);
  });

  it('approves only the picture on screen, and sends one back with a note', async () => {
    h.user = COMMISH;
    h.drive.submissions = { '0005': sub() };
    expect((await call(admin, { action: 'approve', franchiseId: '0005', icon: blob('older') })).status).toBe(409);
    await call(admin, { action: 'return', franchiseId: '0005', icon: blob('i'), note: 'Bigger tusks' });
    expect(h.drive.submissions['0005']).toMatchObject({ status: 'returned', note: 'Bigger tusks' });
    await call(admin, { action: 'approve', franchiseId: '0005', icon: blob('i') });
    expect(h.drive.submissions['0005']).toMatchObject({ status: 'approved' });
    expect(h.drive.submissions['0005']).not.toHaveProperty('note');
  });

  it('publishes every approved logo, and only those, as one batch', async () => {
    h.user = COMMISH;
    h.drive.submissions = { '0005': sub({ status: 'approved' }), '0006': sub({ status: 'approved', icon: blob('j'), iconDark: blob('k') }), '0007': sub() };
    expect((await call(admin, { action: 'publish' })).body).toMatchObject({ ok: true, count: 2 });
    expect(h.published).toHaveLength(1);
    expect((h.published[0] as unknown[])[1]).toEqual({ '0005': { icon: blob('i') }, '0006': { icon: blob('j'), iconDark: blob('k') } });
    expect(h.drive.submissions['0005']).toHaveProperty('publishedAt');
    expect(h.drive.submissions['0007']).not.toHaveProperty('publishedAt');
  });

  it('a logo sent while a publish is starting is kept for review', async () => {
    h.user = COMMISH;
    h.drive.submissions = { '0005': sub({ status: 'approved' }) };
    h.duringPublish = () => void (h.drive.submissions['0005'] = sub({ icon: blob('newer') }));
    expect((await call(admin, { action: 'publish' })).status).toBe(200);
    expect(h.drive.submissions['0005']).toEqual(sub({ icon: blob('newer') }));
  });
});

describe('on MFL', () => {
  // "Live" is a submission whose icon is the one the site config already has.
  const live = (id: string, over = {}) => sub({ status: 'approved', icon: `/assets/archies/icons/${id}.webp`, iconDark: blob(`dark${id}`), ...over });
  const team = (name: string) => ({ name, icon: `https://mfl/${name}.png`, logo: `https://mfl/${name}-big.png` });
  beforeEach(() => {
    // The waits between looks at MFL pass at once.
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void) => (queueMicrotask(fn), 0)) as unknown as typeof setTimeout);
    h.user = COMMISH;
    h.cookie = 'mfl_user_id=abc';
    h.mfl = { '0005': team('Lions'), '0006': team('Chickens'), '0007': team('Bears') };
    h.drive.submissions = { '0005': live('0005'), '0006': live('0006'), '0007': sub({ status: 'approved' }) };
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends one team first, then the rest, live logos only, and can put it all back', async () => {
    const before = structuredClone(h.mfl);
    expect((await call(admin, { action: 'mfl' })).body).toMatchObject({ ok: true, count: 2 });
    expect(h.writes.map((x) => x.match(/<franchise /g)!.length)).toEqual([1, 1]);
    // MFL has one picture for light and dark, so it gets the outlined one.
    expect(h.mfl['0005']).toEqual({ name: 'Lions', icon: blob('dark0005'), logo: blob('dark0005') });
    expect(h.mfl['0007']).toEqual(before['0007']);
    expect((await call(admin, { action: 'mfl' })).status).toBe(400);
    expect((await call(admin, { action: 'mfl-undo' })).body).toMatchObject({ count: 2 });
    expect(h.mfl).toEqual(before);
    expect(h.drive.onMfl).toEqual({});
  });

  it('stops after two single teams when MFL says OK and saves nothing', async () => {
    h.ignore = true;
    const out = await call(admin, { action: 'mfl' });
    expect(out.status).toBe(502);
    expect(out.body.error).toMatch(/MFL didn’t save 2 teams/);
    expect(h.writes.map((x) => x.match(/<franchise /g)!.length)).toEqual([1, 1]);
  });

  it("one team MFL won't update doesn't block the others", async () => {
    h.stuck = ['0005'];
    h.drive.submissions['0007'] = live('0007');
    const out = await call(admin, { action: 'mfl' });
    expect(out.body.error).toMatch(/2 saved on MFL\. MFL didn’t save one team/);
    expect(h.mfl['0005']).toEqual(team('Lions'));
    expect(h.mfl['0007'].icon).toBe(blob('dark0007'));
  });

  it("a second logo that never lands doesn't lose MFL's own picture", async () => {
    await call(admin, { action: 'mfl' });
    h.drive.submissions['0005'] = live('0005', { iconDark: blob('newer') });
    h.ignore = true;
    await call(admin, { action: 'mfl' });
    await call(admin, { action: 'mfl' });
    h.ignore = false;
    expect((await call(admin, { action: 'mfl-undo' })).body.count).toBe(2);
    expect(h.mfl['0005']).toEqual(team('Lions'));
  });

  it('undo leaves a picture someone has since changed on MFL', async () => {
    await call(admin, { action: 'mfl' });
    h.mfl['0005'].icon = 'https://mfl/newer.png';
    expect((await call(admin, { action: 'mfl-undo' })).body.count).toBe(1);
    expect(h.mfl['0005'].icon).toBe('https://mfl/newer.png');
  });

  it("a second logo from us still goes back to MFL's own picture", async () => {
    await call(admin, { action: 'mfl' });
    h.drive.submissions['0005'] = live('0005', { iconDark: blob('newer') });
    expect((await call(admin, { action: 'mfl' })).body.count).toBe(1);
    await call(admin, { action: 'mfl-undo' });
    expect(h.mfl['0005']).toEqual(team('Lions'));
  });

  it('needs the commissioner and their own MFL sign-in', async () => {
    h.cookie = '';
    expect((await call(admin, { action: 'mfl' })).status).toBe(401);
    h.user = OWNER;
    expect((await call(admin, { action: 'mfl' })).status).toBe(403);
    expect(h.writes).toHaveLength(0);
  });
});

describe('a published logo', () => {
  it("leaves the dark-mode outline list, which was measured from the old file", () => {
    const root = mkdtempSync(path.join(tmpdir(), 'logo-'));
    const write = (f: string, v: unknown) => {
      mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      writeFileSync(path.join(root, f), JSON.stringify(v));
    };
    const manifest = 'src/data/crest-dark-stroke-manifest.json';
    write(league.configPath, { teams: [{ franchiseId: '0005', name: 'Lions', icon: 'a' }, { franchiseId: '0006', name: 'Bears', icon: 'b' }] });
    const entry = (l: string, franchiseId: string) => ({ league: l, franchiseId });
    write(manifest, { needsStroke: [entry(league.navSlug, '0005'), entry(league.navSlug, '0006'), entry('theleague', '0005')] });
    runBrandingBatch({ leagueSlug: 'archies', batchJson: JSON.stringify({ '0005': { icon: blob('i') } }), root, log: { log() {} } });
    expect(JSON.parse(readFileSync(path.join(root, manifest), 'utf8')).needsStroke).toEqual([entry(league.navSlug, '0006'), entry('theleague', '0005')]);
  });
});

describe('holiday logos', () => {
  const sandbox = getLeagueBySlug('sandbox')!;
  const xmas = findHoliday(sandbox, 'christmas')!;

  it('are only for a holiday the league wears', async () => {
    expect(findHoliday(sandbox, 'easter')).toBeUndefined();
    expect(findHoliday({}, 'christmas')).toBeUndefined();
    expect((await call(submit, { franchiseId: '0005' }, 'archies', 'christmas')).status).toBe(400);
    h.user = { ...COMMISH, leagueId: sandbox.id };
    expect((await call(admin, { action: 'mfl' }, 'sandbox', 'christmas')).status).toBe(400);
  });

  it('are sent and published apart from the regular logo', async () => {
    h.user = { ...COMMISH, leagueId: sandbox.id };
    const files = { icon: await art(RING, 512), master: await art(RING, 1024) };
    expect((await call(submit, { franchiseId: '0001', ...files }, 'sandbox', 'christmas')).body.status).toBe('approved');
    expect((await call(admin, { action: 'publish' }, 'sandbox', 'christmas')).body.count).toBe(1);
    expect(new Set(h.lists)).toEqual(new Set(['christmas']));
    const [, edits] = h.published[0] as [string, Record<string, object>];
    expect(Object.keys(edits['0001'])).toEqual(['iconChristmas']);
  });

  it('can come down again, and a newer one waiting for review stays', async () => {
    h.user = { ...COMMISH, leagueId: sandbox.id };
    expect((await call(admin, { action: 'takedown', franchiseId: '0001' }, 'sandbox', 'christmas')).status).toBe(400);
    const team = getLeagueTeamConfigs('sandbox').find((t) => t.franchiseId === '0001') as Record<string, unknown>;
    team.iconChristmas = blob('x');
    try {
      h.drive.submissions = { '0001': sub({ icon: blob('newer') }) };
      expect((await call(admin, { action: 'takedown', franchiseId: '0001' }, 'sandbox', 'christmas')).status).toBe(200);
      expect(h.drive.submissions).toHaveProperty('0001');
      h.drive.submissions = { '0001': sub({ icon: blob('x'), status: 'approved' }) };
      await call(admin, { action: 'takedown', franchiseId: '0001' }, 'sandbox', 'christmas');
      expect(h.drive.submissions).not.toHaveProperty('0001');
      expect((h.published[1] as unknown[])[1]).toEqual({ '0001': { iconChristmas: null, iconChristmasDark: null } });
    } finally {
      delete team.iconChristmas;
    }
  });

  it('show only while the holiday skin is on, over the regular icon', () => {
    const css = buildSeasonalMarkCss('sandbox', ['christmas'], [
      { franchiseId: '0001', icon: '/a.png', iconChristmas: blob('x'), iconChristmasDark: blob('d') },
      { franchiseId: '0002', icon: '/b.png' },
    ] as Parameters<typeof buildSeasonalMarkCss>[2]);
    expect(css).toContain('html[data-league="sandbox"][data-season="christmas"] img[src="/a.png"]');
    expect(css).toContain('html.dark[data-league="sandbox"][data-season="christmas"] img[src="/a.png"]');
    expect(css).toContain(`url("${blob('x')}")`);
    expect(css).not.toContain('/b.png');
  });

  it('the prompt dresses the regular logo, and the dates are the next window', () => {
    const { prompt } = buildTeamLogoPrompt({ kind: 'icon' }, 'Lions', holidayLook(cleanLook({ direction: 'Thick outlines.' }), xmas));
    expect(prompt).toContain('Thick outlines. This is the Christmas version');
    expect(holidayDates(xmas, new Date('2026-12-31T20:00:00Z'))).toBe('December 21 to December 27');
  });
});

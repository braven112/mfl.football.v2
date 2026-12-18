/**
 * The commissioner's team-info file — every team's extra details in ONE file.
 *
 * MFL gives us a team's name, abbreviation, division, two colours, a logo and
 * its owner. Everything else the site uses (short names for phone cards,
 * nicknames, hometowns for the maps, past names, the year an owner took over,
 * extra colours, dark-mode logos) has to come from the commissioner. Filling
 * that in one team at a time in a form is a chore for a 99-team league, so the
 * commissioner downloads this file instead, prefilled with what we already
 * know, hands it to their own AI assistant (the file carries its own
 * instructions), and uploads it back.
 *
 * What happens to each field on upload:
 *   - PUBLISHED (through the branding editor's own validator and workflow):
 *     nameMedium, nameShort, abbrev, nicknames → aliases, the four colours.
 *   - SAVED (Redis, the same store the owner map reads): hometown.
 *   - SENT TO US as notes, never applied automatically: ownerSince (it feeds
 *     the owner-tenure chain, which is recomputed whole — CLAUDE.md), past
 *     names and old logos (era art has its own recompute chain), a dark-mode
 *     logo link (it has to be checked and re-hosted), and free-text notes.
 *
 * The team's full NAME is not editable here: MFL owns it, and the daily
 * branding sync would put MFL's back.
 *
 * Pure: no fs, no network, no Redis. The hometown resolver is passed in so this
 * module stays importable from node scripts.
 */

import { BRANDING_LIMITS, validateBrandingEdit } from './branding-edit.mjs';

export const TEAM_INFO_FORMAT = 'mfl-football-team-info/1';

/** Fields the upload publishes straight to the site (via the branding editor). */
export const PUBLISHED_FIELDS = Object.freeze([
  'nameMedium',
  'nameShort',
  'abbrev',
  'nicknames',
  'colorPrimary',
  'colorSecondary',
  'colorTertiary',
  'colorQuaternary',
]);

/** Fields that come to the MFL.football team as notes. */
export const NOTE_FIELDS = Object.freeze(['ownerSince', 'pastNames', 'darkLogoUrl', 'notes']);

export const NOTE_LIMITS = Object.freeze({ pastNames: 12, text: 500, url: 500 });

const LABELS = Object.freeze({
  nameMedium: 'Medium name',
  nameShort: 'Short name',
  abbrev: 'Abbreviation',
  nicknames: 'Nicknames',
  colorPrimary: 'Main color',
  colorSecondary: 'Second color',
  colorTertiary: 'Third color',
  colorQuaternary: 'Fourth color',
  hometown: 'Hometown',
  ownerSince: 'Owner since',
  pastNames: 'Past names',
  darkLogoUrl: 'Dark-mode logo',
  notes: 'Notes',
});

export const fieldLabel = (field) => LABELS[field] ?? field;

/**
 * What each field means, written for the commissioner's AI assistant as much
 * as for the commissioner. Shipped inside the file so the file is the whole
 * brief: nothing else needs to be pasted alongside it.
 */
export function fieldGuide() {
  return {
    franchiseId: 'MFL team id. Do not change.',
    name: 'Full team name from MFL. Shown for reference; change it on MFL, not here.',
    nameMedium: `Name for medium spaces like tables. ${BRANDING_LIMITS.nameMedium} characters or fewer.`,
    nameShort: `Name for the tightest spaces like phone score cards. ${BRANDING_LIMITS.nameShort} characters or fewer. Usually the mascot or the word people actually say ("Rhinos", "Big Red").`,
    abbrev: `Scoreboard abbreviation, ${BRANDING_LIMITS.abbrevMin}-${BRANDING_LIMITS.abbrevMax} capital letters or digits.`,
    nicknames: `Other names league members use for this team, so the AI writer and site search recognize them. Up to ${BRANDING_LIMITS.aliasCount}, each ${BRANDING_LIMITS.alias} characters or fewer. Leave [] if none.`,
    hometown: 'Where the team (or its owner) is based, as "City, ST" for the US (e.g. "Austin, TX") or "City, Country" elsewhere. Used on the league map. Leave "" if unknown.',
    ownerSince: 'The first season the CURRENT owner ran this team, as a 4-digit year. null if unknown.',
    colorPrimary: 'Main team color as a 6-digit hex like "#1d3a6e".',
    colorSecondary: 'Second team color, hex.',
    colorTertiary: 'Optional third color, hex, or "" for none.',
    colorQuaternary: 'Optional fourth color, hex, or "" for none.',
    pastNames: 'Earlier names this franchise played under, oldest first: { "name", "fromYear", "toYear", "logoUrl" } (logoUrl is a public image link, or ""). Leave [] if the team never changed names.',
    darkLogoUrl: 'Optional public link to a version of the logo made for dark backgrounds. Leave "" and we will make one.',
    notes: 'Anything else we should know about this team, in plain words. Optional.',
  };
}

/** The prompt the commissioner pastes into their AI assistant with the file. */
export function assistantPrompt(leagueName) {
  return [
    `I'm attaching the team file for ${leagueName} from MFL.football.`,
    'Please fill in every empty field for every team, following the "howToFill" and "fieldGuide" sections inside the file.',
    'Keep what is already filled in unless you know it is wrong. Never change "franchiseId", "name" or "format".',
    'If you are not sure about a team, ask me instead of guessing, and leave the field empty if I do not know either.',
    'When you are done, give me the complete file back as a downloadable .json file with the same structure.',
  ].join(' ');
}

const str = (v) => (typeof v === 'string' ? v : '');
const hex = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : '');

/**
 * Build the downloadable file, prefilled with what the league config (and the
 * saved hometowns) already know.
 *
 * @param {{
 *   leagueSlug: string,
 *   leagueName: string,
 *   teams: Array<Record<string, any>>,
 *   hometowns?: Record<string, { name: string, region: string }>,
 *   notes?: Record<string, Record<string, any>>,
 *   generatedAt?: string,
 * }} opts
 */
export function buildTeamInfoKit({ leagueSlug, leagueName, teams, hometowns = {}, notes = {}, generatedAt }) {
  const rows = [...teams]
    .sort((a, b) => String(a.franchiseId).localeCompare(String(b.franchiseId)))
    .map((t) => {
      const fid = String(t.franchiseId);
      const town = hometowns[fid];
      const sent = notes[fid] ?? {};
      return {
        franchiseId: fid,
        name: str(t.name),
        division: str(t.division),
        nameMedium: str(t.nameMedium) || str(t.name),
        nameShort: str(t.nameShort),
        abbrev: str(t.abbrev),
        nicknames: Array.isArray(t.aliases) ? t.aliases.map(String) : [],
        hometown: town ? `${town.name}, ${town.region}` : '',
        ownerSince: Number.isInteger(sent.ownerSince) ? sent.ownerSince : Number.isInteger(t.currentOwnerSince) ? t.currentOwnerSince : null,
        colorPrimary: hex(t.colorPrimary),
        colorSecondary: hex(t.colorSecondary),
        colorTertiary: hex(t.colorTertiary),
        colorQuaternary: hex(t.colorQuaternary),
        pastNames: Array.isArray(sent.pastNames) ? sent.pastNames : [],
        darkLogoUrl: str(sent.darkLogoUrl),
        notes: str(sent.notes),
      };
    });

  return {
    format: TEAM_INFO_FORMAT,
    league: { slug: leagueSlug, name: leagueName },
    generatedAt: generatedAt ?? new Date().toISOString(),
    howToFill: [
      'This file lists every team in the league with the details MFL.football uses beyond what MFL stores.',
      'Fill in the empty fields for each team. Keep everything already filled in unless it is wrong.',
      'Never change "franchiseId", "name" or "format". Team names are changed on MFL itself.',
      'Use "" for unknown text, [] for an empty list and null for an unknown year. Do not invent details.',
      'Short names and nicknames should be what league members actually say.',
      'Colors are 6-digit hex values like "#1d3a6e".',
      'Return the whole file as valid JSON with the same structure, then upload it on the Team Branding page.',
    ],
    fieldGuide: fieldGuide(),
    teams: rows,
  };
}

const cleanText = (v, max) =>
  String(v ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

function isPublicHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Read an uploaded file and work out, team by team, what would change.
 *
 * All or nothing, like the hometown import: any problem anywhere means nothing
 * is published, and every problem is listed so the commissioner (or their
 * assistant) can fix the file in one pass rather than guessing what landed.
 *
 * @param {unknown} file  the parsed JSON
 * @param {{
 *   leagueSlug: string,
 *   teams: Array<Record<string, any>>,
 *   hometowns?: Record<string, { name: string, region: string }>,
 *   notes?: Record<string, Record<string, any>>,
 *   resolvePlace: (text: string) => (null | [string, string, number, number, string]),
 *   currentYear?: number,
 * }} ctx
 */
export function readTeamInfoUpload(file, ctx) {
  const { leagueSlug, teams, hometowns = {}, notes = {}, resolvePlace } = ctx;
  const currentYear = ctx.currentYear ?? new Date().getFullYear();
  /** @type {Array<{ franchiseId: string, team: string, message: string }>} */
  const errors = [];
  /** @type {Array<any>} */
  const out = [];

  const fail = (message) => ({ ok: false, errors: [{ franchiseId: '', team: '', message }], teams: [] });
  if (!file || typeof file !== 'object' || Array.isArray(file)) return fail('That file is not a team file.');
  const f = /** @type {Record<string, any>} */ (file);
  if (f.format !== TEAM_INFO_FORMAT) return fail('That file is not an MFL.football team file. Download a fresh one and start from it.');
  if (f.league?.slug && f.league.slug !== leagueSlug) return fail(`That file is for a different league (${String(f.league.slug)}).`);
  if (!Array.isArray(f.teams)) return fail('The file has no "teams" list.');

  const byId = new Map(teams.map((t) => [String(t.franchiseId), t]));
  const seen = new Set();

  for (const row of f.teams) {
    const fid = String(row?.franchiseId ?? '');
    const current = byId.get(fid);
    const label = current ? String(current.name) : fid || '(no id)';
    const err = (message) => errors.push({ franchiseId: fid, team: label, message });
    if (!current) {
      err(`Team id "${fid}" is not in this league.`);
      continue;
    }
    if (seen.has(fid)) {
      err('This team is listed twice.');
      continue;
    }
    seen.add(fid);
    if (row.name !== undefined && cleanText(row.name, 200) !== cleanText(current.name, 200)) {
      err('The team name is changed on MFL, not in this file. Put the MFL name back.');
    }

    /** @type {Array<{ field: string, from: unknown, to: unknown }>} */
    const changes = [];

    // ── Published fields: only what changed goes to the branding validator.
    const edit = {};
    for (const key of ['nameMedium', 'nameShort', 'abbrev']) {
      if (row[key] === undefined) continue;
      const v = String(row[key] ?? '').trim();
      const was = str(current[key]);
      if ((key === 'abbrev' ? v.toUpperCase() : v) !== was) edit[key] = v;
    }
    if (row.nicknames !== undefined) {
      if (!Array.isArray(row.nicknames)) err('Nicknames must be a list, like ["Big Red"].');
      else {
        const was = Array.isArray(current.aliases) ? current.aliases.map(String) : [];
        // Never drop a name the team already answers to: Schefter's redaction
        // depends on every name a team has had (docs/claude/rules/schefter.md).
        const merged = [...new Set([...was, ...row.nicknames.map((n) => cleanText(n, 100)).filter(Boolean)])];
        if (!sameList(merged, was)) edit.aliases = merged;
      }
    }
    for (const key of ['colorPrimary', 'colorSecondary', 'colorTertiary', 'colorQuaternary']) {
      if (row[key] === undefined) continue;
      const v = String(row[key] ?? '').trim().toLowerCase();
      if (v !== hex(current[key])) edit[key] = v;
    }
    /** @type {Record<string, unknown> | null} */
    let patch = null;
    if (Object.keys(edit).length) {
      const checked = validateBrandingEdit(edit, { leagueSlug, current });
      if (!checked.ok) checked.errors.forEach((e) => err(e.replace('colour', 'color')));
      else {
        patch = checked.patch;
        for (const [k, v] of Object.entries(checked.patch)) {
          if (k === 'aliases') {
            const was = Array.isArray(current.aliases) ? current.aliases : [];
            changes.push({ field: 'nicknames', from: was.join(', '), to: /** @type {string[]} */ (v).join(', ') });
          } else changes.push({ field: k, from: current[k] ?? '', to: v ?? '' });
        }
      }
    }

    // ── Hometown.
    /** @type {null | { text: string, place: [string, string, number, number, string] }} */
    let hometown = null;
    if (row.hometown !== undefined) {
      const text = cleanText(row.hometown, 120);
      const was = hometowns[fid] ? `${hometowns[fid].name}, ${hometowns[fid].region}` : '';
      if (text && text !== was) {
        const place = resolvePlace(text);
        if (!place) err(`Hometown "${text}" isn't a place we know. Use "City, ST" (US) or "City, Country".`);
        else {
          const resolved = `${place[0]}, ${place[1]}`;
          if (resolved !== was) {
            hometown = { text: resolved, place };
            changes.push({ field: 'hometown', from: was, to: resolved });
          }
        }
      }
    }

    // ── Notes for the MFL.football team.
    const sent = notes[fid] ?? {};
    /** @type {Record<string, unknown>} */
    const note = {};
    if (row.ownerSince !== undefined && row.ownerSince !== null && row.ownerSince !== '') {
      const y = Number(row.ownerSince);
      if (!Number.isInteger(y) || y < 1960 || y > currentYear + 1) err(`Owner since must be a 4-digit year, not "${String(row.ownerSince)}".`);
      else if (y !== current.currentOwnerSince && y !== sent.ownerSince) note.ownerSince = y;
    }
    if (row.pastNames !== undefined) {
      if (!Array.isArray(row.pastNames)) err('Past names must be a list.');
      else if (row.pastNames.length > NOTE_LIMITS.pastNames) err(`At most ${NOTE_LIMITS.pastNames} past names.`);
      else {
        const list = [];
        for (const p of row.pastNames) {
          const name = cleanText(p?.name, 60);
          if (!name) continue;
          if (/[<>]/.test(name)) {
            err('Past names cannot contain < or >.');
            continue;
          }
          const fromYear = p?.fromYear == null || p.fromYear === '' ? null : Number(p.fromYear);
          const toYear = p?.toYear == null || p.toYear === '' ? null : Number(p.toYear);
          if ((fromYear !== null && !Number.isInteger(fromYear)) || (toYear !== null && !Number.isInteger(toYear))) {
            err(`Years for past name "${name}" must be 4-digit years.`);
            continue;
          }
          const logoUrl = cleanText(p?.logoUrl, NOTE_LIMITS.url);
          if (logoUrl && !isPublicHttpUrl(logoUrl)) {
            err(`The logo for past name "${name}" must be a web link.`);
            continue;
          }
          list.push({ name, fromYear, toYear, logoUrl });
        }
        if (list.length && !sameList(list, sent.pastNames ?? [])) note.pastNames = list;
      }
    }
    if (row.darkLogoUrl !== undefined) {
      const v = cleanText(row.darkLogoUrl, NOTE_LIMITS.url);
      if (v && !isPublicHttpUrl(v)) err('The dark-mode logo must be a web link.');
      else if (v && v !== sent.darkLogoUrl) note.darkLogoUrl = v;
    }
    if (row.notes !== undefined) {
      const v = cleanText(row.notes, NOTE_LIMITS.text);
      if (/[<>]/.test(v)) err('Notes cannot contain < or >.');
      else if (v && v !== sent.notes) note.notes = v;
    }
    for (const [k, v] of Object.entries(note)) {
      changes.push({ field: k, from: '', to: k === 'pastNames' ? /** @type {any[]} */ (v).map((p) => p.name).join(', ') : v });
    }

    if (changes.length) {
      out.push({
        franchiseId: fid,
        team: label,
        patch,
        hometown,
        note: Object.keys(note).length ? note : null,
        changes: changes.map((c) => ({ ...c, label: fieldLabel(c.field) })),
      });
    }
  }

  if (errors.length) return { ok: false, errors, teams: [] };
  return { ok: true, errors: [], teams: out };
}

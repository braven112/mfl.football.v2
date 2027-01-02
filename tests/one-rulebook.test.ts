/** docs/claude/rules/roger.md § One rulebook per league */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEAGUES } from '../src/config/leagues-data.mjs';
import { rulebookVersion } from '../src/utils/rulebook-text.mjs';
import { readRulebook } from '../scripts/lib/rulebook.mjs';

const ROOT = path.resolve(__dirname, '..');
const SLUGS = ['theleague', 'afl-fantasy'] as const;
const MAX_SHARED_RULES = 4;

const plain = (text: string) =>
  text
    .replace(/<[^>]+>/g, ' ')
    .replace(/\]\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ');

const rulesOf = (constitution: string) => [
  ...new Set(
    constitution
      .split('\n')
      .map((line) => plain(line).trim())
      .filter((line) => line.split(' ').length >= 8),
  ),
];

const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', 'src', 'scripts', 'public', 'docs/claude/*.md', 'docs/claude/rules', '.claude'],
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
)
  .split('\n')
  .filter((file) => /\.(astro|html|json|md|mjs|ts|tsx)$/.test(file) && existsSync(path.join(ROOT, file)));

const sharedRules = (text: string, rules: string[]) => {
  const haystack = plain(text);
  return rules.filter((rule) => haystack.includes(rule)).length;
};

describe('each league has one rulebook', () => {
  const rulebooks = SLUGS.map((slug) => ({ slug, rules: rulesOf(readRulebook(slug).constitution) }));

  it('no other file carries a copy of it', () => {
    const copies = files.flatMap((file) => {
      const text = readFileSync(path.join(ROOT, file), 'utf8');
      return rulebooks
        .filter(({ rules }) => sharedRules(text, rules) > MAX_SHARED_RULES)
        .map(({ slug }) => `${file} repeats ${LEAGUES[slug].dataPath}/constitution.md`);
    });
    expect(copies, 'link the section of the rules page instead of copying the rules').toEqual([]);
  });

  it('a copy would be caught', () => {
    for (const { slug, rules } of rulebooks) {
      expect(sharedRules(readRulebook(slug).constitution, rules)).toBeGreaterThan(50);
    }
  });

  it('Ask Roger has no pre-written answers', () => {
    expect(files.filter((file) => /rules-qa-seeds/.test(file))).toEqual([]);
  });

  it.each(SLUGS)('%s: Roger is given the whole rulebook, scoring and divisions', (slug) => {
    const { constitution, rogerText } = readRulebook(slug);
    expect(rogerText.startsWith(constitution)).toBe(true);
    expect(rogerText).toContain('Number of Passing TDs (#P): 6 per');
    expect(rogerText.split('## Teams in each division')[1].trim().split('\n')).toHaveLength(4);
  });

  it('every link to a rules section lands on one', () => {
    const broken = files.flatMap((file) =>
      [...readFileSync(path.join(ROOT, file), 'utf8').matchAll(
        /(theleague\.us|afl-fantasy\.com|\/theleague|\/afl-fantasy)\/rules(#[a-z0-9-]+)/g,
      )]
        .filter(([, site, anchor]) => {
          const book = readRulebook(site.includes('afl') ? 'afl-fantasy' : 'theleague');
          return !book.anchors.includes(anchor) && !book.constitution.includes(`id="${anchor.slice(1)}"`);
        })
        .map(([link]) => `${file}: ${link}`),
    );
    expect(broken).toEqual([]);
  });

  it('a rule change makes stored answers outdated', () => {
    const { rogerText } = readRulebook('theleague');
    expect(rulebookVersion(rogerText)).toBe(rulebookVersion(rogerText));
    expect(rulebookVersion(rogerText.replace('$45 million', '$46 million'))).not.toBe(rulebookVersion(rogerText));
  });
});

describe('the dues date the site uses is the one in the constitution', () => {
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  it.each([
    ['theleague', /purchase your team[^|]*\| \*\*(\w+ \d+)/],
    ['afl-fantasy', /League dues deadline \| \*\*(\w+ \d+)/],
  ] as const)('%s', (slug, row) => {
    const [month, day] = LEAGUES[slug].dues!.due.split('-').map(Number);
    expect(readRulebook(slug).constitution.match(row)?.[1]).toBe(`${MONTHS[month - 1]} ${day}`);
  });
});

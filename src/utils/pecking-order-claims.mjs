/**
 * Pecking Order — league-rank claims checked against the numbers.
 *
 * The writer is handed each team's stats and, now, each stat's rank, but it
 * has still called two teams "the league's best" in the same column: AFL 2026
 * Week 13 gave Smokane FC "the league's best all-play mark at 73.6%" one card
 * above The Mariachi Ninjas' 78.3%, "the best in the league" (Brandon,
 * 2026-12-08), and called Badd Boys' 91.7 PPG "dead last" with two teams
 * below it. A rank claim is a fact, so it is checked like one.
 *
 * `correctRankClaims(text, franchiseId, rows)` finds every claim of a league
 * rank in a blurb (best, worst, top, lowest, leads the league, league-best,
 * ranks 11th, dead last, second-best …), works out which stat the claim is
 * about from the sentence (a number that IS one of the team's stats beats a
 * keyword), and rewrites the claim to the team's TRUE rank in that stat. A
 * true claim comes back unchanged, so it is safe to run on every render as
 * well as at generation time. A claim it cannot rewrite (the longest streak)
 * is reported in `errors`, and the generator falls back to the templated
 * blurb for that team.
 *
 * Ranks run over every row (the whole league, even above a top-N cut), high
 * value first, ties sharing the better rank — the same rule as `rankBy` in
 * scripts/lib/pecking-order-ai.mjs.
 */

/** The stats a blurb can claim a rank in. `value` reads a rankings row. */
const STATS = [
  // A single week's score is not a stat the column ranks: it is masked first
  // and has no value, so a claim about it ("a league-high 199.29 points this
  // week") is left alone rather than checked against the three-week figure.
  {
    key: 'week',
    words: /\b(?:this|last|that)\s+week\b|\bin\s+week\s+\d+\b|\bweekly\b|\bsingle[- ]week\b/gi,
    value: () => undefined,
    shown: () => [],
  },
  // Combined playoff points (Archie's) belong to the playoff field only and are
  // already the card order: masked too, or "leads the league with 199.92
  // combined playoff points" is checked against three-week PPG and rewritten.
  {
    key: 'playoffPoints',
    words: /\b(?:combined\s+)?(?:playoff|postseason)\s+(?:points?|total|score|scoring)\b|\bcombined\s+(?:points?|total|score)\b/gi,
    value: () => undefined,
    shown: () => [],
  },
  // Most specific first: a match masks its span from the stats after it, so
  // "season scoring margin" is the margin, never season scoring.
  {
    key: 'avgMargin',
    words: /\b(?:scoring\s+)?margin\b|\bpoint\s+differential\b|\boutscor\w+/gi,
    value: (r) => r.metrics?.avgMargin,
    shown: (v) => [Math.abs(v)],
  },
  {
    key: 'allPlayPct',
    words: /\ball[- ]play\b/gi,
    value: (r) => r.metrics?.allPlayPct,
    shown: (v) => [v * 100],
  },
  {
    key: 'seasonPpg',
    words: /\bseason(?:-long)?\s+(?:PPG|scoring|points|average)\b|\b(?:PPG|scoring|points|average)\s+(?:this|on the|for the)\s+season\b|\bseason\s+(?:scoring\s+)?average\b/gi,
    value: (r) => r.metrics?.seasonPpg,
    shown: (v) => [v],
  },
  {
    key: 'rolling3Ppg',
    words: /\blast[- ](?:three|3|few)\b|\brecent\s+weeks\b|\b(?:PPG|scoring|points?|offense)\b/gi,
    value: (r) => r.metrics?.rolling3Ppg,
    shown: (v) => [v],
  },
];

const ORD_WORDS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ORD_WORD_RE = 'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth';
const ORD_RE = String.raw`(?:${ORD_WORD_RE}|\d{1,3}(?:st|nd|rd|th))`;

function numericOrdinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] ?? 'th'}`;
}
/** "second", "third" … "tenth", then "11th". */
const ordinalWord = (n) => ORD_WORDS[n] || numericOrdinal(n);
function parseOrdinal(s) {
  if (!s) return null;
  const lower = s.toLowerCase();
  const i = ORD_WORDS.indexOf(lower);
  if (i > 0) return i;
  const m = lower.match(/^(\d+)/);
  return m ? Number(m[1]) : null;
}
/** "" for 1 ("best"), "second-" for 2 ("second-best"), "11th-" for 11. */
const rankPrefix = (n) => (n <= 1 ? '' : `${ordinalWord(n)}-`);

const HIGH = new Set(['best', 'top', 'highest', 'leading', 'high', 'most']);
const LOW = new Set(['worst', 'lowest', 'low', 'fewest']);

/**
 * Rank of one team in one stat over every row: 1 = highest value. Returns
 * `{ rank, fromBottom, size }`, or null when the team (or the stat) has no
 * value. Ties share the better rank in both directions.
 */
export function statRank(rows, franchiseId, statKey) {
  const stat = STATS.find((s) => s.key === statKey);
  if (!stat) return null;
  const vals = (rows || []).map((r) => ({ fid: r.franchiseId, v: stat.value(r) })).filter((x) => Number.isFinite(x.v));
  const own = vals.find((x) => x.fid === franchiseId);
  if (!own) return null;
  return {
    rank: 1 + vals.filter((x) => x.v > own.v).length,
    fromBottom: 1 + vals.filter((x) => x.v < own.v).length,
    size: vals.length,
  };
}

/**
 * Where in a sentence each stat is mentioned: by keyword, and by a number that
 * is the team's own value for that stat (to one decimal) — "139.4 PPG" is the
 * last-three figure even with no window named.
 */
function statMentions(sentence, own) {
  const out = [];
  let masked = sentence;
  for (const stat of STATS) {
    for (const m of masked.matchAll(stat.words)) {
      out.push({ key: stat.key, at: m.index, end: m.index + m[0].length });
      masked = masked.slice(0, m.index) + ' '.repeat(m[0].length) + masked.slice(m.index + m[0].length);
    }
  }
  for (const m of sentence.matchAll(/\d+\.\d+/g)) {
    for (const stat of STATS) {
      const v = stat.value(own);
      if (!Number.isFinite(v)) continue;
      if (stat.shown(v).some((s) => Math.abs(Number(s.toFixed(1)) - Number(m[0])) < 0.051)) {
        out.push({ key: stat.key, at: m.index, end: m.index + m[0].length });
      }
    }
  }
  return out;
}

/**
 * The stat a claim at [at, end) is about: the nearest mention on the side the
 * claim's shape points to ("the league's best ___" looks ahead, "___, the best
 * in the league" looks back), else the nearest on the other side.
 */
function statFor(sentence, mentions, at, end, look) {
  // "ranks 1st of 24 in scoring", "leads the league in all-play": the stat is
  // named right after, whatever the shape usually points at.
  if (/^\s*(?:of\s+\d+\s+)?in\b/i.test(sentence.slice(end))) look = 'after';
  const after = mentions.filter((m) => m.at >= end).sort((a, b) => a.at - b.at);
  const before = mentions.filter((m) => m.end <= at).sort((a, b) => b.end - a.end);
  const order = look === 'before' ? [before, after] : [after, before];
  const pick = order[0][0] || order[1][0];
  // A single week named anywhere in the claim's own clause makes it a claim
  // about that week: "a league-high 199.29 points this week".
  const between = (m) => (m.at >= end ? sentence.slice(end, m.at) : m.end <= at ? sentence.slice(m.end, at) : '');
  if (mentions.some((m) => m.key === 'week' && !/[,;—–]/.test(between(m)))) return 'week';
  return pick?.key ?? null;
}

// ─── Claim shapes ───────────────────────────────────────────────────
// Each finds a claim, says which rank it asserts (`claim(m, size)` → { dir,
// rank }), and rewrites it to a given true rank (`write(m, dir, n)`).
// `dir` is 'high' (counted from the top) or 'low' (counted from the bottom).

const adjDir = (adj) => (LOW.has(adj.toLowerCase()) ? 'low' : 'high');
// The word for a rank counted in `dir`: keep the writer's own word where it
// fits the direction ("highest" stays "highest"), else the plain one.
const wordFor = (orig, dir) => {
  const o = orig.toLowerCase();
  if (dir === adjDir(o)) return o === 'top' || o === 'leading' || o === 'high' || o === 'most' ? 'best' : o === 'low' || o === 'fewest' ? 'worst' : o;
  return dir === 'high' ? (o === 'lowest' ? 'highest' : 'best') : (o === 'highest' ? 'lowest' : 'worst');
};

const SHAPES = [
  // "the league's best all-play mark", "the league's second-best scoring", "the league's top offense"
  {
    re: new RegExp(String.raw`\b(?<lead>the league's|the league’s|league's)\s+(?:(?<ord>${ORD_RE})[- ])?(?<adj>best|top|highest|worst|lowest)\b`, 'gi'),
    look: 'after',
    claim: (g) => ({ dir: adjDir(g.adj), rank: parseOrdinal(g.ord) || 1 }),
    write: (g, dir, n) => `${g.lead} ${rankPrefix(n)}${wordFor(g.adj, dir)}`,
  },
  // "the best in the league", "second-best in the league", "highest in the league"
  {
    re: new RegExp(String.raw`\b(?<the>the\s+)?(?:(?<ord>${ORD_RE})[- ])?(?<adj>best|top|highest|worst|lowest)\s+in\s+the\s+league\b`, 'gi'),
    look: 'before',
    claim: (g) => ({ dir: adjDir(g.adj), rank: parseOrdinal(g.ord) || 1 }),
    write: (g, dir, n) => `${n <= 1 ? g.the || '' : ''}${rankPrefix(n)}${wordFor(g.adj, dir)} in the league`,
  },
  // "a league-best 78.3%", "their league-leading 139.4 PPG", "a league-low 80.4"
  {
    re: /\b(?<art>an?|the|their|its)\s+league-(?<adj>best|leading|high|worst|low)\b/gi,
    look: 'after',
    claim: (g) => ({ dir: adjDir(g.adj), rank: 1 }),
    write: (g, dir, n) => {
      if (n <= 1 && dir === adjDir(g.adj)) return `${g.art} league-${g.adj}`;
      // "a league-low" → "the league's third-lowest"; "their league-best" →
      // "their second-best-in-the-league".
      const adj = { low: 'lowest', high: 'highest' }[g.adj.toLowerCase()] ?? g.adj;
      const word = wordFor(adj, dir);
      return /^(their|its)$/i.test(g.art) ? `${g.art} ${rankPrefix(n)}${word}-in-the-league` : `the league's ${rankPrefix(n)}${word}`;
    },
  },
  // "lead the league with", "leads the league in", "top the league"
  {
    re: /\b(?<verb>lead|leads|leading|led|top|tops|topping|pace|paces|pacing)\s+the\s+league\b/gi,
    look: 'after',
    claim: () => ({ dir: 'high', rank: 1 }),
    write: (g, dir, n) => {
      if (dir === 'high' && n <= 1) return `${g.verb} the league`;
      const v = g.verb.toLowerCase();
      const rank = /s$/.test(v) ? 'ranks' : /ing$/.test(v) ? 'ranking' : v === 'led' ? 'ranked' : 'rank';
      return `${rank} ${dir === 'high' ? numericOrdinal(n) : `${ordinalWord(n)}-to-last`} in the league`;
    },
  },
  // "ranks 11th", "ranks dead last", "ranked third in the league", "sits 20th in the league"
  {
    re: new RegExp(String.raw`\b(?<verb>ranks?|ranked|ranking|sits?|sitting|is|are)\s+(?<pos>dead\s+last|last|${ORD_RE})(?<tail>\s+in\s+the\s+league)?\b(?![- ](?:best|worst|highest|lowest|top))`, 'gi'),
    look: 'before',
    claim: (g) => (/last/i.test(g.pos) ? { dir: 'low', rank: 1 } : { dir: 'high', rank: parseOrdinal(g.pos) }),
    test: (g) => /^rank/i.test(g.verb) || Boolean(g.tail),
    // A place is always given counted from the top, unless it truly is last.
    write: (g, _dir, _n, truth) => `${g.verb} ${truth.fromBottom === 1 && /last/i.test(g.pos) ? g.pos : numericOrdinal(truth.rank)}${g.tail || ''}`,
  },
];

/** Sentences, with "No. 4" and "139.4" kept whole. */
const SENTENCE_RE = /(?:\bNo\.\s*(?=\d)|[^.!?]|[.!?](?=\d)|[.!?](?!\s|$))+[.!?]*\s*/g;

const STREAK_CLAIM = /\b(?:the\s+)?(?:league's\s+)?longest\s+(?:active\s+)?(?:(winning|losing)\s+)?(?:streak|run)\b/i;

/**
 * Check and correct every league-rank claim in a team's blurb.
 *
 * @param {string} text — the blurb.
 * @param {string} franchiseId — the team the blurb is about.
 * @param {Array<{ franchiseId: string, metrics?: object, streak?: { type: 'W'|'L', length: number } | null }>} rows
 *   — every ranked row of the issue (the whole league).
 * @returns {{ text: string, corrected: string[], errors: string[] }}
 */
export function checkRankClaims(text, franchiseId, rows) {
  const result = { text, corrected: [], errors: [] };
  if (typeof text !== 'string' || !text || !Array.isArray(rows) || rows.length < 2) return result;
  const own = rows.find((r) => r.franchiseId === franchiseId);
  if (!own) return result;

  result.text = text.replace(SENTENCE_RE, (sentence) => {
    let out = sentence;
    for (const shape of SHAPES) {
      out = out.replace(shape.re, (...args) => {
        const whole = args[0];
        const g = args[args.length - 1];
        const at = args[args.length - 3];
        if (shape.test && !shape.test(g)) return whole;
        // `out` as it stands before this shape's rewrites; an earlier shape's
        // rewrite only renames a rank, never a stat.
        const key = statFor(out, statMentions(out, own), at, at + whole.length, shape.look);
        if (!key) return whole;
        const truth = statRank(rows, franchiseId, key);
        if (!truth) return whole;
        const said = shape.claim(g, truth.size);
        const trueRank = said.dir === 'high' ? truth.rank : truth.fromBottom;
        if (trueRank === said.rank) return whole;
        // Say the true rank from whichever end it is nearer, so a false "best"
        // on a bottom-half team doesn't become "the league's 20th-best".
        const dir = truth.rank <= truth.fromBottom ? 'high' : 'low';
        const n = dir === 'high' ? truth.rank : truth.fromBottom;
        const fixed = shape.write(g, dir, n, truth);
        result.corrected.push(`${key}: "${whole}" → "${fixed}"`);
        return fixed;
      });
    }
    return out;
  });

  // Streak claims: verifiable only where the rows carry streaks (generation
  // time), and not rewritable, so a false one is an error.
  const s = result.text.match(STREAK_CLAIM);
  if (s && rows.some((r) => r.streak)) {
    const kind = s[1] ? (s[1].toLowerCase() === 'winning' ? 'W' : 'L') : own.streak?.type;
    const mine = own.streak?.type === kind ? own.streak.length : 0;
    const longest = Math.max(0, ...rows.filter((r) => r.streak?.type === kind).map((r) => r.streak.length));
    if (!mine || mine < longest) result.errors.push(`false streak claim: "${s[0]}" (theirs ${mine}, longest ${longest})`);
  }
  return result;
}

/** The corrected text only — for render time, where there is nothing to fall back to. */
export function correctRankClaims(text, franchiseId, rows) {
  return checkRankClaims(text, franchiseId, rows).text;
}

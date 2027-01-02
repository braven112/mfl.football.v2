/**
 * League registry — the single source of truth for every per-league constant.
 *
 * Plain .mjs so both the Astro app (via src/config/leagues.ts, which adds
 * types) and node cron scripts (import '../src/config/leagues-data.mjs') can use
 * it. Never hardcode a league id, slug, data path, or domain anywhere else —
 * look it up here. Adding a league = adding one entry to LEAGUES (plus DNS /
 * Vercel domain attachment for its apex domains).
 */

import { isDemoEnv } from '../utils/demo-isolation-core.mjs';

export const LEAGUES = {
  theleague: {
    /**
     * News persona (src/utils/persona.mjs): this league's reporter is Claude
     * Schefter. A league that declares nothing gets the house AI beat reporter.
     */
    persona: /** @type {const} */ ('schefter'),
    /** The last Pecking Order (champion at #1) settles Week 17 but publishes on the Tuesday Week 18 begins. */
    week18Articles: ['pecking-order'],
    /** MFL numeric league id */
    id: '13522',
    /** Canonical slug: path segment under src/pages/ and in URLs */
    slug: 'theleague',
    /**
     * Short slug used by nav config / styles. Every entry's navSlug carries a
     * JSDoc `const` cast so TypeScript reads the literal: `LeagueSlug`
     * (src/types/nav.ts) is DERIVED from these, so a new league needs no type edit.
     */
    navSlug: /** @type {const} */ ('theleague'),
    /** Full custom site: AI features run on Sonnet (src/utils/ai-plan.mjs). */
    plan: 'custom',
    /**
     * Color theme — a file in src/themes/. Any league may name any theme;
     * a theme is complete on its own and never inherits from another.
     * Compiled by scripts/generate-league-themes.mjs.
     */
    theme: 'theleague',
    /**
     * Seasonal themes this league wears while their window is open — ids in
     * src/config/seasonal-themes.mjs. Absent = none.
     */
    seasonalThemes: ['halloween', 'christmas'],
    /**
     * Icon set — a folder under public/assets/icons/sets/, or 'classic' (the
     * original public/assets/icons/sprite.svg). Absent = 'classic'. Every set
     * carries the same glyph ids, so switching is this one line
     * (docs/plans/icon-sets.md; tests/icon-set-parity.test.ts).
     */
    iconSet: 'line',
    /**
     * Starting preset for the feature checkboxes (league-archetypes.mjs).
     * Code reads `features`, never this.
     */
    archetype: 'dynasty-cap',
    /**
     * Franchises that see admin-only nav links, receive ops alerts
     * (scripts/lib/ops-alert.mjs), and are treated as commissioners when MFL's
     * login did not say so (isCommissionerOrAdmin's fallback). League-scoped:
     * the same 4-digit id is a different team in each league.
     */
    adminFranchiseIds: ['0001', '0000'],
    /**
     * Schedule planner policy (src/utils/schedule-plan.mjs). The League ran
     * `simple` while the two modes were compared; constructive was adopted on
     * the numbers — bye spread 17 to 4 and home/away 7-11 to 9-9, neither of
     * which re-timing can reach, since moving rounds between weeks never
     * changes which side is home. `keepDivisionFinish` no longer applies in
     * this mode: the constructive week plan ends on division games by
     * construction. `mode: 'simple'` is still reachable per call for a
     * minimal in-season repair. A league without this field has no planner.
     */
    /**
     * Schefter scanners (scripts/lib/schefter-leagues.mjs): the events file,
     * the NAMES of the GroupMe env vars, and which lanes run. A league without
     * this block has no scanner. The unprefixed env names are TheLeague's by
     * history: they predate the AFL.
     */
    schefter: {
      eventsPath: 'src/data/theleague/resolved-events.json',
      env: {
        schefterBot: 'GROUPME_SCHEFTER_BOT_ID',
        rogerBot: 'GROUPME_ROGER_BOT_ID',
        groupId: 'GROUPME_GROUP_ID',
        rogerSender: 'GROUPME_ROGER_BOT_SENDER_ID',
      },
      lanes: {
        tradeBait: true,
        eventReminders: true,
        // Uses the rumor mill + big-drop flow for GroupMe; no direct posting in scanLeague.
        directGroupMe: false,
        groupmeListen: true,
        // Roger's clapback lane. AFL-first by request: the AFL drafts on the
        // Labor Day weekend, so its autodraft damage is days old and its owners
        // are the ones currently taking shots at Roger's countdowns. Flip this
        // on here once the AFL has run a season's worth of replies.
        rogerReplies: false,
        // Buck answers league-history questions and claims spotted in the chat
        // (scripts/buck-chat-listen.ts). 'approve' = every answer is a draft
        // Brandon approves on /live/buck-chat (the tuning trial he asked for,
        // 2026-12-12); 'auto' = posts on its own; false = off.
        buckChat: 'approve',
      },
    },
    schedulePolicy: {
      mode: 'constructive',
      startWindow: [1, 2, 3, 4],
      endWindow: [12, 13, 14],
      doubleheaderCount: 4,
      keepDivisionFinish: true,
      crossConference: null,
      // Marquee weeks (commissioner, Nov 2026). TheLeague has no crossover
      // round, and every non-division pair meets exactly once, so the title
      // rematch is a PLACEMENT: last season's finalists play their one game in
      // Week 1 (always, unless they share a division).
      marquee: {
        since: 2027,
        titleRematchSince: 2027,
        realLifeRivalries: [
          ['0012', '0010'], // Vitside Mafia / Computer Jocks
          ['0012', '0001'], // Vitside Mafia / Pacific Pigskins
          ['0012', '0004'], // Vitside Mafia / Dead Cap Walking
          ['0012', '0011'], // Vitside Mafia / Midwestside Connection
          ['0002', '0001'], // Da Dangsters / Pacific Pigskins
          ['0009', '0016'], // Wascawy Wabbits / Running Down The Dream
          ['0015', '0007'], // Dark Magicians of Chaos / Fire Ready Aim
          ['0009', '0008'], // Wascawy Wabbits / Bring the Pain
          ['0011', '0004'], // Midwestside Connection / Dead Cap Walking
          ['0014', '0005'], // Cowboy Up / The Mariachi Ninjas
          ['0009', '0002'], // Wascawy Wabbits / Da Dangsters
        ],
      },
    },
    name: 'The League',
    /** League mark: light cut for light grounds, dark cut for dark ones. */
    /** First season of the league's player archive (draft results notes it). */
    playerArchiveStartYear: 2007,
    logo: { light: '/assets/logos/theleague-logo.svg', dark: '/assets/logos/theleague-logo-dark.svg' },
    /** Schefter share-card branding (src/utils/schefter-og.ts). Absent = derived from name/domain/themeColor. */
    shareCard: { name: 'The League', domain: 'theleague.us', primary: '#1c497c' },
    /** MFL server hostname for this league */
    mflHost: 'www49.myfantasyleague.com',
    /**
     * MFL League Settings (options O=26), checked 2026-10-13: a player must be
     * classified "IR" before being deactivated, and an IR violation blocks the
     * lineup (constitution § Injured Reserve agrees). See
     * irEligibleInjuryStatuses in leagues.ts.
     */
    irEligibleInjuryStatuses: ['IR'],
    /** Repo-relative data directory written by the fetch pipelines */
    dataPath: 'data/theleague',
    /** Apex domains that serve this league (bare + www) */
    domains: ['theleague.us', 'www.theleague.us'],
    /**
     * The single canonical host for absolute URLs to this league (nav
     * cross-league switch links, admin article links, announcements). The
     * www variant matches what Vercel serves and what users browse; session
     * cookies are host-only, so every generated absolute URL must agree on
     * this host or logins appear to vanish across links. Use leagueOrigin()
     * — don't pick from `domains` ad hoc.
     */
    canonicalDomain: 'www.theleague.us',
    /**
     * Stable staging hostnames for this league. Deliberately SEPARATE from
     * `domains` — see the stagingDomains note above buildHostToSlugMap().
     */
    stagingDomains: ['staging.theleague.us'],
    /**
     * The path the custom-site demo serves this league's slot under —
     * demo.mfl.football/dynasty — where the demo build has replaced its data
     * with a fictional salary-cap dynasty league (docs/plans/custom-site-demo.md).
     */
    demoPath: 'dynasty',
    /**
     * Repo-relative league config + Schefter feed locations. TheLeague's
     * live under src/data (build-time imports); AFL's under its dataPath.
     * These are the single source of truth — consumers (article pipeline,
     * schedule-strength compute, schefter-scan) must read them from here,
     * not re-encode the paths.
     */
    configPath: 'src/data/theleague.config.json',
    schefterFeedPath: 'src/data/theleague/schefter-feed.json',
    /**
     * THE LEAGUE'S OFFICIAL CLOCK — the zone this league keeps its own time
     * in. Lineup locks, auction windows, waiver deadlines and the 8:45
     * rollover are all quoted in it, so it is the shared reference printed
     * beside whatever clock a viewer has chosen for themselves.
     *
     * It is a SETTING, not a constant: `viewer-preferences.ts` deliberately
     * does not import this registry (it is in Storybook's rendering graph —
     * see docs/claude/rules/viewer-preferences.md), so the clock is READ here
     * and passed in. `leagueClock(slug)` in src/config/leagues.ts is the
     * accessor; nothing should reach for `LEAGUE_CLOCK` when it knows its
     * league.
     *
     * `equivalents` is an IDENTITY list — zones that keep the same wall clock
     * as `zone` year-round, DST flips included — NOT a snapshot of today's
     * offsets. A viewer already on one of them is not shown the league clock
     * a second time, because "1:00 PM PT · 1:00 PM PT" helps nobody.
     */
    officialClock: {
      id: 'PT',
      zone: 'America/Los_Angeles',
      label: 'PT',
      name: "The league's clock (Pacific)",
      equivalents: ['America/Tijuana'],
    },
    /**
     * Trade deadline. A per-league constant, so it lives here rather than
     * inline in the code that needs it — `tradeDeadlineIsoDate(slug, year)` in
     * `src/utils/trade-deadline.mjs` is the only resolver.
     *
     * TheLeague's deadline is the Constitution's "Friday before Week 11 at
     * 8:45pm PT": the Friday of the week before NFL Week 11 opens (Nov 13 in
     * 2026, Nov 7 in 2025). It was a fixed Nov 13 until Nov 2026, which only
     * matched the rule in some years (Brandon, 2026-11-11). MFL's own calendar
     * drifted a week late in 2024-2026 when it carried the event over, so it
     * is not the source of truth. The hero (`isTradeDeadlineDay`) and the
     * league events (`friday-before-week-11`) read the same rule;
     * `tests/schefter-rumor-cadence.test.ts` pins them.
     *
     * `time` is the PT wall-clock cutoff on deadline day (MFL closes trading
     * at 8:45 PM PT — its calendar's TRADE event starts then). A spec with no
     * `time` closes at midnight PT, the end of deadline day.
     */
    /**
     * The league chat the news persona posts into — see `chatConfigFor` in
     * scripts/lib/chat.mjs. Only env var NAMES live here, never a token.
     *   groupme: { provider, botEnv }                 bot id per league
     *   slack:   { provider, tokenEnv, channelEnv }   bot token + channel id
     * A league with no `chat` has no chat: its columns publish to the site and
     * push, and nothing is posted anywhere else.
     */
    chat: { provider: 'groupme', botEnv: 'GROUPME_SCHEFTER_BOT_ID' },
    tradeDeadline: { kind: 'computed', rule: 'friday-before-week-11', time: '20:45' },
    /**
     * Playoff odds (src/utils/playoff-odds.mjs, the Playoff Odds page, the
     * standings Playoff tab and the Saturday Matchup Preview). How the league
     * seeds: the top `divisionPlaces` of each division, then `wildCards` more,
     * within each group (`groupBy: 'conference'` seeds each conference on its
     * own); the best `byes` seeds skip round one. `rankBy: 'vp'` ranks on
     * Victory Points instead of win percentage. Absent → no odds anywhere.
     * TheLeague: 4 division winners + 3 wild cards, the 1 seed on a bye.
     *
     * `crossDivisionChain` is the constitution's Wild Card chain, used for
     * every tie between teams from DIFFERENT divisions (division winners
     * against each other, and the wild cards), ties broken within divisions
     * first. MFL's `standingsSort` is the DIVISION chain and stays that.
     * TheLeague's: All-Play, points, Power Rank, VP, points allowed.
     * `playIn` seeds that many more teams past the field for the playoff
     * scenarios (seeds 8 and 9 play their way in; src/utils/playoff-scenarios.mjs).
     */
    playoffOdds: {
      divisionPlaces: 1, wildCards: 3, byes: 1, playIn: 2,
      crossDivisionChain: ['PCT', 'ALL_PLAY_PCT', 'PTS', 'PWR', 'VICTORY_POINTS', 'OPP_PTS'],
    },
    /**
     * League-minimum salary. Every player added to a roster carries at least
     * this — a first-come-first-served free-agent add included, which MFL
     * records with NO price on the transaction row. Read by anything that
     * prices a pickup (the waiver-pickups column once called two FCFS adds
     * "free assets for zero dollars"). Absent for a league with no salaries.
     */
    minimumSalary: 425_000,
    allTimeTournament: true,
    features: {
      contracts: true,
      salaryCap: true,
      keepers: false,
      powerRankings: true,
      rulesQa: true,
      playoffs: true,
      franchisePages: true,
      leagueHistory: true,
      liveLineups: true,
      autoSub: true,
      schefterFeed: true,
      schefterTips: true,
      tradeRumors: true,
      liveScoring: true,
      liveScoringSample: true,
      /** Rookies only, cap of 3. */
      taxiSquad: true,
      offseasonAuction: true,
      accounting: true,
      viewerPreferences: true,
      pushNotifications: true,
      /** Branding is hand-curated here; the editor stays off until chosen. */
      brandingEditor: false,
    },
    /** Constitution § Franchise fee: $50, $1 per $25 by PayPal, due Feb 1. */
    dues: { amount: 50, due: '02-01', opens: '01-01', paypalFee: 1 },
    /**
     * Prize table for the commissioner's accounting page, straight from the
     * constitution's PAYOUTS section. Amounts are DOLLARS OWED TO the winner —
     * the accounting writer converts them to MFL's sign convention, which is
     * not the same thing (see docs/claude/rules/accounting.md).
     *
     * `prizePool` is the constitution's stated total and exists ONLY so the
     * page can show plan-vs-pool and surface a drift. It is never used to
     * scale or cap a payout.
     */
    payouts: {
      prizePool: 712,
      prizes: [
        { key: 'champion', label: 'League Champion', amount: 300, source: { kind: 'placement', place: 1 } },
        { key: 'second', label: '2nd Place', amount: 150, source: { kind: 'placement', place: 2 } },
        { key: 'third', label: '3rd Place', amount: 100, source: { kind: 'placement', place: 3 } },
        { key: 'fourth', label: '4th Place', amount: 50, source: { kind: 'placement', place: 4 } },
        { key: 'fifth', label: '5th Place', amount: 45, source: { kind: 'placement', place: 5 } },
        { key: 'sixth', label: '6th Place', amount: 25, source: { kind: 'placement', place: 6 } },
        // $3 x 14 weeks. The WEEK COUNT is not a constant to trust blindly:
        // the planner pays whichever regular-season weeks actually have
        // scores, and `weeks` is the expected count it reconciles against.
        { key: 'weekly-high', label: 'Weekly High Score', amount: 3, source: { kind: 'weekly-high', weeks: 14 } },
      ],
    },
    // Contract dynasty league — long-horizon value is the right opening board.
    defaultRankingSources: ['fantasycalc', 'sharks', 'mfl-adp'],
    /**
     * Weeks that run Throwback Week — franchises wear a legacy identity from
     * their `history[]` era instead of their current one. Only TheLeague runs
     * it today; a league without the key simply never triggers it. Read by
     * `src/data/theleague/throwback-weeks.mjs` (the app's accessor) and by the
     * schedule-release lock, which reserves a marquee slot for the week.
     */
    throwbackWeeks: [4],
  },
  'afl-fantasy': {
    /**
     * News persona (src/utils/persona.mjs): this league's reporter is Claude
     * Schefter. A league that declares nothing gets the house AI beat reporter.
     */
    persona: /** @type {const} */ ('schefter'),
    id: '19621',
    slug: 'afl-fantasy',
    navSlug: /** @type {const} */ ('afl'),
    /** Full custom site: AI features run on Sonnet (src/utils/ai-plan.mjs). */
    plan: 'custom',
    theme: 'afl',
    /** Seasonal themes — see TheLeague's entry. */
    seasonalThemes: ['halloween', 'christmas'],
    /** Icon set — see TheLeague's entry. */
    iconSet: 'line',
    archetype: 'deluxe-keeper',
    adminFranchiseIds: ['0001'],
    /** Schefter scanners — see TheLeague's entry for the shape. */
    schefter: {
      eventsPath: 'data/afl-fantasy/resolved-events.json',
      env: {
        schefterBot: 'GROUPME_AFL_SCHEFTER_BOT_ID',
        rogerBot: 'GROUPME_AFL_ROGER_BOT_ID',
        // The AFL's own group. Roger's reply lane no-ops with a warning until
        // it is set; his reminders are unaffected either way.
        groupId: 'GROUPME_AFL_GROUP_ID',
        rogerSender: 'GROUPME_AFL_ROGER_BOT_SENDER_ID',
      },
      lanes: {
        // Trade-block listings → rumor-mill tips; the scanner builds its
        // tips-queue keys from the league (schefter:afl:…).
        tradeBait: true,
        eventReminders: true,
        // Posts breaking/standard transactions directly to GroupMe from scanLeague.
        directGroupMe: true,
        // Schefter's mention→tip ingest is still TheLeague-only (its Redis
        // keys are TheLeague-scoped).
        groupmeListen: false,
        // Roger answers the AFL first; independent of groupmeListen, since
        // Roger's lane keys off its own league-scoped prefix.
        rogerReplies: true,
        // Buck's history answers — see TheLeague's entry. Both leagues trial
        // together (Brandon, 2026-12-12).
        buckChat: 'approve',
      },
    },
    /** Schedule planner policy (src/utils/schedule-plan.mjs). */
    schedulePolicy: {
      mode: 'constructive',
      startWindow: [1, 2, 3, 4],
      endWindow: [12, 13, 14],
      doubleheaderCount: 3,
      keepDivisionFinish: false,
      crossConference: {
        week: 1,
        anchorYear: 2024,
        anchorPairing: [
          ['North', 'East'],
          ['South', 'West'],
        ],
        alternatePairing: [
          ['North', 'West'],
          ['South', 'East'],
        ],
        protectedRivalries: [['Computer Jocks', 'Jewpacabra']],
        /**
         * From this season on, Week 1 replays last season's title game (AL
         * champion vs NL champion). It outranks the protected rivalry above,
         * which sits out any year it shares a finalist; the two teams the
         * finalists would have drawn play each other instead (commissioner,
         * Nov 2026). 2026 is locked and was drawn without it.
         */
        titleRematchSince: 2027,
      },
      /**
       * Marquee weeks (src/utils/marquee-weeks.mjs): Halloween and Thanksgiving
       * carry the best rivalries. Real-life rivals are the commissioner's list
       * (Nov 2026) and outrank every on-field series. Franchise ids, not names:
       * a last-place punishment rename must not drop a pair.
       */
      marquee: {
        since: 2027,
        realLifeRivalries: [
          // American League
          ['0001', '0002'], // Smokane FC / Drunk Indians
          ['0011', '0009'], // Midwestside Connection / Vitside Mafia
          ['0009', '0005'], // Vitside Mafia / Computer Jocks
          ['0009', '0012'], // Vitside Mafia / Suh girls, one cup
          ['0009', '0001'], // Vitside Mafia / Smokane FC
          ['0010', '0002'], // Fullybaked / Drunk Indians
          ['0002', '0006'], // Drunk Indians / Da Dangsters
          ['0004', '0006'], // Get off my Ditka / Da Dangsters
          ['0008', '0011'], // Dicks out for Harambe / Midwestside Connection
          ['0009', '0007'], // Vitside Mafia / Avenging Amish
          ['0003', '0011'], // Team Minty Fresh / Midwestside Connection
          ['0003', '0009'], // Team Minty Fresh / Vitside Mafia
          // National League
          ['0014', '0021'], // A Bruin Pegs Me (Thundering Herd) / Chatmaster
          // The Chicago four — all rivals with each other.
          ['0015', '0022'], // The Mariachi Ninjas / Balls Deep
          ['0015', '0019'], // The Mariachi Ninjas / Badd Boys
          ['0015', '0024'], // The Mariachi Ninjas / No Soup For You
          ['0024', '0019'], // No Soup For You / Badd Boys
          ['0024', '0022'], // No Soup For You / Balls Deep
          ['0019', '0022'], // Badd Boys / Balls Deep
        ],
      },
    },
    name: 'AFL',
    /**
     * Push notification art (src/utils/push-notify-trade.ts). The badge must
     * be a white-on-transparent silhouette (Android tints its alpha); see
     * scripts/generate-notification-icons.mjs. Absent = the site's PWA art.
     */
    pushArt: { icon: '/assets/afl/favicons/favicon-192.png', badge: '/assets/afl/favicons/badge-96.png' },
    playerArchiveStartYear: 2003,
    /** Demo banner line (DemoBanner.astro), where the archetype's default does not fit. */
    demoPitch: 'The conference standings, tier tables and playoff brackets here were built for this league; your site is built around how yours works.',
    logo: { light: '/assets/logos/afl-logo.svg', dark: '/assets/logos/afl-logo-dark.svg' },
    shareCard: { name: 'AFL Fantasy', domain: 'afl-fantasy.com', primary: '#002244' },
    mflHost: 'www44.myfantasyleague.com',
    /**
     * MFL League Settings (options O=26), checked 2026-10-13: "IR or out or
     * doubtful", and an IR violation blocks the lineup (docs/claude/afl-rules.md
     * § Injured Reserve agrees). See irEligibleInjuryStatuses in leagues.ts.
     */
    irEligibleInjuryStatuses: ['Doubtful', 'Out', 'IR'],
    dataPath: 'data/afl-fantasy',
    domains: ['afl-fantasy.com', 'www.afl-fantasy.com'],
    /** See TheLeague entry — canonical host for absolute URLs. */
    canonicalDomain: 'www.afl-fantasy.com',
    /** See TheLeague entry — stable staging hostnames, never canonical. */
    stagingDomains: ['staging.afl-fantasy.com'],
    /** See TheLeague entry — single source of truth for these locations. */
    configPath: 'data/afl-fantasy/afl.config.json',
    schefterFeedPath: 'data/afl-fantasy/schefter-feed.json',
    /**
     * League-year rollover (month is 1-indexed). AFL flips to the new MFL
     * league year on June 1 — NOT TheLeague's Feb 14 date — because the new
     * AFL season isn't created on MFL until late spring. Consumed by
     * getAflLeagueYear() in src/utils/league-year.ts. This is the earliest
     * switch: the year is held until MFL has opened the new league
     * (mfl-open-years.mjs).
     */
    leagueYearRollover: { month: 6, day: 1 },
    /**
     * AFL runs 24 franchises as duplicate-player conferences — the same NFL
     * player can be rostered by two franchises at once. Any logic that treats
     * "player is on some other roster" as meaningful (e.g. the cut-player
     * ownership preflight) must not draw conclusions from other franchises'
     * rosters in this league.
     */
    duplicatePlayers: true,
    /**
     * THE LEAGUE'S OFFICIAL CLOCK — the zone this league keeps its own time
     * in. Lineup locks, auction windows, waiver deadlines and the 8:45
     * rollover are all quoted in it, so it is the shared reference printed
     * beside whatever clock a viewer has chosen for themselves.
     *
     * It is a SETTING, not a constant: `viewer-preferences.ts` deliberately
     * does not import this registry (it is in Storybook's rendering graph —
     * see docs/claude/rules/viewer-preferences.md), so the clock is READ here
     * and passed in. `leagueClock(slug)` in src/config/leagues.ts is the
     * accessor; nothing should reach for `LEAGUE_CLOCK` when it knows its
     * league.
     *
     * `equivalents` is an IDENTITY list — zones that keep the same wall clock
     * as `zone` year-round, DST flips included — NOT a snapshot of today's
     * offsets. A viewer already on one of them is not shown the league clock
     * a second time, because "1:00 PM PT · 1:00 PM PT" helps nobody.
     */
    officialClock: {
      id: 'PT',
      zone: 'America/Los_Angeles',
      label: 'PT',
      name: "The league's clock (Pacific)",
      equivalents: ['America/Tijuana'],
    },
    /**
     * Trade deadline — the Wednesday between Week 10 and Week 11, i.e.
     * kickoff + 10*7 - 1 days. Derived rather than fixed because it tracks
     * the NFL calendar; the same rule backs the `afl-trade-deadline` event in
     * `src/data/afl-fantasy/league-events.json`, and
     * `tests/schefter-rumor-cadence.test.ts` pins the two against each other.
     */
    /** League chat — see TheLeague's entry for the shape. */
    chat: { provider: 'groupme', botEnv: 'GROUPME_AFL_SCHEFTER_BOT_ID' },
    tradeDeadline: { kind: 'computed', rule: 'wednesday-between-week-10-and-11' },
    /**
     * Playoff odds format (see TheLeague's entry). Each conference: 2 division
     * winners + 2 wild cards. Cross-division ties use the constitution's Wild
     * Card chain: conference %, Power Rank, points, All-Play, VP, points
     * allowed — no head-to-head (Brandon, 2026-12-07).
     */
    playoffOdds: {
      groupBy: 'conference', divisionPlaces: 1, wildCards: 2, byes: 0,
      crossDivisionChain: ['PCT', 'CONFPCT', 'PWR', 'PTS', 'ALL_PLAY_PCT', 'VICTORY_POINTS', 'OPP_PTS'],
    },
    /**
     * The Saturday Matchup Preview's PLAYOFF EDITION (Brandon, 2026-12-05;
     * src/utils/playoff-preview.mjs): past the regular season the column
     * becomes a playoff masthead and bracket, the title games with playoff
     * history, then every NIT game with the NIT's own stakes. AFL only.
     *
     * The NIT's draft bonus, straight from the Constitution (DRAFT): the top
     * five NIT finishers league-wide add 1.5 points to their ROUND 1 draft
     * score, which can move a team up one spot at most. Never overstate it.
     */
    playoffPreview: { nit: { topFinishers: 5, draftBonusPoints: 1.5 } },
    /**
     * Week 18: the Pecking Order slot becomes the Premier League / D-League
     * finale (scripts/lib/afl-competition-finale.mjs), and the Saturday
     * preview covers the NIT's last games, which are played that week.
     */
    week18Articles: ['pecking-order', 'matchup-preview'],
    seasonFinale: /** @type {const} */ ('afl-competition'),
    features: {
      contracts: false,
      salaryCap: false,
      keepers: true,
      /** The Pecking Order — published weekly (scripts/lib/league-jobs.mjs reads this). */
      powerRankings: true,
      rulesQa: true,
      playoffs: true,
      franchisePages: true,
      leagueHistory: true,
      liveLineups: false,
      autoSub: true,
      schefterFeed: true,
      schefterTips: true,
      tradeRumors: true,
      liveScoring: true,
      liveScoringSample: true,
      /** The AFL has no practice squad — keepers are its off-roster mechanic. */
      taxiSquad: false,
      offseasonAuction: false,
      accounting: true,
      viewerPreferences: true,
      pushNotifications: true,
      /** Branding is hand-curated here; the editor stays off until chosen. */
      brandingEditor: false,
    },
    /** Constitution § Franchise fee: $100, $1 per $25 by PayPal, due June 1. */
    dues: { amount: 100, due: '06-01', paypalFee: 1 },
    /**
     * AFL prize table (constitution PAYOUTS). The AFL pays for WINNING, and
     * almost every prize resolves off something the league already publishes.
     *
     * The playoff-side prizes are the subtle ones. The AFL has SIX divisions
     * but pays only FOUR division titles: each conference sends four teams —
     * its two best division winners (seeds 1-2) plus two wild cards (seeds
     * 3-4) — so a third division winner who misses the playoffs is not paid.
     * Both prizes therefore key off PLAYOFF SEED, not off a division-title
     * award slug: seeds 1-2 are the paid division champions, seeds 3-4 the
     * wild cards. Paying all six division slugs instead totals $2,525 against
     * a $2,220 pool; paying the four seeds totals $2,225, which is the pool
     * within the same rounding TheLeague's "approximately $712" carries.
     * Confirmed with the commissioner, Aug 2026 — do not "fix" this back to
     * six division awards.
     */
    payouts: {
      prizePool: 2220,
      prizes: [
        { key: 'afl-championship', label: 'League Championship', amount: 300, source: { kind: 'award', slug: 'afl-championship' } },
        { key: 'al-champion', label: 'AL Champion', amount: 150, source: { kind: 'award', slug: 'al-champion' } },
        { key: 'nl-champion', label: 'NL Champion', amount: 150, source: { kind: 'award', slug: 'nl-champion' } },
        // Seeds 1-2 in each conference bracket: the division winners who
        // actually reached the playoffs. Four paid, not six.
        { key: 'division-title', label: 'Division Championship', amount: 150, source: { kind: 'playoff-seed', seeds: [1, 2] } },
        // Seeds 3-4: the playoff teams that did not win a division.
        { key: 'wild-card', label: 'Wild Card', amount: 100, source: { kind: 'playoff-seed', seeds: [3, 4] } },
        { key: 'premier-league', label: 'Premier League Champion', amount: 225, source: { kind: 'competition-rank', competition: 'Premier League', rank: 1 } },
        { key: 'premier-league-2', label: 'Premier League 2nd', amount: 150, source: { kind: 'competition-rank', competition: 'Premier League', rank: 2 } },
        { key: 'premier-league-3', label: 'Premier League 3rd', amount: 100, source: { kind: 'competition-rank', competition: 'Premier League', rank: 3 } },
        { key: 'premier-league-4', label: 'Premier League 4th', amount: 50, source: { kind: 'competition-rank', competition: 'Premier League', rank: 4 } },
        { key: 'dleague-champion', label: 'D-League Champion', amount: 50, source: { kind: 'competition-rank', competition: 'D-League', rank: 1 } },
        { key: 'nit', label: 'NIT Champion', amount: 50, source: { kind: 'award', slug: 'nit' } },
      ],
    },
    // Keeper league that re-drafts most of the roster every year, so the
    // defaults lean redraft/ADP. FantasyCalc dynasty stays AVAILABLE, just
    // not on by default — it overrates youth for a one-season horizon.
    defaultRankingSources: ['mfl-adp', 'espn', 'sharks'],
    /**
     * Record Book eras beyond "All time" and "Last 10 seasons": a pill reads
     * every record from `from` on (src/utils/league-history/records.mjs
     * historyEras). Brandon named these on 2026-10-25; the years come from
     * the league history (six-team divisions first appear in 2013) and
     * docs/claude/afl-rules.md (split Premier League tiers ran from 2018).
     */
    historyEras: [
      { id: 'premier-league', label: 'Premier League era', from: 2018 },
      { id: 'six-team-divisions', label: 'Six-team divisions', from: 2013 },
    ],
    /**
     * Week 11, deliberately NOT TheLeague's Week 4 — the two leagues share
     * owners and a site, so spacing the events apart gives each its own
     * moment instead of one crowded weekend.
     *
     * It was Week 8 until Oct 2026, but Week 8 falls inside the Halloween
     * window (`seasonal-themes.mjs`) EVERY year, and the drawn Halloween marks
     * swap only a team's current logo, so era art rendered in full colour on
     * the Midnight pages. Week 11 never meets Halloween or Thanksgiving; it
     * opens the day after the AFL trade deadline (the Wednesday between weeks
     * 10 and 11), which the owner accepted. Weeks 6 and 10 were also clear of
     * Halloween; Week 9 is not (2030, 2031, 2036).
     *
     * Week 11 is also a plain 12-matchup slate. The AFL plays doubleheaders in
     * weeks 1, 2 and one LATE week that moves year to year (12 in 2023/2026,
     * 13 in 2024/2025) — picking one of those would have made the throwback
     * week a derived value rather than a constant, with the same
     * copy-last-year's-number trap `schedule-optimization.md` documents.
     */
    throwbackWeeks: [11],
  },
  'best-ball-1': {
    id: '37610',
    slug: 'best-ball-1',
    navSlug: /** @type {const} */ ('bb1'),
    theme: 'bb1',
    archetype: 'best-ball',
    adminFranchiseIds: ['0001', '0000'],
    name: 'Best Ball #1',
    logo: { light: '/assets/logos/bestball-logo.svg', dark: '/assets/logos/bestball-logo-dark.svg' },
    mflHost: 'www45.myfantasyleague.com',
    dataPath: 'data/best-ball-1',
    /**
     * The custom-site demo serves a fictional best-ball league in this slot at
     * demo.mfl.football/redraft (docs/plans/custom-site-demo.md, phase 4).
     */
    demoPath: 'redraft',
    /**
     * Path-only league: served at /best-ball-1 on the site's own domains
     * (mfl.football), no dedicated apex. Best-ball sister leagues
     * (#2, #3, …) will follow the same pattern.
     */
    domains: [],
    /**
     * Empty for the same reason `domains` is: bb1 is reachable only under a
     * path prefix on the SHARED host, so its staging host is the shared
     * host's own (staging.mfl.football) and must NOT map to a slug — a shared
     * host that resolves to one league would rewrite every other league's
     * paths under it.
     */
    stagingDomains: [],
    configPath: 'data/best-ball-1/bb1.config.json',
    schefterFeedPath: 'data/best-ball-1/schefter-feed.json',
    /**
     * Best-ball leagues are re-created on MFL each summer ahead of the
     * startup draft, so the league year rolls with the new-league
     * creation window (same clock as AFL), not TheLeague's Feb 14.
     */
    leagueYearRollover: { month: 6, day: 1 },
    /**
     * Draft-only best-ball league: the startup draft is the whole game.
     * No lineups, no add/drops, no in-season roster management — UI that
     * offers any of those must be skipped for leagues with this flag.
     */
    bestBall: true,
    /**
     * THE LEAGUE'S OFFICIAL CLOCK — the zone this league keeps its own time
     * in. Lineup locks, auction windows, waiver deadlines and the 8:45
     * rollover are all quoted in it, so it is the shared reference printed
     * beside whatever clock a viewer has chosen for themselves.
     *
     * It is a SETTING, not a constant: `viewer-preferences.ts` deliberately
     * does not import this registry (it is in Storybook's rendering graph —
     * see docs/claude/rules/viewer-preferences.md), so the clock is READ here
     * and passed in. `leagueClock(slug)` in src/config/leagues.ts is the
     * accessor; nothing should reach for `LEAGUE_CLOCK` when it knows its
     * league.
     *
     * `equivalents` is an IDENTITY list — zones that keep the same wall clock
     * as `zone` year-round, DST flips included — NOT a snapshot of today's
     * offsets. A viewer already on one of them is not shown the league clock
     * a second time, because "1:00 PM PT · 1:00 PM PT" helps nobody.
     */
    officialClock: {
      id: 'PT',
      zone: 'America/Los_Angeles',
      label: 'PT',
      name: "The league's clock (Pacific)",
      equivalents: ['America/Tijuana'],
    },
    /**
     * Best Ball is draft-only — no in-season roster management, so there is
     * no trade deadline to keep. `null` is the honest answer and callers must
     * handle it; `tradeDeadlineIsoDate` returns null rather than inventing a date.
     */
    tradeDeadline: null,
    features: {
      contracts: false,
      salaryCap: false,
      keepers: false,
      powerRankings: false,
      rulesQa: false,
      playoffs: false,
      franchisePages: false,
      leagueHistory: false,
      liveLineups: false,
      autoSub: false,
      schefterFeed: false,
      schefterTips: false,
      tradeRumors: false,
      /**
       * Results-shaped, not management-shaped — with no lineups to set,
       * scoreboard watching is the whole in-season experience here.
       */
      liveScoring: true,
      /**
       * No season to replay. The bundled sample is another league's teams, so
       * the board's own empty state is the honest answer out of season here.
       */
      liveScoringSample: false,
      /** Draft-only: no roster management at all, so nothing to park. */
      taxiSquad: false,
      /** Draft-only: nothing is acquired here after the draft. */
      offseasonAuction: false,
      /**
       * Draft-only league: no MFL syncing, no commissioner write path, and no
       * prize table in its rules. Turning this on would make the accounting
       * page the FIRST write into bb1's MFL league — don't, without deciding
       * that separately.
       */
      accounting: false,
      viewerPreferences: false,
      pushNotifications: false,
      /** Branding is hand-curated here; the editor stays off until chosen. */
      brandingEditor: false,
    },
    // Redraft best-ball: one season, no keepers, no contracts — straight
    // redraft ADP is exactly the right opening board.
    defaultRankingSources: ['mfl-adp', 'espn', 'sharks'],
  },
  /**
   * Archie's Fantasy Football League — the first league on the standard custom
   * package (docs/plans/league-chat-and-persona.md). 99 franchises in 9
   * divisions, and every division is its OWN player pool
   * (`playerLimitUnit: DIVISION`): the same player can be rostered once per
   * division. Anything roster-, free-agent- or ownership-shaped must be keyed
   * by division, the AFL's two-conference split generalized to N pools.
   *
   * Redraft (no salaries, contracts or keepers), head-to-head with victory
   * points. Its chat is Slack, and the only thing posted there is the weekly
   * strength-of-schedule column, The Gauntlet.
   */
  archies: {
    id: '10105',
    slug: 'archies',
    navSlug: /** @type {const} */ ('archies'),
    theme: 'archies',
    /** Icon set — see TheLeague's entry. */
    iconSet: 'line',
    archetype: 'contest',
    adminFranchiseIds: [],
    name: "Archie's Fantasy Football League",
    mflHost: 'www48.myfantasyleague.com',
    /**
     * MFL League Settings (options O=26), checked 2026-10-13: a player must be
     * classified "IR" before being deactivated, and an IR violation blocks the
     * lineup. See irEligibleInjuryStatuses in leagues.ts.
     */
    irEligibleInjuryStatuses: ['IR'],
    dataPath: 'data/archies',
    /** Path-only on the shared host (mfl.football/archies), like Best Ball #1. */
    domains: [],
    /**
     * Served at /archies but NOT listed on the mfl.football front door until
     * the site owner decides a client league should be advertised there.
     */
    advertiseOnSharedHost: false,
    /**
     * Nav is OPT-IN, like Best Ball's: only links tagged `leagueOnly: archies`
     * render (src/utils/nav-utils.ts), because the default link set is pages
     * this league does not have yet.
     */
    optInNav: true,
    /**
     * The site shows only what the league has paid for: MAD Standings and
     * Playoff Standings, plus Live Scoring, free this season (Brandon,
     * 2026-12-17). Drives the nav drawer, header icon row and homepage
     * (leagueNavAllows); the other pages still exist by URL. Add a link id
     * here when the league buys its page.
     */
    navLinks: [
      'archies-standings',
      'archies-playoff-standings',
      'archies-live-scoring',
      // The reporter's playoff articles, free this season (Brandon, 2026-12-18).
      'archies-news',
      // Tuesday power rankings (Brandon, 2026-12-22: "turn it on for his league").
      'archies-pecking-order',
      // History pages (League History, Record Book, Rivalries, owners), free
      // for the rest of the 2026 season (Brandon, 2026-12-20).
      'archies-history',
      // Free this season, signed-in members only (Brandon, 2026-12-17).
      'archies-owner-map',
      // Not a paid page: the commissioner's own tool, shown to him alone
      // (`commissionerOnly` in nav-config: owners never see it).
      'archies-team-branding',
      // How-tos for the commissioner and members: News, Owner Map, Team
      // Branding, Slack (Brandon, 2026-12-18).
      'archies-guides',
    ],
    /** Pages come from the package-league set, entitled by `features` (package-league-routes.mjs). */
    pageKit: 'package',
    /**
     * Primetime: the broadcast site style, first worn by Archie's (owner's
     * call, Oct 2026). Site-wide — every page, the news-led front-page
     * homepage included (docs/plans/site-styles.md).
     */
    siteTheme: 'primetime',
    /**
     * The shared league homepage (hero + news rail with the My News tab) in
     * Primetime dress, not the news-led front page (Brandon, 2026-12-19).
     */
    homeLayout: 'league',
    /** No Explore tiles: don't advertise every page yet (Brandon, 2026-12-19). */
    homeExplore: false,
    /** Short display name for the site header (the full name is too long there). */
    shortName: "Archie's",
    /**
     * The league's mark (Archie's head), read by the shared header and layout.
     * The art is outlined, so the light and dark cuts are deliberately the
     * same file. Both are still set: every league names both. Resized from the
     * league's own MFL skin art in public/mfl/10105/.
     */
    logo: { light: '/assets/logos/archies-head.webp', dark: '/assets/logos/archies-head.webp' },
    /**
     * The league's reporter (Ken, the commissioner, 2026-12-18; Brandon: just
     * "Archie"), wearing the league's own mark. Name and avatar only — the voice
     * stays the house reporter's (src/utils/persona.mjs). PNG, not WebP: Slack's
     * icon_url does not take WebP. A persona saved on
     * Team Branding still wins over this.
     */
    persona: { name: 'Archie', avatarUrl: '/assets/logos/archies-head.png' },
    shareCard: { name: "Archie's FFL", domain: 'mfl.football/archies', primary: '#1d3a6e' },
    /** The share-card mark: the OG renderer reads PNG/SVG only, not WebP. */
    logoOg: '/assets/logos/archies-head.png',
    /**
     * Weekly Schefter article types this league gets (scripts/lib/article-leagues.mjs).
     * Absent = every type. Archie's has The Gauntlet, and (Brandon, Nov 2026)
     * the Saturday Matchup Preview every league gets. During its combined
     * playoffs, a weekly wrap-up of the finished week (Brandon, 2026-12-18).
     */
    // The Gauntlet (schedule-strength) is off for Archie's (Brandon, 2026-12-18).
    articleTypes: ['matchup-preview', 'playoff-wrap'],
    /** The columns that settle Week 17 publish on the Tuesday Week 18 begins. */
    week18Articles: ['pecking-order', 'playoff-wrap'],
    /**
     * This league's own column times, on its own clock (sync-cadence.ts
     * `leagueArticleSlots`): a type listed here replaces the default slot for
     * this league only. Every league schedules independently (Brandon,
     * 2026-12-18). The playoff wrap runs Tuesday morning, after Monday night's
     * final scores are synced; it self-skips outside Weeks 15-18 and refuses
     * a week whose final scores are not in yet.
     */
    articleSchedule: [
      { type: 'playoff-wrap', weekday: 2, hour: 10, minute: 0 },
    ],
    /**
     * Wordmark shown beside the mark in the header and homepage hero, in place
     * of the text short name.
     */
    wordmark: '/assets/logos/archies-wordmark.webp',
    /** Browser chrome colour (the mark's navy). */
    themeColor: '#1d3a6e',
    /** Empty for the same reason as Best Ball #1's — see that entry. */
    stagingDomains: [],
    configPath: 'data/archies/archies.config.json',
    schefterFeedPath: 'data/archies/schefter-feed.json',
    /**
     * Schefter scanner (scripts/lib/schefter-leagues.mjs): Max Insider's quick
     * news posts on adds, drops, claims, trades and IR (Brandon, Nov 2026).
     * Feed only: Slack carries the Gauntlet alone, and every chat lane is off,
     * so none of these env names is set. The NFL news lanes (ESPN reporters,
     * NFL Wire, Doc Rivers, Vegas Vic) were off at first; Brandon turned them
     * on 2026-12-20 so the MFL widget's All tab carries NFL news like
     * TheLeague's and the AFL's. The reporter's own posts still lead the
     * League / My News tab.
     */
    schefter: {
      // "Notable + daily notebook" (Brandon, Nov 2026): 99 teams move too many
      // players for a post per move (scripts/lib/beat-notebook.mjs).
      newsVolume: /** @type {const} */ ('notable'),
      eventsPath: 'data/archies/resolved-events.json',
      env: {
        schefterBot: 'GROUPME_ARCHIES_SCHEFTER_BOT_ID',
        rogerBot: 'GROUPME_ARCHIES_ROGER_BOT_ID',
        groupId: 'GROUPME_ARCHIES_GROUP_ID',
        rogerSender: 'GROUPME_ARCHIES_ROGER_BOT_SENDER_ID',
      },
      lanes: {
        tradeBait: false,
        eventReminders: false,
        directGroupMe: false,
        groupmeListen: false,
        rogerReplies: false,
      },
    },
    /** Redraft league re-created on MFL over the summer — the AFL's clock. */
    leagueYearRollover: { month: 6, day: 1 },
    /**
     * MFL reassigns this league's franchise ids between seasons (33 of 99
     * current teams moved between 2021 and 2026), so an id is not an identity.
     * Current teams follow themselves through `ownerHistory` (derived by
     * scripts/derive-owner-history.mjs); departed teams' seasons are grouped
     * by team NAME across ids in owner-tenures rather than per id.
     */
    renumbersFranchises: true,
    /**
     * The Pecking Order at 99 teams: every team is ranked, but the column
     * writes up only the top 25; the rest show in their division lists
     * (scripts/generate-pecking-order.mjs, PeckingOrderIssue.astro). During
     * the playoffs the whole 30-team field is on top and written up, by
     * combined playoff points (src/utils/pecking-order-playoffs.mjs). Off
     * 2026-12-18, back on 2026-12-22 (Brandon); `paused: true` stops it.
     */
    peckingOrder: { topN: 25 },
    /**
     * MAD POWER 99 — the league's playoff seeding (bylaws: 9 division
     * champions + 21 wild cards, 30 in). The 21 are each division's
     * runner-up plus 12 more, as the league's own MFL widget seeds them
     * (public/mfl/10105/standings.js, DECISIONS.md D2-D6). Every tier is in
     * MFL's row order, which the league sorts on Victory Points, then points,
     * then head-to-head.
     */
    standingsSeeding: { kind: 'mad', divisionLeaders: 9, runnersUp: 9, wildCards: 12 },
    /**
     * The playoffs (2026 rule book): NFL Weeks 15-17, combined total score,
     * no head-to-head. The 30 MAD POWER qualifiers after Week 14 all play all
     * three weeks: the commissioner dropped the Bottom 10 elimination
     * (Brandon, 2026-12-15). Tier A prizes: $2,000 / $1,500 / $1,000 / $500.
     */
    combinedPlayoff: {
      weeks: [15, 16, 17],
      qualifiersAfterWeek: 14,
      prizes: [2000, 1500, 1000, 500],
      // Earlier championship fields: src/data/playoff-fields/archies-past.json.
      qualifiersSince: 2026,
    },
    /**
     * The weekly Skins game (2026 rule book): every team, every week through
     * Week 18. The bar starts at 165; teams over it split the pot; nobody over
     * = the pot carries over and the bar drops back to 165; after a paid week
     * the bar is that week's high score. Pot $750 through Week 12, $1,000
     * Weeks 13-18; anything still carried after Week 18 goes to the Boss Bowl
     * (src/utils/skins.mjs). The Saturday preview covers it (Brandon, 2026-12-18).
     */
    skins: { startBar: 165, pots: [{ throughWeek: 12, amount: 750 }, { throughWeek: 18, amount: 1000 }], lastWeek: 18 },
    /** Its teams span the US and Canada (the commissioner is in Winnipeg): maps frame North America (Brandon, 2026-12-18). */
    mapFrame: /** @type {const} */ ('north-america'),
    /**
     * MFL `playerLimitUnit: DIVISION`: each of the nine divisions is its own
     * player pool, so the same player is routinely on up to nine rosters at
     * once. "On another roster" proves nothing here (cut-player's preflight),
     * and pool-aware code keys by division (buildPoolStructure,
     * poolOfFranchise).
     */
    duplicatePlayers: true,
    /**
     * TODO(commissioner): the league's own time zone is not confirmed yet.
     * Pacific is the site default and changes nothing for a viewer who has
     * picked their own clock.
     */
    officialClock: {
      id: 'PT',
      zone: 'America/Los_Angeles',
      label: 'PT',
      name: "The league's clock (Pacific)",
      equivalents: ['America/Tijuana'],
    },
    /** Slack only. Secrets are set per environment; see the plan doc's setup section. */
    chat: { provider: 'slack', tokenEnv: 'SLACK_ARCHIES_BOT_TOKEN', channelEnv: 'SLACK_ARCHIES_CHANNEL_ID' },
    /**
     * History posts to the league's chat and News (Brandon, 2026-12-20):
     * career WIN milestones only (scripts/post-owner-milestones.mjs; the
     * playoff-trip and seasons marks wait on the league's own champions), and
     * league records the day they fall (scripts/post-league-records.mjs:
     * highest single-week score ever, biggest Skins payout of the season).
     * Absent on a league = every career milestone, no record posts.
     */
    historyPosts: { careerMilestones: ['wins-100', 'wins-200', 'wins-300'], records: true },
    /**
     * The last week of a season with REAL head-to-head games. MFL keeps pairing
     * teams through Week 18, but after Week 14 those games are filler (the
     * playoffs are combined points, Skins needs no opponent). History counts
     * only Weeks 1-14: records, points, the League History games, every career
     * total and milestone (Brandon, 2026-12-20). Read by
     * scripts/compute-franchise-history.mjs and compute-league-history.mjs.
     */
    realGamesThroughWeek: 14,
    /**
     * Features switched on as a free taste beyond what the league bought,
     * for the rest of the 2026 season (Brandon, 2026-12-20: League History).
     * Turn each one back off when the season ends, unless the league buys it.
     * The archetype tests compare the league to its preset without these.
     */
    freeThisSeason: ['leagueHistory'],
    /**
     * TODO(commissioner): the trade deadline is not confirmed. `null` means
     * "no deadline known" — callers already handle it, and inventing a date
     * would put a wrong one in front of 99 owners.
     */
    tradeDeadline: null,
    /** Playoff odds format (see TheLeague's entry). MAD seeding: top 2 of each of the 9 divisions + 12 wild cards, on VP. */
    playoffOdds: { divisionPlaces: 2, wildCards: 12, byes: 0, rankBy: 'vp' },
    /**
     * Every flag set on purpose. Launch surfaces: homepage (with
     * transactions), news + The Gauntlet, standings, rosters + team pages.
     */
    features: {
      contracts: false,
      salaryCap: false,
      keepers: false,
      /** The Pecking Order, Tuesdays (top 25 + divisions; announced in Slack). */
      powerRankings: true,
      rulesQa: false,
      playoffs: false,
      franchisePages: true,
      /** Free for the rest of the 2026 season (Brandon, 2026-12-20). */
      leagueHistory: true,
      liveLineups: false,
      autoSub: false,
      /** The news feed carries The Gauntlet. */
      schefterFeed: true,
      /** No tips / rumor mill: that lane is built on the GroupMe listener. */
      schefterTips: false,
      tradeRumors: false,
      /**
       * The shared board (/archies/live-scoring) and /archies/broadcast. MFL
       * serves this league's liveScoring in the FLAT shape (no pairings), so
       * `loadLiveScoringPayload` pairs it from the committed schedule; 99
       * matchups a week is why the board grows a division picker here.
       */
      liveScoring: true,
      /**
       * No offseason replay: the bundled sample is another league's teams,
       * and the board's own empty state is the honest answer out of season
       * (Best Ball #1's reasoning).
       */
      liveScoringSample: false,
      taxiSquad: false,
      offseasonAuction: false,
      accounting: false,
      viewerPreferences: false,
      pushNotifications: false,
      /**
       * Commissioner branding editor (/archies/admin/branding): names, colours
       * and uploaded marks, published through .github/workflows/branding-edit.yml.
       */
      brandingEditor: true,
    },
    defaultRankingSources: ['mfl-adp', 'espn', 'sharks'],
  },
  sandbox: {
    /** Generated by scripts/new-league.mjs on 2026-11-04 (standard-redraft). */
    id: '39163',
    slug: 'sandbox',
    navSlug: /** @type {const} */ ('sandbox'),
    theme: 'sandbox',
    /** Icon set — see TheLeague's entry. */
    iconSet: 'line',
    archetype: 'standard-redraft',
    adminFranchiseIds: [],
    name: 'Sandbox',
    /** The demo league (Brandon, Nov 2026): visitors' moves are kept per visitor and never reach MFL. */
    shortName: 'Sandbox',
    /** Seasonal themes — see TheLeague's entry. Its teams' holiday logos come from Team Branding. */
    seasonalThemes: ['halloween', 'christmas'],
    /** Black chrome, after the league's MFL skin. */
    siteTheme: 'primetime',
    themeColor: '#111111',
    /** The league's shield with an S where its MFL skin had the NFL's letters (Brandon, Nov 2026). */
    logo: { light: '/assets/logos/sandbox-shield.svg', dark: '/assets/logos/sandbox-shield-dark.svg' },
    shareCard: { name: 'Sandbox', domain: 'mfl.football/sandbox', primary: '#111111' },
    /** The share-card mark: the OG renderer reads PNG/SVG only. */
    logoOg: '/assets/logos/sandbox-shield.png',
    mflHost: 'www44.myfantasyleague.com',
    dataPath: 'data/sandbox',
    configPath: 'data/sandbox/sandbox.config.json',
    schefterFeedPath: 'data/sandbox/schefter-feed.json',
    domains: [],
    stagingDomains: [],
    advertiseOnSharedHost: false,
    optInNav: true,
    pageKit: 'package',
    peckingOrder: { topN: 25 },
    /**
     * News only (Brandon, Nov 2026: Schefter and the other reporters are the
     * feature the demo exists to show). The scanner's NFL lanes — ESPN
     * contributors, NFL Wire, injuries, odds — need no league activity, so a
     * demo whose visitors never write to MFL still gets a full feed. Every
     * chat lane is off: Sandbox has no GroupMe, and none of these env vars is
     * set, so nothing can post anywhere but the feed.
     */
    schefter: {
      eventsPath: 'data/sandbox/resolved-events.json',
      env: {
        schefterBot: 'GROUPME_SANDBOX_SCHEFTER_BOT_ID',
        rogerBot: 'GROUPME_SANDBOX_ROGER_BOT_ID',
        groupId: 'GROUPME_SANDBOX_GROUP_ID',
        rogerSender: 'GROUPME_SANDBOX_ROGER_BOT_SENDER_ID',
      },
      lanes: {
        tradeBait: false,
        eventReminders: false,
        directGroupMe: false,
        groupmeListen: false,
        rogerReplies: false,
      },
    },
    officialClock: {
      id: 'PT',
      zone: 'America/Los_Angeles',
      label: 'PT',
      name: "The league's clock (Pacific)",
      equivalents: ['America/Tijuana'],
    },
    tradeDeadline: null,
    /** Playoff odds format (see TheLeague's entry). Sandbox: 2 division winners + 4 wild cards, top 2 on a bye. */
    playoffOdds: { divisionPlaces: 1, wildCards: 4, byes: 2 },
    features: {
      contracts: false,
      salaryCap: false,
      keepers: false,
      taxiSquad: false,
      offseasonAuction: false,
      liveLineups: false,
      autoSub: false,
      playoffs: true,
      franchisePages: true,
      leagueHistory: false,
      liveScoring: true,
      liveScoringSample: true,
      powerRankings: true,
      schefterFeed: true,
      schefterTips: false,
      tradeRumors: false,
      rulesQa: true,
      viewerPreferences: true,
      pushNotifications: false,
      accounting: false,
      brandingEditor: true,
    },
    defaultRankingSources: ['mfl-adp', 'espn', 'sharks'],
    /** Brandon (Nov 2026): the Saturday Matchup Preview and The Gauntlet, so the demo's front page has headlines. */
    articleTypes: ['matchup-preview', 'schedule-strength'],
  },
  gumbas: {
    /** Generated by scripts/new-league.mjs on 2026-11-15 (history-only). */
    id: '35892',
    slug: 'gumbas',
    navSlug: /** @type {const} */ ('gumbas'),
    theme: 'archies',
    archetype: 'history-only',
    adminFranchiseIds: [],
    name: 'The Gridiron Gumbas Dynasty',
    shortName: 'Gumbas',
    /** Placeholder mark until the league's own art is set (both cuts, per the registry rule). */
    logo: { light: '/assets/logos/league-placeholder.svg', dark: '/assets/logos/league-placeholder.svg' },
    mflHost: 'www49.myfantasyleague.com',
    dataPath: 'data/gumbas',
    configPath: 'data/gumbas/gumbas.config.json',
    schefterFeedPath: 'data/gumbas/schefter-feed.json',
    domains: [],
    stagingDomains: [],
    advertiseOnSharedHost: false,
    optInNav: true,
    pageKit: 'package',
    /** League History only (the History tier): its History pages and nothing else. */
    tier: 'history',
    officialClock: {
      id: 'PT',
      zone: 'America/Los_Angeles',
      label: 'PT',
      name: "The league's clock (Pacific)",
      equivalents: ['America/Tijuana'],
    },
    tradeDeadline: null,
    features: {
      contracts: false,
      salaryCap: false,
      keepers: false,
      taxiSquad: false,
      offseasonAuction: false,
      liveLineups: false,
      autoSub: false,
      playoffs: false,
      franchisePages: true,
      leagueHistory: true,
      liveScoring: false,
      liveScoringSample: false,
      powerRankings: false,
      schefterFeed: false,
      schefterTips: false,
      tradeRumors: false,
      rulesQa: false,
      viewerPreferences: false,
      pushNotifications: false,
      accounting: false,
      brandingEditor: false,
    },
    defaultRankingSources: ['mfl-adp', 'espn', 'sharks'],
    /** No weekly Schefter articles until chosen: each type links pages a package league may not have. */
    articleTypes: [],
  },
};

/**
 * The custom-site demo's one host. Each demo league lives under its registry
 * `demoPath` on it (demo.mfl.football/dynasty), never on a subdomain of its own.
 */
export const DEMO_HOST = 'demo.mfl.football';

/** Nav link ids the demo's keeper slot renders (see its `navLinks`). */
const KEEPER_NAV_LINKS = ['submit-lineup', 'standings', 'afl-players', 'rosters', 'afl-keepers', 'front-office'];

/**
 * Nav link ids the demo's big league renders — the AFL slot's core pages for a
 * redraft league (no keepers, no AL/NL draft order, no constitution).
 */
const BIGLEAGUE_NAV_LINKS = ['submit-lineup', 'standings', 'afl-players', 'rosters', 'playoffs', 'live-scoring', 'front-office'];

/**
 * demoPath → route slug for every league the demo serves (dynasty →
 * theleague). Later demo types add a `demoPath` to their slot's entry —
 * `bigleague` for the conference league, `redraft` for best ball.
 */
export function demoLeaguePaths() {
  return Object.fromEntries(ALL_LEAGUES.filter((l) => l.demoPath).map((l) => [l.demoPath, l.slug]));
}

/**
 * The custom-site demo (docs/plans/custom-site-demo.md) renders a fictional
 * league in TheLeague's slot; its build replaced this league's data, so its
 * name goes too. Applied once at module load: the demo is a whole deployment,
 * so this never varies within a process.
 */
if (isDemoEnv()) {
  LEAGUES.theleague.name = 'The Demo League';
  // The fourth slot (docs/plans/custom-site-demo.md, phase 4): a fictional
  // keeper league — no salary cap, no contracts — at demo.mfl.football/keeper.
  // It exists ONLY on a demo deployment. Production's crons, push senders and
  // sync scripts enumerate this registry; a league they could see here is one
  // they would poll MFL for. Its pages are the AFL's, shared as components.
  LEAGUES.keeper = {
    id: '99002',
    slug: 'keeper',
    navSlug: /** @type {const} */ ('keeper'),
    /** Wears the AFL's theme — reuse by naming it, not by sharing a selector. */
    theme: 'afl',
    archetype: 'deluxe-keeper',
    adminFranchiseIds: [],
    /**
     * Only these nav links render here — the keeper slot has the AFL's core
     * pages, not all of them, and an untagged link to one it lacks is a 404.
     */
    navLinks: KEEPER_NAV_LINKS,
    name: 'The Keeper League',
    logo: { light: '/assets/logos/keeper-logo.svg', dark: '/assets/logos/keeper-logo-dark.svg' },
    mflHost: LEAGUES['afl-fantasy'].mflHost,
    dataPath: 'data/keeper',
    demoPath: 'keeper',
    domains: [],
    stagingDomains: [],
    configPath: 'data/keeper/keeper.config.json',
    schefterFeedPath: 'data/keeper/schefter-feed.json',
    leagueYearRollover: LEAGUES['afl-fantasy'].leagueYearRollover,
    officialClock: LEAGUES['afl-fantasy'].officialClock,
    tradeDeadline: LEAGUES['afl-fantasy'].tradeDeadline,
    features: {
      ...LEAGUES['afl-fantasy'].features,
      schefterFeed: false,
      schefterTips: false,
      tradeRumors: false,
      // No live scoring page in this slot: on, the homepage hero's game-day
      // card linked one that 404s.
      liveScoring: false,
      liveScoringSample: false,
      accounting: false,
      pushNotifications: false,
      autoSub: false,
    },
    defaultRankingSources: LEAGUES['afl-fantasy'].defaultRankingSources,
  };
  // The AFL's slot serves the fictional 96-team big league at
  // demo.mfl.football/bigleague: eight conferences, three tiers, redraft. Set
  // after the keeper slot above, which copies the AFL's own features.
  const afl = LEAGUES['afl-fantasy'];
  afl.name = 'The Big League';
  afl.demoPath = 'bigleague';
  afl.navLinks = BIGLEAGUE_NAV_LINKS;
  afl.features = {
    ...afl.features,
    keepers: false,
    schefterFeed: false,
    schefterTips: false,
    tradeRumors: false,
    liveScoringSample: false,
    accounting: false,
    pushNotifications: false,
    autoSub: false,
  };
}

export const DEFAULT_LEAGUE_SLUG = 'theleague';

export const ALL_LEAGUES = Object.values(LEAGUES);

/** MFL numeric id of the default league. Use instead of hardcoding '13522'. */
export const DEFAULT_LEAGUE_ID = LEAGUES[DEFAULT_LEAGUE_SLUG].id;

/**
 * MFL leagues that are NOT registered here but whose owners may still sign in
 * to MFL Live on the shared host, as invited testers.
 *
 * Deliberately NOT registry entries. They have no pages, no data directory and
 * no feature flags. The only thing being added is permission to sign in to
 * `/live`, and a registry entry would give a league the whole site.
 *
 * 10105 tested the board here from Sep 2026 until it became a registered
 * league (`archies`), whose owners sign in as any registered league's do.
 */
export const MFL_LIVE_PILOT_LEAGUE_IDS = [];

/**
 * OPEN SIGN-IN for MFL Live: when true, an owner of ANY MyFantasyLeague league
 * may sign in on the shared host's /login, not just owners of the leagues
 * above. Off until the live data feed is licensed (the business plan's
 * "Before selling" list) — flipping it is the launch of Owner Suite's free
 * tier.
 *
 * A session for a league outside the registry is MFL-Live-ONLY, and that is
 * enforced by the league id itself, not by a claim: `getAuthUser` refuses any
 * league outside the registry and the pilot list, so every endpoint outside
 * /live treats such a visitor as signed out. Only `getMflLiveUser`
 * (src/utils/auth.ts), used by the /live pages and their APIs, accepts one —
 * and always as a plain owner, whatever MFL's commissioner cookie said.
 */
export const MFL_LIVE_OPEN_SIGN_IN = false;

/**
 * The three products a league can buy (Brandon, 2026-11-15), as the
 * registry's `tier`:
 *   - 'history' — its past seasons only: the History pages, nothing else.
 *   - 'ai'      — we write the articles for it (the AI Beat Reporter plan),
 *                 with History as the add-on; none of the site's tools.
 *   - 'full'    — a full custom site. An entry with no `tier` is full.
 * Best ball stays its own draft-only type (`bestBall`), outside the tiers.
 */
export const LEAGUE_TIERS = /** @type {const} */ (['history', 'ai', 'full']);

/**
 * @param {{ tier?: 'history' | 'ai' | 'full' } | null | undefined} l
 * @returns {'history' | 'ai' | 'full'}
 */
export function leagueTier(l) {
  return l?.tier ?? 'full';
}

/**
 * A league we run IN FULL: lineups, live scoring, trades, MFL Live Pro. Not a
 * draft-only best-ball league, and not a History or AI tier league. Anything
 * that offers or sends a league its season-time features asks this, never
 * `!bestBall` alone: that older test let the first History league into MFL
 * Live Pro, sign-in, the lineup check and the weekly What's New.
 *
 * @param {{ bestBall?: boolean, tier?: 'history' | 'ai' | 'full' } | null | undefined} l
 * @returns {boolean}
 */
export function isFullManagementLeague(l) {
  return !!l && !l.bestBall && leagueTier(l) === 'full';
}

/**
 * Every MFL league id whose owners may sign in to MFL Live, in PREFERENCE
 * order: the registry's FULL-MANAGEMENT leagues in registry order, then the
 * pilot leagues.
 *
 * A draft-only best-ball league is left out (owner's call, Oct 2026: MFL Live
 * is TheLeague, the AFL and Archie's, and nobody else until it launches). Its
 * owners still sign in to their own league's pages; only the shared host's
 * MFL Live sign-in refuses them, unless they also own a team in a listed
 * league. Derived from `bestBall`, never a slug list, so a fourth full league
 * gets MFL Live the day it is added and a best-ball sister never does.
 *
 * The order matters. An account in several of these gets a session scoped to
 * the FIRST one it belongs to, so an owner of TheLeague keeps the TheLeague
 * session they had before this list existed, and a pilot league is only ever
 * the session's league for someone in no registered league. The board reads
 * every league from `myleagues` whichever league the session names.
 *
 * @returns {string[]}
 */
export function mflLiveSignInLeagueIds() {
  return [...ALL_LEAGUES.filter(isFullManagementLeague).map((l) => l.id), ...MFL_LIVE_PILOT_LEAGUE_IDS];
}

/** @param {string} slug Canonical slug ('theleague' | 'afl-fantasy') */
export function getLeagueBySlug(slug) {
  return LEAGUES[slug] ?? null;
}

/** @param {string} id MFL numeric league id */
export function getLeagueById(id) {
  return ALL_LEAGUES.find((l) => l.id === id) ?? null;
}

/**
 * Resolve a URL pathname to its league (e.g. '/afl-fantasy/rosters').
 * Falls back to the default league for unprefixed paths.
 * @param {string} pathname
 */
export function getLeagueByPath(pathname) {
  for (const league of ALL_LEAGUES) {
    if (pathname === `/${league.slug}` || pathname.startsWith(`/${league.slug}/`)) {
      return league;
    }
  }
  return LEAGUES[DEFAULT_LEAGUE_SLUG];
}

/**
 * Default host for MFL COMMISSIONER WRITES, honoring the MFL_WRITE_HOST env
 * override. Commissioner imports fail on the api.myfantasyleague.com
 * gateway — they must go to the league's own web host. Shared by
 * mfl-contract-writer.ts, apply-pending-contracts.mjs, and
 * sync-draft-pick-contracts.mjs so the invariant lives in one place.
 *
 * @param {Record<string, string | undefined>} [env] Defaults to process.env.
 */
export function defaultMflWriteHost(env = process.env) {
  return env.MFL_WRITE_HOST || `https://${LEAGUES[DEFAULT_LEAGUE_SLUG].mflHost}`;
}

/**
 * The shared app host that serves every league under its path prefix
 * (/theleague/*, /afl-fantasy/*). Fallback target for absolute cross-league
 * URLs when a league has no apex domain of its own.
 *
 * The apex, as of Oct 2026. From Sep 2026 this was `v2.mfl.football`, because
 * the apex still answered 406 and this constant is not decoration: it is the
 * ONLY origin Best Ball #1 has (`domains: []`), so it is what every absolute
 * bb1 link, the league-switcher fallback and any GroupMe message built by
 * `leagueUrl` resolve to. The apex now serves the same Vercel production
 * deployment, and the owner asked for the whole site to use it.
 *
 * v2 stays attached and stays in SHARED_APP_HOSTS below: links already in
 * owners' chat history, and the MFL modules pasted into league pages, still
 * point at it. Never remove it from either place.
 */
export const SHARED_APP_ORIGIN = 'https://mfl.football';

/**
 * Every hostname that serves the shared app — production and its staging
 * twin. These belong to NO league: they serve all of them by path prefix, so
 * no single league's identity (PWA manifest, canonical origin) belongs on
 * one, and they must never appear in HOST_TO_SLUG or they would rewrite every
 * other league's paths under whichever slug they mapped to.
 *
 * A list rather than a comparison against SHARED_APP_ORIGIN alone: an exact
 * compare recognises production and silently misses staging.mfl.football,
 * which then behaves like a league's own host on the one site whose whole job
 * is to reproduce production. v2.mfl.football is the third case and the one
 * that proves the point — it served the app before the apex did and still
 * does, it is NOT the canonical origin, and an origin-derived check misses it
 * entirely.
 *
 * Membership here is decided by ONE question: does this hostname serve every
 * league under a path prefix? Not "is it canonical", not "is it production".
 * v2 answers yes (/theleague and /afl-fantasy both resolve on it), so a
 * single league's PWA identity must not be served there, regardless of what
 * SHARED_APP_ORIGIN says.
 */
const SHARED_APP_HOSTS = ['mfl.football', 'v2.mfl.football', 'staging.mfl.football'];

/**
 * Is this hostname the shared multi-league app host (either environment)?
 *
 * @param {string} hostname
 */
export function isSharedAppHost(hostname) {
  return SHARED_APP_HOSTS.includes(hostname);
}

/**
 * Does this league live somewhere OTHER than the shared host?
 *
 * A league with an apex of its own (theleague.us, afl-fantasy.com) has a real
 * front door, so the shared host is a second, unwanted one for it. A league
 * with `domains: []` — Best Ball #1, and every best-ball sister after it —
 * has NO other address: the shared host's path prefix is the only place it
 * exists, so hiding it there would delete it from the internet.
 *
 * That is why this is DERIVED from `domains` rather than a list of two slugs.
 * A hardcoded ['theleague', 'afl-fantasy'] would silently hide best-ball #2
 * the day it is given an apex, and silently expose a fourth full league the
 * day one is added without anyone remembering this file.
 *
 * @param {{ domains?: string[] }} league Registry entry.
 */
export function leagueHasOwnFrontDoor(league) {
  return (league.domains?.length ?? 0) > 0;
}

/**
 * The league whose pages must NOT be served at this hostname + path, or null.
 *
 * `mfl.football` and `v2.mfl.football` are the MFL app: MFL Live, the splash,
 * sign-in, and the path-only leagues. They are deliberately NOT a second way
 * into TheLeague or the AFL — those have their own domains, and a league
 * reachable at two addresses is two sets of links, two things to index and two
 * places to keep an owner signed in.
 *
 * Returns the league so the caller can say WHICH one, not just that something
 * is hidden. Matches the prefix exactly or as a path segment, so `/theleague`
 * and `/theleague/rosters` are hidden while a future `/theleague-archive`
 * would not be caught by accident.
 *
 * @param {string} hostname
 * @param {string} pathname
 * @returns {object | null}
 */
export function resolveSharedHostHiddenLeague(hostname, pathname) {
  if (!isSharedAppHost(hostname)) return null;
  for (const league of ALL_LEAGUES) {
    if (!leagueHasOwnFrontDoor(league)) continue;
    const prefix = `/${league.slug}`;
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return league;
  }
  return null;
}

/**
 * The shared host's staging twin. Named separately from SHARED_APP_HOSTS
 * because that list answers "is this the multi-league host?" (either
 * environment) while this answers "is this a staging host?" — two different
 * questions that happen to share an entry.
 */
const SHARED_APP_STAGING_HOST = 'staging.mfl.football';

/**
 * Every staging hostname the site answers on: each league's `stagingDomains`
 * plus the shared host's staging twin.
 *
 * Derived, never a second hand-maintained list — a staging host that exists in
 * Vercel but not here is a host the write guard does not recognise, which is
 * the failure this whole mechanism exists to prevent.
 *
 * @returns {string[]}
 */
export function stagingHosts() {
  const hosts = [SHARED_APP_STAGING_HOST];
  for (const league of ALL_LEAGUES) {
    hosts.push(...(league.stagingDomains ?? []));
  }
  return hosts;
}

/**
 * Is this hostname one of the staging sites?
 *
 * Used for the things that are decided by WHERE the viewer is — the noindex
 * header and the staging banner. It is deliberately NOT the whole story for
 * blocking outbound writes: see isNonProductionDeploy() in
 * src/utils/deploy-environment.ts for why that question is answered by the
 * deployment rather than the host.
 *
 * @param {string} hostname
 */
export function isStagingHost(hostname) {
  return stagingHosts().includes(hostname);
}

/**
 * Canonical absolute origin for a league (e.g. 'https://www.theleague.us'),
 * or null when the league has no apex domain. THE way to build absolute
 * URLs to a league — session cookies are host-only, so every producer of
 * absolute league URLs (nav switch links, admin article links, GroupMe
 * announcements, OG tags) must agree on one host per league.
 *
 * @param {{ canonicalDomain?: string, domains?: string[] }} league Registry entry.
 */
export function leagueOrigin(league) {
  const domain =
    league.canonicalDomain ??
    league.domains?.find((d) => d.startsWith('www.')) ??
    league.domains?.[0];
  return domain ? `https://${domain}` : null;
}

/**
 * Strip a league's OWN path prefix from an internal path.
 *
 * Internal routes are stored prefixed (`/theleague/calendar`) because that's
 * the real Astro route and the only form that works on the shared host. On the
 * league's apex domain the prefix is redundant — middleware rewrites `/calendar`
 * and vercel.json 301s `/theleague/calendar` back to it — so an absolute link
 * built by naive concatenation reads `https://www.theleague.us/theleague/calendar`
 * and costs a redirect hop.
 *
 * Only the league's own slug is stripped: a cross-league link
 * (`/afl-fantasy/...` in a TheLeague post) must keep its prefix to resolve.
 *
 * @param {{ slug: string }} league Registry entry.
 * @param {string} path Internal path, with or without the prefix.
 */
export function stripLeaguePrefix(league, path) {
  const prefix = `/${league.slug}`;
  if (path === prefix) return '/';
  if (!path.startsWith(prefix)) return path;
  const rest = path.slice(prefix.length);
  // Boundary-checked so `/theleague-foo` isn't mangled mid-segment.
  if (!/^[/?#]/.test(rest)) return path;
  return rest.startsWith('/') ? rest : `/${rest}`;
}

/** True when `path` already starts with SOME league's slug prefix. */
function hasAnyLeaguePrefix(path) {
  return ALL_LEAGUES.some((l) => stripLeaguePrefix(l, path) !== path);
}

/**
 * The mirror of stripLeaguePrefix: guarantee a league-local path carries its
 * prefix, which is what routes on the SHARED host (mfl.football) — the only
 * place a league without its own apex domain is reachable.
 *
 * A path already prefixed for ANY league is returned untouched, so a
 * cross-league link never gets double-prefixed onto the wrong league.
 *
 * @param {{ slug: string }} league Registry entry.
 * @param {string} path Internal path, with or without the prefix.
 */
export function ensureLeaguePrefix(league, path) {
  if (hasAnyLeaguePrefix(path)) return path;
  return path === '/' ? `/${league.slug}` : `/${league.slug}${path}`;
}

/**
 * THE way to build an absolute URL to a page for a league — canonical host
 * (see leagueOrigin) plus the path in whichever form that host actually routes.
 * Never concatenate an origin and a path by hand.
 *
 * Total in both directions, so callers don't have to know which kind of league
 * they hold: on a league's own apex domain the prefix is redundant and gets
 * STRIPPED; on the shared host (path-only leagues — no apex domain) it is
 * required and gets ADDED. Pass either form and get a URL that resolves.
 *
 * @param {{ slug: string, canonicalDomain?: string, domains?: string[] }} league
 * @param {string} [path] Internal path (prefixed or not), e.g. '/theleague/calendar'.
 */
export function leagueUrl(league, path = '/') {
  // Already absolute (or protocol-relative) — pass through untouched. Feed
  // links are not always internal: `post.link` on an ESPN item is a full
  // https:// URL, and treating one as a path would emit the nonsense
  // `https://www.theleague.us/https://www.espn.com/...`.
  if (/^([a-z][a-z0-9+.-]*:)?\/\//i.test(path)) return path;
  const withSlash = path.startsWith('/') ? path : `/${path}`;
  const origin = leagueOrigin(league);
  if (!origin) return `${SHARED_APP_ORIGIN}${ensureLeaguePrefix(league, withSlash)}`;
  return `${origin}${stripLeaguePrefix(league, withSlash)}`;
}

/**
 * Apex hostname → canonical slug map, derived from each league's `domains`
 * PLUS its `stagingDomains`. Consumed by src/utils/league-host-map.ts, which
 * middleware uses to rewrite `/rosters` → `/theleague/rosters` on a
 * league-owned host.
 *
 * Why `stagingDomains` is a separate field rather than more entries in
 * `domains`: a staging host needs exactly ONE of the things `domains` grants
 * — the host→slug rewrite — and none of the rest.
 *   - `leagueOrigin()` picks the canonical host out of `domains`, and every
 *     absolute URL we emit (nav switch links, GroupMe, OG tags) must keep
 *     pointing at production. Session cookies are host-only, so an absolute
 *     link that leaked a staging host would look like a vanished login.
 *   - Registry invariants assume `domains` holds real apexes: every bare
 *     domain needs a `www.` twin (tests/leagues-registry.test.ts), and every
 *     entry needs prefix-strip redirects in vercel.json
 *     (tests/league-url-prefix.test.ts).
 * tests/league-staging-domains.test.ts pins that separation in both directions.
 */
export function buildHostToSlugMap() {
  /** @type {Record<string, string>} */
  const map = {};
  for (const league of ALL_LEAGUES) {
    for (const domain of [...league.domains, ...(league.stagingDomains ?? [])]) {
      map[domain] = league.slug;
    }
  }
  return map;
}
/**
 * Which BUILT-IN ranking sources are ticked into "My Rank" by default, per
 * league. Every source is AVAILABLE everywhere — this only decides the
 * starting composite, because the right default depends on how the league
 * drafts: dynasty trade values are the wrong opening board for a league that
 * re-drafts, and a straight redraft ADP is the wrong one for a contract
 * dynasty league.
 *
 * An owner's own tick/weight choices always win after the first visit; this
 * is a starting point, not a policy. Ids come from
 * scripts/fetch-ranking-sources.mjs.
 *
 * Every league carries its own rankings storage (see rankings-scope.ts), so
 * every league can carry its own defaults.
 */
export const DEFAULT_RANKING_SOURCES_FALLBACK = ['mfl-adp', 'sharks'];

/** Built-in ranking sources ticked on by default for a league slug. */
export function defaultRankingSourcesFor(slug) {
  return LEAGUES[slug]?.defaultRankingSources ?? DEFAULT_RANKING_SOURCES_FALLBACK;
}

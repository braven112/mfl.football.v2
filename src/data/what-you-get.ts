/**
 * /what-you-get: the page a commissioner is sent when they ask "what does my
 * league actually get?" (Brandon, 2026-12-30). One video per page of a custom
 * site, with the same thing in words underneath.
 *
 * `transcript` is the narration, word for word. Captions are burned into each
 * video, so the transcript is what a screen reader or a search engine reads:
 * re-record a clip and this text changes with it.
 *
 * Only The League is shown here, never the AFL (Brandon, 2026-12-08). `path`
 * is the page's path inside that league, resolved per host by the page.
 */
export interface SiteVideo {
	/** File name under /assets/what-you-get/, for both the .mp4 and its .webp poster. */
	file: string;
	/** Whole seconds, printed beside the title. */
	seconds: number;
	transcript: string;
}

export interface SitePageTour extends SiteVideo {
	id: string;
	eyebrow: string;
	title: string;
	body: string;
	points: string[];
	path: string;
	link: string;
}

export const OVERVIEW: SiteVideo = {
	file: 'overview',
	seconds: 74,
	transcript:
		'Hi, I’m Brandon. I build custom websites for MyFantasyLeague leagues, and people ask me one question more than any other: what does my league actually get? Here’s a real one. This is The League, 16 teams, with every season back to 2007. The homepage changes with the week. It tells owners what needs doing today, before they have to ask. On game day, every matchup is live, with projections and win probability, on your phone or up on the TV. Your league gets its own beat reporter. It covers the trades, previews the games, and ranks every team, every week. You don’t write a word. Your whole history is here too. Every champion, every rivalry, and a historian you can ask anything. And when the playoffs start, the bracket plays out live, by your league’s rules. So what are you paying for each year? All of that, running every day. I keep it in sync with MFL, I fix what breaks, the articles keep coming, and new features show up without you asking. Your league stays on MFL. It just finally has a home of its own. Take a look at the pages below, and tell me what yours should do.',
};

export const PAGE_TOURS: SitePageTour[] = [
	{
		id: 'homepage',
		file: 'homepage',
		seconds: 25,
		eyebrow: 'The homepage',
		title: 'A homepage that knows what day it is.',
		body: 'The top of the page changes with your league’s week, so owners see the one thing that matters today. Below it sit the news, the standings and the next deadlines.',
		points: ['Lineups before kickoff, free agents once waivers clear, the title game in championship week', 'Signed-in owners see their own team', 'Deadlines come from your league’s calendar'],
		transcript:
			'This is your league’s homepage, and it knows what day it is. Lineups before kickoff. Free agents once waivers clear. The title game when it’s championship week. Under that, the latest league news, the standings, and the next deadlines on your calendar. When an owner signs in, it’s about their team. One look, and they know what to do next.',
		path: '',
		link: 'Open The League’s homepage',
	},
	{
		id: 'live-scoring',
		file: 'live-scoring',
		seconds: 24,
		eyebrow: 'Live scoring',
		title: 'Every matchup, live, on one screen.',
		body: 'Scores, projections and win probability move while the games are played. Tap any matchup for both lineups, player by player, or put the broadcast board on the TV.',
		points: ['Your league’s own scoring rules', 'A win probability bar on every matchup', 'A TV board that runs itself on game day'],
		transcript:
			'This is live scoring. Every matchup in your league on one screen, with projections and a win probability bar that moves as the games do. Tap a matchup to see both lineups, player by player. Watching with friends? Put the broadcast board on the TV, and it runs itself. The scores come from your league, with your scoring rules.',
		path: '/live-scoring',
		link: 'Open live scoring',
	},
	{
		id: 'beat-reporter',
		file: 'beat-reporter',
		seconds: 26,
		eyebrow: 'The beat reporter',
		title: 'Your league makes the news.',
		body: 'An AI reporter covers your league all season: trades as they happen, power rankings on Tuesday and a preview of every matchup on Saturday. The numbers come from your league’s data, never from the AI.',
		points: ['A pick and a predicted score for every matchup', 'You choose the reporter’s name and voice', 'Posts to the site and your group chat'],
		transcript:
			'This is your league’s own beat reporter. When a trade goes through, it’s news. On Tuesday, every team gets ranked. On Saturday, every matchup gets a preview, with a pick and a predicted score. The AI writes the words. The system works out the numbers from your league’s own data. You can give the reporter a name and a voice, and it posts to your group chat too.',
		path: '/pecking-order',
		link: 'Read the latest power rankings',
	},
	{
		id: 'league-history',
		file: 'league-history',
		seconds: 32,
		eyebrow: 'League History',
		title: 'Every season you have ever played.',
		body: 'Every champion, dynasty and season, back to your first year on MyFantasyLeague. When the pages don’t have the answer, ask Buck Archives, your league’s historian.',
		points: ['Read straight from your league, nothing to upload', 'Answers come with the numbers behind them', 'Each new season adds itself'],
		transcript:
			'This is League History. Every champion your league has ever crowned hangs in the rafters, back to your first season on MyFantasyLeague. Below that, who built a dynasty, and how every season ended for every team. And when you want something the pages don’t show, just ask. Buck Archives, your league’s historian, reads every game on record, and answers with the numbers to back it up. You don’t upload a thing. We read it straight from your league, and each new season adds itself.',
		path: '/history',
		link: 'Walk through a league’s history',
	},
	{
		id: 'playoffs',
		file: 'playoffs',
		seconds: 25,
		eyebrow: 'The playoffs',
		title: 'A bracket built around your rules.',
		body: 'Each team’s chance to win it all sits at the top and updates during the games. Below it is the full bracket, with scores, odds and the last time those two teams met in the postseason.',
		points: ['Title odds that update live', 'Consolation games get their own brackets', 'Unusual format? The page is built to match it'],
		transcript:
			'This is your playoffs page. At the top, each team’s chance to win it all, updated live as the games are played. Then the bracket, with every score, every matchup’s odds, and the last time those two teams met in the postseason. Consolation games get their own brackets. And if your league does the playoffs its own way, we build the page around your rules.',
		path: '/playoffs',
		link: 'Open the playoff bracket',
	},
];

/** The rest of the site, in words. No path means the page needs a sign-in. */
export const MORE_PAGES: Array<{ title: string; body: string; path?: string; link?: string }> = [
	{ title: 'Lineups and trades', body: 'Owners set lineups and build trades on the site. Every move is sent straight to MyFantasyLeague.' },
	{ title: 'Rosters', body: 'Every team’s roster on one page, with contracts and the salary cap for leagues that use them.', path: '/rosters', link: 'See the rosters' },
	{ title: 'Players', body: 'Search and sort every player, see who owns them, and find the free agents worth a claim.', path: '/players', link: 'See the players' },
	{ title: 'Standings', body: 'Division, playoff and all-play standings, with your league’s own tiebreakers applied.', path: '/standings', link: 'See the standings' },
	{ title: 'Ask Roger', body: 'Owners ask a rules question in plain English and get the answer from your league’s constitution.', path: '/rules-chat', link: 'Ask a rules question' },
	{ title: 'League calendar', body: 'Every deadline in one place, so nobody misses the trade deadline or the draft.', path: '/calendar', link: 'See the calendar' },
];

/** What the yearly fee pays for. Words only: every price lives in pricing.ts. */
export const EVERY_YEAR = [
	{ title: 'It stays in sync', body: 'Rosters, scores, standings and transactions follow MyFantasyLeague, all season and all off-season.' },
	{ title: 'It gets fixed', body: 'When something breaks, or MyFantasyLeague changes something, we fix it. You don’t manage a website.' },
	{ title: 'The articles keep coming', body: 'The beat reporter, the previews, the rankings and the historian run every week of the season.' },
	{ title: 'It keeps getting better', body: 'New features reach your league during the year, without you asking.' },
];

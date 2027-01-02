/**
 * /what-you-get: the page a commissioner is sent when they ask "what does my
 * league actually get?" (Brandon, 2026-12-30). One video per page of a custom
 * site, with the same thing in words underneath.
 *
 * `transcript` is the narration, word for word. Captions are burned into each
 * video, so the transcript is what a screen reader or a search engine reads:
 * re-record a clip and this text changes with it.
 *
 * The League is the live example. The format video also shows the AFL's keeper
 * and promotion pages, and no prospect is ever named or shown as a customer
 * (Brandon, 2026-12-31). `path` is the page's path inside The League, resolved
 * per host by the page.
 */
import { dollars, STEP_DOWN_PRICE_YEAR } from './pricing';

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
	/** Left out when only signed-in members or the commissioner can open the page. */
	path?: string;
	link?: string;
}

export const OVERVIEW: SiteVideo = {
	file: 'overview',
	seconds: 100,
	transcript:
		'What if your owners showed up every day, not just on Sunday? And you did less work, not more? Hi, I’m Brandon. I build custom fantasy football sites. This is The League. 16 teams, 20 seasons, and this site runs it every single day. Here’s what yours could look like. Owners sign in with the league login they already have. The whole site wears your league’s own skin, in light mode and dark mode, with custom logos to match. The homepage is built around your team, and it changes every day. Waivers one night, matchup previews the next, live scores on Sunday. There’s always a reason to come back. On game day, everyone is on live scoring. All week, they check rosters and standings, pick up free agents, build trades, and submit lineups. It all syncs with your league. Then it starts to build on itself. Every team gets a brand page. Every team goes on the owner map. Every season is in your history. Your own beat reporter uses all of it, so the news is about your rivalries, your hometowns, and your titles. And it goes right to your league chat, on GroupMe, Slack, or whatever you use. Keep playing where you play. We build it, we run it, and we take over the jobs you do by hand. And the building is never over. Send us ideas all year long. See a bug? We fix it. See something that could be even better? We make it better. Big changes land in the offseason, so your season runs smoothly. Take a look at the pages below. Then tell me what yours should do.',
};

export const PAGE_TOURS: SitePageTour[] = [
	{
		id: 'commissioner',
		file: 'commissioner',
		seconds: 81,
		eyebrow: 'For commissioners',
		title: 'Hand us the jobs you do by hand.',
		body: 'The reminders, the rules questions and the write-ups run on their own. You still control the teams, the news and the champions. Whatever is left on your list, explain it once and we build it.',
		points: ['Edit every team’s name, logo, banner and colors', 'Choose your reporter’s name, picture and voice', 'Your spreadsheet, side pot or house rule, built and run for you'],
		transcript:
			'Commissioner, your league can run itself. The reminders go out. The rules questions get answered. The spreadsheet takes care of itself. Lineup not set? Your owner gets a reminder. Deadline coming? They hear about it. Rules question? Answered, straight from your league’s rules. Recaps, previews, and power rankings? Written for you. And you’re still in charge. Change a team’s name, logo, banner, or colors, and it’s live across the site in minutes. Lots of teams? Download one file, let your AI assistant fill it in, and upload it back. Pick your beat reporter’s name, picture, and voice. Keep it serious, or let it talk trash. Have news of your own? Write an announcement, and it goes on the news page and in your league chat. Name each season’s champion, and your history updates. Build next year’s schedule around the NFL bye weeks. Record dues, and pay out the season’s prizes. Now, the best part. That one job only you know how to do. The spreadsheet, the side pot, the rule nobody else has. Explain it to us once. We build it, and we run it. Nothing to install. Nothing to maintain. You be the commissioner. We’ll handle the busywork. So, what’s the first job you want off your plate?',
	},
	{
		id: 'custom-pages',
		file: 'custom-pages',
		seconds: 65,
		eyebrow: 'Built for your format',
		title: 'Any format. Any rule.',
		body: 'Salary cap, keeper, dynasty, redraft, or a format your league made up. We do our best work on the rules MyFantasyLeague doesn’t support on its own. Explain the rule once, and your site follows it all season.',
		points: ['Salary caps, contracts and keepers', 'Promotion and relegation, side competitions and your own tiebreakers', 'Big leagues with many divisions, and playoffs with no bracket'],
		transcript:
			'However your league plays, your site plays it that way too. Salary cap league? You get contracts, extensions, and cap space for every team. Keeper league? Your owners move the players they’re keeping above the line. Everybody else goes back in the draft. Promotion and relegation? Your standings show who’s moving up, who’s moving down, and who’s fighting to stay. Almost a hundred teams? Nine divisions, with division winners, runners-up, and wild cards, all seeded your way. No bracket? Thirty teams, three weeks, one combined score, in one live race. And here’s where we do our best work. The rules MyFantasyLeague doesn’t support on its own. Your tiebreakers. Your playoff format. Your side competition. Explain the rule to us once, and your site follows it all season. Redraft, keeper, dynasty, or a format you made up yourselves. Bring us your rules, even the weird ones. Especially the weird ones. So, which rule makes your league yours?',
	},
	{
		id: 'homepage',
		file: 'homepage',
		seconds: 61,
		eyebrow: 'The homepage',
		title: 'A different homepage every day.',
		body: 'The top of the page follows your league’s calendar, so owners see the one thing that matters today. Below it sit the news, their own team, the standings and the next deadlines.',
		points: ['Waivers, matchup previews and live scores through the week', 'Its own look for the trade deadline, the playoffs and the champion', 'Still changing in the offseason, from franchise tags to kickoff'],
		transcript:
			'Your homepage is new every day, so your owners always have a reason to come back. Waiver day? Claims run tonight. The next morning, here’s who is still out there. Saturday, your matchup preview is up. Sunday morning, the game of the week. Sunday afternoon, your live score. A star gets hurt? That’s your top story. And the big moments get their own look. Trade deadline day starts the clock. The playoffs show every matchup, with a win chance for each team. The title game takes over the page. And the champion gets the trophy. Then the season ends, and it keeps going. Franchise tags. The free agent auction. Bargains after the draft. The new schedule. Cut day. And the countdown to kickoff. Who has to update all that? Nobody. It follows your league’s calendar, all by itself. And if your league has a moment nobody else has, we build one for that too. So, what should your owners see tomorrow?',
		path: '',
		link: 'See today’s homepage',
	},
	{
		id: 'league-calendar',
		file: 'league-calendar',
		seconds: 57,
		eyebrow: 'League calendar',
		title: 'Everybody shows up ready.',
		body: 'The next big day sits right on top, with a button that takes owners straight to what they need to do. Everything still to come is below it, in order.',
		points: ['Days left on every date, from the draft to the title game', 'Phone reminders two weeks, one week and two days before the biggest days, and on the day', 'Look back at past dates, or see the whole year', 'Built around your league’s dates and rules, from keeper deadlines to franchise tags'],
		transcript:
			'Every great season runs on a few big days. The draft. The trade deadline. The day the playoffs start. This is your league calendar, and it puts the next big day right on top. Trade deadline, five days out. Tap the button, and you’re in the trade builder, making the deal. Below it is everything still to come, in order, with the days counting down. Tap any date for the details. And your owners don’t have to go looking. The biggest days get a reminder on their phones: two weeks out, one week out, two days out, and the day of. Your homepage counts down to them too. So everybody shows up ready. And you’re not the one chasing them. Salary cap league? Tags, contracts, and cut days are on there. Keeper league? So is your keeper deadline. We build it around your league’s dates and your league’s rules. What’s the one day your league can’t afford to miss?',
		path: '/calendar',
		link: 'See the calendar',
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
		id: 'standings',
		file: 'standings',
		seconds: 33,
		eyebrow: 'Standings',
		title: 'Who’s in, who’s out, who’s lucky.',
		body: 'Division, playoff and all-play standings on one page, with your league’s own tiebreakers already applied. Playoff odds update every week as the race tightens.',
		points: ['Every team’s odds to make the playoffs or earn a bye', 'A luck score, from each team’s record against everybody', 'Every past season, back to your first year'],
		transcript:
			'Who’s in? Who’s out? And who’s just lucky? Your standings should answer all three. See your divisions. See the playoff picture, with your league’s own tiebreakers already applied. See every team’s odds to make it, and to earn a bye. Then check all-play: your record if you played everybody, every week. That’s where the excuses end. Want to settle an old argument? Go back and pull up a past season. So, who’s the luckiest team in your league?',
		path: '/standings',
		link: 'See the standings',
	},
	{
		id: 'set-lineup',
		file: 'set-lineup',
		seconds: 42,
		eyebrow: 'Set lineup',
		title: 'A full lineup in one tap.',
		body: 'Owners see projections and matchups beside every player, fill the best lineup with one tap, and save it straight to your league. Auto-sub covers the starter who gets ruled out late.',
		points: ['One tap fills the best projected lineup', 'Shake the phone to undo a change', 'Pick a backup for each starter, and he goes in if yours is out'],
		transcript:
			'How long does it take to set your lineup? It should take one tap. Here’s your team, with projections and matchups right next to every player. Tap Set Optimal, and the best projected lineup fills itself in. Like your own gut better? Tap a player, and see everyone who can take that spot. Change your mind? Shake your phone to undo it. Then save, and it goes straight to your league. And if a starter gets ruled out while you’re asleep? That’s auto-sub. You pick a backup for each starter. If your guy is out, your backup goes in, and you get a message on your phone. No empty spots. No Sunday morning panic. What would your owners do with fewer excuses?',
	},
	{
		id: 'free-agents',
		file: 'free-agents',
		seconds: 30,
		eyebrow: 'Free agents',
		title: 'Find him before they do.',
		body: 'Search, filter and sort every player, watch the ones you like, and put in a claim without leaving the page.',
		points: ['Filter by position, age, experience and more', 'A watch list that keeps up with each player’s news', 'Bid and choose who to drop on one form'],
		transcript:
			'The player who wins your league might be sitting on waivers right now. Can you find him? Search every player. Filter by position, age, or experience. Sort by what matters to you. Not ready to make a move? Add him to your watch list, and keep an eye on his news. Ready? Put in your bid, pick who you’d drop, and you’re done. You never leave the page. So who’s going to find him first, you or the team you play this week?',
		path: '/players',
		link: 'See the free agents',
	},
	{
		id: 'trade-builder',
		file: 'trade-builder',
		seconds: 48,
		eyebrow: 'Trade builder',
		title: 'Get the trade done.',
		body: 'Start from the trade block, build an offer with anything your league can trade, and see who is getting more value before you send it.',
		points: ['Every player on the block, from every team', 'Trade players, future draft picks and FAB dollars', 'Your league’s own trade rules, built in', 'Salary cap leagues also see salaries, contract years and cap space for both teams', 'Send, accept, reject or counter on the site', 'The trade block fuels the rumor mill: list a player and your beat reporter can start the talk'],
		transcript:
			'Here’s how a trade gets done in your league. Start with the trade block, and see who’s available. Pick the players you want. Add future draft picks. Add FAB dollars, if your league uses them. Then pick what you’d give up. The balance bar shows who’s getting more value. Add a note, and send the offer. The other owner can accept it, reject it, or counter. Your league’s rules are built in. This league only trades inside its own conference, so that’s all owners see. Run a salary cap? You also see salaries, contract years, and cap space for both teams before you send. Every league trades its own way, and we build yours to match. What trade would you make today?',
		path: '/front-office/trade-builder',
		link: 'Open the trade builder',
	},
	{
		id: 'salary-cap',
		file: 'salary-cap',
		seconds: 60,
		eyebrow: 'Salary cap leagues',
		title: 'The cap math, done for you.',
		body: 'Owners see what every player costs, this year and later, before they make a move. Extensions, tags, cuts and trades can all be tried first, with nothing filed until they say so.',
		points: ['Cap space, contract years and dead money on the roster page', 'New salaries priced before an extension is filed', 'Three years of cap space for any mix of moves'],
		transcript:
			'Run a salary cap league? Then you know the math never stops. Can I afford him? What does an extension cost? What happens if I cut him? Here’s how The League handles it. The roster page is your whole cap. Every player, every salary, every year left, and your cap space right at the top. Tap a player, and see what he costs each year, and the dead money if you cut him. Thinking about an extension? Pick one year or two, and see the new salary before you commit. Or go to the front office and try it all at once. Extend one guy, tag another, cut a third, and watch three years of cap space change. Building a trade? See the cap hit before you send the offer. And when the season ends, the prizes are worked out for you. Every cap league has its own rules. Tags, rookie deals, dead money. We build the math around yours. So, what is your spreadsheet doing that your site should do instead?',
		path: '/rosters',
		link: 'See a salary cap roster',
	},
	{
		id: 'draft',
		file: 'draft',
		seconds: 36,
		eyebrow: 'Draft',
		title: 'Draft day, done right.',
		body: 'Practice in a mock draft, follow every pick as it happens, and put the board on the TV. Afterward, every draft is saved.',
		points: ['Mock drafts against teams that pick on their own', 'A Draft Room with every pick and who’s on the clock', 'A TV board where each pick takes over the screen in that team’s colors', 'Results from past drafts, pick by pick'],
		transcript:
			'Draft day is the best day of the year. Your site should treat it like one. Start with a mock draft. Pick your spot, and practice against teams that pick on their own. When it’s time for the real thing, the Draft Room shows every pick as it happens, and who’s on the clock. Getting everyone together? Put the draft on the TV. Every pick takes over the screen in that team’s colors. And when it’s over, it’s saved. Every draft your league has ever held, pick by pick. Who was the best pick your league ever made?',
		path: '/draft',
		link: 'See the draft page',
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
		seconds: 86,
		eyebrow: 'League History',
		title: 'Your league has a story. Your site remembers all of it.',
		body: 'Every champion, record, rivalry, franchise and owner, back to your first season. When the pages don’t have the answer, ask Buck Archives, your league’s historian.',
		points: ['Banners, dynasties and how every season ended', 'A page for every franchise, owner and rivalry', 'All-Time Teams, ranked across the league', 'Read straight from your league, nothing to upload'],
		transcript:
			'Your league has a story. Your site remembers all of it. Start in the rafters. Every champion gets a banner, back to your very first season. Below that, your dynasties, and how every season ended for every team. Open the Record Book. Highest score ever. Biggest blowout. The closest finish you ever had. You see who holds each record, and who held it before. Rivalries? Your site ranks the hottest ones in the league. Tap one, and there’s every game those two teams ever played, every trade between them, and who won when it counted. Every franchise gets its own page. Its banners. Its best and worst years. Its record against every other team. The badges it earned, the names and logos it wore, the trades it made, and the players it drafted. Then there’s the All-Time Team. The best player you ever had at every position. We rank every team in the league, so you finally know who built the best one. Owners get a page too. Even the ones who left. Their titles still count. And if it’s not on a page, just ask. Buck Archives, your league’s historian, checks every game on record, and answers with the numbers to back it up. You don’t upload a thing. We read it straight from your league, and every new season adds itself. So, what would your league look up first?',
		path: '/history',
		link: 'Walk through a league’s history',
	},
	{
		id: 'record-book',
		file: 'record-book',
		seconds: 41,
		eyebrow: 'Record Book',
		title: 'Who owns the highest score of all time?',
		body: 'Every record your league has, back to your first season on record, and who came close. It keeps itself up to date.',
		points: ['Single game, season, career and playoff records', 'How each record grew, and who held it before', 'Save any record as a picture for the group chat'],
		transcript:
			'Somebody in your league owns the highest score of all time. Everybody should know who. This is your Record Book. The most points in a game. The biggest win. The longest streak. The best season. Single game, season, career, and playoffs. Tap a record, and see who held it before, and how close anyone has come since. Then save it as a picture, and drop it in the group chat. It goes back to your first season on record, and it keeps itself up to date. So every Sunday, somebody has a shot at history. Which record is yours?',
		path: '/history/record-book',
		link: 'Open the Record Book',
	},
	{
		id: 'rivalries',
		file: 'rivalries',
		seconds: 33,
		eyebrow: 'Rivalries',
		title: 'Prove who owns who.',
		body: 'Every rivalry in your league, ranked by how often the teams play, how close the games are and what was at stake.',
		points: ['Every team’s rivals, with the all-time record', 'Every game two teams have ever played', 'The history shows up in your matchup previews'],
		transcript:
			'Every league has that one matchup. Now you can prove it. This is your Rivalries page. It ranks every rivalry in your league by how often they play, how close the games are, and how much was on the line. Pick your team, and see who you own, and who owns you. Tap any two teams, and there’s every game they’ve ever played. Your beat reporter knows it too. So when rivals meet, the preview brings the history. Who’s your biggest rival, and what’s the record?',
		path: '/rivalries',
		link: 'See the rivalries',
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
	{
		id: 'ask-roger',
		file: 'ask-roger',
		seconds: 33,
		eyebrow: 'Rules and Ask Roger',
		title: 'Every rule, one question away.',
		body: 'Your full rulebook is on your site, and owners can ask it questions in plain English. The commissioner always has the final say.',
		points: ['Your league’s full rulebook, on your site', 'Answers come from your league’s written rules', 'Ask any time of day'],
		transcript:
			'Every rule in your league, one question away. Your full rulebook lives right on your site. And when an owner has a question, they can ask Roger. He’s your league’s own rules expert, and he’s read every word. Ask it the way you’d say it. How does a tie get broken? When do trades close? Roger answers from your league’s written rules, any time of day. The commissioner always has the final say. There’s just a lot less to say. What question do your owners ask every year?',
		path: '/rules-chat',
		link: 'See Ask Roger',
	},
	{
		id: 'team-brand-pages',
		file: 'team-brand-pages',
		seconds: 39,
		eyebrow: 'Team brand pages',
		title: 'Your team is a franchise.',
		body: 'Every team gets its own page of logos and colors, ready to download. The same look follows the team across the whole site.',
		points: ['Logos and banners for light mode and dark mode', 'Download any of it for a shirt, a trophy or the group chat', 'Teams that left the league, with the logos they wore'],
		transcript:
			'Your team isn’t a line on a list. It’s a franchise. Every team gets its own brand page. The logo. The colors. The banner. How it looks in light mode and in dark mode. Download any of it, for a shirt, a trophy, or the group chat. Teams that left the league are here too, with the logos they wore. And it’s not just one page. Those same logos and colors show up on your matchups, your standings, your draft, and your news. The whole site knows who you are. What would your team look like as a real franchise?',
		path: '/brand',
		link: 'See the brand pages',
	},
	{
		id: 'owner-map',
		file: 'owner-map',
		seconds: 34,
		eyebrow: 'Owner Map',
		title: 'Your league, on the map.',
		body: 'Every owner picks a hometown, and their team’s logo goes on the city. Only your league can see the page.',
		points: ['Each owner chooses the city', 'Matchup previews show the line between two teams and the miles apart', 'See your division, your rivals or the whole league'],
		transcript:
			'Your league lives all over the map. Now you can see it. This is your Owner Map. Every owner picks a hometown, and their team’s logo goes right on the city. Then your site puts it to work. When two teams play, the matchup preview draws the line between them, and tells you how many miles apart they are. Now it’s not just a game. It’s one city against another. Only your league can see this page, and each owner chooses the city. Where would your team put its flag?',
	},
];

/** What the yearly renewal covers (Brandon, 2026-12-30). No price here: /pricing is the one place for it. */
export const RENEWAL: SiteVideo = {
	file: 'renewal',
	seconds: 80,
	transcript:
		'Your league gets better every year. That’s what the renewal is for. We run your site for you, all year long. Your MFL league is paid for. Your hosting is handled. And your site has its own address, with your league’s name on it. Every season starts fresh, with a light skin and a dark skin designed for your league. Want new colors? They’re included. Your own AI covers every week: the previews, the power rankings, and the league news. Want a new feature? Just ask. Send us your ideas all year long, and we build them into your site. Commissioners, tell us the job that takes up your time, and we’ll build a tool for it. Like this one. Your owners design their own team logos, the site checks them, and you approve the ones you like. If MFL can do it, and it doesn’t add a major cost, it’s included. Changing a rule or your playoff format? Tell us, and your site follows. Playing across several leagues? We handle the schedule and the standings. And when another league has a great idea that would help yours, you get it too. Your site improves every week. The big changes land in the offseason, so your season runs smoothly. You run the league. We take care of the rest. So, what should we build for you next?',
};

export const EVERY_YEAR = [
	{ title: 'Your MFL league, paid', body: 'We pay for your league on MyFantasyLeague. That bill is off your list.' },
	{ title: 'Hosting and your own address', body: 'We host the site, the images and the scripts. Your address is mfl.football/yourleague, and if your league has its own domain, we’ll use that instead.' },
	{ title: 'Your own AI', body: 'The beat reporter, the previews, the rankings and the historian run every week of the season.' },
	{ title: 'New skins every year', body: 'Each season you get a light skin and a dark skin made for your league, in new colors if you want them. Two holiday skins are included too: colors and decorations. Owners can make their own Halloween and Christmas logos in the logo tool, or we’ll draw them for an extra fee. Extra skins cost more.' },
	{ title: 'Your rules, kept current', body: 'New playoff format or a changed rule? Tell us and the site follows. Playing across several leagues? We handle the schedule and standings.' },
	{ title: 'The new features you ask for', body: 'Send ideas all year and we build them into your site. When another league’s idea would help yours, you get it too. See a bug? We fix it. Big changes land in the offseason.' },
];

/**
 * Tools built for the commissioner as part of the renewal (Brandon, 2026-12-30).
 * The limit is his: possible with MFL, no major extra cost. Anything past it is
 * considered, never promised.
 */
export const COMMISSIONER_TOOLS = [
	{ title: 'For example: the team logo tool', body: 'You set the look and share one link. Owners make a logo with their own AI, then see it checked for size and shown on real pages before they send it. You approve the ones you like.' },
	{ title: 'What’s your version?', body: 'Tell us the job that eats your time. If it’s possible with MFL and doesn’t bring a major new cost, we build the tool and it’s part of your renewal.' },
	{ title: 'The bigger asks', body: 'Some ideas need a new paid subscription or another major cost. Send those too. We consider every one, but we can’t guarantee them.' },
];

/** What happens when a league doesn't renew (Brandon, 2026-12-31). */
export const NOT_RENEWING: Array<{ title: string; body: string; links?: Array<{ href: string; label: string }> }> = [
	{
		title: 'You get 30 days’ notice',
		body: 'Nothing goes dark overnight. We tell you 30 days before the custom site turns off. Come back within a year and there’s no second setup fee.',
	},
	{
		title: 'What you keep',
		body: 'Your league, your owners and the history MFL stores all stay on MFL. The team logos your owners made are theirs. You’d go back to paying MFL for the league yourself. If we run your league across several MFL leagues, the combined history ends and each league keeps only its own.',
	},
	{
		title: 'What turns off',
		body: 'The custom site and its web address, live scoring, trade tools, your custom rules and pages, alerts and reminders, the AI and its articles, commissioner tools, new skins and support.',
	},
	{
		title: `Or step down for ${dollars(STEP_DOWN_PRICE_YEAR)} a year`,
		body: 'The custom site still turns off, but you keep the AI Beat Reporter posting on your MFL home page, with a link there to Ask the History. The price is per player pool, so a deluxe league with two pools pays for two. It isn’t available when we combine several MFL leagues into one site.',
		links: [
			{ href: '/ai-beat-reporter', label: 'AI Beat Reporter' },
			{ href: '/ask-the-history', label: 'Ask the History' },
		],
	},
];

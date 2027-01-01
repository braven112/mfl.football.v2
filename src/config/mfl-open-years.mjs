/**
 * The newest season MFL has actually opened for each league.
 *
 * A league's rollover date says when the new season MAY start; MFL decides when
 * it does ("the exact date is up to MFL", Brandon, 2026-12-31). Until MFL
 * creates the new league, every read, write and sign-in for that year is a 404,
 * so the league year stays on the last open one.
 *
 * src/data/mfl-open-years.json is written only by scripts/check-mfl-open-years.mjs
 * (Roster Sync). Committing it is what switches the site.
 */
import openYears from '../data/mfl-open-years.json' with { type: 'json' };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `year`, or the last open year while MFL has not opened `year` yet.
 *
 * Only for dates that have happened: a `?testDate=` preview of next March has no
 * MFL answer yet and shows the year its date says. An unlisted league is not
 * held, and a hold never goes back more than one season.
 *
 * @param {string} slug registry slug
 * @param {number} year the year the rollover date gives
 * @param {Date} date
 * @param {Record<string, number>} [years] injectable for tests
 */
export function holdForMfl(slug, year, date, years = openYears) {
  const open = years[slug];
  if (!open || open >= year || date.getTime() > Date.now() + DAY_MS) return year;
  return Math.max(open, year - 1);
}

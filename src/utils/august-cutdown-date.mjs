import { nflWeekStartIsoDate, pacificInstant, shiftIsoDate } from './nfl-week-starts.mjs';

const DEADLINE_PT = { hour: 20, minute: 45 };

function sundayOnOrAfter(isoDate) {
  const daysToSunday = (7 - new Date(`${isoDate}T00:00:00Z`).getUTCDay()) % 7;
  return shiftIsoDate(isoDate, daysToSunday);
}

// https://www.theleague.us/rules#important-dates
export function augustCutdownIsoDate(year) {
  const thirdSundayInAugust = sundayOnOrAfter(`${year}-08-15`);
  const firstSundayGame = sundayOnOrAfter(nflWeekStartIsoDate(year, 1));
  const threeWeeksBeforeFirstSundayGame = shiftIsoDate(firstSundayGame, -21);
  return threeWeeksBeforeFirstSundayGame > thirdSundayInAugust
    ? threeWeeksBeforeFirstSundayGame
    : thirdSundayInAugust;
}

/** The deadline day at local midnight, for calendar-day math. */
export function augustCutdownDay(year) {
  const [y, month, day] = augustCutdownIsoDate(year).split('-').map(Number);
  return new Date(y, month - 1, day);
}

/** The exact moment of the deadline, whatever timezone the server runs in. */
export function getAugustCutdownDate(year) {
  return pacificInstant(augustCutdownIsoDate(year), DEADLINE_PT);
}

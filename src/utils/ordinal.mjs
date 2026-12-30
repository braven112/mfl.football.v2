/**
 * "1st", "2nd", "11th", "23rd". The one copy: tests/ui-patterns.test.ts fails
 * on a file that spells the suffixes out again.
 *
 * @param {number} n
 * @returns {string}
 */
export function ordinal(n) {
  const rest = Math.abs(n) % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][rest % 10] ?? 'th'}`;
}

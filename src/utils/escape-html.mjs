/**
 * Escapes a value for an HTML string: text, or a quoted attribute.
 * Null and undefined become an empty string, because a raw feed record may
 * have no name and a throw here takes the whole client render down.
 *
 * @param {string | number | null | undefined} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

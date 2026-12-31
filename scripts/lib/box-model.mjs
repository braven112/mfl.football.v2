/**
 * Finds the CSS shape that pushes an element out of its box: full width plus
 * side padding or a border, with no `box-sizing: border-box`. The browser adds
 * the padding ON TOP of the 100%, so the element is wider than its parent.
 * A class that only sets the width is caught too when the padding comes from a
 * shared class beside it. Rule: docs/claude/rules/theming-and-assets.md
 * § "Full width stays inside its box". Guard: tests/box-model-guard.test.ts.
 */
import postcss from 'postcss';

const FULL = /(^|\s)100(%|vw|cqw|cqi)(\s|$)/;
const FULL_PROPS = new Set(['width', 'inline-size', 'min-width', 'min-inline-size', 'flex-basis', 'flex']);
/** The browser already draws these as border-box. */
const NATIVE_BORDER_BOX = new Set(['button', 'select', 'table']);

const isZero = (v) => v === undefined || /^(0([a-z%]+)?|none|auto|inherit|initial|unset)$/.test(v);

/** Does this declaration add width at the sides? */
export function addsWidth({ prop, value }) {
  const parts = postcss.list.space(value.replace(/\s*!important$/, ''));
  if (prop === 'padding') return !isZero(parts[1] ?? parts[0]) || !isZero(parts[3] ?? parts[1] ?? parts[0]);
  if (prop === 'border-width') return !isZero(parts[1] ?? parts[0]) || !isZero(parts[3] ?? parts[1] ?? parts[0]);
  if (/^padding-(left|right|inline(-start|-end)?)$/.test(prop)) return parts.some((p) => !isZero(p));
  if (/^border(-(left|right|inline(-start|-end)?))?(-width)?$/.test(prop)) return !parts.some((p) => isZero(p));
  return false;
}

/** The stylesheets in a file, padded so line numbers match the file. */
export function styleBlocks(file, src) {
  if (file.endsWith('.css')) return [src];
  // Only a tag that opens its own line is a stylesheet; `<style>` mid-line is prose or `set:html`.
  // Blank out frontmatter, HTML comments and scripts first: they mention it too.
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  const markup = src
    .replace(/^---\n[\s\S]*?\n---/, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, blank);
  return [...markup.matchAll(/(^[ \t]*<style\b(?:[^>]*[^/>])?>)([\s\S]*?)<\/style>/gm)].map((m) => blank(markup.slice(0, m.index + m[1].length)) + m[2]);
}

/** What a selector styles: the first class of its last part, or the bare tag; pseudo-elements stay separate. */
function subject(selector) {
  const last = selector
    .replace(/:(global|where|is)\(([^()]*)\)/g, '$2')
    .replace(/\([^()]*\)/g, '')
    .trim()
    .split(/\s*[>+~]\s*|\s+/)
    .pop();
  const pseudo = last.match(/::[\w-]+/)?.[0] ?? '';
  return (last.match(/\.[\w-]+/)?.[0] ?? last.match(/^[\w*-]+/)?.[0] ?? last) + pseudo;
}

/** Every subject in a file's CSS: does it go full width (and where), add side width, declare border-box? */
function boxes(file, src) {
  const seen = new Map();
  for (const block of styleBlocks(file, src)) {
    postcss.parse(block, { from: file }).walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && /keyframes$/.test(rule.parent.name)) return;
      for (const selector of rule.selectors) {
        const name = subject(selector);
        const box = seen.get(name) ?? { line: 0, wide: false, borderBox: false };
        seen.set(name, box);
        rule.each((d) => {
          if (d.type !== 'decl') return;
          if (d.prop === 'box-sizing') box.borderBox ||= d.value.startsWith('border-box');
          else if (FULL_PROPS.has(d.prop) && FULL.test(d.value)) box.line ||= d.source.start.line;
          else if (addsWidth(d)) box.wide = true;
        });
      }
    });
  }
  return seen;
}

/** Shared classes (`ui-card`, …) that add side width to whatever class sits next to them, without border-box. */
export function sharedWideClasses(file, src) {
  return [...boxes(file, src)].filter(([n, b]) => n.startsWith('.') && !n.includes('::') && b.wide && !b.borderBox).map(([n]) => n.slice(1));
}

/**
 * @param {string} file repo-relative path (decides .css vs embedded <style>)
 * @param {string} src
 * @param {Map<string, { tags: Set<string>, beside: Set<string> }>} [markup] from indexClasses
 * @param {string[]} [sharedWide] from sharedWideClasses
 * @returns {{ file: string, line: number, name: string }[]}
 */
export function findOverflowingBoxes(file, src, markup = new Map(), sharedWide = []) {
  return [...boxes(file, src)]
    .filter(([name, box]) => {
      if (!box.line || box.borderBox) return false;
      const used = name.startsWith('.') ? markup.get(name.slice(1)) : { tags: new Set([name]), beside: new Set() };
      if (!box.wide && !sharedWide.some((c) => used?.beside.has(c))) return false;
      return !(used?.tags.size && [...used.tags].every((t) => NATIVE_BORDER_BOX.has(t)));
    })
    .map(([name, box]) => ({ file, line: box.line, name }));
}

/** class name → the tags it is written on and the classes written beside it, over every markup file given. */
export function indexClasses(sources) {
  const index = new Map();
  for (const src of sources) {
    for (const [, tag, attrs] of src.matchAll(/<([a-z][a-z0-9]*)\b((?:[^>"'`]|"[^"]*"|'[^']*'|`[^`]*`|=>)*)>/g)) {
      const names = new Set(attrs.match(/[\w-]+/g) ?? []);
      for (const cls of names) {
        if (!index.has(cls)) index.set(cls, { tags: new Set(), beside: new Set() });
        const entry = index.get(cls);
        entry.tags.add(tag);
        for (const other of names) if (/^(cta|ui-)/.test(other)) entry.beside.add(other);
      }
    }
  }
  return index;
}

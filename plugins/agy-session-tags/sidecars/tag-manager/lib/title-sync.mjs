/**
 * Pure helpers for syncing [Tag] prefixes into Antigravity conversation titles.
 * Only strips leading [bracket] tokens that belong to known tag names so
 * unrelated prefixes like "[RFC]" or "[WIP]" are preserved intact.
 */

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function stripKnownTagPrefixes(title, knownTagNames = []) {
  if (typeof title !== 'string') return '';
  const names = [...new Set(
    (knownTagNames || [])
      .map((n) => (typeof n === 'string' ? n.trim() : ''))
      .filter(Boolean)
  )];
  if (names.length === 0) return title.trim();

  // Sort longest first so overlapping prefixes match deterministically.
  names.sort((a, b) => b.length - a.length);
  const pattern = new RegExp(
    `^(?:\\[(?:${names.map(escapeRegExp).join('|')})\\]\\s*)+`,
    'u'
  );
  return title.replace(pattern, '').trim();
}

export function applyTagPrefix(title, activeTagNames = [], knownTagNames = []) {
  const cleanActive = [...new Set(
    (activeTagNames || [])
      .map((n) => (typeof n === 'string' ? n.trim() : ''))
      .filter(Boolean)
  )];
  const allKnown = [...new Set([...(knownTagNames || []), ...cleanActive])];
  const baseTitle = stripKnownTagPrefixes(title || '', allKnown);

  if (cleanActive.length === 0) {
    return baseTitle;
  }

  const prefix = cleanActive.map((n) => `[${n}]`).join('');
  return baseTitle ? `${prefix} ${baseTitle}` : prefix;
}

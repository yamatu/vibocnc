/** Keys actually rendered in Markdown tables, excluding table separators. */
export function descriptionParameterKeys(description: string): Set<string> {
  const keys = new Set<string>();
  for (const line of description.split('\n')) {
    const match = line.match(/^\s*\|\s*([^|]+)\|\s*.+\|\s*$/);
    if (!match) continue;
    let key = match[1].replace(/[*_`]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (['productfamilyseries', 'productseries', 'familyseries'].includes(key)) key = 'series';
    if (key && key !== 'parameter') keys.add(key);
  }
  return keys;
}

export function normalizeDescriptionParameterKey(key: string): string {
  const normalized = key.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return ['productfamilyseries', 'productseries', 'familyseries'].includes(normalized) ? 'series' : normalized;
}

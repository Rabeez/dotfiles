import type { PaletteItem } from "./catalog.ts";

function subsequenceScore(query: string, target: string): number | null {
  let queryIndex = 0;
  let first = -1;
  let previous = -1;
  let gaps = 0;
  for (let index = 0; index < target.length && queryIndex < query.length; index += 1) {
    if (target[index] !== query[queryIndex]) continue;
    if (first === -1) first = index;
    if (previous !== -1) gaps += index - previous - 1;
    previous = index;
    queryIndex += 1;
  }
  return queryIndex === query.length ? 100 + first * 3 + gaps : null;
}

export function fuzzyScore(query: string, item: PaletteItem): number | null {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return 0;
  const label = item.label.toLowerCase();
  const haystack = `${label} ${item.description} ${item.category}`.toLowerCase();
  let total = 0;
  for (const token of normalized.split(/\s+/)) {
    if (label === token) total -= 20;
    else if (label.startsWith(token)) total += 5;
    else if (haystack.includes(token)) total += 20 + haystack.indexOf(token);
    else {
      const score = subsequenceScore(token, haystack);
      if (score === null) return null;
      total += score;
    }
  }
  return total;
}

export function filterPaletteItems(query: string, items: PaletteItem[]): PaletteItem[] {
  return items
    .map((item, index) => ({ item, index, score: fuzzyScore(query, item) }))
    .filter((entry): entry is { item: PaletteItem; index: number; score: number } => entry.score !== null)
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((entry) => entry.item);
}

import { readFile } from 'node:fs/promises';
import path from 'node:path';

// Obsidian uses case-insensitive prefix matches or slash-wrapped regular expressions.
export async function vaultSearchFilters(root) {
  let options;
  try {
    options = JSON.parse(await readFile(path.join(root, '.obsidian', 'app.json'), 'utf8'))?.userIgnoreFilters;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw Error('Could not read the vault’s search exclusions.', { cause:error });
  }
  if (!Array.isArray(options)) return [];
  return options.flatMap(pattern => {
    if (typeof pattern !== 'string' || !(pattern = pattern.trim())) return [];
    const source = /^\/.+\/$/s.test(pattern) ? pattern.slice(1,-1)
      : '^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try { return [new RegExp(source, 'i')]; } catch { return []; }
  });
}

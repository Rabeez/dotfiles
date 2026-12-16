import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {gather} from '../bin/obsidian-note-search.mjs';

test('vault excludes collection content without hiding similarly named topics or books', async () => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'obsidian-search-filters-'));
  try {
    for (const dir of ['.obsidian','books','discard']) await fs.mkdir(path.join(root,dir));
    const files=['Welcome.md','list.md','List analysis.md','neutral.md','books/Book.md','discard/Scratch.md'];
    await Promise.all(files.map(f=>fs.writeFile(path.join(root,f),'Content with enough searchable words.\n')));
    await fs.writeFile(path.join(root,'.obsidian','app.json'),JSON.stringify({userIgnoreFilters:['/^LIST\\.md$/','discard/','/[broken/']}));
    assert.deepEqual(new Set((await gather(root)).map(r=>r.file)),new Set(['List analysis.md','neutral.md','books/Book.md']));
    await fs.writeFile(path.join(root,'.obsidian','app.json'),'{');
    await assert.rejects(gather(root),/Could not read the vault/);
  } finally { await fs.rm(root,{recursive:true,force:true}); }
});

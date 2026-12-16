#!/usr/bin/env node
import { access, mkdir, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useInstallNode } from './runtime.mjs';
import { vaultSearchFilters } from './vault-filters.mjs';

useInstallNode();

const help = `Usage: obsidian-knowledge-graph [--vault PATH] index|paths|neighbors|node|search|bridges|communities [args]
Defaults to the current vault root. Paths hide ghosts unless you pass --include-ghosts after the two note names. External cache only; no vault writes.`;
const allowed = new Set(['index','paths','neighbors','node','search','bridges','communities']);

async function main(args) {
  let root = process.cwd();
  if (args[0] === '--vault') {
    if (!args[1]) throw Error('Supply a path after --vault.');
    root = path.resolve(args[1]);
    args = args.slice(2);
  }
  const [command='help', ...options] = args;
  if (['help','-h','--help'].includes(command)) { console.log(help); return; }
  if (!allowed.has(command)) throw Error(`Unsupported read-only command: ${command}`);
  if (options.some(a => /^--(?:vault-path|data-dir)(?:=|$)/.test(a))) throw Error('Use the wrapper’s --vault option; the index location is managed.');
  await access(path.join(root,'.obsidian')).catch(()=>{throw Error('Use --vault PATH or run from the root of an Obsidian vault.');});
  root = await realpath(root);
  const cache=process.env.OBSIDIAN_KNOWLEDGE_CACHE || path.join(os.homedir(),'.cache/obsidian-knowledge');
  const filters=(await vaultSearchFilters(root)).map(filter=>filter.source);
  // Do not reuse an index containing notes subsequently excluded from search.
  const key=createHash('sha256').update(JSON.stringify([root,filters])).digest('hex').slice(0,16);
  const db=path.join(cache,`graph-v3-${key}`);
  await mkdir(db,{recursive:true,mode:0o700});
  if (command!=='index' && !options.includes('--help')) {
    await access(path.join(db,'kg.db')).catch(()=>{throw Error('Index missing. First run obsidian-knowledge-graph index.');});
  }
  const modelDir=path.join(cache,'models');
  if ((command==='index' || (command==='search' && !options.includes('--fulltext'))) && !options.includes('--help')) {
    await access(modelDir).catch(()=>{throw Error('Offline encoder unavailable. Run obsidian-note-search --setup-model.');});
  }
  const ghosts = command==='paths' && options.includes('--include-ghosts');
  const forwarded = ghosts ? options.filter(o=>o!=='--include-ghosts') : options;
  const require=createRequire(import.meta.url);
  const tsx=path.join(path.dirname(require.resolve('tsx/package.json')),'dist/cli.mjs');
  const entry=fileURLToPath(new URL('../knowledge-graph/src/cli/index.ts',import.meta.url));
  const result=spawnSync(process.execPath,[tsx,entry,'--vault-path',root,'--data-dir',db,command,...forwarded],{
    encoding:'utf8',maxBuffer:16*1024*1024,
    env:{...process.env,OBSIDIAN_KNOWLEDGE_MODEL_CACHE:modelDir,OBSIDIAN_KNOWLEDGE_IGNORE:JSON.stringify(filters)},
  });
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status || result.signal) {
    if(result.stdout) process.stdout.write(result.stdout);
    process.exitCode=result.status||1;
    return;
  }
  if (command!=='paths' || forwarded.includes('--help')) { process.stdout.write(result.stdout); return; }
  const matches=JSON.parse(result.stdout);
  if (!Array.isArray(matches)) { console.log(JSON.stringify(matches,null,2)); process.exitCode=1; return; }
  const paths = matches.filter(m=>ghosts||m.nodes.every(n=>!n.startsWith('_stub/')));
  console.log(JSON.stringify(paths.sort((a,b)=>a.nodes.length-b.nodes.length),null,2));
}

main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});

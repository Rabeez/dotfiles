#!/usr/bin/env node
// Evidence retrieval only: offline embeddings + literal ranking, with exact vault citations.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { useInstallNode } from './runtime.mjs';
import { vaultSearchFilters } from './vault-filters.mjs';

useInstallNode();

const model = 'Xenova/all-MiniLM-L6-v2';
const cacheHome = process.env.OBSIDIAN_KNOWLEDGE_CACHE || path.join(os.homedir(), '.cache/obsidian-knowledge');
const skip = new Set(['_workflows', 'attachments', 'drawings', 'my-templates-folder', 'scripts']);
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const stop = new Set('a an and are as at be by can do does for from how i in is it of on or so that the this to use was what when where which who why with would you'.split(' '));
const terms = text => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(t => t.length > 1 && !stop.has(t));

export function segments(file, text) {
  const lines = text.split(/\r?\n/);
  let offset = 0;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) offset = end + 1;
  }
  const title = path.basename(file, '.md');
  let heading = '', start = offset, fence = '';
  const parts = [];
  const put = end => {
    let a = start, b = end;
    while (a < b && !lines[a].trim()) a++;
    while (a < b && !lines[b - 1].trim()) b--;
    if (a === b) return;
    const content = lines.slice(a, b).join('\n');
    const findText = `${title}${heading ? ' — ' + heading : ''}\n${content}`;
    if (terms(content).length >= 3) parts.push({file, title, heading, start: a + 1, end: b, content, findText});
  };
  let charCount = 0;
  for (let i = offset; i < lines.length; i++) {
    const line = lines[i];
    const tick = line.match(/^\s*(`{3,}|~{3,})/);
    if (tick && (!fence || tick[1][0] === fence[0])) fence = fence ? '' : tick[1];
    const h = !fence && line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (h) {
      put(i);
      heading = h[1] === title || line.startsWith('# ') ? '' : h[1];
      start = i + 1;
      charCount = 0;
      continue;
    }
    if (!fence && !line.trim() && charCount >= 610) {
      put(i);
      start = i + 1;
      charCount = 0;
      continue;
    }
    charCount += line.length + 1;
  }
  put(lines.length);
  return parts;
}

export async function gather(root, current = root, filters) {
  filters ??= await vaultSearchFilters(root);
  const parts = [];
  for (const entry of await fs.readdir(current, {withFileTypes:true})) {
    if (entry.name.startsWith('.') || skip.has(entry.name)) continue;
    const full = path.join(current, entry.name);
    const relative = path.relative(root, full).split(path.sep).join('/');
    if (entry.isDirectory()) parts.push(...await gather(root, full, filters));
    if (!entry.isFile() || !entry.name.endsWith('.md') || ['AGENTS.md','Welcome.md'].includes(entry.name)) continue;
    if (filters.some(filter => filter.test(relative))) continue;
    parts.push(...segments(relative, await fs.readFile(full, 'utf8')));
  }
  return parts.sort((a,b) => a.file.localeCompare(b.file) || a.start-b.start);
}

function keywordScores(parts, query) {
  const words = [...new Set(terms(query))];
  const docs = parts.map(p => terms(p.findText));
  const frequencies = Object.fromEntries(words.map(term => [term, docs.reduce((n,doc) => n + Number(doc.includes(term)), 0)]));
  const avg = docs.reduce((n,doc) => n + doc.length, 0) / (docs.length || 1);
  const k1 = 1.2, b = 0.75;
  return docs.map((doc, i) => words.reduce((score, term) => {
    const tf = doc.filter(w => w === term).length;
    const idf = Math.log1p((docs.length - frequencies[term] + 0.5) / (frequencies[term] + 0.5));
    const heading = terms(`${parts[i].title} ${parts[i].heading}`).includes(term);
    return score + idf * (tf * (k1 + 1) / (tf + k1 * (1 - b + b * doc.length / (avg || 1))) + 0.45 * heading);
  }, 0));
}

async function openEncoder(remote) {
  const {env, pipeline} = await import('@huggingface/transformers');
  env.cacheDir = path.join(cacheHome, 'models');
  env.allowRemoteModels = remote;
  // An explicit setup is the only operation that can fetch a model. It never reads notes.
  if (remote) {
    await fs.mkdir(env.cacheDir, {recursive:true, mode:0o700});
    env.remoteHost = 'https://huggingface.co/';
  }
  try {
    return await pipeline('feature-extraction', model, {
      dtype:'q8', device:'cpu', revision:'751bff37182d3f1213fa05d7196b954e230abad9',
    });
  } catch (error) {
    if (remote) throw error;
    throw Error(`Offline encoder unavailable. Run obsidian-note-search --setup-model or use --literal. ${error.message}`);
  }
}

async function readEmbeddings(root, parts, query) {
  const encode = await openEncoder(false);
  const embed = async texts => (await encode(texts, {pooling:'mean', normalize:true})).tolist();
  const cacheKey = path.join(cacheHome, `passages-v1-${sha(root).slice(0,16)}.json`);
  let previous = {};
  try { previous = JSON.parse(await fs.readFile(cacheKey,'utf8')); } catch (e) { if (!['ENOENT', undefined].includes(e.code)) throw e; }
  const hashes = parts.map(p => sha(p.findText));
  const missing = new Map();
  for (let i=0;i<parts.length;i++) if (previous[hashes[i]]?.length !== 384) missing.set(hashes[i], parts[i].findText);
  const entries = [...missing];
  for (let i=0;i<entries.length;i+=8) {
    const batch = entries.slice(i,i+8);
    const out = await embed(batch.map(([,text])=>text));
    batch.forEach(([key],j)=>{previous[key]=out[j];});
  }
  const kept = Object.fromEntries([...new Set(hashes)].map(key=>[key,previous[key]]));
  if (entries.length || Object.keys(previous).length !== Object.keys(kept).length) {
    await fs.mkdir(cacheHome,{recursive:true,mode:0o700});
    const tmp = `${cacheKey}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(kept), {mode:0o600});
    await fs.rename(tmp,cacheKey);
  }
  const [q] = await embed([query]);
  return hashes.map(key => kept[key].reduce((sum, value, j)=>sum+value*q[j], 0));
}

export async function search(root, query, {literal=false, limit=5}={}) {
  const parts = await gather(root);
  if (!parts.length) return [];
  const kw = keywordScores(parts, query);
  const sem = literal ? null : await readEmbeddings(root, parts, query);
  const order = scores => scores.map((s,i)=>[i,s]).filter(([,s])=>s>0).sort((a,b)=>b[1]-a[1]);
  const lexical = new Map(order(kw).slice(0,40).map(([i],r)=>[i,1/(12+r)]));
  const vectors = new Map(sem ? order(sem).slice(0,40).map(([i],r)=>[i,1/(12+r)]) : []);
  const rank = parts.map((_,i)=>({i,score:literal ? kw[i] : ((lexical.get(i) || 0) + 1.3*(vectors.get(i) || 0))}));
  const counts = new Map();
  return rank.filter(r=>r.score>0).sort((a,b)=>b.score-a.score).filter(({i})=>{
    const p=parts[i], n=counts.get(p.file) || 0;
    if (n>=2) return false;
    counts.set(p.file,n+1);
    return true;
  }).slice(0,limit).map(({i})=>{
    const {file, heading, start, end, content} = parts[i];
    const safeHeading = heading.replace(/\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => label || target);
    const citation = `[[${file.slice(0,-3)}${safeHeading ? '#'+safeHeading : ''}]]`;
    return {citation,file,heading,start,end,excerpt:content,keyword:+kw[i].toFixed(2),similarity:sem ? +sem[i].toFixed(3) : null};
  });
}

async function main(args) {
  if (args.length === 1 && args[0] === '--setup-model') {
    const encoder = await openEncoder(true);
    await encoder.dispose();
    console.log('Local MiniLM model ready. Searches run offline.');
    return;
  }
  if (!args.length || args.includes('--help')) {
    console.log('Usage: obsidian-note-search [--literal] [--json] [--limit 5] [--vault PATH] "your question"\n       obsidian-note-search --setup-model\nDefaults to the current directory. Returns exact vault excerpts and citations, not generated answers.');
    return;
  }
  let root = process.cwd(), limit = 5, literal = false, json = false;
  const rest=[];
  for(let i=0;i<args.length;i++) {
    const a=args[i];
    if(a==='--literal') literal=true;
    else if(a==='--json') json=true;
    else if(a==='--limit') limit=Number(args[++i]);
    else if(a==='--vault') root=path.resolve(args[++i]);
    else if(a.startsWith('--')) throw Error(`Unknown option ${a}`);
    else rest.push(a);
  }
  if (!rest.join(' ').trim() || !Number.isInteger(limit) || limit<1 || limit>25) throw Error('Supply a query and a limit from 1 to 25.');
  await fs.access(path.join(root,'.obsidian')).catch(()=>{throw Error('Use --vault PATH or run from the root of an Obsidian vault.');});
  const results=await search(await fs.realpath(root),rest.join(' '),{literal,limit});
  if (json) { console.log(JSON.stringify(results,null,2)); return; }
  if (!results.length) { console.log('No matching passages. Try shorter terms or synonyms.'); return; }
  if (!literal && Math.max(...results.map(r => r.similarity)) < 0.22) {
    console.log('These matches look weak. The vault may not cover this question.\n');
  }
  for (const r of results) console.log(`${r.citation}  ${r.file}:${r.start}-${r.end}\n${r.excerpt.split('\n').map(s=>'> '+s).join('\n')}\n`);
  console.log('Search candidates, not verified answers. Open the notes and check their sources.');
}

if (process.argv[1] && await fs.realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
}

import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, lstatSync, mkdirSync, rmdirSync, writeFileSync, renameSync, unlinkSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export const bucket = 'main-bucket-for-lifetime';
export const key = 'Bookmarks/live/helium.xbel';
const roots = [['bookmark_bar', 'Bookmarks Bar'], ['other', 'Other Bookmarks'], ['synced', 'Mobile Bookmarks']];
const browsers = [
  ['helium', 'Helium', 'net.imput.helium'],
  ['chrome', 'Google Chrome', 'Google/Chrome'],
  ['canary', 'Google Chrome Canary', 'Google/Chrome Canary'],
  ['brave', 'Brave Browser', 'BraveSoftware/Brave-Browser'],
  ['edge', 'Microsoft Edge', 'Microsoft Edge'],
  ['chromium', 'Chromium', 'Chromium'],
];
const home = homedir();
const state = join(home, 'Library/Application Support/dotfiles-bookmarks');
const marker = /^<!-- dotfiles-source:([a-z]+\/(?:Default|Profile [0-9]+)) -->$/m;
const lastPath = join(state,'last-published.json');
const usage = 'Usage: backup bookmarks [--preview | --apply] [--browser SOURCE] [--force-browser] [--allow-empty]';

export function args(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; ++i) {
    const flag = argv[i];
    if (['--apply', '--preview', '--dry-run'].includes(flag) && !opt.mode) opt.mode = flag;
    else if (flag === '--browser' && !opt.source && /^[a-z]+(?:\/(?:Default|Profile [0-9]+))?$/.test(argv[i+1] ?? '')) opt.source = argv[++i];
    else if (flag === '--force-browser' && !opt.force) opt.force = true;
    else if (flag === '--allow-empty' && !opt.empty) opt.empty = true;
    else throw Error(usage);
  }
  return opt;
}

function privateFile(path) {
  const st = lstatSync(path);
  if (!st.isFile() || (st.mode & 0o077) || st.uid !== process.getuid()) throw Error('Bookmark credentials must be a user-owned private file.');
  return JSON.parse(readFileSync(path, 'utf8'));
}

function lastLocalSource() {
  if (!existsSync(lastPath)) return null;
  const {source} = privateFile(lastPath);
  if (!/^[a-z]+\/(?:Default|Profile [0-9]+)$/.test(source)) throw Error('Invalid local last-published source; no overwrite.');
  return source;
}

function remember(source) {
  const tmp = `${lastPath}.${randomBytes(12).toString('hex')}`;
  writeFileSync(tmp,JSON.stringify({source}),{mode:0o600,flag:'wx'});
  try { renameSync(tmp,lastPath); } catch (error) { unlinkSync(tmp); throw error; }
}

function installed() {
  const result = [];
  for (const [id, name, data] of browsers) {
    if (!['/Applications', join(home, 'Applications'), '/System/Applications'].some(p => existsSync(join(p, name+'.app')))) continue;
    const dir = join(home, 'Library/Application Support', data);
    if (!existsSync(join(dir, 'Local State'))) continue;
    const info = JSON.parse(readFileSync(join(dir, 'Local State'), 'utf8')).profile?.info_cache ?? {};
    for (const profile of Object.keys(info).filter(p => /^(Default|Profile [0-9]+)$/.test(p))) {
      const path = join(dir, profile);
      if (['Bookmarks','AccountBookmarks'].some(f => existsSync(join(path, f)))) result.push({id: `${id}/${profile}`, name, path});
    }
  }
  return result;
}

function choose(items, previous, explicit) {
  if (!items.length) throw Error('No supported installed browser profiles with bookmark files were found.');
  if (explicit) {
    const matches = items.filter(s => s.id === explicit || s.id.startsWith(explicit+'/'));
    if (matches.length !== 1) throw Error('Select an unambiguous --browser: '+items.map(s => s.id).join(', '));
    return matches[0];
  }
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw Error('No interactive picker; pass --browser SOURCE.');
  const ordered = [...items].sort((a,b) => Number(b.id===previous)-Number(a.id===previous));
  const labels = ordered.map(s => `${s.name} (${s.id})`);
  const pick = spawnSync('gum', ['choose', '--header', 'Choose local browser and profile', ...labels], {stdio:['inherit','pipe','inherit'], encoding:'utf8'});
  if (pick.error) throw Error('Install gum or pass --browser SOURCE.');
  if (pick.status !== 0) return null;
  const selected = ordered[labels.indexOf(pick.stdout.trim())];
  if (!selected) throw Error('Unknown picker selection.');
  return selected;
}

export async function capture(source, {read=exportTree, wait=delay}={}) {
  // Chromium persists bookmark changes asynchronously. Require two matching
  // reads of the saved tree, rather than treating a running browser as unsafe.
  let previous = read(source);
  for (let attempt=0; attempt<3; attempt++) {
    await wait(750);
    const next = read(source);
    if (next.content === previous.content) return next;
    previous = next;
  }
  throw Error('Saved bookmarks are changing; pause edits briefly and rerun. No upload.');
}

export function guard(previous, selected, opt, count) {
  if (previous && selected !== previous && !opt.force) throw Error(`BROWSER CHANGE BLOCKED: ${previous} → ${selected}. This would replace the entire cloud root. Review the source and pass --force-browser to switch.`);
  if (!count && !opt.empty) throw Error('EMPTY ROOT BLOCKED: pass --allow-empty only to intentionally clear the cloud root.');
}

function xml(value) {
  if (typeof value !== 'string' || /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(value)) throw Error('Unsupported XML character in bookmark export; no upload.');
  return value.replace(/[&<>"'\t\n\r]/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;','\t':'&#9;','\n':'&#10;','\r':'&#13;'}[x]));
}

export function exportTree(source) {
  const stores = ['Bookmarks','AccountBookmarks'].flatMap(f => {
    let doc;
    try { doc = JSON.parse(readFileSync(join(source.path,f),'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return []; throw Error(`Could not read a valid ${f} file.`); }
    if (!doc.roots || Object.keys(doc.roots).length !== roots.length || roots.some(([r]) => doc.roots[r]?.type !== 'folder' || !Array.isArray(doc.roots[r].children))) throw Error('Unrecognized Chromium bookmark roots; no upload.');
    return [[f,doc.roots]];
  });
  if (!stores.length) throw Error('No bookmark files remain for this source.');
  let max = 0, count = 0;
  const used = new Set();
  function id(stable) {
    const n = createHash('sha256').update(`${source.id}\0${stable}`).digest().readUIntBE(0,6);
    if (!n || used.has(n)) throw Error('Duplicate or colliding bookmark identifiers; no upload.');
    used.add(n);
    max = Math.max(max,n);
    return n;
  }
  function emit(node, store) {
    const stable = node.guid || node.id;
    if (typeof stable !== 'string' || !stable) throw Error('A bookmark has no stable ID; no upload.');
    const n = id(`${store}\0${stable}`);
    const title = `<title>${xml(node.name)}</title>`;
    if (node.type === 'folder' && Array.isArray(node.children)) return `<folder id="${n}">${title}${node.children.map(x=>emit(x,store)).join('')}</folder>`;
    if (node.type !== 'url' || !node.url) throw Error('Unrecognized bookmark node; no upload.');
    ++count;
    return `<bookmark id="${n}" href="${xml(node.url)}">${title}</bookmark>`;
  }
  const body = roots.map(([r,title]) => `<folder id="${id(r)}"><title>${title}</title>${stores.map(([f,doc]) => doc[r].children.map(n=>emit(n,f)).join('')).join('')}</folder>`).join('\n');
  return {count, content:`<?xml version="1.0" encoding="UTF-8"?>\n<xbel version="1.0">\n<!--- highestId :${max}: for Floccus bookmark sync -->\n<!-- dotfiles-source:${source.id} -->\n${body}\n</xbel>\n`};
}

const derive = (pass,salt) => pbkdf2Sync(pass,salt,250000,32,'sha256');
export function seal(content,pass) {
  const salt = randomBytes(64).toString('hex'), iv = randomBytes(16);
  const aes = createCipheriv('aes-256-gcm',derive(pass,salt),iv);
  return JSON.stringify({salt,ciphertext:Buffer.concat([iv,aes.update(content,'utf8'),aes.final(),aes.getAuthTag()]).toString('base64')});
}
export function unseal(payload,pass) {
  try {
    const {salt,ciphertext} = JSON.parse(payload);
    if (!/^[0-9a-f]{128}$/.test(salt)) throw Error();
    const b = Buffer.from(ciphertext,'base64');
    const aes = createDecipheriv('aes-256-gcm',derive(pass,salt),b.subarray(0,16));
    aes.setAuthTag(b.subarray(-16));
    return Buffer.concat([aes.update(b.subarray(16,-16)),aes.final()]).toString('utf8');
  } catch { throw Error('Cloud file is not readable with this passphrase; no overwrite.'); }
}

async function request(url, options, action) {
  const response = await fetch(url, {...options, redirect:'error', signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw Error(`${action} failed (HTTP ${response.status}). No automatic retry.`);
  return response;
}

export function scope(auth,bucketId) {
  const a = auth.apiInfo.storageApi, allowed = a.allowed;
  if (!allowed || allowed.namePrefix !== key || allowed.buckets?.length !== 1 || !allowed.buckets.some(b => b.id === bucketId && b.name === bucket) || !['readFiles','listFiles','writeFiles'].every(c=>allowed.capabilities.includes(c)) || allowed.capabilities.some(c=>!['readFiles','listFiles','writeFiles'].includes(c))) throw Error('B2 publisher key is not restricted to the exact bookmark path and allowed capabilities.');
  return a;
}

async function connect(config) {
  const auth = await (await request('https://api.backblazeb2.com/b2api/v4/b2_authorize_account', {headers:{Authorization:`Basic ${Buffer.from(`${config.id}:${config.secret}`).toString('base64')}`}}, 'Authorize B2 bookmark key')).json();
  const a = scope(auth,config.bucketId);
  const api = async (name,data) => (await request(`${a.apiUrl}/b2api/v4/${name}`, {method:'POST',headers:{Authorization:auth.authorizationToken,'Content-Type':'application/json'},body:JSON.stringify(data)}, name)).json();
  const download = async id => (await request(`${a.downloadUrl}/b2api/v4/b2_download_file_by_id?fileId=${encodeURIComponent(id)}`, {headers:{Authorization:auth.authorizationToken}}, 'Download bookmark version')).text();
  return {
    async versions() {
      const page = await api('b2_list_file_versions',{bucketId:config.bucketId,prefix:key,maxFileCount:40});
      return {files:page.files.filter(f=>f.fileName===key && f.action==='upload'), more:!!page.nextFileName};
    },
    async version(id) {
      const f = await api('b2_get_file_info',{fileId:id});
      if (f.bucketId!==config.bucketId || f.fileName!==key) throw Error('Version does not belong to this bookmark object.');
      return download(id);
    },
    async current() {
      const {files} = await api('b2_list_file_names',{bucketId:config.bucketId,prefix:key,maxFileCount:1});
      if (files[0]?.fileName !== key) return null;
      return {id: files[0].fileId, raw:await download(files[0].fileId)};
    },
    async upload(raw) {
      const {uploadUrl, authorizationToken} = await api('b2_get_upload_url',{bucketId:config.bucketId});
      const result = await (await request(uploadUrl,{method:'POST',headers:{Authorization:authorizationToken,'Content-Type':'application/octet-stream','X-Bz-File-Name':encodeURIComponent(key),'X-Bz-Content-Sha1':createHash('sha1').update(raw).digest('hex')},body:raw}, 'Upload encrypted root')).json();
      if (result.fileName !== key || await download(result.fileId) !== raw) throw Error('Upload not verified; inspect B2 versions before retrying.');
      return result.fileId;
    }
  };
}

const restoreUsage = 'Usage: restore bookmarks [--preview | --apply] [--version ID]';
export function recoveryOptions(argv) {
  const opt = {};
  for (let i=0; i<argv.length; i++) {
    const flag = argv[i];
    if (['--apply','--preview','--dry-run'].includes(flag) && !opt.mode) opt.mode=flag;
    else if (flag==='--version' && !opt.version && /^[A-Za-z0-9_-]{1,250}$/.test(argv[i+1] ?? '')) opt.version=argv[++i];
    else throw Error(restoreUsage);
  }
  if (opt.mode==='--apply' && !opt.version) throw Error('Select an explicit --version ID from the recovery preview before applying.');
  return opt;
}

export function importHtml(content) {
  if (!content.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<xbel version="1.0">\n') || !content.match(marker) || /<!DOCTYPE|<!ENTITY/i.test(content)) throw Error('Not a bookmark publisher document.');
  const stylesheet = fileURLToPath(new URL('./recovery.xsl',import.meta.url));
  const prefix = spawnSync('brew',['--prefix','libxslt'],{encoding:'utf8'});
  if (prefix.status!==0 || !prefix.stdout.trim()) throw Error('Install Homebrew libxslt for bookmark recovery.');
  const converted = spawnSync(join(prefix.stdout.trim(),'bin/xsltproc'),['--nonet',stylesheet,'-'],{input:content,encoding:'utf8',maxBuffer:32*1024*1024});
  if (converted.error?.code==='ENOENT') throw Error('Install Homebrew libxslt for bookmark recovery.');
  if (converted.status!==0 || !converted.stdout.includes('<DL>')) throw Error('Could not validate and convert the recovered XBEL.');
  return '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n'+converted.stdout;
}

function confirm(prompt) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw Error('Apply requires interactive confirmation.');
  const result = spawnSync('gum',['confirm','--default=no',prompt],{stdio:'inherit'});
  if (result.error) throw Error('Install gum for apply confirmation.');
  return result.status===0;
}

async function recover(opt, remote, config) {
  if (!opt.version) {
    const {files,more} = await remote.versions();
    if (!files.length) { console.log('No published bookmark versions found.'); return; }
    for (const f of files) console.log(`${new Date(f.uploadTimestamp).toISOString()}  ${f.fileId}`);
    if (more) console.log('Showing uploads in the newest B2 page; find older version IDs in Backblaze.');
    console.log('Preview a version with --version ID.');
    return;
  }
  const content = unseal(await remote.version(opt.version),config.passphrase);
  const html = importHtml(content);
  console.log(`Source: ${content.match(marker)[1]}; ${(content.match(/<bookmark id=/g) ?? []).length} bookmarks. No browser profiles will change.`);
  if (opt.mode!=='--apply' || !confirm('Save a private local recovery copy?')) return;
  const output = mkdtempSync(join(state,'restore-'));
  try {
    writeFileSync(join(output,'bookmarks.xbel'),content,{mode:0o600,flag:'wx'});
    writeFileSync(join(output,'bookmarks.html'),html,{mode:0o600,flag:'wx'});
  } catch (error) { rmSync(output,{recursive:true,force:true}); throw error; }
  console.log(output);
}

async function main() {
  const [operation,...argv] = process.argv.slice(2);
  if (!['backup','restore'].includes(operation)) throw Error(usage);
  if (argv.some(a=>['--help','-h'].includes(a))) { console.log(operation==='restore'?restoreUsage:usage); return; }
  const opt = operation==='restore'?recoveryOptions(argv):args(argv);
  const config = privateFile(join(state,'publisher.json'));
  if (!['id','secret','bucketId','passphrase'].every(k=>typeof config[k]==='string' && config[k].length)) throw Error('Incomplete publisher configuration.');
  const remote = await connect(config);
  if (operation==='restore') return recover(opt,remote,config);
  const current = await remote.current();
  const prior = current ? unseal(current.raw,config.passphrase) : null;
  const cloudSource = prior?.match(marker)?.[1];
  if (current && !cloudSource) throw Error('Cloud root is not owned by this publisher; no overwrite.');
  const previous = cloudSource ?? lastLocalSource();
  const source = choose(installed(),previous,opt.source);
  if (!source) return;
  if (previous && previous!==source.id) guard(previous,source.id,opt,1);
  const snapshot = await capture(source);
  guard(previous,source.id,opt,snapshot.count);
  console.log(`${source.name} (${source.id}): ${snapshot.count} bookmarks → ${bucket}/${key}`);
  if (snapshot.content === prior) { console.log('Cloud already matches; no new version needed.'); return; }
  if (opt.mode !== '--apply') { console.log('Preview only. --apply replaces the entire cloud tree; prior B2 versions are kept.'); return; }
  if (!confirm('Replace the entire cloud bookmark root with this local snapshot?')) return;
  const lock = join(state,'publish.lock');
  try { mkdirSync(lock,{mode:0o700}); } catch { throw Error('Another publisher is active or left a publish.lock directory. Check before removing it.'); }
  try {
    if ((await remote.current())?.id !== current?.id || (await capture(source)).content !== snapshot.content) throw Error('Local or cloud bookmarks changed after preview; rerun.');
    const version = await remote.upload(seal(snapshot.content,config.passphrase));
    if ((await remote.current())?.id !== version) throw Error('Cloud root changed after upload; inspect versions.');
    try { remember(source.id); } catch { console.warn('Cloud replacement verified, but could not save the local last-source fallback.'); }
    console.log('Encrypted cloud root replaced and verified. Local bookmarks untouched.');
  } finally { rmdirSync(lock); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(e => {
  const message = e.code === 'ENOENT' ? 'Bookmark publisher is not configured; see the bookmarks guide.' : e.message;
  console.error(process.stderr.isTTY ? `\x1b[31;1m${message}\x1b[0m` : message);
  process.exitCode = 1;
});

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// better-sqlite3 must run under the Node that installed the global package,
// even when a shell (or Pi) puts a different fnm Node first on PATH.
export function useInstallNode() {
  const directory = path.dirname(fileURLToPath(import.meta.url));
  const modules = path.resolve(directory,'../..');
  const lib = path.dirname(modules);
  if (path.basename(modules)!=='node_modules' || path.basename(lib)!=='lib') return;
  let node;
  try { node=fs.realpathSync(path.join(path.dirname(lib),'bin','node')); }
  catch (error) { if (error.code==='ENOENT') return; throw error; }
  if (node===fs.realpathSync(process.execPath)) return;
  const result=spawnSync(node,process.argv.slice(1),{stdio:'inherit'});
  if (result.error) throw result.error;
  if (result.signal) process.kill(process.pid,result.signal);
  process.exit(result.status??1);
}

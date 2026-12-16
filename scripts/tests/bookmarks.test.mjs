import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { args, bucket, capture, exportTree, guard, importHtml, key, recoveryOptions, scope, seal, unseal } from '../backup_system/bookmarks/backup.mjs';

const folder = (id,name,children=[]) => ({type:'folder',id,name,children});
const url = (id,name,address) => ({type:'url',id,name,url:address});
function chromium(bar=[],other=[],mobile=[]) {
  return {roots:{bookmark_bar:folder('1','bar',bar),other:folder('2','other',other),synced:folder('3','mobile',mobile)}};
}

test('switching browser or profile and empty root each require their own override', () => {
  assert.throws(()=>guard('helium/Default','canary/Default',{},1), /BROWSER CHANGE BLOCKED.*--force-browser/);
  assert.throws(()=>guard('helium/Default','helium/Profile 2',{},1), /BROWSER CHANGE BLOCKED/);
  assert.throws(()=>guard('helium/Default','canary/Default',{force:true},0), /EMPTY ROOT BLOCKED/);
  assert.doesNotThrow(()=>guard('helium/Default','canary/Default',{force:true,empty:true},0));
  assert.throws(()=>args(['--preview','--apply']), /Usage/);
  assert.throws(()=>args(['--browser','../../bad']), /Usage/);
});

test('export preserves order, empty folders, duplicates, roots, and emits only the new local tree', () => {
  const path = mkdtempSync(join(tmpdir(),'bookmarks-test-'));
  try {
    const source = {path,id:'helium/Default'};
    const write = (name,content) => writeFileSync(join(path,name),JSON.stringify(content));
    write('Bookmarks',chromium([folder('4','Empty'), url('5','A & B','https://example.org/?a=1&b=2'),url('6','Deleted','https://example.org/old')],[url('7','Other','https://example.org/')],[url('8','Mobile','https://example.org/m')]));
    write('AccountBookmarks',chromium([url('5','A & B','https://example.org/?a=1&b=2')]));
    const first = exportTree(source);
    assert.equal(first.count,5);
    assert.match(first.content, /Empty.*A &amp; B.*Deleted.*A &amp; B/);
    const ids = [...first.content.matchAll(/ id="(\d+)"/g)].map(m=>m[1]);
    assert.equal(ids.length,new Set(ids).size);
    assert.match(first.content, /Bookmarks Bar.*\n.*Other Bookmarks.*\n.*Mobile Bookmarks/);
    write('Bookmarks',chromium([url('5','A & B','https://example.org/?a=1&b=2'),folder('4','Empty')]));
    const second = exportTree(source);
    assert.equal(second.count,2);
    assert.match(second.content, /A &amp; B.*Empty/);
    assert.doesNotMatch(second.content, /example.org\/old/);
    assert.equal(unseal(seal(second.content,'secret'),'secret'),second.content);
    const html = importHtml(second.content);
    assert.match(html, /<H3>Bookmarks Bar<\/H3>/);
    assert.match(html, /A &amp; B/);
    assert.equal((html.match(/<A /g) ?? []).length,2);
    assert.throws(()=>importHtml(second.content.replace('<xbel','<!DOCTYPE a><xbel')),/Not a bookmark/);
    assert.throws(()=>unseal(seal(second.content,'secret'),'wrong'),/no overwrite/);
    assert.throws(()=>unseal(second.content,'secret'),/no overwrite/);
    writeFileSync(join(path,'AccountBookmarks'),'{');
    assert.throws(()=>exportTree(source), /valid AccountBookmarks/);
  } finally { rmSync(path,{recursive:true,force:true}); }
});

test('open-browser capture retries changing saved trees and fails closed when unstable', async () => {
  const readSequence = (values) => () => ({content:values.shift()});
  const wait = async () => {};
  assert.deepEqual(await capture({}, {read:readSequence(['old','new','new']),wait}), {content:'new'});
  await assert.rejects(capture({}, {read:readSequence(['a','b','c','d']),wait}), /changing.*No upload/);
});

test('restore cannot apply without a selected version', () => {
  assert.throws(()=>recoveryOptions(['--apply']), /explicit --version/);
  assert.throws(()=>recoveryOptions(['--version','../../bad']), /Usage/);
  assert.deepEqual(recoveryOptions(['--version','4_example','--apply']),{version:'4_example',mode:'--apply'});
});

test('publisher refuses unrestricted, oversized, or destructive credentials', () => {
  const a = {apiInfo:{storageApi:{allowed:{namePrefix:key,buckets:[{id:'safe',name:bucket}],capabilities:['readFiles','writeFiles','listFiles']}}}};
  const variant = props => ({apiInfo:{storageApi:{allowed:{...a.apiInfo.storageApi.allowed,...props}}}});
  assert.doesNotThrow(()=>scope(a,'safe'));
  for (const p of [{namePrefix:'Bookmarks/'},{namePrefix:null},{buckets:null},{capabilities:['readFiles','writeFiles','listFiles','deleteFiles']}]) assert.throws(()=>scope(variant(p),'safe'),/restricted/);
});

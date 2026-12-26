import {selectCanonical304Source} from './sealed-canonical304-source-fixture.mjs';
import {beforeArchiveMove,beforeAuditChanges} from './archived-week-comparisons.mjs';
// Test-only input comparison. Never evaluate the reconstructed text. The
// retained source includes the removed private fixture path and retired rules.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const sha=value=>createHash('sha256').update(value).digest('hex');
const bytes=readFileSync(new URL('./weekly-comparison-history.json.gz',import.meta.url));
assert.equal(sha(bytes),'2826cd59c62621262486980b41d61a1932a454a312c9f714bc5b6db8e9ff1d22');
const doc=JSON.parse(gunzipSync(bytes,{maxOutputLength:128*1024}));
assert.equal(doc.runtime,false);
const records=new Map(doc.changes.map(r=>[r.path,r]));
assert.equal(records.size,9);
export function checkedWeeklyFiles(files){
 const copy={...files};
 for(const [path,value] of Object.entries(files))copy[path]=beforeArchiveMove(path,value,true);
 for(const [path,row] of records){
  if(path==='src/static-weekly-schedule-verifier.js')continue;
  const checked=copy[path];
  assert.equal(sha(checked),row.current,'Current weekly input: '+path);
  copy[path]=previousWeeklyText(path,checked);
 }
 return copy;
}
// Exact source comparisons only. Never import, write or run the old tests.
const comparisons=readFileSync(new URL('./checkout-test-comparisons.json',import.meta.url));
assert.equal(sha(comparisons),'b711d405ae5a63303e4726c40006aa70fc026e29c19f7b134d4e5d7234796382');
const checkoutTests=new Map(Object.entries(JSON.parse(comparisons)));
export function previousTestText(path,text){
 if(path==='scripts/static-weekly-lunch-fused-seed-construction-tests.mjs')
  return beforeAuditChanges(path,text,false);
 const row=checkoutTests.get(path);
 if(!row||sha(text)!==row.current)return text;
 const lines=text.toString().match(/[^\n]*\n|[^\n]+$/g);
 for(const [start,count,old] of row.undo)lines.splice(start,count,...old);
 const prior=lines.join('');
 assert.equal(sha(prior),row.original,'Exact previous test: '+path);
 return prior;
}
// The two test drivers moved in two commits. Check the full live bytes
// and the intermediate driver before reversing the single preview import.
const previewDrivers=new Map([
 ['scripts/static-weekly-operation-deadline-tests.mjs','bc957a1c8254c764b55b4b7eb3d127da1b56064ac59f2a0da44dfbee7970a790'],
 ['scripts/static-weekly-recurring-morning-integration-tests.mjs','9a904f68f802ffc62569c197c82b76522d1d258621fd8104b6be4518182f97ff']
]);
export function beforePreviewRelocation(path,source){
 assert.ok(previewDrivers.has(path));
 const moved=beforeArchiveMove(path,source,true);
 const marker="await import('./fixtures/historical-recurring-preview.mjs')";
 assert.equal(moved.split(marker).length,2);
 const prior=moved.replace(marker,"await import('../src/static-weekly-recurring-preview.js')");
 assert.equal(sha(prior),previewDrivers.get(path),'Original driver before preview relocation');
 return prior;
}
export function previousWeeklyText(path,text){
 if(path==='scripts/static-weekly-lunch-fused-seed-construction-tests.mjs')
  return beforeAuditChanges(path,text,true);
 if(previewDrivers.has(path))return beforePreviewRelocation(path,text);
 if(path==='src/static-weekly-schedule-compiler-worker.js')return selectCanonical304Source(path,text);
 text=beforeArchiveMove(path,text);
 text=previousTestText(path,text);
 const row=records.get(path);
 if(!row||sha(text)!==row.current)return text;
 const lines=text.match(/[^\n]*\n|[^\n]+$/g);
 let limit=lines.length;
 for(const [start,count,old] of row.edits){
  assert.ok(start>=0 && count>=0 && start+count<=limit);
  lines.splice(start,count,old);
  limit=start;
 }
 const previous=lines.join('');
 assert.equal(sha(previous),row.previous,'Complete weekly predecessor required');
 return previous;
}

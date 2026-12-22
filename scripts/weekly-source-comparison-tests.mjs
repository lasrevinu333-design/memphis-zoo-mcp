import {weeklyInputPath,beforeArchiveMove,comparisonInputs} from './fixtures/archived-week-comparisons.mjs';
// Test only. Compare bytes without starting any worker, API or database.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyReminderTimingSourceInputs} from './fixtures/reminder-timing-source-successor.mjs';
import {verifyCurrentDepartureProofInputs} from './fixtures/current-departure-source-successor.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
// Only the reviewed checkout can stand in for a historical comparison.
for(const path of comparisonInputs){
 const text=readFileSync(join(root,weeklyInputPath(path)),'utf8');
 const previous=beforeArchiveMove(path,text,true);
 assert.notEqual(text,previous);
 for(const altered of [previous,text+'\n']){
  assert.throws(()=>beforeArchiveMove(path,altered,true),/Current scheduling input changed/);
  assert.equal(beforeArchiveMove(path,altered),altered);
 }
}
const timing=verifyReminderTimingSourceInputs(root);
const departure=verifyCurrentDepartureProofInputs(root);
assert.equal(departure.runtime_admission,false);
assert.equal(departure.SQL_executed,false);
const fixture='scripts/fixtures/weekly-source-comparison.json.gz';
const {changes}=JSON.parse(gunzipSync(readFileSync(join(root,fixture)),{maxOutputLength:1024*1024}));
assert.equal(timing.weeklyCompared,changes.length);
const temp=mkdtempSync(join(tmpdir(),'week-source-'));
try{
 // Copy only comparison inputs. Avoid duplicating builds and dependency trees.
 const history=name=>JSON.parse(readFileSync(join(root,'scripts/fixtures/'+name+'.json')));
 const original=history('reminder-timing-source-successor');
 const paths=new Set([fixture,'scripts/fixtures/reminder-timing-source-successor.json',
  ...[...original.modified,...original.added,...changes].map(r=>r.path)]);

 const retired='scripts/prepare-approved-manual-release-packet.mjs';
 assert.equal(paths.delete(retired),true);
 for(const p of [...paths].map(weeklyInputPath)){
  mkdirSync(dirname(join(temp,p)),{recursive:true});
  copyFileSync(join(root,p),join(temp,p));
 }
 assert.deepEqual(verifyReminderTimingSourceInputs(temp),timing);
 let rejected=0;
 for(const {path,edits} of changes){
  const file=join(temp,weeklyInputPath(path)),text=readFileSync(file,'utf8');
  const checked=beforeArchiveMove(path,text,true);
  const lines=checked.match(/[^\n]*\n|[^\n]+$/g);
  for(const [start,count,old] of edits)lines.splice(start,count,old);
  for(const forged of [text+'\n',lines.join(''),...(text===checked?[]:[checked])]){
   writeFileSync(file,forged);
   assert.throws(()=>verifyReminderTimingSourceInputs(temp),/Current scheduling input changed/);
   rejected++;
  }
  writeFileSync(file,text);
 }
 const sample=weeklyInputPath(changes[0].path);
 rmSync(join(temp,sample));
 assert.throws(()=>verifyReminderTimingSourceInputs(temp),{code:'ENOENT'});rejected++;
 symlinkSync(join(root,sample),join(temp,sample));
 assert.throws(()=>verifyReminderTimingSourceInputs(temp));rejected++;
 rmSync(join(temp,sample));
 copyFileSync(join(root,sample),join(temp,sample));
 writeFileSync(join(temp,retired),'duplicate');
 assert.throws(()=>verifyReminderTimingSourceInputs(temp));rejected++;
 rmSync(join(temp,retired));
 assert.deepEqual(verifyReminderTimingSourceInputs(temp),timing);
 writeFileSync(join(temp,fixture),'incomplete');
 assert.throws(()=>verifyReminderTimingSourceInputs(temp));rejected++;
 console.log(JSON.stringify({compared:changes.length,rejected,profiles:departure.profiles,
  owningInputs:departure.current_inputs,SQL:false,live:false}));
}finally{rmSync(temp,{recursive:true,force:true});}

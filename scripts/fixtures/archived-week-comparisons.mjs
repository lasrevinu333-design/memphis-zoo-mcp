// Historical tests only. Reconstruct the exact inputs for earlier source
// comparisons in memory. The running schedule never imports this module.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const digest=value=>createHash('sha256').update(value).digest('hex');
const data=readFileSync(new URL('./archived-week-comparisons.json.gz',import.meta.url));
assert.equal(digest(data),'ee08e04f5a00252a570fc6f8e2f2a242caa5a8bbc3e55afc84c67cde9b34e29e');
const {changes,packet}=JSON.parse(gunzipSync(data,{maxOutputLength:256*1024}));
export const packetFiles=Object.freeze(packet);
export const comparisonInputs=Object.freeze(Object.keys(changes));
const adapter='src/static-weekly-recurring-staffing-adaptation.js';
export function weeklyInputPath(path){
 if(/^src\/static-weekly-recurring-(morning-solver|phase-authority|week-commitment|repair-basis)\.js$/.test(path))
  return 'scripts/fixtures/schedule-history/'+path.slice(4);
 if(path==='config/schedules/manual-approved-20261030/owner-start-correction-20261113.json')
  return 'scripts/fixtures/schedule-history/manual-approved-20261030/owner-start-correction-20261113.json';
 return path==='src/approved-manual-week.js'?'scripts/fixtures/historical-manual-week.mjs':path;
}
export function beforeArchiveMove(path,value,requireCurrent=false){
 if(!Object.hasOwn(changes,path))return value;
 const row=changes[path];
 // The original adapter contained two independent sections. Only a byte
 // match across both halves may enter the historical comparison.
 const input=path===adapter?value.toString('utf8')+readFileSync(new URL(
  './schedule-history/static-weekly-recurring-staffing-adaptation.js',import.meta.url),'utf8'):value;
 if(requireCurrent)assert.equal(digest(input),row.current,'Current scheduling input changed: '+path);
 else if(digest(input)!==row.current)return value;
 const lines=input.toString('utf8').match(/[^\n]*\n|[^\n]+$/g)??[];
 for(const [start,count,original] of row.undo)lines.splice(start,count,original);
 const prior=lines.join('');
 assert.equal(digest(prior),row.original,'Original schedule comparison: '+path);
 return prior;
}

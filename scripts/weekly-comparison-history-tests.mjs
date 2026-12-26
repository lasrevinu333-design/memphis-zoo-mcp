// Only compare historical bytes. Never load an old schedule as a working week.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {readRuntimeSuccessorInputs,validateRuntimeSuccessorInputs} from './fixtures/scheduler-runtime-source-successor.mjs';
import {beforeArchiveMove,comparisonInputs} from './fixtures/archived-week-comparisons.mjs';
import {previousWeeklyText} from './fixtures/weekly-comparison-history.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const inputs=readRuntimeSuccessorInputs(root);
const digest=text=>createHash('sha256').update(text).digest('hex');
const result=validateRuntimeSuccessorInputs(inputs);
assert.equal(result.status,'PASS');
let rejected=0;
for(const [path,source] of Object.entries(inputs)){
 const prior=previousWeeklyText(path,source);
 if(prior===source)continue;
 const reason=(comparisonInputs.includes(path)?'Current scheduling input changed: ':'Current weekly input: ')+path;
 const refused=error=>error.code==='ERR_ASSERTION'&&error.message.split('\n')[0]===reason;
 assert.throws(()=>validateRuntimeSuccessorInputs({...inputs,[path]:prior}),refused);
 assert.throws(()=>validateRuntimeSuccessorInputs({...inputs,[path]:source+'\n'}),refused);
 rejected+=2;
}
assert.equal(rejected,22);
const verifier=readFileSync(new URL('../src/static-weekly-schedule-verifier.js',import.meta.url),'utf8');
assert.equal(digest(verifier),'427601ed119023b17684347aa28b550d129168d92cf7e81bb3f21ae8e4e738aa');
assert.equal(digest(previousWeeklyText('src/static-weekly-schedule-verifier.js',verifier)),
 '1700488fafa6e7683aed9ba11e1d6b0eb9800ed4a19d2713410a987417bfcabf');
assert.equal(digest(beforeArchiveMove('scripts/fixtures/historical-staffing.mjs',readFileSync(new URL('./fixtures/historical-staffing.mjs',import.meta.url)),true)),
 '4a6a96a258d9b1f2c8f039dc51145b2b4b834b6140d3b645f819cb9a778212d5');
console.log(JSON.stringify({status:'PASS',rejected,verifier:true,production:false}));

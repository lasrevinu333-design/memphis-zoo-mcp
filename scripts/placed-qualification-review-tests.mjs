// Source-only selection. No database, operator, receipt or activation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {qualificationReview,verifyQualificationReview} from './placed-qualification-review.mjs';
import {prepareRegularWeekPlan,readRegularWeekPlan} from './regular-week-plan.mjs';
import {prepareViewerPlan,readViewerPlan} from './viewer-plan.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const encode=x=>Buffer.from(JSON.stringify(x)+'\n');
const review=qualificationReview(),bytes=encode(review);
assert.equal(review.schema,'custodial.placed-qualification.review.v1');
assert.equal(review.scope,'SOURCE_ONLY');
assert.equal(review.version,null);
for(const key of ['recoveryQualified','executionAuthorized','production_mutation_authorized'])assert.equal(review[key],false);
assert.deepEqual(review.routines.map(r=>r.step),[3,2,7,17,9,10]);
assert.equal(Object.keys(review.readers).length,6);
assert.ok(review.routines.every(r=>r.prior!==r.after));
assert.deepEqual(verifyQualificationReview(bytes),review);
console.log('PASS exact six function predecessors and inverses, six source bindings, review only',sha(bytes),bytes.length);
const sql=readFileSync(new URL('../'+review.proposal,import.meta.url),'utf8');
assert.equal(sha(sql),review.sha256);
assert.doesNotMatch(sql,/^\s*(?:grant|revoke|alter|drop|insert|update|delete|truncate)\b/im);
for(const gate of ['regular_week_writer_ready()','manual_lunch_admission_proofs','static_weekly_staffing_commands',
 'i.incumbency_id=z.incumbency_id','conf.request_json','conf.receipt_json','proof.canonical_source','qualifiedHireIds',
 'FOR SHARE OF e','qualificationDigest','placedQualifications','restrictedSlotIds','regular_hire_placements',
 'inc.effective_end>next_day+6','inc.effective_end>p_date','prior','pg_get_functiondef(f.oid)=amended']){
 assert.ok(sql.includes(gate),gate);
}
assert.equal(sql.match(/>least\(/g).length,2);
console.log('PASS source checks for existing-proof and pending-work stops, provenance and dated limits');
const manager=prepareRegularWeekPlan(),viewer=prepareViewerPlan();
for(const [key,plan,open] of [['manager',manager,readRegularWeekPlan],['viewer',viewer,readViewerPlan]]){
 assert.equal(sha(plan),review.predecessor[key].planSha256);
 assert.ok(encode(open(plan)).equals(plan));
 assert.throws(()=>open(bytes),/plan mismatch/);
 assert.throws(()=>verifyQualificationReview(plan));
}
console.log('PASS original Manager and Viewer selections remain exact and cannot exchange roles with this review');
assert.throws(()=>qualificationReview('activate'));
for(const edit of [r=>r.executionAuthorized=true,r=>r.routines.reverse(),r=>r.routines.pop(),
 r=>r.predecessor.manager=r.predecessor.viewer,r=>r.readers['src/regular-week-service.js']='0'.repeat(64)]){
 const drift=structuredClone(review);
 edit(drift);
 assert.throws(()=>verifyQualificationReview(encode(drift)),/Qualification review mismatch/);
}
console.log('PASS refused activation, reordered or omitted patch, swapped predecessor and changed implementation');

#!/usr/bin/env node
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {COVERALL_STARTS_AT_ABSENCE_NUMBER,partitionCustodialAbsences} from '../src/custodial-coverage-policy.js';
// OC24-01 supersedes the earlier third-absence formula. Historical SQL remains
// unchanged; the forward migration retires its RPC rather than rewriting history.
assert.equal(COVERALL_STARTS_AT_ABSENCE_NUMBER,null);
for(let n=0;n<=9;n++){
 const ids=Array.from({length:n},(_,i)=>'employee-'+i);
 assert.deepEqual(partitionCustodialAbsences([...ids,...ids]),{triggered:false,absentCount:n,
  orderedAbsentEmployeeIds:ids,internallyRedistributedEmployeeIds:ids,coverAllEmployeeIds:[]});
}
const api=readFileSync(new URL('../src/schedule-api.js',import.meta.url),'utf8');
assert.doesNotMatch(api,/app_apply_coverall_assignment_policy_v2|publishCoverAllSlotsForDate|rebalanceCoverAllAssignments|sch_generate_daily_schedule|coverall_slots_publish/);
assert.ok(api.includes('router.post("/coverall/slots", requireSchedulePin, retiredScheduleGeneration);'));
const router=readFileSync(new URL('../src/static-weekly-control-plane-runtime.js',import.meta.url),'utf8');
for(const path of ['coverall-options','coverall-prepare']){
 assert.ok(router.includes('/static-weekly/staffing-commands/:operationId/'+path+'", requireManagerCoverAll, namedSchedulerManager'));
}
const migration=readFileSync(new URL('../supabase/migrations/20260924161004_owner_oc24_cleaning_and_inspection_boundaries.sql',import.meta.url),'utf8');
assert.match(migration,/CoverAll must be added manually through an accepted dated schedule/);
assert.match(migration,/revoke all on function public\.app_apply_coverall_assignment_policy_v2\(jsonb\) from public,anon,authenticated,service_role/);
console.log('OC24_MANUAL_COVERALL_POLICY_PASS');

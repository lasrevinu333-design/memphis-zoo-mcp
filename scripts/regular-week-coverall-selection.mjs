import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {createApprovedManualCoverAllManagement} from '../src/approved-manual-coverall-management.js';
installStaticWeeklySha256HexAccelerator(s=>createHash('sha256').update(s).digest('hex'));
const basis=JSON.parse(readFileSync(0)),{operationId,managerId}=basis;
const id=n=>'10000000-0000-4000-8000-'+String(n+1000).padStart(12,'0');
assert.equal(operationId,id(936));
const actor={managerId,managerName:'Synthetic Manager A'};
const manager={credential_id:id(200),device_id:'fixture-200',access_level:'full_access'};
let chosen;
const service=createApprovedManualCoverAllManagement({transaction:fn=>fn({}),lockAuthority:async()=>{},requireManager:(m,action)=>{
 assert.equal(m,manager);assert.equal(action,'manage_coverall');return actor;
},call:async(client,fn,args)=>{
 if(fn==='static_weekly_read_coverall_manager_basis'){
  assert.deepEqual(args,[managerId,operationId,id(200),'fixture-200','full_access']);
  return structuredClone(basis);
 }
 assert.equal(fn,'static_weekly_prepare_coverall_choice');chosen=args[0];
 assert.deepEqual(args.slice(1),[id(200),'fixture-200','full_access']);
 return {state:'PREPARING',operationId,choiceId:chosen.choiceId,choiceDigest:chosen.choiceDigest};
},prepareStaffingCommand:async()=>({operationId})});
const input={operationId,manager};
const options=await service.getApprovedManualCoverAllOptions(input);
assert.equal(options.vendorBooked,false);
assert.equal(options.days.length,1);
const [o]=options.days;
assert.equal(o.actualHoursEditable,true);
assert.equal(o.capacities.length,1);
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(-2));
const clock=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');
const start=minutes(o.replacement.shift.start),end=minutes(o.replacement.shift.end)-45;
const shift={start:clock(start),end:clock(end)};
let helper,lunch;
for(const offset of [0,15,-15,30,-30]){
 const left=Math.round((start+end-60)/30)*15+offset;
 lunch={start:clock(left),end:clock(left+60)};
 helper=o.lunchCoverers.find(h=>h.shift.start<=lunch.start&&h.shift.end>=lunch.end&&
  (h.lunch.start>=lunch.end||h.lunch.end<=lunch.start));
 if(helper)break;
}
assert.ok(helper);
const day={service_date:o.serviceDate,capacity_id:o.capacities[0].capacityId,shift,lunch,
 lunch_coverer_slot_id:helper.slotId,confirmation_reference:'Synthetic confirmed hours',actual_hours_confirmed:true};
const prepare=d=>service.prepareApprovedManualCoverAllStaffing({...input,request:{choice_id:id(970),days:[d]}});
for(const altered of [{actual_hours_confirmed:false},{capacity_id:id(333)},{lunch_coverer_slot_id:id(337)},
 {lunch:{...lunch,end:lunch.start}},{service_date:'2028-06-15'},{confirmation_reference:' '}])
 await assert.rejects(prepare({...day,...altered}));
assert.equal(chosen,undefined);
const result=await prepare(day);
assert.equal(result.coverallChoice.choiceDigest,chosen.choiceDigest);
assert.equal(chosen.contractorBooked,false);
assert.equal(chosen.vendorApprovalClaimed,false);
assert.deepEqual(chosen.canonicalSemanticBody,basis.originalCommand.semanticBody);
writeFileSync(Number(process.argv[2]),JSON.stringify(chosen));
console.log('PASS Manager selects one confirmed partial shift, refuses six altered requests, no booking',JSON.stringify({shift,lunch,helpers:o.lunchCoverers.length}));

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {getEventReferenceData} from '../src/events-api.js';
import {createManualEventOperation} from '../src/auth/manual-events-operation.mjs';
import {sharedEventFeed} from '../src/shared-events-feed.js';

const id=n=>'77000000-0000-4000-8000-'+String(n).padStart(12,'0');
const hash=value=>createHash('sha256').update(value).digest('hex');
const groupId=id(1),eventId=id(2),venueId=id(3);
const manager={auth_mode:'custodial_leadership_pin',actor_kind:'CUSTODIAL_LEADERSHIP_COHORT',role:'ops_manager',
  read_only:false,owner:false,custodial_management_admin:true,identity_assurance:'SELF_ASSERTED_NAME',individual_identity_verified:false,
  manager_id:id(4),credential_id:id(5),claimed_manager_id:id(6),device_id:'fixture',
  permissions:{schema:'custodial.manager-permissions.v1',read:true,owner:false,custodialManagementAdmin:true,policyVersion:1}};
const references={};
await getEventReferenceData(async sql=>{
  const rows=sql.includes('custodial_place_event_venue_overlay')?[{overlay:{venues:[{venue_id:venueId,mapping_status:'UNMAPPED',event_eligible:true}]}}]:
    sql.includes('from public.event_venues ev')?[{venue_id:venueId,location_group_id:groupId,eligible_event_venue:true,display_name:'Fixture Venue'}]:
    sql.includes('from public.location_groups lg')?[{location_group_id:groupId,group_name:'Fixture Venue',eligible_event_venue:true}]:[];
  references[hash(sql)]=rows;return rows;
});
const originals=new Map();let saves=0;
const client={async query(sql,args){
  if(!args)return{rows:[]};
  const [, , ,kind,body]=args,input=JSON.parse(body);
  let result;
  if(kind==='references')result=references;
  if(kind==='status')result=originals.get(input.operation_id)||{state:'OUTCOME_UNKNOWN',operation_id:input.operation_id};
  if(kind==='save'){
    assert.equal(input.event_id,saves===0?null:eventId);saves++;
    result={state:'SAVED',operation_id:input.operation_id,request_digest:input.request_digest,
      event:{...input.record,id:eventId,revision:saves,place_admissible:true,audience_scope:'all_working_employees'}};
    originals.set(input.operation_id,result);
  }
  assert.ok(result,kind);return {rows:[{result}]};
},release(){}};
const operate=createManualEventOperation({database:{async connect(){return client;}},service:{async authenticateManagerSessionToken(){return {managerSession:manager};}},
  verifyTransaction:async(_c,ctx)=>({policy_version:1,claimed_account_id:manager.claimed_manager_id,request_id:ctx.leadershipRequestId,
    identity_assurance:'SELF_ASSERTED_NAME',individual_identity_verified:false})});
for(const [index,title] of ['Zoo Date Night','Field Notes: Area 51 – Location, Location!'].entries()){
  const event_id=index?eventId:null;
  const record={operation_id:id(index+10),event_name:title,event_scope:'SINGLE_VENUE',primary_venue_id:venueId,
    location_group_id:groupId,source_text:null,source_format:'manual_form',event_date:'2026-11-23',start_time:'10:00',end_time:'12:00',
    ...(index?{expected_revision:1}:{})};
  const input={kind:'save',event_id,record,request_digest:hash(JSON.stringify({event_id,record}))};
  const saved=await operate({input});assert.equal(saved.event.event_name,title);
  const original=await operate({input:{kind:'status',operation_id:record.operation_id}});
  assert.deepEqual(saved,original);
  for(const employeeId of [null,id(9)]){
    assert.equal(sharedEventFeed([original.event],{employeeId,now:new Date('2026-11-23T10:00Z')}).rows[0].name,title);
  }
}
assert.equal(saves,2);assert.equal(originals.get(id(10)).event.event_name,'Zoo Date Night');
console.log('Passed create, revision-bound edit, original status and shared manager/employee projections with literal title words and punctuation.');

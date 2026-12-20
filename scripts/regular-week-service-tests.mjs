import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {canonicalAuthorityInput} from '../src/static-weekly-schedule-program.js';
import {readApprovedManualWeek} from '../src/approved-manual-week.js';
import {readAcceptedSevenManualWeek} from '../src/accepted-seven-manual-week.js';
import {currentManualVersion} from '../src/accepted-manual-week-selection.js';
import {prepareApprovedManualSourceDraft} from '../src/approved-manual-source-draft.js';
import {withApprovedManualFixtureCapacities} from './fixtures/approved-manual-capacity-source.mjs';
import {createHash} from 'node:crypto';
import {IncomingMessage,ServerResponse} from 'node:http';
import {createOpsManagerSession} from '../src/auth/shared-access-auth.js';
import {createStaticWeeklyControlPlaneRuntime} from '../src/static-weekly-control-plane-runtime.js';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';

const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const env={NODE_ENV:'test',SUPABASE_URL:'https://vacancy-review.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',
  OPS_MANAGER_SESSION_SECRET:'synthetic-vacancy-review-secret-0123456789'};
const manager={manager_id:id(51),display_name:'Fixture Manager',roles:['OPS_MANAGER','CUSTODIAL_MANAGER'],
  active:true,is_system_principal:false,system_key:'eric_custodial_manager'};
const credentialId=id(53),deviceId='fixture-device';
const session=createOpsManagerSession({credentialId,deviceId,manager,authMode:'trusted_device',accessLevel:'full_access',maximumAccessLevel:'full_access',env});
let revoked=false;
const store={async find(){return {credential_id:credentialId,device_id:deviceId,max_access_level:'full_access',
  created_at:new Date(Date.now()-60000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),
  revoked_at:revoked?new Date().toISOString():null,manager_id:manager.manager_id,manager};}};

installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const week=readAcceptedSevenManualWeek(readApprovedManualWeek()), origin='2026-12-23', date='2027-01-05';
const draft=prepareApprovedManualSourceDraft({week,referenceBytes:readFileSync(new URL('../'+week.referenceBindings.reference.path,import.meta.url))});
const fixture=withApprovedManualFixtureCapacities(draft.sourceDraft);
const people=new Map(week.referenceBindings.people.map(person=>[person.slotId,person]));
const ordinary=fixture.slots.filter(s=>!s.contractorCapacity&&!people.has(s.id)).map(s=>s.id).sort();
assert.equal(ordinary.length,2);
for(const slot of fixture.slots){
 const person=people.get(slot.id);
 slot.incumbencies=person?[{personId:person.employeeId,displayName:person.approvedName,effectiveStart:origin,effectiveEnd:null}]:[];
}
fixture.version.vacantSlotIds=ordinary;
const base=canonicalAuthorityInput(currentManualVersion(week,fixture.version),fixture.slots,[],fixture.proximity,origin);
Object.assign(base.version,{id:id(2),publicationId:id(3),status:'published',effectiveStart:origin});
const parent={sourceId:id(1),versionId:id(2),publicationId:id(3),effectiveStart:origin};
const rows=base.slots.map((s,i)=>({slotId:s.id,label:s.label,slotCode:'FIX'+i,incumbencies:s.incumbencies.map(r=>({...r,incumbencyId:id(300+i)}))}));
for(let i=0;i<13;i++)rows.push({slotId:id(100+i),label:'Earlier position '+i,slotCode:'HIST'+i,incumbencies:[]});
const original={schema:'custodial.manual-live-roster-readback.v1',serviceDate:origin,authorityRevision:41,
 parentPublication:parent,rosterSlots:rows,employees:week.referenceBindings.people.map(p=>({employeeId:p.employeeId,displayName:p.approvedName,active:true,hasMessenger:true}))};
let eligible=[],roster,auth,publication;const calls=[];
function reset(){
 roster=structuredClone(original);
 auth={source_id:id(1),compiler_input:structuredClone(base)};
 publication={source_id:id(1),version_id:id(2),publication_id:id(3),compiler_input:structuredClone(base),authority_revision:41};
}
const at=slotId=>roster.rosterSlots.find(row=>row.slotId===slotId);
const binding=(ordinal,start,end=null)=>({personId:id(900+ordinal),incumbencyId:id(700+ordinal),displayName:'Synthetic incumbent '+ordinal,effectiveStart:start,effectiveEnd:end});
const choices={schema:'custodial.approved-manual-activation-options.v2',serviceDate:origin,authorityRevision:41,choices:[],active:null};
const database={async connect(){return {async query(sql,args){
 calls.push(sql);
 let result;
 if(sql.includes('custodial_action_actor_v1')){
  assert.deepEqual(args,[manager.manager_id,credentialId,deviceId,'full_access','write']);
  result={manager_id:manager.manager_id,credential_id:credentialId,device_id:deviceId,owner:true};
 }else if(sql.includes('static_weekly_read_manual_activation_roster'))result=roster;
 else if(sql.includes('static_weekly_list_coverall_activation_choices'))result=choices;
 else if(sql.includes('static_weekly_read_regular_hires')){
   result={schema:'custodial.regular-hires.v1',managerId:args[0],effectiveStart:args[1],serviceDate:origin,
     ...parent,effectiveStart:args[1],authorityRevision:41,hires:eligible};
 }
 else if(sql.includes('static_weekly_v3_read_authority_source')){assert.deepEqual(args,[id(1)]);result=auth;}
 else if(sql.includes('static_weekly_v3_read_publication_source')){
  assert.equal(args[0],id(3));
  result=structuredClone(publication);result.compiler_input.serviceDate=args[1];
  const frame=new Date(Date.parse(origin)+Math.floor((Date.parse(args[1])-Date.parse(origin))/604800000)*604800000).toISOString().slice(0,10);
  const end=new Date(Date.parse(frame)+604800000).toISOString().slice(0,10);
  for(const slot of result.compiler_input.slots)slot.incumbencies=(at(slot.id)?.incumbencies??[]).filter(r=>r.effectiveStart<end&&(!r.effectiveEnd||r.effectiveEnd>frame)).map(({incumbencyId,...r})=>r);
  result.compiler_input.version.vacantSlotIds=result.compiler_input.slots.filter(s=>!s.contractorCapacity&&!s.incumbencies.length).map(s=>s.id).sort();
 }else assert.match(sql,/^(?:begin$|set local |select public\.custodial_begin_application_mutation\(\)|select pg_catalog\.pg_advisory_xact_lock|commit$|rollback$)/);
 return {rows:[{result}]};
 },release(){}};},async end(){}};
const cp=createStaticWeeklyControlPlane({database,shutdownCompiler:async()=>{}});
const runtime=createStaticWeeklyControlPlaneRuntime({env,database,controlPlane:cp,datedTransitionController:null,trustedDeviceStore:store,
 supabase:{async rpc(){throw Error('Unexpected external operation');}}});
// In-memory HTTP handler, with no listening socket or external database.
async function get(query='',token=session.token){
 const req=new IncomingMessage(null),res=new ServerResponse(req);
 req.url='/static-weekly/regular-week'+query;req.method='GET';req.complete=true;
 req.headers=token?{authorization:'Bearer '+token}:{};
 return new Promise((resolve,reject)=>{
  res.json=body=>{res.emit('finish');resolve({status:res.statusCode,...body});};
  runtime.app.handle(req,res,reject);
 });
}

try{
 reset();
 const request=()=>get('?effective_start='+date);
 const missing=await get();assert.notEqual(missing.status,200);
 assert.notEqual((await get('?effective_start='+date,'')).status,200);
 const baseline=await request();assert.equal(baseline.status,200,JSON.stringify(baseline).slice(0,250));
 const seed=baseline.data;
 assert.equal(seed.people.length,7);assert.equal(seed.plan.days.length,7);
 assert.equal(seed.binding.publicationId,id(3));assert.equal(seed.binding.authorityRevision,41);
 assert.ok(!JSON.stringify(seed).includes('incumbencies'));
 const body=s=>({schema:'custodial.regular-week-draft.v1',binding:s.binding,effectiveStart:date,sourceDigest:s.sourceDigest,
  people:s.people.map(({id,name})=>({id,name})),plan:structuredClone(s.plan)});
 const verify=request=>cp.checkRegularWeek({manager:{manager_id:seed.binding.managerId,manager_display_name:'Test'},request});
 const draft=body(seed);draft.plan.days[3].shifts.find(s=>s.id===peopleByName('Kathy')).relief=null;
 function peopleByName(name){return seed.people.find(p=>p.name.startsWith(name)).id;}
 const reply=await verify(draft);
 assert.equal(reply.gaps.length,6);assert.equal(reply.published,false);assert.equal(reply.assignments,323);
 for(const change of [b=>b.binding={...b.binding,authorityRevision:42},b=>b.binding={...b.binding,managerId:id(59)},
   b=>b.people.pop(),b=>b.plan.days[0].shifts[0].id=id(900),b=>b.sourceDigest='a'.repeat(64),b=>b.plan.days[0].shifts.pop(),b=>b.published=true]){
  const bad=structuredClone(draft);change(bad);await assert.rejects(verify(bad));
 }
 // A count of people, assignments or gaps cannot establish a whole week.
 assert.deepEqual(reply.areaMinutes,{total:100020,assigned:99660,uncovered:360});
 const cleared=body(seed),emptyDay=cleared.plan.days[3];
 emptyDay.shifts=[];
 for(const rows of Object.values(emptyDay.areas))for(const row of rows)row.owner=null;
 const uncovered=await verify(cleared);
 const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
 const lost=Object.values(seed.plan.days[3].areas).reduce((n,rows)=>
  n+minutes(seed.windows[3].end)-minutes(rows[0].start),0);
 assert.equal(uncovered.counts[3],0);assert.equal(uncovered.gaps.length,23);
 assert.deepEqual(uncovered.areaMinutes,{total:100020,assigned:100020-lost,uncovered:lost});
 const split=body(seed),sections=split.plan.days[0].areas.TETON;
 sections.splice(1,0,{start:'06:00',owner:null},{start:'06:15',owner:sections[0].owner},
  {start:'06:25',owner:null},{start:'06:45',owner:sections[0].owner});
 const divided=await verify(split);
 assert.deepEqual(divided.gaps.map(g=>[g.date,g.area,g.start,g.end]),[
  ['2027-01-11','TETON','06:00','06:15'],['2027-01-11','TETON','06:25','06:45']]);
 assert.deepEqual(divided.areaMinutes,{total:100020,assigned:99985,uncovered:35});
 console.log('PASS 100020 area-minutes, six lunch gaps, 23 unstaffed areas and split gaps with retained coverage');
 // The date is a Tuesday. Monday is the last day under review, normally
 // off for this employee. The first inactive date is exclusive.
 const extra=body(seed),addId=peopleByName('Kathy');
 const assigned=extra.plan.days[0].shifts;
 assert.ok(!assigned.some(s=>s.id===addId));
 assigned.push({id:addId,start:'07:00',end:'16:00',lunch:'11:00',relief:null});
 for(const area of ['WEST_ADMIN','EAST_ADMIN'])extra.plan.days[0].areas[area][0].owner=addId;
 assert.equal((await verify(extra)).counts[0],7);
 const position=seed.people.find(p=>p.id===addId).position;
 const onFile=()=>roster.employees.find(e=>e.employeeId===addId);
 const leaves=()=>at(position).incumbencies[0];
 leaves().effectiveEnd='2027-01-11';
 const closed=body((await request()).data);
 closed.plan=extra.plan;
 await assert.rejects(verify(closed),{code:'regular_week_basis_changed'},'An added shift cannot outlast the appointment');
 reset();
 leaves().effectiveEnd='2027-01-12';
 const finalDay=body((await request()).data);finalDay.plan=extra.plan;
 assert.equal((await verify(finalDay)).counts[0],7);
 reset();
 for(const alter of [()=>onFile().active=false,()=>onFile().displayName='Different person',
   ()=>roster.employees.push({...onFile()}),()=>roster.employees.splice(roster.employees.indexOf(onFile()),1)]){
  alter();await assert.rejects(verify(extra),{code:'regular_week_basis_changed'});reset();
 }
 console.log('PASS added shift on employment boundary, prior day, inactive, renamed, duplicate and absent staff records');
 for(const n of [0,1]){
  eligible.push({hireId:id(800+n),employeeId:id(810+n),slotId:ordinary[n],displayName:'New employee '+n,effectiveStart:date});
  const res=await request();assert.equal(res.status,200);assert.equal(res.data.people.length,8+n);
  await assert.rejects(verify(draft));
  const candidate=body(res.data),day=candidate.plan.days[0],hire=eligible[n];
  day.shifts.push({id:hire.employeeId,start:'08:00',end:'17:00',lunch:'12:00',relief:peopleByName('Karen')});
  day.areas.EXPO[0].owner=hire.employeeId;
  const checked=await verify(candidate);
  assert.equal(checked.counts[0],7);assert.equal(checked.published,false);
 }
 eligible[1].slotId=eligible[0].slotId;assert.notEqual((await request()).status,200);
 eligible=[];roster.authorityRevision++;assert.notEqual((await request()).status,200);
 console.log('PASS manager-only effective week, altered source, stale edits, exact gaps and appointed hires');
}finally{await cp.close();}

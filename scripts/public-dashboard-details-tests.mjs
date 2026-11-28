import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import {once} from 'node:events';
import {installLeadershipHttpRoutes} from '../src/leadership-bootstrap.js';
import {installPublicDashboardDetails,publicDashboardDetails,publicOperationsDetails,readPublicSchedule} from '../src/public-dashboard-details.js';
const secret='MUST_NOT_LEAVE_SERVER';
const now=new Date('2026-11-09T18:00:00Z');
const row={location_id:'98000000-0000-4000-8000-000000000001',location_name:'West Admin',latest_employee_name:'Karen Robinson',
  status_code:'okay',services_performed:['Full cleaning services'],latest_original_completion:{credential_id:secret},token:secret,notes:secret};
const summary={meta:{contracts:{dashboard:'dashboard.v1'},generated_at:now.toISOString(),token:secret},snapshot:{open_ticket_count:1,secret},
  restrooms:[row],exhibits:[],open_tickets:[{ticket_id:'T1',location_name:'West Admin',maintenance_issue:'Soap dispenser',reported_by:'Karen',credential:secret}]};
const events=[{id:'E1',event_name:'Field trip',status:'SCHEDULED',audience_scope:'all_working_employees',notes:secret,credentials:secret},
  {id:'E2',event_name:secret,audience_scope:'individual_employees'},{id:'E3',event_name:secret}];
const mail={schools:{state:'snapshot',generated_at:now.toISOString(),coverage:'imported_only',mailbox_completeness_verified:false,
  rows:[{id:'S1',name:'School',students:15,arrival_at:now.toISOString(),source_payload:secret,notes:secret}]},
  spiceworks:{state:'snapshot',generated_at:now.toISOString(),coverage:'imported_only',mailbox_completeness_verified:false,
    rows:[{ticket_id:'SW1',assignee:'Karen',active:true,custodial:true,status:'Open',source_mail:secret}]}};
const current={service_date:'2026-11-09',projection_status:'current',publication_id:'P1',projection_id:'Q1',token:secret,
  roster:[{employee_name:'Karen',shift_start:'07:00',lunch_start:'11:00',notes:secret,credential:secret}],
  assignments:[{assigned_employee_name:'Karen',group_name:'West Admin',included_locations:['WAUW'],notes:secret}]};
test('explicit public display projections retain approved work details and exclude private/future fields',()=>{
  const out=publicDashboardDetails(summary),ops=publicOperationsDetails(events,mail,now);
  assert.equal(out.restrooms[0].latest_employee_name,'Karen Robinson');assert.deepEqual(out.restrooms[0].services_performed,['Full cleaning services']);
  assert.equal(out.open_tickets[0].reported_by,'Karen');assert.equal(out.meta.audience,'public_readonly');
  assert.equal(ops.events.length,1);assert.equal(ops.schools.rows[0].students,15);assert.equal(ops.spiceworks.rows[0].assignee,'Karen');
  assert.equal(JSON.stringify({out,ops}).includes(secret),false);
});
test('schedule reader binds one authoritative snapshot, validates dates, and refuses stale rows',async()=>{
  const queries=[];const read=async sql=>{queries.push(sql);return[{data:current}];};
  const result=await readPublicSchedule(read,'2026-11-09');assert.equal(result.roster[0].employee_name,'Karen');
  assert.equal(JSON.stringify(result).includes(secret),false);assert.equal(queries.length,1);
  assert.match(queries[0],/r\.publication_id=a\.publication_id and r\.projection_id=a\.projection_id/);
  for(const date of ["2026-11-09';delete from employees--",'2026-02-30','bad',['2026-11-09']])await assert.rejects(readPublicSchedule(read,date),/invalid_service_date/);
  assert.equal(queries.length,1);
  const stale=await readPublicSchedule(async()=>[{data:{...current,projection_status:'stale_staffing_change'}}],'2026-11-09');
  assert.deepEqual(stale,{service_date:'2026-11-09',projection_status:'unavailable',roster:[],assignments:[]});
});
test('database Date timestamps survive the public projection without widening its field allowlist',()=>{
  const completed=new Date('2026-11-10T23:57:52.854Z');
  const source={...summary,snapshot:{...summary.snapshot,operational_day_start:new Date('2026-11-10T10:00:00Z')},
    restrooms:[{...row,latest_completed_at:completed,latest_checked_at:completed,
      latest_completed_session_id:'744b35f6-caa5-47b5-9403-88eab4b8c67d',
      latest_completed_session_uuid:'5137e10f-1e3f-491c-b3ea-3745f5bca1fd',private_timestamp:completed}]};
  const out=publicDashboardDetails(source), wire=JSON.parse(JSON.stringify(out));
  assert.equal(wire.restrooms[0].latest_completed_at,completed.toISOString());
  assert.equal(wire.restrooms[0].latest_checked_at,completed.toISOString());
  assert.equal(wire.snapshot.operational_day_start,'2026-11-10T10:00:00.000Z');
  assert.equal(wire.restrooms[0].status_code,'okay');
  assert.equal(Object.hasOwn(wire.restrooms[0],'private_timestamp'),false);
  assert.equal(JSON.stringify(wire).includes(secret),false);
  assert.equal(source.restrooms[0].latest_completed_at,completed);
  assert.throws(()=>publicDashboardDetails({...summary,restrooms:[{...row,latest_completed_at:new Date(NaN)}]}),/public_display_source_invalid/);
});
test('actual anonymous HTTP reads require no cookie or token; writes and manager access remain denied',async()=>{
  const app=express();installLeadershipHttpRoutes(app,{env:{},supabase:{}});
  let reads=0;installPublicDashboardDetails(app,{readSummary:async()=>{reads++;return summary;},readEvents:async()=>events,readMail:async()=>mail,
    runReadOnlySql:async()=>[{data:current}],now:()=>now});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
  try{
    for(const path of ['summary','operations','schedule?service_date=2026-11-09']){
      const response=await fetch(origin+'/viewer-api/'+path);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
      const body=await response.json();assert.equal(body.ok,true);assert.equal(JSON.stringify(body).includes(secret),false);
      for(const method of ['POST','PUT','PATCH','DELETE'])assert.equal((await fetch(origin+'/viewer-api/'+path,{method})).status,405);
    }
    assert.equal(reads,1);assert.equal((await fetch(origin+'/leadership-api/roster')).status,401);
    assert.equal((await fetch(origin+'/viewer-api/schedule?service_date=invalid')).status,400);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('public and manager MOD use the same Central-date rota without exposing credentials',async()=>{
 const {makeOperationsBoardHandler}=await import('../src/operations-board.js');
 for(const [instant,name] of [['2026-11-14T05:59:59Z','Haley Lejman'],['2026-11-14T06:00:00Z','Josh Fortney'],['2026-11-15T06:00:00Z','Eric Operle']]){
  const at=new Date(instant),publicFeed=publicOperationsDetails(events,mail,at);let body,times=0;
  const res={setHeader(){},status(code){assert.equal(code,200);return this;},json(value){body=value;}};
  await makeOperationsBoardHandler({requireOpsManagerAuth:(_req,_res,next)=>next(),readEvents:async()=>events,now:()=>{times++;return at;}})(
    {memphisAuth:{role:'ops_manager',manager_id:'ed850029-f278-420c-9ad0-ffd0a1df7825',credential_id:'fixture',
      device_id:'device',token:'fixture',expires_at:'2099-12-31T00:00:00Z'}},res);
  assert.equal(times,1);assert.deepEqual(body.data.manager_on_duty,publicFeed.manager_on_duty);
  assert.equal(publicFeed.manager_on_duty.name,name);assert.equal(publicFeed.manager_on_duty.service_date,instant.slice(0,10)==='2026-11-14'&&name==='Haley Lejman'?'2026-11-13':instant.slice(0,10));
  assert.deepEqual(Object.keys(publicFeed.manager_on_duty).sort(),['schema','service_date','state','manager_id','name'].sort());
 }
});

test('Events failure or deadline does not suppress the other Operations feeds for either audience',async()=>{
 const {makeOperationsBoardHandler}=await import('../src/operations-board.js');
 const manager={role:'ops_manager',manager_id:'ed850029-f278-420c-9ad0-ffd0a1df7825',credential_id:'fixture',
   device_id:'device',token:'fixture',expires_at:'2099-12-31T00:00:00Z'};
 const city={state:'current',rows:[{id:'synthetic-city',facility:'15Z Synthetic',private_source:secret}]};
 for(const audience of ['public','manager']){
  for(const mode of ['available','empty','rejected','invalid','missingId','mixedRows','blankId','deadline']){
   const calls=[];
   const options={now:()=>now,sourceTimeoutMs:100,
    readEvents:()=>{calls.push('events');
     if(mode==='deadline')return new Promise(()=>{});
     if(mode==='rejected')throw Error(secret);
     const missingId={...events[0],id:undefined};
     return {available:events,empty:[],invalid:{},missingId:[missingId],
       mixedRows:[events[0],missingId],blankId:[{...events[0],id:' '}]}[mode];},
    readMail:()=>{calls.push('mail');return mail;},
    readCity:()=>{calls.push('city');return city;},
   };
   let handler,body,code=200;
   const res={setHeader(){},status(status){code=status;return this;},json(value){body=value;}};
   if(audience==='public'){
    installPublicDashboardDetails({get(path,fn){if(path==='/viewer-api/operations')handler=fn;},all(){}},options);
   }else{
    handler=makeOperationsBoardHandler({...options,requireOpsManagerAuth:(_req,_res,next)=>next()});
   }
   await handler({memphisAuth:manager},res);
   assert.deepEqual(calls.sort(),['city','events','mail']);
   assert.equal(code,200);
   assert.equal(body.data.events_state,['available','empty'].includes(mode)?'available':'unavailable');
   if(mode==='available')assert.equal(body.data.events.length, audience==='public'?1:events.length);
   else assert.deepEqual(body.data.events,mode==='empty'?[]:null);
   assert.equal(body.data.schools.rows.length,1);
   assert.equal(body.data.spiceworks.rows.length,1);
   assert.equal(body.data.city.rows[0].id,'synthetic-city');
   if(audience==='public')assert.doesNotMatch(JSON.stringify(body),new RegExp(secret));
  }
 }
});

test('an ineligible private row cannot change public Events availability or disclose its presence',()=>{
 const privateRow={...events[0],id:null,audience_scope:'individual_employees',event_name:secret};
 for(const visible of [[],[events[0]]]){
  const result=publicOperationsDetails([...visible,privateRow],mail,now);
  assert.equal(result.events_state,'available');
  assert.deepEqual(result.events.map(row=>row.id),visible.map(row=>row.id));
  assert.doesNotMatch(JSON.stringify(result),new RegExp(secret));
 }
});

test('concurrent Dashboard polls share one Events read and a later poll recovers after its deadline',async()=>{
 const {makeOperationsBoardHandler}=await import('../src/operations-board.js');
 const manager={role:'ops_manager',manager_id:'ed850029-f278-420c-9ad0-ffd0a1df7825',credential_id:'fixture',
   device_id:'device',token:'fixture',expires_at:'2099-12-31T00:00:00Z'};
 for(const audience of ['public','manager']){
  let handler,eventsReads=0,mailAborts=0,settle;
  const slow=new Promise(resolve=>{settle=resolve;});
  const options={now:()=>now,sourceTimeoutMs:20,
   readEvents:()=>++eventsReads===1?slow:events,
   readMail:signal=>new Promise(resolve=>signal.addEventListener('abort',()=>{mailAborts++;resolve(mail);},{once:true})),
   readCity:()=>({state:'current',rows:[{id:'synthetic-city'}]}),
  };
  if(audience==='public'){
   installPublicDashboardDetails({get(path,fn){if(path==='/viewer-api/operations')handler=fn;},all(){}},options);
  }else handler=makeOperationsBoardHandler({...options,requireOpsManagerAuth:(_req,_res,next)=>next()});
  const poll=async()=>{
   let body;
   await handler({memphisAuth:manager},{setHeader(){},status(code){assert.equal(code,200);return this;},json(value){body=value;}});
   return body.data;
  };
  for(const result of await Promise.all([poll(),poll()])){
   assert.equal(result.events_state,'unavailable');
   assert.equal(result.schools.state,'unavailable');
   assert.equal(result.city.rows[0].id,'synthetic-city');
  }
  assert.equal(eventsReads,1);assert.equal(mailAborts,2);
  assert.equal((await poll()).events_state,'available');assert.equal(eventsReads,2);
  settle(events);
 }
});

test('in-flight manager authority replacement cannot publish a partial Operations response',async()=>{
 const {makeOperationsBoardHandler}=await import('../src/operations-board.js');
 const session={role:'ops_manager',manager_id:'ed850029-f278-420c-9ad0-ffd0a1df7825',credential_id:'fixture',
   device_id:'device',token:'original',expires_at:'2099-12-31T00:00:00Z'};
 let checks=0,body,code;
 const handler=makeOperationsBoardHandler({readEvents:async()=>{throw Error(secret);},readMail:async()=>mail,
  requireOpsManagerAuth(req,_res,next){req.memphisAuth={...session,token:++checks===1?'original':'replaced'};next();}});
 const res={setHeader(){},status(status){code=status;return this;},json(value){body=value;}};
 await handler({},res);
 assert.equal(checks,2);assert.equal(code,403);
 assert.equal(body.ok,false);assert.equal(body.data,undefined);
});

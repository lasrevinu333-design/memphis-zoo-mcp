import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createInterface} from 'node:readline';
import {types,isDeepStrictEqual} from 'node:util';
import {createRestoreRowUtf8Guard,createRestoreRowLineBatchDecoder,decodeRestoreTableRowLine,
 postgresTextColumnsLineEncoding} from './disaster-recovery-archive.mjs';
import {removeContextBatchConsumer} from './immutable-context-batch-source.mjs';
import {removeContextLookup} from './immutable-catalog-guard-source.mjs';
import {reviewWeekRecovery,recoverWeekPredecessors} from './regular-week-recovery-review.mjs';

const {candidate,summary}=reviewWeekRecovery();
const prior=recoverWeekPredecessors(candidate);
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const schema='custodial_coverall',frame='regular_week_native_frames',receipt='regular_week_continuations';
const confirmation='regular_week_confirmations',admission='regular_week_native_admissions';
const hire='regular_hires',placement='regular_hire_placements';
const streams=[placement,hire,confirmation,admission,frame,receipt];
const branch=` ELSIF anchor_oid=to_regclass('custodial_coverall.regular_week_native_frames') THEN
  names:=ARRAY['custodial_coverall.regular_week_native_frames','custodial_coverall.regular_week_continuations'];
`;

test('all three programs retain every byte outside the single fixed membership change',()=>{
 assert.equal(summary.executionAuthorized,false);
 assert.equal(summary.selected,false);
 assert.equal(summary.recoveryQualified,false);
 assert.throws(()=>reviewWeekRecovery({}));
 assert.equal(prior.consumer,read('./immutable-private-data-import.mjs'));
 assert.equal(prior.programs.current,read('../proposals/immutable-private-current-postgres-program.json'));
 assert.deepEqual(Object.keys(candidate.programs),['current','recurring','teton']);
 for(const [name,bytes] of Object.entries(candidate.programs)){
  const source=JSON.parse(bytes),first=source.statements[0];
  assert.equal(first.sql.split(branch).length,2);
  for(const s of source.statements)assert.equal(sha(s.sql),s.sourceSha256);
  assert.ok(first.sql.includes('immutable_import_assert_cohort(anchor_oid,true)'));
  assert.ok(first.sql.includes('actual EXCEPT ALL SELECT * FROM expected'));
  assert.ok(first.sql.includes('expected EXCEPT ALL SELECT * FROM actual'));
  first.sql=first.sql.replace(branch,'').replace('-- Only three fixed original table cohorts;','-- Only two fixed original table cohorts;');
  first.sourceSha256=sha(first.sql);
  assert.equal(sha(JSON.stringify(source,null,2)+'\n'),sha(prior.programs[name]));
 }
});
test('historical proofs refuse the successor and still verify the exact inverse',()=>{
 assert.throws(()=>removeContextBatchConsumer(candidate.consumer));
 assert.equal(sha(removeContextBatchConsumer(prior.consumer)),'77fef76a6c2d59b2195f5ac930e9fc4de01a1189ac943cea15faf42ada692715');
 assert.throws(()=>removeContextLookup(JSON.parse(candidate.programs.current)));
 assert.doesNotThrow(()=>removeContextLookup(JSON.parse(prior.programs.current)));
});
test('corrupt or mixed programs, substituted consumers and extra variants fail closed',()=>{
 for(const change of [
  c=>c.consumer=prior.consumer,c=>c.consumer+=' ',c=>c.programs.other=c.programs.current,
  c=>c.programs.current=c.programs.teton,c=>delete c.programs.recurring,
  c=>c.programs.recurring=c.programs.recurring.replace('EXCEPT ALL','EXCEPT'),
  c=>c.programs.teton=c.programs.teton.replace('regular_week_continuations','other_table')
 ]){const c=structuredClone(candidate);change(c);assert.throws(()=>recoverWeekPredecessors(c));}
});
test('the reviewed keys, parent and ALWAYS guards match the four proposal files',()=>{
 const sql=read('../proposals/regular-week-continuation.review.sql').replace(/\s+/g,' ');
 const other=read('../proposals/regular-week-native-authority.review.sql').replace(/\s+/g,' ');
 assert.ok(sql.includes('FOREIGN KEY(publication_id,frame_start) REFERENCES custodial_coverall.regular_week_native_frames(publication_id,frame_start),'));
 assert.ok(sql.includes('ADD FOREIGN KEY(publication_id,frame_start,continuation_manager_id,continuation_key) REFERENCES custodial_coverall.regular_week_continuations(publication_id,frame_start,manager_id,idempotency_key) DEFERRABLE INITIALLY DEFERRED;'));
 assert.ok(other.includes('publication_id uuid NOT NULL REFERENCES custodial_coverall.regular_week_native_admissions(publication_id)'));
 const publication=read('../proposals/regular-week-publication.review.sql').replace(/\s+/g,' ');
 assert.ok(other.includes('publication_id uuid PRIMARY KEY REFERENCES custodial_coverall.regular_week_confirmations(publication_id) DEFERRABLE INITIALLY DEFERRED'));
 assert.ok(publication.includes('CREATE TRIGGER custodial_disaster_restore_mutation_fence BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON custodial_coverall.regular_week_confirmations FOR EACH STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation()'));
 const hiring=read('../proposals/regular-manager-hires.review.sql').replace(/\s+/g,' ');
 assert.ok(hiring.includes('hire_id uuid PRIMARY KEY REFERENCES custodial_coverall.regular_hires(hire_id)'));
 for(const t of [hire,placement]){
  assert.ok(hiring.includes('ON custodial_coverall.'+t+' FOR EACH STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation()'));
  assert.ok(hiring.includes('ALTER TABLE custodial_coverall.'+t+' ENABLE ALWAYS TRIGGER custodial_disaster_restore_mutation_fence'));
 }
 for(const source of [sql,other,publication,hiring]){
  assert.ok(source.includes('ENABLE ALWAYS TRIGGER custodial_disaster_restore_mutation_fence'));
  assert.ok(source.includes('FOR EACH STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation()'));
 }
});

// Evaluate the exact pinned planner and row consumer only, using the production
// text codecs. Catalog results, typed FK counts, EOF and effects are fixtures.
// This creates no archive, database client, SQL executor or owner authority.
function functions(source,ports){
 const slice=(from,to)=>{
  const start=source.indexOf(from),end=source.indexOf(to,start);
  assert.ok(start>0&&end>start);return source.slice(start,end);
 };
 const code=slice('function closed(value,keys)','// Actual pg.Result')+
  slice('const selfOrdinaryConsumers=new WeakMap();','// Shipping fresh-target composition');
 const args={...ports,types,isDeepStrictEqual,createHash,pipeline,createInterface,postgresTextColumnsLineEncoding,
  createRestoreRowUtf8Guard,createRestoreRowLineBatchDecoder,decodeRestoreTableRowLine,
  recordImmutableFreshProgress(){},recordImmutableFreshFailure(){},fail(){throw Error('refused');}};
 return new Function(...Object.keys(args),'"use strict";\n'+code+'\nreturn {planVerifiedOrdinaryTables,consumeVerifiedOrdinaryTable,fixedOriginalCohortOrder};')(...Object.values(args));
}

function fixture(options={}){
 const pair=[['publication_id','publication_id','uuid'],['frame_start','frame_start','date']];
 const keys=[...pair,['continuation_manager_id','manager_id','uuid'],['continuation_key','idempotency_key','text']];
 const column=([name,parent_name,data_type])=>({name,parent_name,data_type,parent_data_type:data_type,
  generated:'',identity:'',parent_generated:'',parent_identity:''});
 const ids={[receipt]:'25',[frame]:'31',[admission]:'46',[confirmation]:'47',[hire]:'48',[placement]:'49'};
 const fk=(constraint_oid,parent,deferrable,fields)=>({constraint_oid,parent_schema_name:schema,parent_table_name:parent,
  parent_relation_oid:ids[parent],validated:true,deferrable,initially_deferred:deferrable,match_type:'s',columns:fields.map(column)});
 const edges={[frame]:[fk('71',receipt,true,keys),fk('73',admission,false,pair.slice(0,1))],
  [receipt]:[fk('72',frame,false,pair)],[admission]:[fk('74',confirmation,true,pair.slice(0,1))],[confirmation]:[],
  [hire]:[],[placement]:[fk('75',hire,false,[['hire_id','hire_id','uuid']])]};
 const tables=Object.keys(ids).map(table_name=>({schema_name:schema,table_name,row_count:[hire,placement].includes(table_name)?'0':table_name===frame?'2':'1',
  data_encoding:postgresTextColumnsLineEncoding,data_file:'database/'+table_name+'.jsonl',
  columns:([hire,placement].includes(table_name)?[]:[admission,confirmation].includes(table_name)?keys.slice(0,1):keys).map(([child,parent,data_type])=>({
   name:table_name===receipt?parent:child,data_type,generated:'',identity:''}))}));
 const original={selection:{databaseTables:tables}},archive={},events=[],calls=[];
 const publication_id='00000000-0000-4000-8000-000000000001',manager='00000000-0000-4000-8000-000000000002';
 const key='regular-week-next-'+'a'.repeat(64),frame_start='2027-01-04';
 const raw={[hire]:[],[placement]:[],[confirmation]:[{publication_id}],[admission]:[{publication_id}],
  [frame]:[{publication_id,frame_start:'2026-12-28',continuation_manager_id:null,continuation_key:null},
   {publication_id,frame_start,continuation_manager_id:options.inactive?null:manager,continuation_key:options.inactive?null:key}],
  [receipt]:[{publication_id,frame_start,manager_id:manager,idempotency_key:key}]};
 if(options.calendarCount!==undefined){
  assert.ok([0,3].includes(options.calendarCount));
  raw[frame]=[];raw[receipt]=[];
  for(let i=0;i<2+options.calendarCount;i++){
   const frame_start=new Date(Date.UTC(2027,0,5+7*i)).toISOString().slice(0,10);
   const continuation_key=i<2?null:'regular-week-calendar-'+String(i).repeat(64);
   raw[frame].push({publication_id,frame_start,continuation_manager_id:i<2?null:manager,continuation_key});
   if(i>=2)raw[receipt].push({publication_id,frame_start,manager_id:manager,idempotency_key:continuation_key});
  }
  raw[receipt].reverse();
  for(const table of tables)table.row_count=String(raw[table.table_name].length);
 }
 const clock='2601a2c9-6815-479f-95bc-7ce692ad1f45',manual=options.calendarCount===undefined;
 const digest='c'.repeat(64),source_id='00000000-0000-4000-8000-000000000090',version_id='00000000-0000-4000-8000-000000000091';
 const date=(d,n)=>new Date(Date.parse(d+'T00:00Z')+86400000*n).toISOString().slice(0,10);
 const start=raw[frame][0].frame_start;
 const people=Array.from({length:7},(_,i)=>({
  id:'00000000-0000-4000-8000-00000000010'+i,position:'00000000-0000-4000-8000-00000000011'+i,name:'Person '+i
 }));
 const body={schema:'custodial.regular-week-publication.v1',reviewedDigest:digest,people,
  qualifiedHireIds:[],request:{schema:'custodial.regular-week-draft.v1',effectiveStart:start,
   binding:{authorityRevision:80,managerId:manager,effectiveStart:start,previousPublishedThrough:date(start,manual?0:8),
    publicationId:'00000000-0000-4000-8000-000000000080',versionId:'00000000-0000-4000-8000-000000000081',
    sourceId:'00000000-0000-4000-8000-000000000082',sourceDigest:digest,admissionsDigest:digest,
    publishedThrough:date(start,manual?6:13)},
   people:people.map(({id,name})=>({id,name})),
   plan:{days:[1,2,3,4,5,6,0].map(weekday=>({weekday,shifts:[{id:people[weekday].id}]}))}}};
 const approvalKey='regular-week-00000000-0000-4000-8000-000000000020';
 const approval={schema:'custodial.regular-week-receipt.v1',managerId:manager,key:approvalKey,
  reviewedDigest:digest,publicationId:publication_id,sourceId:source_id,versionId:version_id,
  authorityRevision:manual?83:84,effectiveStart:start,publishedThrough:body.request.binding.publishedThrough};
 Object.assign(raw[confirmation][0],{manager_id:manager,
  credential_id:'00000000-0000-4000-8000-000000000094',claimed_account_id:'00000000-0000-4000-8000-000000000095',idempotency_key:approvalKey,request_json:JSON.stringify(body),
  empty_delivery_dates:'{}',request_digest:digest,receipt_json:JSON.stringify(approval)});
 Object.assign(raw[admission][0],{manager_id:manager,source_id,version_id,source_digest:digest,body:JSON.stringify(body),body_digest:digest});
 for(const [i,w] of raw[frame].entries()){
  w.continuation_xid=w.continuation_key?String(i+99):null;
  if(!manual&&w.continuation_key)w.continuation_manager_id=clock;
 }
 for(const [i,row] of raw[receipt].entries()){
  if(!manual)row.manager_id=clock;
  const d=row.frame_start,prior=date(d,-1),basisDigest=row.idempotency_key.slice(-64);
  const common={publicationId:publication_id,sourceId:source_id,versionId:version_id,reviewedDigest:digest,
   frameStart:d,frameEnd:date(d,6)};
  const ref={...common,authorityRevision:90-i,sourceDigest:digest,...(manual?
   {schema:'custodial.regular-week-continuation.v1',managerId:manager,previousPublishedThrough:prior}:
   {schema:'custodial.approved-calendar.v1',state:'DUE',pattern:'REGULAR_WEEK',publishedThrough:prior,
    reviewDigest:digest,basisDigest})};
  const operation_id='00000000-0000-4000-8000-00000000004'+i,projection_id='00000000-0000-4000-8000-00000000005'+i;
  const outcome={...common,status:'PERSISTED_CURRENT',key:row.idempotency_key,authorityRevision:ref.authorityRevision+1,
   operationId:operation_id,projectionId:projection_id,publishedThrough:common.frameEnd,...(manual?
    {schema:'custodial.regular-week-continuation-receipt.v1',managerId:manager}:
    {schema:'custodial.approved-calendar-receipt.v1',executionId:clock,approvedBy:manager,basisDigest,pattern:'REGULAR_WEEK'})};
  Object.assign(row,{operation_id,projection_id,approving_manager_id:manager,empty_delivery_dates:'{}',
   credential_id:manual?'00000000-0000-4000-8000-000000000094':null,device_id:manual?'fixture':null,claimed_account_id:null,
   reference_json:JSON.stringify(ref),receipt_json:JSON.stringify(outcome)});
 }
 for(const t of tables){
  const extra=t.table_name===hire?'hire_id:uuid employee_id:uuid slot_id:uuid actor_id:uuid idempotency_key:text registration_id:uuid claimed_account_id:uuid original_request_id:uuid eligible_from:date display_name:text':
   t.table_name===placement?'hire_id:uuid incumbency_id:uuid':
   t.table_name===confirmation?'manager_id:uuid credential_id:uuid claimed_account_id:uuid idempotency_key:text request_json:jsonb request_digest:text receipt_json:jsonb empty_delivery_dates:date[]':
   t.table_name===admission?'manager_id:uuid source_id:uuid version_id:uuid source_digest:text body:jsonb body_digest:text':
   t.table_name===frame?'continuation_xid:xid8':'operation_id:uuid projection_id:uuid approving_manager_id:uuid credential_id:uuid device_id:text claimed_account_id:uuid reference_json:jsonb receipt_json:jsonb empty_delivery_dates:date[]';
  for(const field of extra.split(' ')){
   const [name,data_type]=field.split(':');t.columns.push({name,data_type,generated:'',identity:''});
  }
 }

 if(options.history){
  options.history(raw);
  for(const t of tables)t.row_count=String(raw[t.table_name].length);
 }
 const guard={oid:'501',name:'custodial_disaster_restore_mutation_fence',function_oid:'500',type:62,enabled:'A',internal:false,
  argument_count:0,arguments_hex:'',when_expression:null,columns:'',constraint_oid:'0',deferrable:false,
  initially_deferred:false,parent_oid:'0',old_table:null,new_table:null};
 const profiles=[frame,receipt,admission,confirmation,hire,placement].map((table_name,i)=>({schema_name:schema,table_name,relation_oid:ids[table_name],
  guard_oid:'500',insert_triggers:[{...guard,oid:String(501+i)}]}));
 options.modify?.({tables,edges,profiles});
 const opens=new Map();
 const api=functions(options.source??candidate.consumer,{
  sameSource(a,b){assert.equal(a,archive);assert.equal(b,original);},
  readVerifiedImmutableArchiveOwnerProfile:()=>({id:'immutable-private-current-postgres',actor:options.actor??'postgres'}),
  openVerifiedRestoreTableData(a,schemaName,name){
   assert.equal(schemaName,schema);assert.equal(a,archive);
   const table=tables.find(t=>t.table_name===name);
   const round=(opens.get(name)??0)+1;opens.set(name,round);
   const bytes=Buffer.from(raw[name].map(r=>JSON.stringify(JSON.stringify(r))+'\n').join(''));
   const stream=Readable.from(options.splitRows?raw[name].map(row=>Buffer.from(JSON.stringify(JSON.stringify(row))+'\n')):bytes.length?[bytes.subarray(0,11),bytes.subarray(11)]:[]);
   const verified=new Promise((resolve,reject)=>{
    stream.once('end',()=>{
     if(round===2&&options.badEOF===name||round===1&&options.planEOF===name)return reject(Error('bad EOF'));
     resolve({data_file:table.data_file,bytes:bytes.length,sha256:sha(bytes)});
    });
   });verified.catch(()=>{});
   return {table,stream,get verified(){return verified.then(value=>{events.push(['eof',name,round]);return value;});},async close(){
    events.push(['close',name,round]);
    if(round===2&&options.badClose===name||round===1&&options.planClose===name)throw Error('bad close');
   }};
  }
 });
 const result=rows=>({rows,rowCount:rows.length});
 const offsets=new Map();
 const sql=async(statement,args)=>{
  if(statement.includes('as foreign_keys'))return result(tables.map(({schema_name,table_name})=>({
   schema_name,table_name,relation_oid:ids[table_name],relation_kind:'r',persistence:'p',is_partition:false,foreign_keys:edges[table_name]})));
  if(statement.includes('as insert_triggers')){
   const names=JSON.parse(args[0]).map(t=>t.table_name);
   return result(profiles.filter(t=>names.includes(t.table_name)));
  }
  assert.ok(statement.startsWith('with original_rows as materialized'));
  const [rows,constraint_oid]=args;
  assert.equal(args.length,2);
  assert.ok(['71','72'].includes(constraint_oid));
  const reverse=constraint_oid==='71';
  const start=offsets.get(constraint_oid)??0;
  const values=raw[reverse?frame:receipt].slice(start,start+rows.length);
  offsets.set(constraint_oid,start+rows.length);
  assert.deepEqual(rows,values.map(r=>JSON.stringify(r)));
  const active=reverse?values.filter(r=>r.continuation_key!==null&&r.continuation_manager_id!==null).length:rows.length;
  return result([{constraint_oid,row_count:String(rows.length),active_rows:String(active),partial_rows:String(rows.length-active)}]);
 };
 const effect=async(statement,args)=>{
  calls.push({statement,args});events.push(['request',args[1]??args[0]]);
  if(options.lost&&statement.includes('insert_staged_immutable_ordinary_cohort'))throw Error('unknown result');
 };
 const context=async()=>{};
 let selected;
 return {calls,events,raw,async plan(){
  selected=await api.planVerifiedOrdinaryTables(archive,original,sql,context);
  for(const [oid,n] of offsets)assert.equal(n,raw[oid==='71'?frame:receipt].length);
  return selected.map(t=>t.table_name);
 },consume:name=>api.consumeVerifiedOrdinaryTable(archive,original,selected.find(t=>t.table_name===name),effect,context)};
}

test('the unchanged pinned planner refuses the active cycle',async()=>{
 const f=fixture({source:prior.consumer});await assert.rejects(f.plan(),/refused/);assert.equal(f.calls.length,0);
});
test('ordered dependency, both EOFs, original typed rows and one request at the frame anchor',async()=>{
 const f=fixture();assert.deepEqual(await f.plan(),streams);
 assert.equal(await f.consume(confirmation),1);
 assert.equal(await f.consume(admission),1);
 for(const [i,name] of [[0,confirmation],[1,admission]]){
  assert.match(f.calls[i].statement,/insert_immutable_ordinary_row\(/);
  assert.deepEqual(f.calls[i].args,[schema,name,JSON.stringify(f.raw[name][0])]);
 }
 assert.equal(await f.consume(frame),2);
 assert.equal(f.calls.length,3);
 assert.equal(await f.consume(receipt),1);
 assert.equal(f.calls.length,5);
 for(const [i,name] of [[2,frame],[3,receipt]]){
  assert.match(f.calls[i].statement,/stage_immutable_ordinary_rows\(/);
  assert.deepEqual(f.calls[i].args,[schema,name,'1',f.raw[name].map(r=>JSON.stringify(r))]);
 }
 assert.match(f.calls.at(-1).statement,/insert_staged_immutable_ordinary_cohort\(/);
 assert.deepEqual(f.calls.at(-1).args,['31']);
 assert.deepEqual(f.events.slice(-6),[['eof',frame,2],['close',frame,2],['request',receipt],['eof',receipt,2],['request','31'],['close',receipt,2]]);
 await assert.rejects(f.consume(receipt),/refused/);assert.equal(f.calls.length,5);
});
test('two original weeks and an empty receipt file retain ordinary routing and verify the empty stream',async()=>{
 const f=fixture({calendarCount:0}),order=await f.plan();
 assert.deepEqual([...order].sort(),streams.toSorted());
 assert.ok(order.indexOf(confirmation)<order.indexOf(admission)&&order.indexOf(admission)<order.indexOf(frame));
 for(const name of order)assert.equal(await f.consume(name),f.raw[name].length);
 assert.equal(f.calls.length,4);
 assert.ok(f.calls.every(c=>c.statement.includes('insert_immutable_ordinary_row(')&&!c.args.includes(receipt)));
 // No child rows to order. Both the planner and the consumer verify the original empty file.
 assert.deepEqual(f.events.filter(e=>e[1]===receipt),[['eof',receipt,1],['close',receipt,1],['eof',receipt,2],['close',receipt,2]]);
});
test('a receipt in the declared empty file is refused before its first insert',async()=>{
 const f=fixture({calendarCount:0});
 await f.plan();
 f.raw[receipt].push(fixture().raw[receipt][0]);
 await assert.rejects(f.consume(receipt),/refused/);
 assert.equal(f.calls.length,0);
});
test('five frames and three receipts in reverse date order retain every row in one request after both EOFs',async()=>{
 const f=fixture({calendarCount:3});
 assert.deepEqual(await f.plan(),streams);
 assert.equal(await f.consume(confirmation),1);
 assert.equal(await f.consume(admission),1);
 for(const [i,name] of [[0,confirmation],[1,admission]]){
  assert.match(f.calls[i].statement,/insert_immutable_ordinary_row\(/);
  assert.deepEqual(f.calls[i].args,[schema,name,JSON.stringify(f.raw[name][0])]);
 }
 assert.equal(await f.consume(frame),5);
 assert.equal(f.calls.length,3);
 assert.equal(await f.consume(receipt),3);
 assert.equal(f.calls.length,5);
 for(const [i,name] of [[2,frame],[3,receipt]]){
  assert.match(f.calls[i].statement,/stage_immutable_ordinary_rows\(/);
  assert.deepEqual(f.calls[i].args,[schema,name,'1',f.raw[name].map(r=>JSON.stringify(r))]);
 }
 assert.match(f.calls.at(-1).statement,/insert_staged_immutable_ordinary_cohort\(/);
 assert.deepEqual(f.calls.at(-1).args,['31']);
 assert.deepEqual(f.events.slice(-6),[['eof',frame,2],['close',frame,2],['request',receipt],['eof',receipt,2],['request','31'],['close',receipt,2]]);
});
test('wrong row totals for either calendar file stop planning before any effect',async()=>{
 for(const name of [frame,receipt]){
  const f=fixture({calendarCount:3,modify({tables}){tables.find(t=>t.table_name===name).row_count='4';}});
  await assert.rejects(f.plan(),/refused/);
  assert.equal(f.calls.length,0);
 }
});
test('a continuation without its reverse link must never become an ordinary insert',async()=>{
 const f=fixture({inactive:true});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
const another='00000000-0000-4000-8000-000000000098';
function revise(row,name,fields){
 row[name]=JSON.stringify({...JSON.parse(row[name]),...fields});
}
// Keep both PostgreSQL copies identical. The approval still has to agree
// with the original request, even if every external link was copied together.
function reviseBody(v,change){
 const a=v[admission][0],b=JSON.parse(a.body);
 change(b);
 v[confirmation][0].request_json=a.body=JSON.stringify(b);
}
function changeRevision(row,revision){
 revise(row,'reference_json',{authorityRevision:revision});
 revise(row,'receipt_json',{authorityRevision:revision+1});
}
for(const [problem,change] of [
 ['missing approval',v=>v[confirmation].pop()],
 ['duplicate approval',v=>v[confirmation].push({...v[confirmation][0]})],
 ['other publication',v=>v[confirmation][0].publication_id=another],
 ['different approver',v=>v[confirmation][0].manager_id=another],
 ['different approval key',v=>v[confirmation][0].idempotency_key='regular-week-'+another],
 ['stale request',v=>revise(v[confirmation][0],'request_json',{people:[]})],
 ['different request digest',v=>v[confirmation][0].request_digest='a'.repeat(64)],
 ['different saved body',v=>revise(v[admission][0],'body',{lunches:[]})],
 ['different saved digest',v=>v[admission][0].body_digest='b'.repeat(64)],
 ['two weeks using the same revision',v=>changeRevision(v[receipt][0],89)],
 ['later week with an earlier revision',v=>changeRevision(v[receipt][0],86)],
 ['extension before the original approval',v=>changeRevision(v[receipt][2],82)],
 ['current receipt without its schedule',v=>{v[admission]=[];v[frame]=[];v[receipt]=[];}],
 ...Object.entries({schema:'unrelated',managerId:another,publicationId:another,key:'regular-week-'+another,
   sourceId:another,versionId:another,reviewedDigest:'9'.repeat(64),effectiveStart:'2027-01-04',
   publishedThrough:'2027-01-25',authorityRevision:0}).map(([k,value])=>[
    'changed approval '+k,v=>revise(v[confirmation][0],'receipt_json',{[k]:value})])
])test('reject '+problem+' before the first insert',async()=>{
 const f=fixture({calendarCount:3,history:change,splitRows:true});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
function includeHires(b,ids){
 b.qualifiedHireIds=ids;
 for(const [n,hireId] of ids.entries()){
  const person={id:'00000000-0000-4000-8000-00000000012'+n,name:'Hire '+n};
  b.people.push({...person,hireId,position:'00000000-0000-4000-8000-00000000013'+n});
  b.request.people.push(person);
 }
}
function thursdayOff(v){
 reviseBody(v,b=>b.request.plan.days[3].shifts=[]);
}
for(const [problem,change] of [
 ['another bound manager',b=>b.request.binding.managerId=another],
 ['another bound start',b=>b.request.binding.effectiveStart='2027-01-04'],
 ['a prior horizon needing a third week',b=>b.request.binding.previousPublishedThrough='2027-01-19'],
 ['an extra original week',b=>b.request.binding.previousPublishedThrough='2027-01-11'],
 ['a missing prior version',b=>delete b.request.binding.versionId],
 ['a missing prior source',b=>delete b.request.binding.sourceId],
 ['an invalid prior publication',b=>b.request.binding.publicationId=''],
 ['an invalid admissions digest',b=>b.request.binding.admissionsDigest='x'],
 ['an invalid prior source digest',b=>b.request.binding.sourceDigest='x'],
 ['a non-draft request',b=>b.request.schema='other'],
 ['an uncounted appointment',b=>includeHires(b,[another])],
 ['a hire without a matching person',b=>b.qualifiedHireIds=[another]],
 ['an unlisted hire',b=>b.people[0].hireId=another],
 ['one position filled twice',b=>b.people[0].position=b.people[1].position],
 ['a changed employee identity',b=>b.request.people[0].id=another],
 ['a different employee name',b=>b.request.people[0].name='Other'],
 ['a shift without an employee',b=>b.request.plan.days[0].shifts[0].id=another],
 ['a duplicate shift',b=>b.request.plan.days[0].shifts.push(b.request.plan.days[0].shifts[0])],
 ['a missing appointment list',b=>delete b.qualifiedHireIds],
 ['a missing weekday',b=>b.request.plan.days.pop()],
 ['a repeated weekday',b=>b.request.plan.days[6].weekday=1],
 ['a missing shift list',b=>delete b.request.plan.days[2].shifts]
])test('both copies agree but reject '+problem,async()=>{
 const f=fixture({calendarCount:3,splitRows:true,history(v){reviseBody(v,change);}});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
for(const revision of [83,85])test('reject original revision '+revision+' for two weeks with no new appointment',async()=>{
 const f=fixture({calendarCount:3,history(v){revise(v[confirmation][0],'receipt_json',{authorityRevision:revision});}});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
test('a duplicate hire cannot justify a second revision',async()=>{
 const f=fixture({calendarCount:3,history(v){
  reviseBody(v,b=>includeHires(b,[another,another]));
  revise(v[confirmation][0],'receipt_json',{authorityRevision:86});
 }});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
test('matching week copies cannot place a hire without saved hiring and placement records',async()=>{
 const f=fixture({calendarCount:3,history(v){
  reviseBody(v,b=>includeHires(b,[another]));
  revise(v[confirmation][0],'receipt_json',{authorityRevision:85});
 }});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
const twoHires=[another,'00000000-0000-4000-8000-000000000099'];
function recordHires(v,count){
 const c=v[confirmation][0];
 reviseBody(v,b=>{
  includeHires(b,twoHires.slice(0,count));
  for(const [i,hire_id] of twoHires.entries()){
   v[hire].push({hire_id,employee_id:'00000000-0000-4000-8000-00000000012'+i,
    slot_id:'00000000-0000-4000-8000-00000000013'+i,actor_id:c.manager_id,idempotency_key:'staffing-hire-'+hire_id,
    registration_id:c.credential_id,claimed_account_id:c.claimed_account_id,original_request_id:hire_id,
    eligible_from:b.request.effectiveStart,display_name:'Hire '+i});
   if(i<count)v[placement].unshift({hire_id,incumbency_id:'00000000-0000-4000-8000-00000000014'+i});
  }
 });
 revise(c,'receipt_json',{authorityRevision:84+count});
}
test('count only new appointments, retain pending hires and preserve each original row',async()=>{
 for(const count of [0,1,2]){
  const f=fixture({calendarCount:3,splitRows:true,history(v){recordHires(v,count);}});
  const order=await f.plan();
  assert.deepEqual(order,count?[hire,placement,confirmation,admission,frame,receipt]:streams);
  for(const name of order)assert.equal(await f.consume(name),f.raw[name].length);
  for(const name of [hire,placement]){
   const rows=f.calls.filter(c=>c.args[1]===name);
   assert.ok(rows.every(c=>c.statement.includes('insert_immutable_ordinary_row(')));
   assert.deepEqual(rows.map(c=>c.args[2]),f.raw[name].map(r=>JSON.stringify(r)));
  }
 }
});
for(const [problem,change] of [
 ['missing hire',v=>v[hire].pop()],
 ['missing placement',v=>v[placement].pop()],
 ['unrelated placement',v=>v[placement][0].hire_id=v[hire][1].employee_id],
 ['duplicate placement',v=>v[placement][1].hire_id=v[placement][0].hire_id],
 ['duplicated incumbency',v=>v[placement][1].incumbency_id=v[placement][0].incumbency_id],
 ['another employee',v=>v[hire][0].employee_id=another],
 ['another slot',v=>v[hire][0].slot_id=another],
 ['different name',v=>v[hire][0].display_name+=' changed'],
 ['another manager',v=>v[hire][0].actor_id=another],
 ['another registration',v=>v[hire][0].registration_id=another],
 ['another account',v=>v[hire][0].claimed_account_id=another],
 ['partial registration',v=>v[hire][0].original_request_id=null],
 ['duplicate request',v=>v[hire][1].idempotency_key=v[hire][0].idempotency_key],
 ['ineligible appointment',v=>v[hire][0].eligible_from='2027-01-06'],
 ['out of order approval list',v=>reviseBody(v,b=>b.qualifiedHireIds.reverse())]
])test('reject appointment with '+problem+' before staging',async()=>{
 const f=fixture({calendarCount:3,splitRows:true,history(v){recordHires(v,2);change(v);}});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
test('a later approval may retain a hire but cannot claim the appointment twice',async()=>{
 for(const claimAgain of [false,true]){
  const f=fixture({calendarCount:0,history(v){
   recordHires(v,1);
   const start='2027-01-19',end='2027-01-25';
   const pub='00000000-0000-4000-8000-000000000077';
   const a={...v[admission][0],publication_id:pub};
   const c={...v[confirmation][0],publication_id:pub,idempotency_key:'regular-week-'+pub};
   const body=JSON.parse(a.body);
   body.request.effectiveStart=start;
   Object.assign(body.request.binding,{authorityRevision:85,publicationId:v[admission][0].publication_id,
    previousPublishedThrough:'2027-01-18',effectiveStart:start,publishedThrough:end});
   if(!claimAgain){
    delete body.people.at(-1).hireId;
    body.qualifiedHireIds=[];
   }
   c.request_json=a.body=JSON.stringify(body);
   revise(c,'receipt_json',{publicationId:pub,key:c.idempotency_key,effectiveStart:start,publishedThrough:end,
    authorityRevision:claimAgain?89:88});
   v[admission].unshift(a);
   v[confirmation].push(c);
   v[frame].push({...v[frame][0],publication_id:pub,frame_start:start});
  }});
  if(claimAgain){
   await assert.rejects(f.plan(),/refused/);
   assert.deepEqual(f.calls,[]);
  }else{
   const order=await f.plan();
   for(const name of order)assert.equal(await f.consume(name),f.raw[name].length);
  }
 }
});
test('a pending hire cannot substitute for the hire who was placed',async()=>{
 const f=fixture({calendarCount:3,history(v){
  recordHires(v,1);
  v[placement][0].hire_id=v[hire][1].hire_id;
 }});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
for(const [table,value] of [
 [confirmation,'{2026-12-31}'],[confirmation,'{2027-01-21}'],[confirmation,'{2027-01-05}'],
 [confirmation,'{2027-01-07,2027-01-07}'],[confirmation,'{2027-01-14,2027-01-07}'],
 [confirmation,'{2027-01-07,NULL}'],[confirmation,'{2027-01-07,}'],[confirmation,null],
 [receipt,'{2027-01-28}'],[receipt,'{2027-02-11}'],[receipt,'{2027-02-03}'],
 [receipt,'{2027-02-04,2027-02-04}'],[receipt,'{2027-02-30}'],[receipt,'2027-02-04'],
 [receipt,'{{2027-02-04}}'],[receipt,'{2027-02-04,2027-02-05}'],[receipt,'']
])test('reject incorrect empty dates in '+table+' '+String(value),async()=>{
 const f=fixture({calendarCount:3,splitRows:true,history(v){
  thursdayOff(v);
  v[table][0].empty_delivery_dates=value;
 }});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
test('preserve empty Thursdays and keep OFF recipients possible on another unstaffed Thursday',async()=>{
 const f=fixture({calendarCount:3,splitRows:true,history(v){
  thursdayOff(v);
  v[confirmation][0].empty_delivery_dates='{2027-01-07,2027-01-14}';
  v[receipt][0].empty_delivery_dates='{2027-02-04}';
  v[receipt][2].empty_delivery_dates='{2027-01-21}';
 }});
 for(const name of await f.plan())assert.equal(await f.consume(name),f.raw[name].length);
 const args=f.calls.flatMap(c=>c.args.flat());
 for(const row of [...f.raw[confirmation],...f.raw[receipt]])assert.equal(args.filter(x=>x===JSON.stringify(row)).length,1);
});
test('an empty Sunday is valid at both ends of a manual extension boundary',async()=>{
 const f=fixture({history(v){
  reviseBody(v,b=>{
   b.request.binding.previousPublishedThrough='2026-12-20';
   b.request.plan.days[6].shifts=[];
  });
  v[confirmation][0].empty_delivery_dates='{2027-01-03}';
  v[receipt][0].empty_delivery_dates='{2027-01-10}';
 }});
 assert.deepEqual(await f.plan(),streams);
});
test('reject a staffed date marked empty by a manual requester',async()=>{
 const f=fixture({history(v){v[receipt][0].empty_delivery_dates='{2027-01-04}';}});
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
test('intervening dated edits can advance the revision between weeks',async()=>{
 const f=fixture({calendarCount:3,history(v){changeRevision(v[receipt][0],112);}});
 assert.deepEqual(await f.plan(),streams);
});
test('a later manager may request a week without becoming its original approver',async()=>{
 const f=fixture({history(v){
  const c=v[confirmation][0];
  c.manager_id=v[admission][0].manager_id=another;
  reviseBody(v,b=>b.request.binding.managerId=another);
  revise(c,'receipt_json',{managerId:another});
 }});
 assert.deepEqual(await f.plan(),streams);
});
test('a previous confirmation without a native schedule is retained separately',async()=>{
 const f=fixture({calendarCount:3,splitRows:true,history(v){
  v[confirmation].unshift({...v[confirmation][0],publication_id:another,idempotency_key:'seed-previous',
   receipt_json:JSON.stringify({publicationId:another,sourceId:another,versionId:another,effectiveStart:'2026-12-28'})});
 }});
 const order=await f.plan();
 for(const name of order)assert.equal(await f.consume(name),f.raw[name].length);
 assert.equal(f.calls.filter(c=>c.statement.includes('insert_immutable_ordinary_row(')&&c.args[1]===confirmation).length,2);
});
test('an approval with no data requires an empty stream and a complete catalog',async()=>{
 for(const modify of [
  ({tables})=>tables.splice(tables.findIndex(t=>t.table_name===confirmation),1),
  ({edges})=>edges[admission].pop(),
  ({edges})=>edges[admission][0].initially_deferred=false,
  ({edges})=>{edges[admission][0].initially_deferred=false;edges[admission][0].deferrable=false;},
  ({profiles})=>profiles.find(p=>p.table_name===confirmation).insert_triggers=[]
 ]){
  const f=fixture({calendarCount:0,history(v){for(const rows of Object.values(v))rows.length=0;},modify});
  await assert.rejects(f.plan(),/refused/);
  assert.deepEqual(f.calls,[]);
 }
});

for(const [name,changes] of [
 ['publication history',[
  v=>v[admission][0].publication_id=another,
  v=>v[admission][0].version_id=another,
  v=>v[admission][0].source_id=another,
  v=>v[admission][0].manager_id=another,
  v=>v[admission][0].body=v[admission][0].body.replace('2027-01-18','2027-01-25'),
  v=>v[admission][0].body=v[admission][0].body.replace('2027-01-05','2027-01-06'),
  v=>v[frame][0].publication_id=another,
  v=>v[frame][1].frame_start=v[frame][0].frame_start,
  v=>v[frame][0].continuation_xid='100',
  v=>v[frame][2].continuation_xid=null,
  v=>v[frame][3].continuation_key=null,
  v=>{v[frame][4].frame_start=v[receipt][0].frame_start='2027-02-09';},
  v=>Object.assign(v[frame][4],{continuation_key:null,continuation_manager_id:null,continuation_xid:null})
 ]],
 ['calendar outcome',[
  v=>v[receipt][1].publication_id=another,
  v=>v[receipt][0].manager_id=another,
  v=>v[receipt][0].operation_id=another,
  v=>v[receipt][0].projection_id=another,
  v=>v[receipt][2].approving_manager_id=another,
  v=>v[receipt][1].receipt_json=v[receipt][0].receipt_json,
  v=>v[receipt][2].reference_json=v[receipt][1].reference_json,
  v=>v[receipt][1]={...v[receipt][0]},
  v=>[v[receipt][1].idempotency_key,v[receipt][0].idempotency_key]=[v[receipt][0].idempotency_key,v[receipt][1].idempotency_key],
  v=>v[receipt][0].receipt_json=v[receipt][0].receipt_json.replace('"authorityRevision":91','"authorityRevision":92'),
  v=>v[receipt][0].reference_json=v[receipt][0].reference_json.replace('"state":"DUE"','"state":"CURRENT"')
 ]]
])test('check actual '+name+' in every typed row before requesting an insert',async()=>{
 for(const change of changes){
  const f=fixture({calendarCount:3}),before=structuredClone(f.raw);
  change(f.raw);assert.notDeepEqual(f.raw,before);
  await assert.rejects(f.plan(),/refused/,String(change));assert.deepEqual(f.calls,[]);
 }
});
test('zero receipts do not excuse a missing original week or an unfinished link',async()=>{
 for(const change of [v=>v[frame][1].frame_start='2027-01-19',v=>v[frame][0].continuation_manager_id=another,
   v=>v[frame][1].continuation_key='regular-week-next-'+'b'.repeat(64)]){
  const f=fixture({calendarCount:0});change(f.raw);
  await assert.rejects(f.plan(),/refused/);assert.deepEqual(f.calls,[]);
 }
});
test('a Manager receipt must retain its own operation, manager and preceding week',async()=>{
 for(const change of [
  r=>r.approving_manager_id=another,r=>r.operation_id=another,
  r=>r.reference_json=r.reference_json.replace('2027-01-03','2027-01-02'),
  r=>r.receipt_json=r.receipt_json.replace('PERSISTED_CURRENT','DRAFT')
 ]){
  const f=fixture();change(f.raw[receipt][0]);
  await assert.rejects(f.plan(),/refused/);assert.deepEqual(f.calls,[]);
 }
});
test('all six publication and hiring streams finish and close during planning, even when empty',async()=>{
 for(const calendarCount of [0,3]){
  const f=fixture({calendarCount});await f.plan();
  for(const name of streams){
   assert.deepEqual(f.events.filter(e=>e[1]===name),[['eof',name,1],['close',name,1]]);
   for(const error of ['planEOF','planClose']){
    const g=fixture({calendarCount,[error]:name});await assert.rejects(g.plan(),/bad EOF|bad close/);assert.deepEqual(g.calls,[]);
   }
  }
 }
});

test('same dates on two publications stay separate across batches and file order',async()=>{
 for(const swap of [false,true]){
  const f=fixture({splitRows:true,history(raw){
   for(const name of [confirmation,admission,frame,receipt]){
    const other=JSON.parse(JSON.stringify(raw[name])
     .replaceAll(raw[admission][0].publication_id,another)
     .replaceAll('000000000020','000000000024')
     .replaceAll('000000000040','000000000044').replaceAll('000000000050','000000000055')
     .replaceAll('regular-week-next-'+'a'.repeat(64),'regular-week-next-'+'b'.repeat(64)));
    if(name===frame)raw[name].unshift(...other.reverse());
    else raw[name].push(...other);
   }
   if(swap)[raw[receipt][0].publication_id,raw[receipt][1].publication_id]=[another,raw[receipt][0].publication_id];
  }});
  if(swap){
   await assert.rejects(f.plan(),/refused/);assert.deepEqual(f.calls,[]);
  }else{
   const order=await f.plan();assert.deepEqual(order,streams);
   for(const name of order)assert.equal(await f.consume(name),f.raw[name].length);
   assert.equal(f.calls.filter(c=>c.statement.includes('insert_staged_immutable_ordinary_cohort')).length,1);
  }
 }
});
test('original counts detect lost trailing weeks even when their receipts are also gone',async()=>{
 for(const splitRows of [false,true])for(const missing of [1,3]){
  const shorten=raw=>{
   const tail=new Set(raw[frame].splice(-missing).map(row=>row.frame_start));
   raw[receipt]=raw[receipt].filter(row=>!tail.has(row.frame_start));
   assert.equal(raw[receipt].length,3-missing);
  };
  const full=fixture({calendarCount:3,splitRows});
  shorten(full.raw);
  await assert.rejects(full.plan(),/refused/);
  assert.deepEqual(full.calls,[]);
  // Recomputing metadata after the loss would incorrectly make this look
  // like a legitimate shorter publication. The original catalog is vital.
  const shorter=fixture({calendarCount:3,splitRows,history:shorten});
  assert.deepEqual(shorter.raw,full.raw);
  await shorter.plan();
  assert.deepEqual(shorter.calls,[]);
 }
});
test('a week omitted together with its own matching receipt still leaves a detectable gap',async()=>{
 const f=fixture({calendarCount:3,history(v){
  const [removed]=v[frame].splice(3,1);
  v[receipt]=v[receipt].filter(r=>r.frame_start!==removed.frame_start);
 }});
 await assert.rejects(f.plan(),/refused/);assert.deepEqual(f.calls,[]);
});
test('row order does not change the original publication range or claim a continuation too early',async()=>{
 for(const change of [false,true]){
  const f=fixture({calendarCount:0,history(v){
   v[frame].reverse();
   if(change)v[admission][0].body=v[admission][0].body.replace('2027-01-18','2027-01-11');
  }});
  if(change)await assert.rejects(f.plan(),/refused/);
  else await f.plan();
  assert.deepEqual(f.calls,[]);
 }
});

// The catalog must prove the publication links even before a later week exists.
// Otherwise a missing edge can look like an inactive cycle and take the ordinary path.
for(const calendarCount of [0,3]){
 const weeks=calendarCount+2;
 test(weeks+' weeks require the original publication and both receipt references',async()=>{
  for(const modify of [
   ({edges})=>edges[placement].pop(),
   ({edges})=>edges[placement][0].deferrable=true,
   ({edges})=>edges[placement][0].columns[0].parent_name='employee_id',
   ({tables})=>tables.splice(tables.findIndex(t=>t.table_name===placement),1),
   ({tables,edges})=>{edges[placement].pop();tables.splice(tables.findIndex(t=>t.table_name===hire),1);},
   ({edges})=>edges[frame].pop(),
   ({edges})=>edges[frame].shift(),
   ({edges})=>edges[receipt].pop(),
   ({edges})=>edges[frame].push({...edges[frame][1],constraint_oid:'76'}),
   ({edges})=>edges[frame][1].deferrable=true,
   ({edges})=>edges[frame][1].columns[0].name='continuation_manager_id',
   ({edges})=>edges[receipt][0].columns.pop(),
   ({edges})=>edges[frame][0].initially_deferred=false,
   ({tables})=>tables.find(t=>t.table_name===admission).row_count='0',
   ({tables,edges})=>{edges[frame].pop();tables.splice(tables.findIndex(t=>t.table_name===admission),1);},
  ]){
   const f=fixture({calendarCount,modify});
   await assert.rejects(f.plan(),/refused/,String(modify));
   assert.deepEqual(f.calls,[]);
  }
 });
 test(weeks+' weeks require all six statement guards before any staging',async()=>{
  for(const name of streams){
   for(const change of [p=>p.insert_triggers=[],p=>p.insert_triggers[0].enabled='O',
    p=>p.insert_triggers[0].function_oid='601',p=>p.guard_oid='0']){
    const f=fixture({calendarCount,modify({profiles}){change(profiles.find(p=>p.table_name===name));}});
    await assert.rejects(f.plan(),/refused/,name);
    assert.deepEqual(f.calls,[]);
   }
  }
 });
}
test('receipts cannot survive without their weeks',async()=>{
 const f=fixture({calendarCount:3,modify({tables}){
  tables.find(t=>t.table_name===frame).row_count='0';
 }});
 f.raw[frame].length=0;
 await assert.rejects(f.plan(),/refused/);
 assert.deepEqual(f.calls,[]);
});
test('empty regular-week tables need their catalog but never request a write',async()=>{
 const f=fixture({calendarCount:0,modify({tables}){for(const t of tables)t.row_count='0';}});
 for(const name of streams)f.raw[name].length=0;
 const order=await f.plan();
 assert.deepEqual([...order].sort(),streams.toSorted());
 for(const name of order)assert.equal(await f.consume(name),0);
 assert.deepEqual(f.calls,[]);
});
test('guard loss, timing changes, wrong owners and renamed references stop before staging',async()=>{
 for(const modify of [
  ({edges})=>edges[frame][0].initially_deferred=false,
  ({edges})=>edges[receipt][0].deferrable=true,
  ({edges})=>edges[frame][0].columns.reverse(),
  ({edges})=>edges[frame][0].columns.pop(),
  ({edges})=>edges[receipt][0].match_type='f',
  ({edges})=>edges[receipt][0].parent_relation_oid='46',
  ({edges})=>edges[frame][0].columns[2].parent_name='other',
  ({profiles})=>profiles[0].insert_triggers=[],
  ({profiles})=>profiles[0].insert_triggers=null,
  ({profiles})=>profiles[1].insert_triggers[0].enabled='O',
  ({profiles})=>profiles[1].insert_triggers[0].enabled='D',
  ({profiles})=>profiles[1].insert_triggers[0].function_oid='600',
  ({profiles})=>profiles[1].insert_triggers.push(profiles[1].insert_triggers[0]),
  ({profiles})=>profiles[1].guard_oid='0',
  ({profiles})=>profiles.splice(1,1),
 ]){const f=fixture({modify});await assert.rejects(f.plan(),/refused/);assert.equal(f.calls.length,0);}
 const foreign=fixture({actor:'other'});await assert.rejects(foreign.plan(),/refused/);
});
test('out-of-order use, failed member cleanup and bad EOF never request a cohort insert',async()=>{
 for(const options of [{reverse:true},{badClose:frame},{badEOF:frame},{badEOF:receipt}]){
  const f=fixture(options);await f.plan();
  if(options.reverse)await assert.rejects(f.consume(receipt),/refused/);
  if(options.badEOF===receipt)await f.consume(frame);
  else await assert.rejects(f.consume(frame),/refused|bad EOF|bad close/);
  await assert.rejects(f.consume(receipt),/refused|bad EOF/);
  assert.ok(f.calls.every(c=>!c.statement.includes('insert_staged_immutable_ordinary_cohort')));
 }
});
test('ambiguous final request cannot resume or submit twice',async()=>{
 const f=fixture({lost:true});await f.plan();await f.consume(frame);
 await assert.rejects(f.consume(receipt),/unknown result/);
 await assert.rejects(f.consume(receipt),/refused/);
 assert.equal(f.calls.filter(c=>c.statement.includes('insert_staged_immutable_ordinary_cohort')).length,1);
});
test('the two historical groups retain their order and unapproved cycles refuse',()=>{
 const api=functions(candidate.consumer,{});
 for(const names of [['custodial_release_canary_controls','custodial_release_canary_transport_probes'],
  ['ops_manager_enrollment_codes','ops_manager_shared_enrollment_windows','ops_manager_trusted_devices'],
  [frame,receipt],['unrelated_table',receipt,frame]]){
  const keys=names.map(n=>JSON.stringify([names.length===3&&names.includes(frame)?schema:'public',n]));
  const run=()=>api.fixedOriginalCohortOrder(
   new Map(keys.map(k=>[k,{row_count:'1',key:k}])),
   new Map(keys.map((k,i)=>[k,new Set([keys[(i+1)%keys.length]])])),
   new Map(keys.map((k,i)=>[k,{oid:String(i+1)}])));
  if(names.includes(frame))assert.throws(run,/refused/);
  else{
   const result=run();
   assert.equal(result.groups.size,keys.length);
   assert.deepEqual(result.ordered.map(t=>t.key),keys);
  }
 }
});

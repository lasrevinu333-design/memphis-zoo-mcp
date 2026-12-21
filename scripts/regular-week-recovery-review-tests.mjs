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
const admission='regular_week_native_admissions';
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
test('the reviewed keys, parent and ALWAYS guards match both proposal files',()=>{
 const sql=read('../proposals/regular-week-continuation.review.sql').replace(/\s+/g,' ');
 const other=read('../proposals/regular-week-native-authority.review.sql').replace(/\s+/g,' ');
 assert.ok(sql.includes('FOREIGN KEY(publication_id,frame_start) REFERENCES custodial_coverall.regular_week_native_frames(publication_id,frame_start),'));
 assert.ok(sql.includes('ADD FOREIGN KEY(publication_id,frame_start,continuation_manager_id,continuation_key) REFERENCES custodial_coverall.regular_week_continuations(publication_id,frame_start,manager_id,idempotency_key) DEFERRABLE INITIALLY DEFERRED;'));
 assert.ok(other.includes('publication_id uuid NOT NULL REFERENCES custodial_coverall.regular_week_native_admissions(publication_id)'));
 for(const source of [sql,other]){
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
 const ids={[receipt]:'25',[frame]:'31',[admission]:'46'};
 const fk=(constraint_oid,parent,deferrable,fields)=>({constraint_oid,parent_schema_name:schema,parent_table_name:parent,
  parent_relation_oid:ids[parent],validated:true,deferrable,initially_deferred:deferrable,match_type:'s',columns:fields.map(column)});
 const edges={[frame]:[fk('71',receipt,true,keys),fk('73',admission,false,pair.slice(0,1))],
  [receipt]:[fk('72',frame,false,pair)],[admission]:[]};
 const tables=Object.keys(ids).map(table_name=>({schema_name:schema,table_name,row_count:table_name===frame?'2':'1',
  data_encoding:postgresTextColumnsLineEncoding,data_file:'database/'+table_name+'.jsonl',
  columns:(table_name===admission?keys.slice(0,1):keys).map(([child,parent,data_type])=>({
   name:table_name===receipt?parent:child,data_type,generated:'',identity:''}))}));
 const original={selection:{databaseTables:tables}},archive={},events=[],calls=[];
 const publication_id='00000000-0000-4000-8000-000000000001',manager='00000000-0000-4000-8000-000000000002';
 const key='regular-week-next-'+'a'.repeat(64),frame_start='2027-01-04';
 const raw={[admission]:[{publication_id}],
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
 const guard={oid:'501',name:'custodial_disaster_restore_mutation_fence',function_oid:'500',type:62,enabled:'A',internal:false,
  argument_count:0,arguments_hex:'',when_expression:null,columns:'',constraint_oid:'0',deferrable:false,
  initially_deferred:false,parent_oid:'0',old_table:null,new_table:null};
 const profiles=[frame,receipt,admission].map((table_name,i)=>({schema_name:schema,table_name,relation_oid:ids[table_name],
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
   const stream=Readable.from(bytes.length?[bytes.subarray(0,11),bytes.subarray(11)]:[]);
   const verified=new Promise((resolve,reject)=>{
    stream.once('end',()=>{
     if(round===2&&options.badEOF===name)return reject(Error('bad EOF'));
     resolve({data_file:table.data_file,bytes:bytes.length,sha256:sha(bytes)});
    });
   });verified.catch(()=>{});
   return {table,stream,get verified(){return verified.then(value=>{events.push(['eof',name,round]);return value;});},async close(){
    events.push(['close',name,round]);
    if(round===2&&options.badClose===name)throw Error('bad close');
   }};
  }
 });
 const result=rows=>({rows,rowCount:rows.length});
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
  assert.deepEqual(rows,raw[reverse?frame:receipt].map(r=>JSON.stringify(r)));
  const active=reverse?raw[frame].filter(r=>r.continuation_key!==null&&r.continuation_manager_id!==null).length:rows.length;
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
  return selected.map(t=>t.table_name);
 },consume:name=>api.consumeVerifiedOrdinaryTable(archive,original,selected.find(t=>t.table_name===name),effect,context)};
}

test('the unchanged pinned planner refuses the active cycle',async()=>{
 const f=fixture({source:prior.consumer});await assert.rejects(f.plan(),/refused/);assert.equal(f.calls.length,0);
});
test('ordered dependency, both EOFs, original typed rows and one request at the frame anchor',async()=>{
 const f=fixture();assert.deepEqual(await f.plan(),[admission,frame,receipt]);
 assert.equal(await f.consume(admission),1);
 assert.equal(await f.consume(frame),2);
 assert.equal(f.calls.length,2);
 assert.equal(await f.consume(receipt),1);
 assert.equal(f.calls.length,4);
 for(const [i,name] of [[1,frame],[2,receipt]]){
  assert.match(f.calls[i].statement,/stage_immutable_ordinary_rows\(/);
  assert.deepEqual(f.calls[i].args,[schema,name,'1',f.raw[name].map(r=>JSON.stringify(r))]);
 }
 assert.match(f.calls.at(-1).statement,/insert_staged_immutable_ordinary_cohort\(/);
 assert.deepEqual(f.calls.at(-1).args,['31']);
 assert.deepEqual(f.events.slice(-6),[['eof',frame,2],['close',frame,2],['request',receipt],['eof',receipt,2],['request','31'],['close',receipt,2]]);
 await assert.rejects(f.consume(receipt),/refused/);assert.equal(f.calls.length,4);
});
test('two original weeks and an empty receipt file retain ordinary routing and verify the empty stream',async()=>{
 const f=fixture({calendarCount:0}),order=await f.plan();
 assert.deepEqual([...order].sort(),[admission,frame,receipt].sort());
 assert.ok(order.indexOf(admission)<order.indexOf(frame));
 for(const name of order)assert.equal(await f.consume(name),f.raw[name].length);
 assert.equal(f.calls.length,3);
 assert.ok(f.calls.every(c=>c.statement.includes('insert_immutable_ordinary_row(')&&!c.args.includes(receipt)));
 // No child rows to order. The consumer still opens, verifies and closes the file once.
 assert.deepEqual(f.events.filter(e=>e[1]===receipt),[['eof',receipt,1],['close',receipt,1]]);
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
 assert.deepEqual(await f.plan(),[admission,frame,receipt]);
 assert.equal(await f.consume(admission),1);
 assert.equal(await f.consume(frame),5);
 assert.equal(f.calls.length,2);
 assert.equal(await f.consume(receipt),3);
 assert.equal(f.calls.length,4);
 for(const [i,name] of [[1,frame],[2,receipt]]){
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
test('inactive reverse keys retain ordinary single-table routing',async()=>{
 const f=fixture({inactive:true});assert.deepEqual(await f.plan(),[admission,frame,receipt]);
 await f.consume(frame);await f.consume(receipt);
 assert.equal(f.calls.length,3);
 assert.ok(f.calls.every(c=>c.statement.includes('insert_immutable_ordinary_row(')));
});
// The catalog must prove the publication links even before a later week exists.
// Otherwise a missing edge can look like an inactive cycle and take the ordinary path.
for(const calendarCount of [0,3]){
 const weeks=calendarCount+2;
 test(weeks+' weeks require the original publication and both receipt references',async()=>{
  for(const modify of [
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
 test(weeks+' weeks require all three statement guards before any staging',async()=>{
  for(const name of [admission,frame,receipt]){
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
 for(const name of [admission,frame,receipt])f.raw[name].length=0;
 const order=await f.plan();
 assert.deepEqual([...order].sort(),[admission,frame,receipt].sort());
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

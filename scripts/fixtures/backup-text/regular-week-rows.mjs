// Only the isolated Manager fixture calls this. stdout is either a fixed
// read-only query for that fixture or an aggregate test result.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {createWeekHistoryReview} from '../../regular-week-recovery-review.mjs';
import {regularWeekPreservationInventory} from '../../regular-week-preservation.mjs';
import {nativeTextColumnProjection} from '../../isolated-release-data-preservation.mjs';
import {productionBackupSnapshotStatements,productionBackupTextColumnsDataEncoding,
 requireProductionBackupPage,encodeProductionBackupTextColumnsDataRow as encode,
 decodeProductionBackupTextColumnsDataRow as decode} from '../../production-backup-pg-dump-command.mjs';
import {qualified,quoteIdentifier as quote,backupTextColumnsProjection,
 backupNativeTextOutputStatements} from './native-projection.mjs';

const {tables,executionAuthorized,recoveryBound}=regularWeekPreservationInventory();
assert.equal(executionAuthorized,false);
assert.equal(recoveryBound,false);
assert.equal(tables.length,7);
assert.equal(tables.reduce((n,t)=>n+t.columns.length,0),83);

function snapshot(t){
 const path=qualified(t.schema_name,t.table_name), names=t.columns.map(c=>c.name);
 const types=new Set(['uuid','date','text','date[]','jsonb','timestamp with time zone','bigint','xid8']);
 assert.ok([t.table_name,...names].every(name=>/^[a-z_]+$/.test(name)));
 assert.ok(t.columns.every(c=>types.has(c.data_type)));
 const original=nativeTextColumnProjection(names,'snapshot_row');
 const equal=t.columns.map(({name,data_type})=>
  `((wire.payload::json ->> '${name}')::${data_type} IS NOT DISTINCT FROM snapshot_row.${quote(name)})`).join(' AND ');
 const order=t.primary_key.map(k=>'snapshot_row.'+quote(k)).join(',');
 return `SELECT 'RWB:'||jsonb_build_object('table','${t.table_name}',
 'count',(SELECT count(*) FROM ONLY ${path}),
 'rows',coalesce(jsonb_agg(jsonb_build_object('raw',wire.payload,
  'expected',encode(sha256(convert_to(${original},'UTF8')),'hex'),
  'same',${equal}) ORDER BY ${order}),'[]'::jsonb))::text
 FROM ONLY ${path} snapshot_row CROSS JOIN LATERAL
 (SELECT ${backupTextColumnsProjection(t.columns)} AS payload OFFSET 0) wire`;
}

function verify(t,rows,reference){
 const count=reference.count, pageSize=2;
 assert.equal(t.data_encoding,productionBackupTextColumnsDataEncoding);
 assert.equal(rows.length,count);
 assert.equal(reference.rows.length,count);
 const keys=new Set(), values=[];
 for(let offset=0;offset<count;offset+=pageSize){
  const page=rows.slice(offset,offset+pageSize).map(row=>({row}));
  const checked=requireProductionBackupPage({rows:page,rowCount:page.length},{offset,rowCount:count,pageSize});
  for(const {row} of checked){
   const expected=reference.rows[values.length];
   const encoded=encode(row), decoded=decode(encoded);
   assert.ok(!encoded.includes('\n') && decoded===row && expected.same===true);
   assert.ok(createHash('sha256').update(decoded,'utf8').digest('hex')===expected.expected);
   const value=JSON.parse(decoded);
   assert.ok(isDeepStrictEqual(Object.keys(value),t.columns.map(c=>c.name)));
   const key=t.primary_key.map(k=>value[k]);
   assert.ok(key.every(k=>typeof k==='string' && k.length>0));
   keys.add(JSON.stringify(key));
   values.push(value);
  }
 }
 assert.equal(keys.size,count);
 return values;
}

// Read the same native text fields as the proposed ordinary-table planner.
// The test deliberately supplies receipts first and out of date order.
function checkRecovery(hires,placements,confirmations,admissions,frames,receipts){
 const history=createWeekHistoryReview();
 for(const row of receipts.toReversed())history.observe(tables[5].table_name,row);
 for(const row of frames.toReversed())history.observe(tables[4].table_name,row);
 for(const row of admissions)history.observe(tables[3].table_name,row);
 for(const row of confirmations)history.observe(tables[2].table_name,row);
 for(const row of placements.toReversed())history.observe(tables[1].table_name,row);
 for(const row of hires)history.observe(tables[0].table_name,row);
 history.finish();
}

function checkSnapshot(people,input,weeks){
 const counts=[people-7,people-7,people===9?2:1,1,weeks,weeks-2,1];
 assert.equal(input.length,tables.length);
 const verified=tables.map((t,i)=>{
  const ref=input[i];
  assert.equal(ref.table,t.table_name);
  assert.equal(ref.count,counts[i]);
  const rows=ref.rows.map(r=>r.raw);
  const values=verify(t,rows,ref);
  if(rows.length){
   assert.throws(()=>verify(t,rows.slice(1),ref));
   assert.throws(()=>verify(t,[...rows,rows[0]],ref));
   assert.throws(()=>verify(t,[' '+rows[0],...rows.slice(1)],ref));
   const field=t.primary_key[0];
   const duplicate=rows[0].replace('{',`{"${field}":null,`);
   assert.throws(()=>verify(t,[duplicate,...rows.slice(1)],ref));
  }
  if(rows.length>1){
   assert.throws(()=>verify(t,[...rows].reverse(),ref));
   assert.throws(()=>verify(t,[rows[1],...rows.slice(1)],ref));
  }
  return values;
 });
 const [hires,placements,confirmations,[admission],frames,receipts,[binding]]=verified;
 const pub=admission.publication_id;
 assert.ok(isDeepStrictEqual(hires.map(h=>h.hire_id).sort(),placements.map(p=>p.hire_id).sort()));
 assert.ok(new Set(hires.map(h=>h.employee_id)).size===hires.length);
 const confirmed=confirmations.find(c=>c.publication_id===pub);
 assert.ok(confirmed && confirmed.manager_id===admission.manager_id);
 assert.ok(binding.regular_week_publication_id===pub);
 for(const record of [...confirmations,...receipts])assert.ok(typeof record.empty_delivery_dates==='string');
 checkHistory(frames,receipts,pub,confirmed.manager_id,weeks);
 checkRecovery(hires,placements,confirmations,[admission],frames,receipts);
 const fresh=JSON.parse(admission.body).qualifiedHireIds;
 for(const id of fresh){
  for(const [h,p] of [
   [hires.filter(r=>r.hire_id!==id),placements],
   [hires,placements.filter(r=>r.hire_id!==id)],
   [hires.map(r=>r.hire_id===id?{...r,display_name:r.display_name+' changed'}:r),placements]
  ])assert.throws(()=>checkRecovery(h,p,confirmations,[admission],frames,receipts),/Inconsistent regular week history/);
 }
 if(receipts.length){
  const lostNull=JSON.stringify({...receipts[0],device_id:'null'});
  assert.throws(()=>verify(tables[5],[lostNull,...input[5].rows.slice(1).map(r=>r.raw)],input[5]));
 }
 return {verified,rows:counts.reduce((a,b)=>a+b),pub,manager:confirmed.manager_id};
}

// The receipt PK is an operation UUID. Its row order cannot identify a week.
const plus=(start,days)=>new Date(Date.parse(start+'T00:00:00Z')+86400000*days).toISOString().slice(0,10);
function checkHistory(frames,receipts,pub,manager,weeks){
 assert.equal(frames.length,weeks);
 assert.equal(receipts.length,weeks-2);
 const byDate=new Map(receipts.map(r=>[r.frame_start,r]));
 assert.equal(byDate.size,receipts.length);
 const seen=new Set(),transactions=new Set();
 for(const [i,f] of frames.entries()){
  const d=f.frame_start;
  assert.ok(f.publication_id===pub && d===plus(frames[0].frame_start,i*7));
  const row=byDate.get(d);
  if(i<2){
   assert.ok(!row && f.continuation_manager_id===null && f.continuation_key===null && f.continuation_xid===null);
   continue;
  }
  assert.ok(row && row.publication_id===pub && row.approving_manager_id===manager);
  assert.ok(f.continuation_manager_id===row.manager_id && row.manager_id!==manager);
  assert.ok(f.continuation_key===row.idempotency_key && /^[1-9][0-9]*$/.test(f.continuation_xid));
  assert.ok(!transactions.has(f.continuation_xid) && !seen.has(row.idempotency_key));
  transactions.add(f.continuation_xid);
  seen.add(row.idempotency_key);
  for(const key of ['credential_id','device_id','claimed_account_id'])assert.ok(row[key]===null);
  const r=JSON.parse(row.receipt_json),ref=JSON.parse(row.reference_json);
  assert.ok(r.schema==='custodial.approved-calendar-receipt.v1' && r.status==='PERSISTED_CURRENT');
  assert.ok(r.operationId===row.operation_id && r.projectionId===row.projection_id && r.publicationId===pub);
  assert.ok(r.frameStart===d && r.frameEnd===plus(d,6) && r.publishedThrough===r.frameEnd);
  assert.ok(r.approvedBy===manager && r.executionId===row.manager_id && r.key===row.idempotency_key);
  assert.ok(ref.publicationId===pub && ref.frameStart===d && ref.frameEnd===r.frameEnd && ref.publishedThrough===plus(d,-1));
  assert.ok(ref.basisDigest===r.basisDigest && row.idempotency_key==='regular-week-calendar-'+ref.basisDigest);
  assert.ok(Number.isSafeInteger(ref.authorityRevision) && ref.authorityRevision+1===r.authorityRevision);
  byDate.delete(d);
 }
 assert.equal(byDate.size,0);
}

function unchanged(before,after){
 for(const [i,rows] of before.entries()){
  const key=row=>JSON.stringify(tables[i].primary_key.map(k=>row[k]));
  const current=new Map(after[i].map(row=>[key(row),row]));
  for(const row of rows)assert.ok(isDeepStrictEqual(row,current.get(key(row))),'Earlier schedule record changed');
 }
}

function check(people,series){
 assert.ok([7,8,9].includes(people));
 const input=readFileSync(0,'utf8').trim().split('\n').map(l=>JSON.parse(l));
 const phases=series?[2,3,5]:[3];
 assert.equal(input.length,tables.length*phases.length);
 let earlier=null,last,rejected=0,truncated=0,approvalFailures=0;
 for(const [i,weeks] of phases.entries()){
  last=checkSnapshot(people,input.slice(i*tables.length,(i+1)*tables.length),weeks);
  if(earlier)unchanged(earlier,last.verified);
  earlier=last.verified;
 }
 if(series){
  const {verified,pub,manager}=last;
  const [frames,receipts]=verified.slice(4,6);
  checkHistory(frames,receipts.toReversed(),pub,manager,5);
  for(const change of [
   (f,r)=>{f[2].continuation_key=r.find(x=>x.frame_start!==f[2].frame_start).idempotency_key;},
   (f,r)=>{f[3].continuation_xid=null;},
   (f,r)=>{f[0].continuation_manager_id=r[0].manager_id;},
   (f,r)=>{r[1].receipt_json=r[2].receipt_json;},
   (f,r)=>{r[0].frame_start=r[1].frame_start;},
   (f,r)=>{r[1].reference_json=r[0].reference_json;},
   (f,r)=>{r[0].projection_id=r[1].projection_id;},
   (f,r)=>{r[2].approving_manager_id=r[2].manager_id;},
   (f,r)=>{r[0].device_id='null';},
   (f,r)=>{
    const [removed]=f.splice(3,1);
    const i=r.findIndex(row=>row.frame_start===removed.frame_start);
    assert.ok(i>=0);
    r.splice(i,1);
   },
  ]){
   const [f,r]=structuredClone([frames,receipts]);
   change(f,r);
   assert.throws(()=>checkHistory(f,r,pub,manager,5));
   assert.throws(()=>checkRecovery(verified[0],verified[1],verified[2],verified[3],f,r),/Inconsistent regular week history/);
   rejected++;
  }
  assert.equal(rejected,10);
  // Keep the real order, PostgreSQL text and original counts. Change just
  // the named condition in a separate in-memory copy. When changing the
  // request, change both copies together to isolate the logical checks.
  const revise=(row,name,fields)=>{
   row[name]=JSON.stringify({...JSON.parse(row[name]),...fields});
  };
  const changeRequest=edit=>(c,a)=>{
   const body=JSON.parse(a.body);
   edit(body,c);
   c.request_json=a.body=JSON.stringify(body);
  };
  for(const change of [
   changeRequest((b,c)=>{b.request.binding.managerId=c.credential_id;}),
   changeRequest(b=>{b.request.binding.effectiveStart=plus(b.request.effectiveStart,1);}),
   changeRequest(b=>{b.request.binding.previousPublishedThrough=plus(b.request.binding.publishedThrough,1);}),
   changeRequest(b=>{b.request.people[0].id=b.people[1].id;}),
   changeRequest(b=>{b.people[0].position=b.people[1].position;}),
   changeRequest(b=>{b.qualifiedHireIds=[b.people[0].id];}),
   changeRequest(b=>{b.request.plan.days[0].shifts[0].id=b.people[0].position;}),
   c=>revise(c,'receipt_json',{authorityRevision:JSON.parse(c.receipt_json).authorityRevision-1}),
   c=>{c.empty_delivery_dates='{'+frames[0].frame_start+'}';},
   (c,a,r)=>{r[0].empty_delivery_dates='{'+r[0].frame_start+'}';},
   (c,a,r)=>{r[0].empty_delivery_dates='{'+r[1].frame_start+'}';},
   c=>{c.manager_id=c.credential_id;},
   c=>{c.idempotency_key+='-different';},
   c=>{c.request_json+=' ';},
   c=>{c.request_digest=c.receipt_digest;},
   c=>revise(c,'receipt_json',{publishedThrough:plus(frames[0].frame_start,6)}),
   c=>revise(c,'receipt_json',{managerId:c.credential_id}),
   c=>revise(c,'receipt_json',{versionId:c.publication_id}),
   c=>revise(c,'receipt_json',{sourceId:c.publication_id}),
   (c,a)=>{a.body_digest=c.receipt_digest;},
   (c,a,r)=>{
    const [first,next]=r.toSorted((x,y)=>x.frame_start.localeCompare(y.frame_start));
    const revision=JSON.parse(first.receipt_json).authorityRevision;
    revise(next,'reference_json',{authorityRevision:revision-1});
    revise(next,'receipt_json',{authorityRevision:revision});
   }
  ]){
   const [c,a,f,r]=structuredClone(verified.slice(2,6));
   const approval=c.find(row=>row.publication_id===pub);
   assert.ok(approval);
   change(approval,a[0],r);
   assert.throws(()=>checkRecovery(verified[0],verified[1],c,a,f,r),/Inconsistent regular week history/);
   approvalFailures++;
  }
  assert.equal(approvalFailures,21);
  // A valid shorter sequence is indistinguishable from a lost tail without
  // the independent per-table counts from the original five-week snapshot.
  const snapshot=input.slice(-tables.length);
  for(const missing of [1,3]){
   const f=frames.slice(0,-missing),dates=new Set(f.map(w=>w.frame_start));
   const r=receipts.filter(row=>dates.has(row.frame_start));
   assert.equal(r.length,receipts.length-missing);
   checkHistory(f,r,pub,manager,5-missing);
   checkRecovery(verified[0],verified[1],verified[2],verified[3],f,r);
   for(const index of [4,5]){
    const ref=snapshot[index];
    const rows=ref.rows.map(row=>row.raw).filter(raw=>dates.has(JSON.parse(raw).frame_start));
    assert.equal(rows.length,ref.count-missing);
    assert.throws(()=>verify(tables[index],rows,ref),{code:'ERR_ASSERTION',actual:rows.length,expected:ref.count});
   }
   truncated++;
  }
  const altered=structuredClone(verified);
  altered[4][0].lunch_digest='changed';
  assert.throws(()=>unchanged(verified,altered));
 }
 console.log(`PASS ${people} employees, 7 tables, 83 columns, ${last.rows} rows, typed values, byte equality and damaged copies rejected`);
 if(series){
  console.log('PASS proposed recovery checks at weeks 2, 3 and 5, rejected histories',rejected);
  console.log('PASS approvals, rosters, revisions and empty dates, rejected changes',approvalFailures);
  console.log('PASS original counts rejected shortened histories',truncated);
  console.log('PASS earlier records preserved, unordered receipts accepted, changed lunch rejected separately');
 }
}

if(process.argv[2]==='--projection' && process.argv.length===3){
 console.log([...productionBackupSnapshotStatements,...backupNativeTextOutputStatements,...tables.map(snapshot),'rollback'].join(';\n')+';');
}else if(['--check','--series'].includes(process.argv[2]) && process.argv.length===4){
 check(Number(process.argv[3]),process.argv[2]==='--series');
}else throw Error('Expected a synthetic snapshot projection or row check');

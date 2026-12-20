// Only the isolated Manager fixture calls this. stdout is either a fixed
// read-only query for that fixture or an aggregate test result.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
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

function check(people){
 assert.ok([7,8,9].includes(people));
 const input=readFileSync(0,'utf8').trim().split('\n').map(l=>JSON.parse(l));
 const counts=[people-7,people-7,people===9?2:1,1,3,1,1];
 assert.equal(input.length,tables.length);
 const [hires,placements,confirmations,[admission],frames,[continuation],[binding]]=tables.map((t,i)=>{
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
 const pub=admission.publication_id;
 assert.ok(isDeepStrictEqual(hires.map(h=>h.hire_id).sort(),placements.map(p=>p.hire_id).sort()));
 assert.ok(new Set(hires.map(h=>h.employee_id)).size===hires.length);
 const confirmed=confirmations.find(c=>c.publication_id===pub);
 assert.ok(confirmed && confirmed.manager_id===admission.manager_id);
 assert.ok(continuation.publication_id===pub && continuation.approving_manager_id===confirmed.manager_id);
 assert.ok(continuation.manager_id!==continuation.approving_manager_id);
 for(const key of ['credential_id','device_id','claimed_account_id']) assert.ok(continuation[key]===null);
 const frame=frames.find(f=>f.frame_start===continuation.frame_start);
 assert.ok(frames.every(f=>f.publication_id===pub) && frame);
 assert.ok(frame.continuation_manager_id===continuation.manager_id && frame.continuation_key===continuation.idempotency_key);
 assert.ok(binding.regular_week_publication_id===pub);
 for(const record of [...confirmations,continuation]) assert.ok(typeof record.empty_delivery_dates==='string');
 const ref=input[5], lostNull=JSON.stringify({...continuation,device_id:'null'});
 assert.throws(()=>verify(tables[5],[lostNull],ref));
 console.log(`PASS ${people} employees, 7 tables, 83 columns, ${counts.reduce((a,b)=>a+b)} rows, typed values, byte equality and damaged copies rejected`);
}

if(process.argv[2]==='--projection' && process.argv.length===3){
 console.log([...productionBackupSnapshotStatements,...backupNativeTextOutputStatements,...tables.map(snapshot),'rollback'].join(';\n')+';');
}else if(process.argv[2]==='--check' && process.argv.length===4){
 check(Number(process.argv[3]));
}else throw Error('Expected a synthetic snapshot projection or row check');

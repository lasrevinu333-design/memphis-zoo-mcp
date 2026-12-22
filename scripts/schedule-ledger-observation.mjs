// Read one snapshot on an already authenticated release connection. The status
// of a transaction can change while an older snapshot still excludes its rows.
// Only the caller can establish the physical database and the trusted plan.
import assert from 'node:assert/strict';
import {ledgerMetadataDigest} from './backup-ledger-binding-v2.mjs';

// Approved ledger appends are top-level INSERTs, after any unit savepoint.
// Keep the source SQL on the server. A missing, empty or multidimensional
// statements array cannot represent a complete reviewed file.
const observe=`select pg_catalog.pg_xact_status($1::pg_catalog.xid8) as status,
 pg_catalog.pg_visible_in_snapshot($1::pg_catalog.xid8,pg_catalog.pg_current_snapshot()) as visible,
 pg_catalog.pg_snapshot_xmax(pg_catalog.pg_current_snapshot())::text as ceiling,
 pg_catalog.pg_current_xact_id_if_assigned()::text as active,
 pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
  'version',v.version::text,'name',v.name::text,'original',v.xmin=$1::pg_catalog.xid8::pg_catalog.xid,
  'statement_sha256',case when pg_catalog.array_ndims(v.statements)=1
    and pg_catalog.cardinality(v.statements)=1 and v.statements[1]<>''
   then pg_catalog.jsonb_build_array(pg_catalog.encode(
     pg_catalog.sha256(pg_catalog.convert_to(v.statements[1],'UTF8')),'hex')) end)
 order by v.version) as entries
 from supabase_migrations.schema_migrations v`;

export async function verifyScheduleLedger(query,xid,phase,expected){
 assert.ok(typeof xid==='string'&&/^[1-9][0-9]{0,19}$/.test(xid)&&BigInt(xid)<2n**64n&&
  BigInt.asUintN(32,BigInt(xid))>=3n,'Expected a normal top-level transaction ID');
 const writing=phase==='WRITING',aborted=phase==='ROLLED_BACK';
 assert.ok(writing||aborted||phase==='COMMITTED','Unknown transaction outcome');
 const {sourceCount,sourceDigest,targetCount,targetDigest}=expected;
 assert.ok(Number.isSafeInteger(sourceCount)&&sourceCount>0&&Number.isSafeInteger(targetCount)&&targetCount>sourceCount);
 const result=await query(observe,[xid]);
 assert.ok(result.command==='SELECT'&&result.rowCount===1&&result.rows.length===1,'Ledger observation unavailable');
 const {status,visible,ceiling,active,entries}=result.rows[0];
 if(writing){
  assert.ok(active===xid&&status==='in progress','Expected original open transaction');
 }else{
  // xmin is 32-bit. Reject an ambiguous epoch, an unfinished transaction,
  // an expired status, or a transaction newer than this read snapshot.
  assert.ok(active===null&&visible===true&&typeof ceiling==='string'&&/^[1-9][0-9]{0,19}$/.test(ceiling)
   &&BigInt(ceiling)>BigInt(xid)&&BigInt(ceiling)-BigInt(xid)<2n**31n,
   'A fresh snapshot after the original transaction is required');
  assert.equal(status,aborted?'aborted':'committed','Original outcome unverified');
 }
 assert.ok(Array.isArray(entries)&&entries.length===(aborted?sourceCount:targetCount),'Incomplete migration ledger');
 const rows=entries.map(({version,name,statement_sha256,original},index)=>{
  assert.equal(original,index>=sourceCount,'Migration row does not match the original transaction');
  assert.ok(Array.isArray(statement_sha256)&&statement_sha256.length===1&&/^[0-9a-f]{64}$/.test(statement_sha256[0]),
   'Complete original migration required');
  return {version,name,statement_sha256};
 });
 assert.ok(ledgerMetadataDigest(rows.slice(0,sourceCount))===sourceDigest,'Predecessor migration history changed');
 if(!aborted)assert.ok(ledgerMetadataDigest(rows)===targetDigest,'Unexpected migration metadata');
 return rows;
}

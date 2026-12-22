// Qualification component only. No database client, dispatch, promotion or commit.
// The isolated owner must first verify its physical target, recovery admission,
// source revision, protected inventory and catalog. Its session is never pooled.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {verifyScheduleLedger} from './schedule-ledger-observation.mjs';
import {readOriginalMigrationCommitStatus,watchMigrationTransport} from './original-release-migration-commit.mjs';
import {readSchedulerPlan} from './scheduler-post438-plan.mjs';
import {ledgerMetadataDigest} from './backup-ledger-binding-v2.mjs';
import {NATIVE_TEXT_PRESERVATION_SETTINGS} from './isolated-release-data-preservation.mjs';
import {scheduleSnapshot,compareScheduleRecords,readScheduleRecords,scheduleTableCount,
  readReboundInventory,afterInventoryRebind} from './schedule-stage-records.mjs';
import {scheduleCatalog,compareScheduleCatalog,projectScheduleCatalog} from './schedule-stage-catalog.mjs';
import {APPLICATION_PRIVATE_SCHEMAS} from './schema-fingerprint-catalog.mjs';
import {captureCatalogFromSnapshot} from './schema-catalog-readonly-client.mjs';

const locks=['memphis-zoo-release-migration-plan','memphis-zoo-application-mutation-admission',
 'memphis-zoo-application-mutation-fence','memphis-static-weekly-authority'];
const keys=['lock_timeout','search_path','statement_timeout'];
function checkLedger(rows,count,digest){
 assert.ok(Array.isArray(rows)&&rows.length===count,'Unexpected migration count');
 assert.ok(ledgerMetadataDigest(rows)===digest,'Unexpected migration metadata');
}
function checkIdentity(context){
 assert.ok(context.currentRole===context.sessionRole&&['postgres','supabase_admin'].includes(context.currentRole),
  'Original database role required');
 assert.ok(context.isolation==='serializable'&&Number.isSafeInteger(context.backend)&&context.backend>0&&
   typeof context.transaction==='string'&&/^[1-9][0-9]*$/.test(context.transaction),'Bound transaction required');
 return {...context};
}
function checkSettings(row){
 assert.deepEqual(Object.keys(row).sort(),keys);
 assert.ok(keys.every(k=>typeof row[k]==='string'),'Missing session setting');
 return {...row};
}

export function bindSchedulerTransaction(bytes){
 return bindValidated(bytes,readSchedulerPlan(bytes));
}

// Keep the older operator independent. A later proposal cannot stand in for
// the earlier plan, and neither reader accepts caller-supplied SQL or locks.
export async function bindRegularWeekTransaction(bytes){
 const {readRegularWeekPlan}=await import('./regular-week-plan.mjs');
 return bindValidated(bytes,readRegularWeekPlan(bytes));
}

export async function bindViewerTransaction(bytes){
 const {readViewerPlan}=await import('./viewer-plan.mjs');
 return bindValidated(bytes,readViewerPlan(bytes));
}

function bindValidated(bytes,plan){
 assert.equal(plan.transaction.authorityBeforeBegin,locks.at(-1));
 assert.ok(plan.transaction.ledgerWithinTransaction&&plan.transaction.isolation==='serializable');
 const planHash=createHash('sha256').update(bytes).digest('hex');
 const capture=plan.transaction.captureSettings;
 const source=plan.source_ledger_count,target=plan.expected_target_ledger_count;
 const ledgerProof=Object.freeze({sourceCount:source,sourceDigest:plan.source_ledger_sha256,
  targetCount:target,targetDigest:plan.expected_target_ledger_sha256});
 async function observe(owner,expected){
  assert.ok(typeof owner.scheduleRecords==='function','Schedule record reader required');
  const {records,catalog,fingerprint}=await owner.scheduleRecords(source,expected);
  return {data:scheduleSnapshot(records,source,expected),catalog:scheduleCatalog(catalog,expected,records,fingerprint)};
 }
 async function visit(owner,proof){
  const context=checkIdentity(await owner.context());
  proof.context=context;
  assert.equal(typeof owner.checkDeferredConstraints,'function','Deferred constraint check required');
  const sameSession=async()=>assert.deepEqual(checkIdentity(await owner.context()),context,'Transaction changed');
  checkLedger(await owner.ledger(),plan.source_ledger_count,plan.source_ledger_sha256);
  const baseline=checkSettings(await owner.settings(capture));
  proof.baseline=baseline;
  proof.records=await observe(owner,source);
  let expected=proof.records.data;
  if(target===462)assert.equal(typeof owner.reboundInventory,'function','Recovery inventory checkpoint required');
  let restored=0;
  for(const u of plan.pending){
   await sameSession();
   const entry=checkSettings(await owner.settings(capture));
   assert.deepEqual(entry,baseline,'Unexpected settings on entry');
   // One reviewed inner unit at a time. Per-file COMMIT would drop the
   // temporary inventory and release transaction-scoped locks too early.
   assert.equal(await owner.body(u.body),u.statementCount,'Incomplete Scheduler unit '+u.step);
   for(const {key,sql} of u.restore){
    assert.equal(await owner.restore(sql,entry[key]),entry[key],'Setting restoration failed');
    restored++;
   }
   assert.deepEqual(checkSettings(await owner.settings(capture)),entry,'Settings changed at unit '+u.step);
   await sameSession();
   if(target===462&&u.step===1){
    expected=afterInventoryRebind(proof.records.data,await owner.reboundInventory());
    await sameSession();
   }
   // Retain the entire original file as one statement, including its wrapper.
   assert.equal(await owner.append({version:u.version,name:u.file.slice(15,-4),statements:[u.sql]}),1,
    'Expected one ledger addition');
  }
  // A rollback skips deferred constraints. Give all units time to finish
  // their references, then include any deferred trigger effects in readback.
  await sameSession();
  assert.equal(await owner.checkDeferredConstraints(),true,'Deferred constraints unverified');
  await sameSession();
  checkLedger(await owner.ledger(context.transaction,'WRITING',ledgerProof),target,ledgerProof.targetDigest);
  await sameSession();
  assert.deepEqual(checkSettings(await owner.settings(capture)),baseline);
  const observed=await observe(owner,target);
  compareScheduleRecords(expected,observed.data);
  compareScheduleCatalog(proof.records.catalog,observed.catalog,plan);
  await sameSession();
  return {units:plan.pending.length,restored,planHash,targetMetadata:plan.expected_target_ledger_sha256,
    scheduleTablesCompared:scheduleTableCount(proof.records.data),applicationTablesCompared:proof.records.data.size,
    sourceCatalog:proof.records.catalog.summary,targetCatalog:observed.catalog.summary};
 }
 // A command tag alone does not establish the outcome of the original
 // transaction. Keep every session lock through the independent readback,
 // including after a partially executed body or a failed ledger append.
 async function verifyRollback(owner,{context,baseline,records}){
  if(!context)return; // Failed before identifying the transaction or executing any body.
  const {backend,currentRole,sessionRole,transaction}=context;
  const {outcome,...session}=await owner.rollbackSession(transaction);
  assert.equal(outcome,'ROLLED_BACK','Unverified rollback outcome');
  assert.deepEqual(session,{backend,currentRole,sessionRole},'Rollback session changed');
  if(!baseline)return; // Invalid predecessor or settings, before any body.
  checkLedger(await owner.ledger(transaction,outcome,ledgerProof),source,ledgerProof.sourceDigest);
  assert.deepEqual(checkSettings(await owner.settings(capture)),baseline,'Rollback settings changed');
  if(records){
   const original=await observe(owner,source);
   compareScheduleRecords(records.data,original.data);
   assert.equal(original.catalog.summary.fingerprint,records.catalog.summary.fingerprint,
    'Schedule catalog changed after rollback');
   assert.ok(isDeepStrictEqual(original.catalog.rows,records.catalog.rows),'Schedule catalog comparison changed after rollback');
  }
 }
 async function checkIsolated(owner){
  let discard=true;
  try{
   for(const name of locks)assert.equal(await owner.acquireSessionLock(name),true,'Lock required before snapshot');
   await owner.beginSerializable();
   const proof={};
   let facts;
   try{facts=await visit(owner,proof);}
   finally{
    await owner.rollback();
    await verifyRollback(owner,proof);
    for(const name of locks.toReversed())assert.equal(await owner.releaseSessionLock(name),true,'Lock release uncertain');
    discard=false;
   }
   return {...facts,result:'ROLLED_BACK',rollbackVerified:true,executionAuthorized:false};
  }finally{
   // Never return an uncertain session for reuse. A disconnect before
   // acknowledgement is not evidence of a completed rollback.
   if(discard)await owner.discard();
  }
 }
 async function checkLocalClient(client){
  // Do not query, roll back or close a caller's existing transaction.
  assert.ok(client.getTransactionStatus?.()==='I','Dedicated idle client required');
  const transport=watchMigrationTransport(client);
  const owner=isolatedOwner(client,transport);
  let ended=false;
  const end=async()=>{if(!ended){ended=true;await client.end();}};
  let result;
  try{result=await checkIsolated({...owner,discard:end});}
  finally{await end();}
  transport.throwIfAborted();
  return result;
 }
 return Object.freeze({checkIsolated,checkLocalClient});
}

const applicationSchemas=['public',...APPLICATION_PRIVATE_SCHEMAS];
const migrationTable='supabase_migrations.schema_migrations';
const recoveryTables=['application_mutation_leases','restore_control','restore_discrepancies'];
const inventorySql=`select n.nspname::text as schema,c.relname::text as tab,c.oid::text as oid
 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
 where c.relkind in ('r','p') and (n.nspname::text=any($1::text[])
  or (n.nspname='custodial_dr' and c.relname::text=any($2::text[]))
  or (n.nspname='supabase_migrations' and c.relname='schema_migrations'))
 order by n.nspname,c.relname`;
const recoverySql=`select c.state,c.mutations_paused as paused,c.authority_generation::text as generation,
 c.restore_id::text as restore,c.archive_digest as archive,pg_catalog.current_setting('session_replication_role') as replication,
 (select count(*)::text from custodial_dr.application_mutation_leases) as leases,
 (select count(*)::text from custodial_dr.restore_discrepancies d
   where d.restore_id=c.restore_id and d.status is distinct from 'RESOLVED') as unresolved
 from custodial_dr.restore_control c where c.singleton`;

// Use a dedicated, prequalified local PostgreSQL client. No connection string,
// pool, credentials or production dispatch are accepted here. A local socket
// check is a guard rail, never proof that the owner verified isolation.
function isolatedOwner(client,transport){
 async function query(...args){
  transport.throwIfAborted();
  const result=await client.query(...args);
  transport.throwIfAborted();
  return result;
 }
 async function one(sql,args,message='Expected one result'){
  const result=await query(sql,args);
  assert.ok(result.command==='SELECT'&&result.rowCount===1&&result.rows.length===1,message);
  return result.rows[0];
 }
 // Advisory locks coordinate the application. Also exclude independent
 // writers before the first snapshot, then check the exact names and OIDs.
 let initial,authority,readingBack=false;
 async function inventory(){
  const result=await query(inventorySql,[applicationSchemas,recoveryTables]);
  const rows=result.rows;
  assert.ok(result.command==='SELECT'&&result.rowCount===rows.length&&rows.length>0,'Missing table inventory');
  const names=new Set();
  for(const {schema,tab,oid} of rows){
   assert.ok((applicationSchemas.includes(schema)||(schema==='custodial_dr'&&recoveryTables.includes(tab))
    ||schema+'.'+tab===migrationTable)&&/^[a-z_][a-z_0-9]*$/.test(tab)&&/^[1-9][0-9]*$/.test(oid),'Invalid table inventory');
   names.add(schema+'.'+tab);
  }
  assert.ok(names.size===rows.length&&names.has(migrationTable)&&rows.some(t=>t.schema==='public')
   &&recoveryTables.every(t=>names.has('custodial_dr.'+t)),'Incomplete table inventory');
  return rows;
 }
 async function recovery(){
  const r=await one(recoverySql,undefined,'Expected one isolated recovery control record');
  assert.ok(r.state==='COMPLETE'&&r.paused===false&&r.replication==='origin'&&r.leases==='0'&&r.unresolved==='0'
   &&typeof r.generation==='string'&&/^[1-9][0-9]*$/.test(r.generation)&&/^[a-f0-9]{64}$/.test(r.archive)
   &&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(r.restore),'Isolated recovery is not ready');
  return r;
 }
 async function confirmSource(){
  assert.ok(isDeepStrictEqual(await inventory(),initial),'Source table inventory changed');
  assert.ok(isDeepStrictEqual(await recovery(),authority),'Recovery changed during schedule verification');
 }
 async function closeTransaction(){
  assert.ok(['T','E'].includes(client.getTransactionStatus()),'Lost original transaction before rollback');
  assert.equal((await query('rollback')).command,'ROLLBACK');
  assert.equal(client.getTransactionStatus(),'I','Rollback did not return to idle');
 }
 return {
  async acquireSessionLock(name){
   if(name===locks[0]){
    const target=await one("select inet_server_addr() is null as local_socket, current_setting('server_version_num')::int / 10000 as major");
    assert.ok(target.local_socket===true&&target.major===17,'Isolated PostgreSQL 17 socket required');
    // Session settings are discarded with this one-use connection.
    await query("set lock_timeout='5s'");
    await query("set statement_timeout='180s'");
    for(const [key,value] of NATIVE_TEXT_PRESERVATION_SETTINGS){
     const setting=await query("set "+key+"='"+value+"'");
     assert.equal(setting.command,'SET','Schedule comparison settings unavailable');
    }
   }
   await one('select pg_catalog.pg_advisory_lock(pg_catalog.hashtextextended($1,0))',[name]);
   return true;
  },
  async beginSerializable(){
   initial=await inventory();
   authority=await recovery();
   const names=initial.filter(t=>t.schema!=='supabase_migrations').map(t=>`"${t.schema}"."${t.tab}"`);
   assert.equal((await query('begin isolation level serializable')).command,'BEGIN');
   assert.equal(client.getTransactionStatus(),'T','Transaction did not start');
   try{
    // No SELECT or session-setting query between BEGIN and these locks.
    // NOWAIT leaves a busy target alone. Ordinary reads can continue.
    assert.equal((await query(`lock table ${migrationTable} in share row exclusive mode nowait`)).command,'LOCK');
    assert.equal((await query(`lock table ${names.join(',')} in share mode nowait`)).command,'LOCK');
    await confirmSource();
   }catch(error){
    await closeTransaction();
    throw error;
   }
  },
  async context(){
   return one(`select current_user as "currentRole",session_user as "sessionRole",
    pg_catalog.current_setting('transaction_isolation') as isolation,pg_catalog.pg_backend_pid() as backend,
    pg_catalog.pg_current_xact_id()::text as "transaction"`);
  },
  async ledger(transaction,phase,proof){
   if(phase!==undefined)return verifyScheduleLedger(query,transaction,phase,proof);
   const {rows}=await query(`select version::text,name::text,statements
     from supabase_migrations.schema_migrations order by version`);
   return rows.map(({version,name,statements})=>({version,name,
    statement_sha256:statements.map(v=>createHash('sha256').update(v).digest('hex'))}));
  },
  settings:one,
  async reboundInventory(){
   assert.equal(client.getTransactionStatus(),'T','Recovery inventory checkpoint needs the original transaction');
   return readReboundInventory(query);
  },
  async scheduleRecords(source,target){
   assert.equal(client.getTransactionStatus(),'T','Schedule transaction unavailable');
   const records=await readScheduleRecords(query,source,target);
   // Both readers use the transaction's row_security=off setting. The
   // catalog reader restores search_path before returning.
   const catalog=await captureCatalogFromSnapshot({query});
   assert.equal(client.getTransactionStatus(),'T','Schedule snapshot changed');
   return {records,...projectScheduleCatalog(catalog)};
  },
  async body(sql){
   const result=await query(sql);
   const parts=Array.isArray(result)?result:[result];
   assert.ok(parts.every(r=>r.command&& !['BEGIN','COMMIT','ROLLBACK'].includes(r.command)),'Unexpected transaction boundary');
   return parts.length;
  },
  async restore(sql,value){return (await one(sql,[value])).set_config;},
  async append({version,name,statements}){
   const r=await query(`insert into supabase_migrations.schema_migrations(version,statements,name,created_by,idempotency_key,rollback)
    values($1,$2::text[],$3,'isolated-forward-target-capture',null,null)`,[version,statements,name]);
   assert.equal(r.command,'INSERT');return r.rowCount;
  },
  async checkDeferredConstraints(){
   const result=await query('set constraints all immediate');
   assert.ok(result.command==='SET'&&client.getTransactionStatus()==='T','Constraint check interrupted');
   assert.ok(isDeepStrictEqual(await recovery(),authority),'Recovery changed during schedule verification');
   return true;
  },
  rollback:closeTransaction,
  async rollbackSession(transaction){
   // The outcome, session, ledger, settings, records and catalog must all
   // describe the same post-rollback view. Keep the session locks until it closes.
   assert.equal((await query('begin isolation level repeatable read read only')).command,'BEGIN');
   assert.equal(client.getTransactionStatus(),'T','Readback transaction unavailable');
   readingBack=true;
   await confirmSource();
   const outcome=await readOriginalMigrationCommitStatus(query,transaction);
   const session=await one('select current_user as "currentRole",session_user as "sessionRole",pg_catalog.pg_backend_pid() as backend');
   assert.equal(client.getTransactionStatus(),'T','Lost transaction during rollback verification');
   return {...session,outcome};
  },
  async releaseSessionLock(name){
   if(readingBack){
    assert.equal(client.getTransactionStatus(),'T','Readback transaction interrupted');
    await closeTransaction();
    readingBack=false;
   }
   assert.equal(client.getTransactionStatus(),'I','Readback transaction still open');
   return (await one('select pg_catalog.pg_advisory_unlock(pg_catalog.hashtextextended($1,0)) as released',[name])).released;
  },
  async discard(){await client.end();}
 };
}

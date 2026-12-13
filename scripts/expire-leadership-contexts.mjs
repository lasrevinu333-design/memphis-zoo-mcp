import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {validateProductionDatabaseUrl,assertProductionDatabaseIdentity} from './production-database-identity.mjs';

const repository='lasrevinu333-design/memphis-zoo-mcp';
const main='refs/heads/main';
const locks=['memphis-zoo-production-restore','memphis-zoo-release-migration-plan',
  'memphis-zoo-application-mutation-admission','memphis-zoo-application-mutation-fence'];
const batchLimit=10000;
const maxBatches=60;
const workBudgetMs=180_000;
export function checkOrigin(env) {
  assert.equal(env.GITHUB_REPOSITORY,repository);
  assert.equal(env.GITHUB_REF,main);
  assert.equal(env.GITHUB_WORKFLOW_REF,repository+'/.github/workflows/expire-leadership-contexts.yml@'+main);
  assert.equal(env.GITHUB_ACTOR,'lasrevinu333-design');
  assert.equal(env.GITHUB_TRIGGERING_ACTOR,env.GITHUB_ACTOR);
  assert.ok(['schedule','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME));
}

// Resolved by (backend_pid, transaction_id) only. The authorization window is
// five minutes. Keep a fifteen-minute floor and stay below the snapshot xmin.
// Local row locks prevent waiting on fresh activity or competing maintenance.
export const safetySql=`
  select not exists(select from pg_constraint where confrelid=c.oid)
     and not exists(select from pg_trigger where tgrelid=c.oid and not tgisinternal)
     and not exists(select from pg_rewrite where ev_class=c.oid)
     and not exists(select from pg_inherits where inhparent=c.oid or inhrelid=c.oid)
     and c.relkind='r' and not c.relispartition
     and (select array_agg(attname::text order by attnum) from pg_attribute
          where attrelid=c.oid and attnum>0 and not attisdropped)
       =array['backend_pid','transaction_id','request_id','registration_id',
              'cohort_principal_id','policy_version','permission','created_at'] as ok
    from pg_class c where c.oid='custodial_leadership_private.request_contexts'::regclass`;
export const expireSql=`
  with ready as materialized (
    select singleton from custodial_dr.restore_control where singleton and state='READY'
      and mutations_paused is false and not exists(select from custodial_dr.application_mutation_leases)
      for share nowait
  ), expired as materialized (
    select c.ctid from only custodial_leadership_private.request_contexts c
    where exists(select from ready)
      and c.created_at < statement_timestamp()-interval '15 minutes'
      and c.transaction_id > 0 and c.transaction_id < txid_snapshot_xmin(txid_current_snapshot())
    order by c.created_at,c.backend_pid,c.transaction_id limit 10000 for update of c skip locked
  ), removed as (
    delete from only custodial_leadership_private.request_contexts c using expired e
      where c.ctid=e.ctid returning 1
  ) select exists(select from ready) as ready, count(*)::integer as removed from removed`;

export async function expire(client) {
  let removed=0;
  const started=performance.now();
  for(let i=0;i<maxBatches;i++) {
    if(performance.now()-started>=workBudgetMs)return {removed,state:'time-budget'};
    await client.query('begin');
    try {
      await client.query("set local search_path=pg_catalog; set local lock_timeout='1s'; set local statement_timeout='12s'; set local idle_in_transaction_session_timeout='15s'");
      for(const name of locks) {
        const result=await client.query('select pg_try_advisory_xact_lock_shared(hashtextextended($1,0)) as held',[name]);
        if(result.rows[0]?.held!==true) {
          await client.query('rollback');
          return {removed,state:'busy'};
        }
      }
      await client.query('lock table only custodial_leadership_private.request_contexts in row exclusive mode nowait');
      assert.equal((await client.query(safetySql)).rows[0]?.ok,true);
      const {rows:[r]}=await client.query(expireSql);
      assert.ok(Number.isInteger(r.removed) && r.removed>=0 && r.removed<=batchLimit);
      if(!r.ready) {
        await client.query('rollback');
        return {removed,state:'paused-or-leased'};
      }
      await client.query('commit');
      removed+=r.removed;
      if(r.removed<batchLimit)return {removed,state:'complete'};
    } catch(error) {
      await client.query('rollback').catch(()=>{});
      throw error;
    }
  }
  return {removed,state:'batch-limit'};
}

let stage='workflow';
async function mainRun() {
  checkOrigin({...process.env,GITHUB_WORKFLOW_REF:process.env.REVIEWED_WORKFLOW});
  stage='validate-database-url';
  const {connectionString}=validateProductionDatabaseUrl(process.env.SUPABASE_DB_URL,process.env.SUPABASE_PROJECT_REF);
  stage='load-certificate';
  const client=new pg.Client({connectionString,application_name:'custodial-expired-contexts',
    connectionTimeoutMillis:10000,ssl:{ca:readFileSync(new URL('../.github/certs/prod-ca-2021.crt',import.meta.url),'utf8'),rejectUnauthorized:true}});
  client.on('error',()=>{process.exitCode=1;});
  try {
    stage='connect';
    await client.connect();
    stage='identity';
    await assertProductionDatabaseIdentity(client);
    stage='expire';
    console.log(JSON.stringify(await expire(client)));
  } finally {await client.end();}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  mainRun().catch(error=>{
    const state=/^[0-9A-Z]{5}$/.test(error?.code)?error.code:'guard-or-connection';
    const reasons=['direct/session port','project reference','production database host','database username','session-pooler username','URL parameter','select the postgres database','malformed','physical-cluster identity'];
    const reason=reasons.find(s=>String(error?.message).includes(s))??'unclassified';
    console.error('Expired-context operation stopped',stage,state,reason);
    process.exitCode=1;
  });

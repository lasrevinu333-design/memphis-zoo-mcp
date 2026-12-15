// The sealed import catalog was captured while the legacy CHECK was suspended.
// Verify one exact reinsertion on this disposable target. The committed catalog
// and the complete independently observed historical snapshot stay intact.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const sha=value=>createHash('sha256').update(value).digest('hex');
const original='69a31ae875e7020c9ab02e339c676e9c75d31e9a581f1d7c1c2bd1c95f562e2e';
const corrected='60410f9839ecb201fda0e59be4f13164d96cd926a8e568e77db786ea30d0b981';
const digest='b9af0fe84aea83d1e9143198ee4f0ed00f8c58a338121297ca013fd74ea9191f';
const target={schema_name:'public',table_name:'completion_responses',constraint_name:'completion_responses_client_completion_id_uuid'};
const definition="CHECK (client_completion_id IS NULL OR client_completion_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'::text) NOT VALID";
const checkHash=sha(JSON.stringify([{...target,definition,constraint_comment:null}]));
const quote=text=>"'"+text.replaceAll("'","''")+"'";
const bounded=`ctx.archive_digest='${digest}'
    AND current_user='postgres' AND session_user='postgres'
    AND current_database()~'^mz_schema_rebuild_[1-9][0-9]*$'
    AND current_setting('cron.launch_active_jobs',true)='off'`;
function shape(name){
  assert.ok(['source','recorded_source'].includes(name));
  // jsonb_set changes just the one constraint array, retaining the order of
  // every other member. SQL NULL when no exact match is a hard mismatch.
  return `  OR (ctx.target_shape-'recovery_inventory') IS DISTINCT FROM
    (CASE WHEN ${bounded} THEN (
     SELECT jsonb_set(${name}-'recovery_inventory',ARRAY['relations',(verified_relation.n-1)::text,'constraints'],
       CASE WHEN jsonb_array_length(verified_relation.rel->'constraints')=1 THEN 'null'::jsonb
            ELSE (verified_relation.rel->'constraints')-((verified_check.n-1)::integer) END,false)
     FROM jsonb_array_elements(${name}->'relations') WITH ORDINALITY verified_relation(rel,n)
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN verified_relation.rel->>'schema'='public'
       AND verified_relation.rel->>'name'='completion_responses' AND verified_relation.rel->>'kind'='r'
       AND verified_relation.rel->'partition'='false'::jsonb
       AND jsonb_typeof(verified_relation.rel->'constraints')='array' THEN verified_relation.rel->'constraints' ELSE '[]'::jsonb END)
       WITH ORDINALITY verified_check(item,n)
     WHERE verified_check.item=jsonb_build_object('name','${target.constraint_name}','valid',false,
       'type','c','definition',${quote(definition)})
       AND (SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(verified_relation.rel->'constraints')='array'
         THEN verified_relation.rel->'constraints' ELSE '[]'::jsonb END) elems(x)
         WHERE x->>'name'='${target.constraint_name}' OR x->>'type'='c' AND x->'valid'='false'::jsonb)=1
       AND EXISTS(SELECT 1 FROM pg_catalog.pg_constraint verified_catalog
         WHERE verified_catalog.conrelid='public.completion_responses'::regclass AND verified_catalog.conname='${target.constraint_name}'
          AND verified_catalog.contype='c' AND NOT verified_catalog.convalidated AND verified_catalog.conislocal AND verified_catalog.coninhcount=0
          AND pg_catalog.pg_get_constraintdef(verified_catalog.oid,true)=${quote(definition)}
          AND pg_catalog.obj_description(verified_catalog.oid,'pg_constraint') IS NULL)
    ) ELSE (${name}-'recovery_inventory') END)`;
}
function replace(sql,from,to){
  assert.equal(sql.split(from).length,2);
  return sql.replace(from,()=>to);
}
export function compileReinstatedCompletionAuthority(statement){
  assert.equal(arguments.length,1);
  assert.equal(statement.sourcePath,'proposals/immutable-original-authority-reconciliation.sql');
  assert.equal(statement.sourceSha256,original);assert.equal(sha(statement.sql),original);
  const empty="  jsonb_build_object('constraints','[]'::jsonb,'count',0,'sha256',public.static_weekly_digest_text('[]'),'mode','NOT_SUSPENDED'),";
  let sql=replace(statement.sql,"  OR (ctx.target_shape-'recovery_inventory') IS DISTINCT FROM (source-'recovery_inventory')",shape('source'));
  sql=replace(sql,empty,`  CASE WHEN ${bounded} THEN
    jsonb_build_object('constraints',${quote(JSON.stringify([target]))}::jsonb,
      'count',1,'sha256','${checkHash}','mode','REINSTATED_BEFORE_COMMIT')
  ELSE ${empty.trim().slice(0,-1)} END,`);
  sql=replace(sql,"  OR (recorded_source-'recovery_inventory') IS DISTINCT FROM (ctx.target_shape-'recovery_inventory')",shape('recorded_source'));
  assert.equal(sha(sql),corrected);
  return Object.freeze({...statement,sql,sourceSha256:corrected});
}

export function compileTeton438CompletionAuthority(statement) {
  const older=compileReinstatedCompletionAuthority(statement);
  const from="ctx.archive_digest='b9af0fe84aea83d1e9143198ee4f0ed00f8c58a338121297ca013fd74ea9191f'";
  const to="ctx.archive_digest='67238f11fcf47050248653733271bef8bf04c516ecea9939238dcd70d3a2138f'";
  assert.equal(older.sourceSha256,'60410f9839ecb201fda0e59be4f13164d96cd926a8e568e77db786ea30d0b981');
  assert.equal(older.sql.split(from).length,4);
  const sql=older.sql.replaceAll(from,to);
  assert.equal(sql.split(to).length,4);
  assert.equal(sql.replaceAll(to,from),older.sql);
  return Object.freeze({...older,sql,sourceSha256:sha(sql)});
}

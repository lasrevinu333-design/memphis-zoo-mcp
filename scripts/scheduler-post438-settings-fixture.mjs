// Unit-test input for an empty disposable PostgreSQL 17 instance only.
// Emits synthetic data and setting controls. No project SQL bodies or names.
import assert from 'node:assert/strict';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
import {reviewSchedulerSources} from './scheduler-post438-source-review.mjs';

const plan=JSON.parse(compileSchedulerPackage());
const {steps}=reviewSchedulerSources();
const sql=console.log;
const keys=['lock_timeout','statement_timeout','search_path'];
sql(String.raw`\set ON_ERROR_STOP on
SET lock_timeout = '13s';
SET statement_timeout = '4min';
SET search_path = "Fixture, role", pg_catalog;
CREATE TEMP TABLE unit_steps (n int primary key) ON COMMIT PRESERVE ROWS;
INSERT INTO unit_steps VALUES (0);
CREATE FUNCTION pg_temp.expect(ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'fixture expectation failed'; END IF; END $$;
SELECT pg_temp.expect(current_setting('server_version_num')::int / 10000 = 17);
SELECT pg_advisory_lock(712345);
`);
sql(plan.transaction.captureSettings+' \\gset baseline_');
const verify=()=>sql('SELECT pg_temp.expect('+keys.map(k=>"current_setting('"+k+"') = :'baseline_"+k+"'").join(' AND ')+');');
const commands=[];
for(const [i,u] of plan.units.entries()){
  const changes=[];
  for(const {name,value} of steps[i].settings){
    assert.ok(keys.includes(name));
    assert.ok(['5s','30s','60s','120s','pg_catalog,public'].includes(value));
    changes.push('SET LOCAL '+name+' = '+(name==='search_path'?value:"'"+value+"'")+';');
  }
  const restore=[];
  for(const {key,sql:stmt} of u.restore){
    assert.ok(keys.includes(key));
    const name='restore_'+u.step+'_'+key;
    sql('PREPARE '+name+'(text) AS '+stmt+';');
    restore.push('EXECUTE '+name+"(:'entry_"+key+"');");
  }
  commands.push([plan.transaction.captureSettings+' \\gset entry_',...changes,
    'INSERT INTO unit_steps VALUES ('+u.step+');',...restore].join('\n'));
}
// Stop after every prefix. A rollback must undo only that transaction,
// restore the caller values, and drop transaction-local temporary objects.
for(let prefix=1;prefix<=commands.length;prefix++){
  sql('BEGIN ISOLATION LEVEL SERIALIZABLE;');
  sql('SELECT pg_advisory_xact_lock(712345);');
  sql('CREATE TEMP TABLE unit_scratch (test int) ON COMMIT DROP;');
  for(const command of commands.slice(0,prefix)){
    sql(command);
    verify();
  }
  sql('SELECT pg_temp.expect(count(*)='+(prefix+1)+') FROM unit_steps;');
  sql('ROLLBACK;');
  verify();
  sql("SELECT pg_temp.expect(to_regclass('pg_temp.unit_scratch') IS NULL);");
  sql('SELECT pg_temp.expect(count(*)=1 AND min(n)=0) FROM unit_steps;');
}
sql('SELECT pg_temp.expect(pg_advisory_unlock(712345));');
sql("SELECT 'PASS PG17 synthetic transaction prefixes 1-24, restore settings and preserve original row';");

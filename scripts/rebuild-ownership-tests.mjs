import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,existsSync,mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(fileURLToPath(new URL('../',import.meta.url)));
const local = 'postgres://localhost:5432/postgres';
const admin = {SCHEMA_REBUILD_ADMIN_URL:local, SCHEMA_REBUILD_KEEP_DATABASE:'1'};
const script = 'scripts/empty-database-rebuild-check.mjs';

// Run the unchanged entry point with a local test double for pg. No child
// commands, writes or Docker operations are allowed in the child process.
function run(env, extra=false){
  const dir=mkdtempSync(resolve(tmpdir(),'custodial-db-ownership-'));
  try{
    for(const sub of ['scripts','node_modules/pg','supabase/migrations','supabase/canonical'])
      mkdirSync(resolve(dir,sub),{recursive:true});
    copyFileSync(resolve(root,script),resolve(dir,script));
    for(const name of ['ci-fresh-only-replay','ci-fresh-owned-disk','empty-database-source','owned-docker-test-container']){
      const file='scripts/'+name+'.mjs';
      if(existsSync(resolve(root,file)))symlinkSync(resolve(root,file),resolve(dir,file));
    }
    const names=[
      '20260810130000_harden_named_manager_retired_archive_and_concurrency.sql',
      '20260810140000_finalize_named_manager_messenger_retirement_integrity.sql',
      '20260810120000_forward.sql',
    ];
    const rows=names.map((name,i)=>{
      const sql='select '+i+';\n';
      writeFileSync(resolve(dir,'supabase/migrations',name),sql);
      return {name,sha256:createHash('sha256').update(sql).digest('hex')};
    });
    writeFileSync(resolve(dir,'supabase/canonical/migration-replay-order.json'),JSON.stringify({
      schema:'custodial.migration-replay-order.v1',base_source_commit:'a'.repeat(40),production_execution_authorized:false,
      phases:[{kind:'verified_main_source_prefix',files:rows.slice(0,2)},{kind:'forward_source_after_prefix',files:rows.slice(2)}],
    }));
    if(extra)writeFileSync(resolve(dir,'supabase/migrations/20260810160000_extra.sql'),'select 3;');
    writeFileSync(resolve(dir,'node_modules/pg/index.js'),`
      module.exports={escapeIdentifier:x=>x,Client:class{
        async connect(){console.log('CONNECTED')}
        async query(sql){
          if(sql.startsWith('create database ')){
            console.log('CREATE');
            if(process.env.CASE==='occupied')throw new Error('TEST_NAME_TAKEN');
            return;
          }
          if(sql.startsWith('select oid::text'))return {rows:[{oid:process.env.CASE==='missing'?'':'721'}]};
          if(sql.startsWith('set statement_timeout'))return;
          if(/^select [012];/.test(sql)){console.log('ROW '+sql[7]);return}
          if(/pg_terminate_backend|drop database/i.test(sql))console.log('UNSAFE_CLEANUP');
          throw new Error('TEST_END_OF_INPUTS');
        }
        async end(){console.log('CLOSED')}
      }};
    `);
    const result=spawnSync(process.execPath,['--permission','--allow-fs-read='+dir,'--allow-fs-read='+root,script],{
      cwd:dir,env:{PATH:'',...env},encoding:'utf8',timeout:10000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal,null);
    assert.doesNotMatch(result.stderr,/ERR_ACCESS_DENIED|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/);
    return result;
  }finally{rmSync(dir,{recursive:true,force:true});}
}

test('a general database setting cannot select a rebuild target',()=>{
  const r=run({DATABASE_URL:local});
  assert.equal(r.status,2);assert.match(r.stderr,/Set SCHEMA_REBUILD_ADMIN_URL/);assert.equal(r.stdout,'');
});
test('only one explicit target can be chosen and a shared database must be retained',()=>{
  for(const settings of [{SCHEMA_REBUILD_ADMIN_URL:local},{SCHEMA_REBUILD_DOCKER_CONTAINER:'test'}]){
    const r=run(settings);assert.equal(r.status,1);assert.match(r.stderr,/shared fixture database requires/);assert.equal(r.stdout,'');
  }
  const two=run({...admin,SCHEMA_REBUILD_DOCKER_IMAGE:'test'});
  assert.equal(two.status,1);assert.match(two.stderr,/exactly one fixture target/);assert.equal(two.stdout,'');
});
test('unlisted input halts before connecting or attempting Docker',()=>{
  for(const settings of [admin,{SCHEMA_REBUILD_DOCKER_IMAGE:'test'},{SCHEMA_REBUILD_KEEP_DATABASE:'1',SCHEMA_REBUILD_DOCKER_CONTAINER:'test'}]){
    const r=run(settings,true);
    assert.equal(r.status,1);assert.match(r.stderr,/The replay manifest omits or adds a migration/);
    assert.equal(r.stdout,'');
  }
});
test('a collision never disconnects other users or drops their existing database',()=>{
  const r=run({...admin,CASE:'occupied'});
  assert.equal(r.status,1);assert.match(r.stderr,/TEST_NAME_TAKEN/);
  assert.equal(r.stdout,'CONNECTED\nCREATE\nCLOSED\n');
});
test('an unknown database identity stops before any migration',()=>{
  const r=run({...admin,CASE:'missing'});
  assert.equal(r.status,1);assert.match(r.stderr,/database identity is unresolved/);
  assert.equal(r.stdout,'CONNECTED\nCREATE\nCLOSED\n');
});
test('real command follows declared order and retains the database identity on interruption',()=>{
  const r=run(admin);
  assert.equal(r.status,1);assert.match(r.stderr,/TEST_END_OF_INPUTS/);
  assert.deepEqual(r.stdout.match(/^ROW .$/gm),['ROW 0','ROW 1','ROW 2']);
  assert.equal(r.stdout.match(/^CLOSED$/gm)?.length,2);
  assert.match(r.stdout,/"observed_database_oid":"721"/);assert.doesNotMatch(r.stdout,/UNSAFE_CLEANUP/);
});
test('failed create has no cleanup and failed start cleans only the returned container ID',async()=>{
  const {ownedDockerTestContainer}=await import('./owned-docker-test-container.mjs');
  for(const fail of ['create','start']){
    const calls=[],id='7'.repeat(64);
    const owner=ownedDockerTestContainer(async args=>{
      calls.push(args);
      if(args[0]===fail)throw new Error('TEST_STOP');
      return args[0]==='create'?id+'\n':'';
    },'mz_schema_rebuild');
    await assert.rejects(owner.start([]),/TEST_STOP/);
    await owner.cleanup();
    await owner.cleanup();
    assert.deepEqual(calls.map(c=>c[0]),fail==='create'?['create']:['create','start','rm','ps']);
    if(fail==='start')assert.deepEqual(calls[2],['rm','--force','--volumes',id]);
  }
});

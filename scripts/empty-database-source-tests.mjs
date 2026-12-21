import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {linkSync,mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const hash = data => createHash('sha256').update(data).digest('hex');
const image = JSON.parse(readFileSync(resolve(root,'release/fresh-only-replay/MANIFEST.json'))).image;
for (const [label,settings] of [
  ['Docker',{SCHEMA_REBUILD_DOCKER_IMAGE:image}],
  ['existing container',{SCHEMA_REBUILD_DOCKER_CONTAINER:'test-only'}],
  ['URL',{SCHEMA_REBUILD_ADMIN_URL:'postgres://localhost:invalid/test'}],
]) test('ordinary empty database check refuses mixed sources before using '+label,()=>{
  // No child processes, writes or real database connection are permitted here.
  const result = spawnSync(process.execPath, [
    '--permission','--allow-fs-read='+resolve(root),'scripts/empty-database-rebuild-check.mjs'
  ], { cwd:root, encoding:'utf8', timeout:10000, env:{
    ...settings,SCHEMA_REBUILD_KEEP_DATABASE:'1',PATH:''
  }});
  assert.ifError(result.error);
  assert.equal(result.signal,null);
  assert.equal(result.status,1);
  assert.doesNotMatch(result.stderr,/ERR_ACCESS_DENIED|ERR_MODULE_NOT_FOUND/);
  assert.match(result.stderr,/migration_replay_order_invalid/);
  assert.match(result.stderr,/The replay manifest omits or adds a migration/);
  assert.equal(result.stdout,'');
});

function fixture(run) {
  const dir = mkdtempSync(resolve(tmpdir(),'custodial-rebuild-source-'));
  const sql = resolve(dir,'supabase/migrations');
  const canonical = resolve(dir,'supabase/canonical');
  const manifest = resolve(canonical,'migration-replay-order.json');
  const names = ['00000000000000_baseline.sql','20261006113610_main.sql','20261002090000_forward.sql'];
  try {
    mkdirSync(sql,{recursive:true});mkdirSync(canonical,{recursive:true});
    const files = names.map((name,index)=>{
      const text = 'select '+index+';\n';
      writeFileSync(resolve(sql,name),text);
      return {name,sha256:hash(text)};
    });
    const document = {
      schema:'custodial.migration-replay-order.v1',base_source_commit:'a'.repeat(40),
      production_execution_authorized:false,
      phases:[{kind:'verified_main_source_prefix',files:files.slice(0,2)},
        {kind:'forward_source_after_prefix',files:files.slice(2)}],
    };
    const save=()=>writeFileSync(manifest,JSON.stringify(document));
    save();
    run({dir,sql,names,manifest,document,save});
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

test('empty rebuild uses declared order and keeps only the original checked bytes',async()=>{
  const {readEmptyDatabaseSource}=await import('./empty-database-source.mjs');
  fixture(({dir,sql,names})=>{
    const source=readEmptyDatabaseSource(dir);
    assert.deepEqual(source.names,names);
    assert.notDeepEqual(source.names,[...names].sort());
    assert.ok(Object.isFrozen(source.names));
    writeFileSync(resolve(sql,names[1]),'select 9;\n');
    assert.deepEqual(source.names.map(name=>source.sql(name)),['select 0;\n','select 1;\n','select 2;\n']);
    assert.throws(()=>source.sql('absent.sql'));
    assert.throws(()=>readEmptyDatabaseSource(dir),{code:'migration_replay_order_invalid'});
  });
});

test('no filename fallback for absent, incomplete, substituted or ambiguous sources',async()=>{
  const {readEmptyDatabaseSource}=await import('./empty-database-source.mjs');
  for (const change of [
    f=>rmSync(f.manifest),
    f=>linkSync(f.manifest,resolve(f.dir,'alias')),
    f=>writeFileSync(resolve(f.sql,'20261022000000_unlisted.sql'),'select 4;'),
    f=>rmSync(resolve(f.sql,f.names[0])),
    f=>{f.document.production_execution_authorized=true;f.save();},
    f=>{const path=resolve(f.sql,f.names[1]);rmSync(path);symlinkSync(resolve(f.sql,f.names[0]),path);},
    f=>linkSync(resolve(f.sql,f.names[1]),resolve(f.dir,'alias')),
    f=>{const bytes=Buffer.of(0xff,0xfe);writeFileSync(resolve(f.sql,f.names[2]),bytes);
      f.document.phases[1].files[0].sha256=hash(bytes);f.save();},
    f=>{const name='20261006113610_duplicate.sql';writeFileSync(resolve(f.sql,name),'select 3;');
      f.document.phases[1].files.push({name,sha256:hash('select 3;')});f.save();},
  ]) fixture(f=>{change(f);assert.throws(()=>readEmptyDatabaseSource(f.dir),{code:'migration_replay_order_invalid'});});
});

test('the captured 311-file checkout selects the full original sequence and contents',async()=>{
  const {withCaptured311ReleaseFixture}=await import('./fixtures/captured311-release.mjs');
  const {readEmptyDatabaseSource}=await import('./empty-database-source.mjs');
  await withCaptured311ReleaseFixture(resolve(root),async dir=>{
    const source=readEmptyDatabaseSource(dir);
    const doc=JSON.parse(readFileSync(resolve(dir,'supabase/canonical/migration-replay-order.json')));
    const rows=doc.phases.flatMap(phase=>phase.files);
    assert.equal(rows.length,311);
    assert.deepEqual(source.names,rows.map(row=>row.name));
    assert.notDeepEqual(source.names,[...source.names].sort());
    for (const row of rows) assert.equal(hash(source.sql(row.name)),row.sha256);
  });
});

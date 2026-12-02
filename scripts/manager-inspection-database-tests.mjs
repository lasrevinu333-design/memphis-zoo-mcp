import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {inspectionPredecessorFixture} from './fixtures/manager-inspection-release-predecessors.mjs';
import {fileURLToPath} from 'node:url';
import {randomUUID, createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
const migration = name => read('supabase/migrations/'+name+'.sql');
const fixture = name => read('scripts/fixtures/manager-inspections/'+name+'.sql');
function originalFunction(source, identity) {
  const start=source.search(new RegExp('create (?:or replace )?function '+identity.replaceAll('.','\\.')+'\\(','i'));
  assert(start>=0,identity);
  const part=source.slice(start);
  const tag=/\bas\s+(\$[a-z_0-9]*\$)/i.exec(part);
  assert(tag,identity);
  const end=part.indexOf(tag[1],tag.index+tag[0].length);
  assert(end>=0,identity);
  return part.slice(0,end+tag[1].length)+';';
}
const catalog=read('src/completion-taxonomy-v1.json').trim();
const taxDigest=createHash('sha256').update(catalog).digest('hex');
const fixtureDb = [
  fixture('schema'),
  originalFunction(migration('20261003030000_place_operational_name_adoption'),'public.place_operational_accepted_record'),
  originalFunction(migration('20261003030000_place_operational_name_adoption'),'public.place_operational_location_name'),
  'create table custodial_dr.restore_control(singleton boolean primary key,authority_generation bigint,mutations_paused boolean); insert into custodial_dr.restore_control values(true,1,false);',
  originalFunction(migration('20260827150000_disaster_recovery_global_mutation_fence'),'custodial_dr.acquire_application_mutation_fence'),
  originalFunction(migration('20261031125902_approved_manual_native_operations'),'public.custodial_action_actor_v1'),
  originalFunction(migration('20261101044239_custodial_cohort_places_feedback'),'custodial_leadership_private.assert_scoped_cohort_actor_v1'),
  originalFunction(migration('20261101034931_custodial_completion_evidence_cohort_read'),'custodial_leadership_private.completion_evidence_v1'),
  originalFunction(migration('20260925015905_oc24_completion_selection_normalization'),'public.custodial_oc24_service_trim'),
  originalFunction(migration('20261003120000_completion_taxonomy_evidence'),'public.custodial_completion_assert_taxonomy'),
  "insert into public.custodial_completion_taxonomy_versions values('COMP011-20261003-v1','"+taxDigest+"',$fixturecatalog$"+catalog+"$fixturecatalog$::jsonb);",
  migration('20261129170000_manager_inspections'), migration('20261130160100_manager_inspection_history_pages'), fixture('seed'),
].join('\n');

if (process.argv[2]==='--print-bootstrap') {
  process.stdout.write(fixtureDb);
} else {
  assert.equal(process.argv.length,2);
  const name='manager_inspection_fixture_'+randomUUID().replaceAll('-','').slice(0,16);
  const image='sha256:28f0e16a019e648089fc1a6d333549a55548f6019c15ae4bd7cd58b989027518';
  const docker=(args,opts={})=>execFileSync('docker',['--host','unix:///var/run/docker.sock',...args],
    {encoding:'utf8',timeout:60000,maxBuffer:8*1024*1024,stdio:['pipe','pipe','pipe'],...opts});
  const db='inspection_fixture_test';
  const run=(database,sql)=>docker(['exec','-i',name,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d',database],{input:sql});
  let cid;
  try {
    cid=docker(['run','-d','--name',name,'--network','none','--tmpfs','/var/lib/postgresql/data:rw,size=640m',
      '-e','POSTGRES_PASSWORD=fixture-only','-e','PGPASSWORD=fixture-only',image]).trim();
    assert.match(cid,/^[a-f0-9]{64}$/);
    for (let i=0;;i++) {
      try {
        assert.equal(docker(['inspect','--format','{{.State.Health.Status}}',cid]).trim(),'healthy');
        run('postgres','select 1;'); break;
      }
      catch(error) { if(i>=60) throw error; await delay(500); }
    }
    run('postgres','create database '+db+';');
    run(db,fixtureDb);
    run(db,fixture('assertions'));
    // Two independent SQL sessions race to submit the same real completion.
    // The sleeping first transaction keeps both connections alive across the
    // command so that they exercise the duplicate's advisory transaction lock.
    const concurrentSql = `begin;
      set local role service_role;
      set local statement_timeout='8s';
      select fixture_named('submit',jsonb_build_object(
        'operation_id',fixture_inspection_id(96),'manager_id',fixture_inspection_id(1),
        'location_id',fixture_inspection_id(22),'binding',fixture_context(22)->>'binding','location_score',7,
        'ratings','[{"claim_id":"exhibit.service.01","outcome":"met"}]'::jsonb))::text;
      select pg_sleep(0.15); commit;`;
    const invoke = () => promisify(execFile)('docker',['--host','unix:///var/run/docker.sock','exec',name,
      'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d',db,'-c',concurrentSql],
      {timeout:15000,encoding:'utf8'});
    const [first, second]=await Promise.all([invoke(),invoke()]);
    const received=JSON.parse(first.stdout);
    assert.deepEqual(received,JSON.parse(second.stdout));
    assert.equal(received.location_score,7);
    assert.equal(received.score_scale,10);
    assert.equal(run(db,"select count(*) from public.operational_notification_jobs where source_id=fixture_inspection_id(96);").trim(),'1');
    assert.equal(run(db,"select count(*) from custodial_leadership_private.manager_inspection_results where id=fixture_inspection_id(96);").trim(),'1');
    const transitions='inspection_fixture_predecessors';
    run('postgres','create database '+transitions);
    run(transitions,inspectionPredecessorFixture(fileURLToPath(new URL('..',import.meta.url))));
    console.log('PASS complete provider timing and manual shift-count SQL on 6 and 8 exact predecessor inputs; rollback restored every fixture inventory row, routine, owner, ACL and ALWAYS guard');
    console.log('MANAGER_INSPECTION_DATABASE_FIXTURES_PASS');
  } catch(error) {
    process.stderr.write(String(error.stderr||error.message).slice(-5500)+'\n');process.exitCode=1;
  } finally {
    if(cid && /^[0-9a-f]{64}$/.test(cid)) docker(['rm','-f',cid]);
  }
}

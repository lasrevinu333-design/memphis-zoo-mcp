import './current429-storage-metadata-tests.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {requireProductionReview} from './current429-review.mjs';

const repo='lasrevinu333-design/memphis-zoo-mcp', ref='refs/heads/codex/custodial-429-rehearsal-preparation';
const login='lasrevinu333-design', sha='b'.repeat(40), run='99999999999';
const env={GITHUB_ACTIONS:'true', GITHUB_REPOSITORY:repo, GITHUB_REPOSITORY_ID:'1211694350',
  GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_JOB:'apply_current429', GITHUB_ACTOR:login,
  GITHUB_ACTOR_ID:'274282025', GITHUB_TRIGGERING_ACTOR:login, GITHUB_RUN_ID:run, GITHUB_SHA:sha,
  GITHUB_REF:ref, GITHUB_WORKFLOW_REF:repo+'/.github/workflows/production-backup-migration-rehearsal.yml@'+ref,
  GITHUB_RUN_ATTEMPT:'1', CURRENT429_EXPECTED_CANDIDATE:sha, CURRENT429_PRODUCTION_APPLY:'true', GH_TOKEN:'fixture'};
const receipt='synthetic receipt\n', digest=createHash('sha256').update(receipt).digest('hex');
const valid={state:'approved', user:{login,id:274282025,type:'User'},
  environments:[{id:123,name:'custodial-production'}],comment:'apply '+run+' '+sha+' '+digest};
const history=(records,init)=>async (url,options)=>{
  assert.equal(url,'https://api.github.com/repos/'+repo+'/actions/runs/'+run+'/approvals');
  assert.equal(options.redirect,'error');
  return Response.json(records,init);
};
test('requires the owner, signed bytes and exact original run',async()=>{
  assert.equal((await requireProductionReview(receipt,env,history([valid]))).digest,digest);
  await assert.rejects(requireProductionReview(receipt+' ',env,history([valid])));
  for(const key of Object.keys(env)) {
    let contacted=false;
    await assert.rejects(requireProductionReview(receipt,{...env,[key]:''},async()=>{contacted=true;}));
    assert.equal(contacted,false,key);
  }
});
test('a switch, blank review, wrong reviewer, stale or ambiguous response cannot authorize SQL',async()=>{
  for(const records of [[],{},null,[valid,valid],...[{state:'rejected'},{state:'bypassed'},{comment:''},
    {comment:valid.comment.replace(run,'9999')},{comment:valid.comment.replace(sha,'a'.repeat(40))},
    {user:{...valid.user,id:100}},{user:{...valid.user,type:'Bot'}},{user:{...valid.user,login:'other'}},
    {environments:[]},{environments:[{id:123,name:'github-pages'}]},
    {environments:[...valid.environments,...valid.environments]}].map(p=>[{...valid,...p}])])
    await assert.rejects(requireProductionReview(receipt,env,history(records)));
  for (const options of [{status:403},{status:500},{headers:{link:'next'}}])
    await assert.rejects(requireProductionReview(receipt,env,history([valid],options)));
  await assert.rejects(requireProductionReview(receipt,env,async()=>{throw Error('offline');}));
});
test('review precedes the first database credential and is rechecked before commit',()=>{
  const flow=readFileSync(new URL('../.github/workflows/production-backup-migration-rehearsal.yml',import.meta.url),'utf8');
  const apply=flow.split('\n  apply_current429:\n')[1];
  assert.match(apply,/^    environment: custodial-production$/m);
  assert.match(flow,/deploy_current429_if_verified:\n(?: +[^\n]+\n){3} +default: false/);
  assert.match(apply,/run: node scripts\/current429-review.mjs\n      - name: Verify signed rehearsal[\s\S]*secrets.SUPABASE_MIGRATION_DB_URL/);
  assert.doesNotMatch(apply.split('run: node scripts/current429-review.mjs')[0],/secrets\.|continue-on-error/);
  const source=readFileSync(new URL('./apply-current429-forward-plan.mjs',import.meta.url),'utf8');
  let index=source.indexOf('const target=verifySignedCurrent429Receipt(');
  assert.ok(index>0);
  for(const marker of ['await requireProductionReview(', 'validateProductionDatabaseUrl(', 'await db.connect()',
     "enter('verify_target_before_commit')",'await requireProductionReview(', 'commitRequested=true','await commitPreparedCurrent429(']) {
    const next=source.indexOf(marker,index+1);
    assert.ok(next>index,marker);
    index=next;
  }
});
test('the VM refuses a previous parked disk, an orphan mapper and unreadable state before allocation',t=>{
  const dir=mkdtempSync(join(tmpdir(),'runner-audit-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const root=join(dir,'workspace'),mapper=join(dir,'mapper');
  const check=()=>spawnSync('bash',['-c','source scripts/current429-vm-scratch.sh; require_current429_clean_runner "$1" "$2"','test',root,mapper]).status;
  mkdirSync(root);
  assert.equal(check(),1);
  mkdirSync(mapper);
  assert.equal(check(),0);
  const scratch=join(root,'.signed-current429.48992642681.ABCDEF12');
  mkdirSync(scratch);
  assert.equal(check(),1);
  rmSync(scratch,{recursive:true});
  symlinkSync('/nonexistent',join(mapper,'custodial-rehearsal-48992642681'));
  assert.equal(check(),1);
  const source=readFileSync('scripts/current429-vm-scratch.sh','utf8');
  assert.match(source,/require_current429_clean_runner \/mnt\/actions-runner \/dev\/mapper \|\| return 1[\s\S]*mktemp/);
});

test('independent runner check refuses active engines, mounts, unknown state and wrong owner',()=>{
  // Shell test doubles only, no real mount, container, daemon or VM is modified.
  const fixture=`
    source scripts/current429-vm-scratch.sh
    RUNNER_ENVIRONMENT=self-hosted
    RUNNER_NAME=custodial-foundation-zorin
    GITHUB_RUN_ATTEMPT=1
    GITHUB_RUN_ID=123
    [[ $1 != identity ]] || RUNNER_NAME=other
    findmnt() { echo /dev/vdb1; }
    find() { [[ $1 != /dev/mapper || $case != pending ]]; }
    mountpoint() {
      if [[ $case == bound ]]; then return 0; fi
      if [[ $case == error ]]; then return 1; fi
      return 32
    }
    systemctl() { [[ $case != stopped ]]; }
    docker() {
      if [[ $1 == info ]]; then echo /mnt/docker; return 0; fi
      if [[ $case == unknown ]]; then return 1; fi
      if [[ $case == busy ]]; then echo fixture; fi
    }
    case=$1
    verify_current429_vm_restored
  `;
  for(const mode of ['clean','identity','pending','bound','error','stopped','unknown','busy']) {
    const r=spawnSync('bash',['-c',fixture,'runner',mode]);
    assert.equal(r.status,mode==='clean'?0:1,mode);
  }
  const flow=readFileSync('.github/workflows/production-backup-migration-rehearsal.yml','utf8');
  assert.match(flow,/verify_current429_vm_restored[\s\S]*?github-token:[\s\S]*?if: always\(\) && inputs.use_secondary_drive_vm[\s\S]*?if ! verify_current429_vm_restored; then[\s\S]*?exit 1[\s\S]*?current429-vm-cleanup.json/);
});

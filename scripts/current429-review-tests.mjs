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
const env={CURRENT429_SCOPE:'backup_only',CURRENT429_ORIGIN_ID:'',GITHUB_ACTIONS:'true', GITHUB_REPOSITORY:repo, GITHUB_REPOSITORY_ID:'1211694350',
  GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_JOB:'apply_current429', GITHUB_ACTOR:login,
  GITHUB_ACTOR_ID:'274282025', GITHUB_TRIGGERING_ACTOR:login, GITHUB_RUN_ID:run, GITHUB_SHA:sha,
  GITHUB_REF:ref, GITHUB_WORKFLOW_REF:repo+'/.github/workflows/production-backup-migration-rehearsal.yml@'+ref,
  GITHUB_RUN_ATTEMPT:'1', CURRENT429_EXPECTED_CANDIDATE:sha, CURRENT429_PRODUCTION_APPLY:'true', GH_TOKEN:'fixture'};
const receipt='synthetic receipt\n', digest=createHash('sha256').update(receipt).digest('hex');
const valid={state:'approved', user:{login,id:274282025,type:'User'},
  environments:[{id:30536069148,name:'custodial-production'}],comment:'apply '+run+' '+sha+' '+digest};
const history=(records,init)=>async (url,options)=>{
  assert.equal(url,'https://api.github.com/repos/'+repo+'/actions/runs/'+run+'/approvals');
  assert.equal(options.redirect,'error');
  return Response.json(records,init);
};
test('requires the owner, signed bytes and exact original run',async()=>{
  assert.equal((await requireProductionReview(receipt,env,history([valid]))).digest,digest);
  await assert.rejects(requireProductionReview(receipt+' ',env,history([valid])));
  for(const key of Object.keys(env).filter(k=>k!=='CURRENT429_ORIGIN_ID')) {
    let contacted=false;
    await assert.rejects(requireProductionReview(receipt,{...env,[key]:''},async()=>{contacted=true;}));
    assert.equal(contacted,false,key);
  }
});
test('a switch, blank review, wrong reviewer, stale or ambiguous response cannot authorize SQL',async()=>{
  for(const records of [[],{},null,[valid,valid],...[{state:'rejected'},{state:'bypassed'},{comment:''},
    {comment:valid.comment.replace(run,'9999')},{comment:valid.comment.replace(sha,'a'.repeat(40))},
    {user:{...valid.user,id:100}},{user:{...valid.user,type:'Bot'}},{user:{...valid.user,login:'other'}},
    {environments:[]},{environments:[{id:30536069148,name:'github-pages'}]},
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
    GITHUB_WORKFLOW_REF=lasrevinu333-design/memphis-zoo-mcp/.github/workflows/production-backup-migration-rehearsal.yml@refs/heads/codex/custodial-429-rehearsal-preparation
    RUNNER_ENVIRONMENT=self-hosted
    RUNNER_NAME=custodial-foundation-zorin
    GITHUB_RUN_ATTEMPT=1
    GITHUB_RUN_ID=123
    [[ $1 != identity ]] || RUNNER_NAME=other
    findmnt() { echo /dev/vdb1; }
    # The real retention check pairs a mapper with a host mount. Model the
    # whole pair here, so a mocked find cannot disagree with the live VM.
    require_current429_retention() {
      [[ $1 == /dev/mapper && $case != invalid_retention ]]
    }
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
  for(const mode of ['clean','identity','invalid_retention','pending','bound','error','stopped','unknown','busy']) {
    const r=spawnSync('bash',['-c',fixture,'runner',mode]);
    assert.equal(r.status,mode==='clean'?0:1,mode);
  }
  const flow=readFileSync('.github/workflows/production-backup-migration-rehearsal.yml','utf8');
  assert.match(flow,/verify_current429_vm_restored[\s\S]*?github-token:[\s\S]*?if: always\(\) && inputs.use_secondary_drive_vm[\s\S]*?if ! verify_current429_vm_restored; then[\s\S]*?exit 1[\s\S]*?current429-vm-cleanup.json/);
});

import {writeFileSync} from 'node:fs';
import {checkRun,checkEnvelope,checkOrigin} from './current429-promotion.mjs';
const origin='99999999998';
const principal={id:274282025,login};
const description={id:Number(origin),repository:{full_name:repo,id:1211694350},head_repository:{full_name:repo},
  actor:principal,triggering_actor:principal,head_sha:sha,head_branch:ref.slice(11),
  event:'workflow_dispatch',path:'.github/workflows/production-backup-migration-rehearsal.yml',run_attempt:1,status:'completed',conclusion:'success'};
function jobs(id,promote=false){
 return {total_count:3,jobs:['rehearse','sign_current429_vm','apply_current429'].map((name,i)=>({
   name,run_id:Number(id),head_sha:sha,status:'completed',conclusion:((i===2)===promote)?'success':'skipped',steps:[]}))};
}
const envelope={format:'memphis-zoo-release-migration-rehearsal-attestation.v1',algorithm:'hmac-sha256',signature:'c'.repeat(64),
 attestation:{workflow_ref:env.GITHUB_WORKFLOW_REF,repository:repo,receipt_sha256:digest,workflow_sha:sha,run_id:origin,
 run_attempt:'1',backup_run_id:'47982306332',result_completed_at:new Date(Date.now()-2000).toISOString(),attested_at:new Date(Date.now()-1000).toISOString()}};
const cleanup={encrypted_scratch_closed:true,runner_restored:true};
test('separate completed jobs and original receipt, never a rerun, failed, ambiguous or mixed pair',()=>{
 checkOrigin(origin,run);checkRun(description,jobs(origin),origin,sha,'rehearsal');
 checkRun({...description,id:Number(run)},jobs(run,true),run,sha,'apply');
 for(const invalid of [run,'',null,'001','../','999999999999','0'])assert.throws(()=>checkOrigin(invalid,run));
 for(const patch of [{head_sha:'0'.repeat(40)},{id:Number(run)},{head_branch:'main'},{conclusion:'cancelled'},{event:'push'},
   {triggering_actor:{id:123,login}},{run_attempt:2},{path:'other'},{status:'in_progress'}])
   assert.throws(()=>checkRun({...description,...patch},jobs(origin),origin,sha,'rehearsal'));
 for(const j of [jobs(origin,true),jobs(run),{...jobs(origin),total_count:4}])assert.throws(()=>checkRun(description,j,origin,sha,'rehearsal'));
 const mixed=jobs(origin);mixed.jobs[2].steps=[{name:'unwanted'}];assert.throws(()=>checkRun(description,mixed,origin,sha,'rehearsal'));
});
test('refuse stale, altered, reversed and unclean source receipts',()=>{
 checkEnvelope(receipt,envelope,cleanup,origin,sha);
 for(const patch of [{run_id:run},{run_attempt:'2'},{result_completed_at:new Date(Date.now()-86402000).toISOString()},
  {attested_at:new Date(Date.now()+60000).toISOString()},{backup_run_id:'1'},{workflow_sha:'x'},{receipt_sha256:'x'}])
   assert.throws(()=>checkEnvelope(receipt,{...envelope,attestation:{...envelope.attestation,...patch}},cleanup,origin,sha));
 assert.throws(()=>checkEnvelope(receipt+'x',envelope,cleanup,origin,sha));
 assert.throws(()=>checkEnvelope(receipt,envelope,{...cleanup,runner_restored:false},origin,sha));
});
test('owner review binds both distinct jobs, signed bytes, artifact, branch and environment before use',async t=>{
 const folder=mkdtempSync(join(tmpdir(),'proof-'));t.after(()=>rmSync(folder,{recursive:true,force:true}));
 for(const [n,v] of [['production-backup-migration-rehearsal-attestation',envelope],['current429-vm-cleanup',cleanup]])writeFileSync(join(folder,n+'.json'),JSON.stringify(v));
 const vars={...env,CURRENT429_SIGNED_REHEARSAL_DIR:folder,CURRENT429_SCOPE:'inspection_release',CURRENT429_ORIGIN_ID:origin};
 const artifact={name:'production-backup-migration-rehearsal-'+origin,id:77,expired:false,digest:'sha256:'+'c'.repeat(64),workflow_run:{id:Number(origin),head_sha:sha}};
 const review={...valid,comment:['apply',run,origin,sha,digest].join(' ')};
 const fake=(rev=review,a=artifact,head=sha)=>async url=>{
  if(url.endsWith('/'+run+'/approvals'))return Response.json([rev]);
  if(url.endsWith('/git/ref/heads/'+description.head_branch))return Response.json({object:{sha:head}});
  assert.ok(url.includes('/runs/'+origin));
  return Response.json(url.includes('/jobs?')?jobs(origin):url.includes('/artifacts?')?{total_count:1,artifacts:[a]}:description);
 };
 assert.equal((await requireProductionReview(receipt,vars,fake())).original.artifact,'77');
 for(const req of [fake(valid),fake({...review,environments:[{id:1,name:'custodial-production'}]}),
  fake(review,{...artifact,expired:true}),fake(review,{...artifact,workflow_run:{id:Number(run),head_sha:sha}}),fake(review,artifact,'0'.repeat(40))])
  await assert.rejects(requireProductionReview(receipt,vars,req));
});
test('a mapper with an archive-looking name alone is never a retained volume',t=>{
 const base=mkdtempSync(join(tmpdir(),'untrusted-retention-'));t.after(()=>rmSync(base,{recursive:true,force:true}));
 const path=join(base,'custodial-retained-48992642681');writeFileSync(path,'');
 assert.equal(spawnSync('bash',['-c','source scripts/current429-vm-scratch.sh; require_current429_clean_runner "$1" "$1"','test',base]).status,1);
});

// Run only the read-only portion of the real shell. Exclude the entire setup
// and cleanup bodies, even if a fixture or a future guard behaves incorrectly.
const vmScript=readFileSync('scripts/current429-vm-scratch.sh','utf8');
const boundary=vmScript.indexOf('  ulimit -c 0\n');
assert.ok(boundary>vmScript.indexOf('\nopen_current429_vm_scratch() {') && boundary<vmScript.indexOf('vm_scratch="$(mktemp'));
const restored=vmScript.indexOf('\nverify_current429_vm_restored() {');
assert.ok(restored>boundary);
const readOnlyVm=vmScript.slice(0,boundary)+'  return 86\n}\n'+vmScript.slice(restored);
function vmProbe(mode,entry='open_current429_vm_scratch') {
  const doubles=`
    GITHUB_WORKFLOW_REF=lasrevinu333-design/memphis-zoo-mcp/.github/workflows/production-backup-migration-rehearsal.yml@refs/heads/codex/custodial-429-rehearsal-preparation
    RUNNER_ENVIRONMENT=self-hosted RUNNER_NAME=custodial-foundation-zorin GITHUB_RUN_ATTEMPT=1 GITHUB_RUN_ID=123
    mode=$1
    if [[ $mode == identity ]]; then GITHUB_RUN_ATTEMPT=2; fi
    findmnt() {
      if [[ $3 == TARGET ]]; then echo /mnt; else echo /dev/vdb1; fi
      [[ $mode != findmnt ]]
    }
    stat() {
      if [[ $2 == %r:%F ]]; then
        [[ $1 == -Lc && $3 == /dev/mapper/custodial-rehearsal-123 ]] || return 1
        if [[ $mode == other_volume ]]; then echo '44:block special file'
        else echo '33:block special file'; fi
        [[ $mode != uncertain_volume ]]
        return
      fi
      if [[ $2 == %d:%i:%F ]]; then
        local device=33 inode kind=directory
        case $3 in
          /fixture/docker) inode=100 ;;
          /fixture/containerd) inode=200 ;;
          /fixture/work) inode=300 ;;
          /fixture/process-tmp) inode=400 ;;
          /mnt/docker) inode=100 ;;
          /var/lib/containerd) inode=200 ;;
          *) return 1 ;;
        esac
        case "$mode:$3" in
          wrong_mount:/var/lib/containerd|temp_elsewhere:/fixture/process-tmp) device=22 ;;
          aliases:/fixture/containerd|aliases:/var/lib/containerd) inode=100 ;;
          crossed:/mnt/docker) inode=200 ;;
          crossed:/var/lib/containerd) inode=100 ;;
          shared_work:/fixture/process-tmp) inode=300 ;;
          other_docker:/mnt/docker|other_containerd:/var/lib/containerd) inode=900 ;;
          redirect:/fixture/work) kind='symbolic link' ;;
        esac
        echo "$device:$inode:$kind"
        [[ $mode != partial_mount ]]
        return
      fi
      if [[ $3 != / && $3 != /mnt/actions-runner ]]; then
        if [[ $mode == wrong_mount && $3 == /var/lib/containerd ]]; then echo 22; else echo 33; fi
        [[ $mode != partial_mount ]]
        return
      fi
      if [[ $3 == / ]]; then
        [[ $mode != root ]] || return 1
        echo 11
      else
        [[ $mode != disk ]] || return 1
        if [[ $mode == same ]]; then echo 11; else echo 22; fi
      fi
    }
    require_current429_retention() { [[ $mode != retained && $mode != combined ]]; }
    find() { [[ $mode != unreadable ]]; }
    df() {
      echo '      Avail'
      case $mode in
        low|combined) echo 68719476735 ;;
        malformed) echo unknown ;;
        partial) echo 68719476736; return 1 ;;
        *) echo 68719476736 ;;
      esac
    }
    swapon() {
      if [[ $mode == swap ]]; then echo partition; fi
      [[ $mode != unknown_swap ]]
    }
    docker() {
      if [[ $1 == info ]]; then echo /mnt/docker; [[ $mode != docker_root ]]; return; fi
      if [[ $mode == busy ]]; then echo fixture; fi
      [[ $mode != unknown_ps ]]
    }
    containerd() { echo "root = '/var/lib/containerd'"; [[ $mode != config ]]; }
    mountpoint() { if [[ $mode == bound ]]; then return 0; fi; return 32; }
    systemctl() { [[ $mode != stopped ]]; }
    vm_mount=/fixture
    vm_mapper=custodial-rehearsal-123
    node() { [[ $mode != memory && $mode != combined ]]; }
  `;
  return spawnSync('bash',['-uc',readOnlyVm+doubles+'\n'+entry,'fixture',mode],
    {encoding:'utf8',env:{PATH:'/usr/bin:/bin'},timeout:3000});
}
test('healthy runner reaches the scratch boundary and unhealthy state refuses setup',()=>{
  assert.equal(vmProbe('healthy').status,86);
  for(const mode of ['identity','same','retained','unreadable','low','malformed','swap','busy','unknown_ps','bound','stopped']){
    assert.equal(vmProbe(mode).status,1,mode);
  }
});
for(const mode of ['unknown_swap','disk','root','findmnt','partial','config','docker_root']){
  test('scratch setup refuses an inconclusive probe for '+mode,()=>{
    assert.equal(vmProbe(mode).status,1);
  });
}
test('dedicated runner checks resources before download and retains separate cleanup checks',()=>{
  const workflow=readFileSync('.github/workflows/production-backup-teton438-rehearsal.yml','utf8');
  assert.match(workflow,/verify_current429_vm_ready\n[\s\S]*?requirePinnedPgRestoreMemory\('immutable-private-fresh-postgres'[\s\S]*?actions\/download-artifact@[\s\S]*?open_current429_vm_scratch[\s\S]*?if ! verify_current429_vm_restored; then/);
  assert.match(vmScript,/requirePinnedPgRestoreMemory\('immutable-private-fresh-postgres'/);
  const check=mode=>vmProbe(mode,'verify_current429_vm_ready');
  assert.equal(check('healthy').status,0);
  for(const mode of ['identity','memory','retained','disk','low','unknown_swap','stopped','busy','config','bound']){
    assert.equal(check(mode).status,1,mode);
  }
  const result=check('combined');
  assert.equal(result.status,1);
  assert.match(result.stderr,/retained evidence/i);
  assert.match(result.stderr,/memory/i);
  assert.match(result.stderr,/scratch space/i);
  for(const mode of ['memory','low']){
    assert.equal(vmProbe(mode,'verify_current429_vm_restored').status,0,mode);
  }
});

test('verify both engine mounts and all containers before exposing scratch to the worker',()=>{
  const check=mode=>vmProbe(mode,'require_current429_bound_storage');
  assert.equal(check('healthy').status,0);
  for(const mode of ['unknown_ps','busy','docker_root','disk','partial_mount','wrong_mount']){
    assert.equal(check(mode).status,1,mode);
  }
  assert.match(vmScript,/sudo -n systemctl start containerd.service docker.socket docker.service\n  require_current429_bound_storage \|\| return 1\n  export RUNNER_TEMP=/);
});

test('refuse a memory shortfall after download before allocating the scratch volume',()=>{
  const result=vmProbe('memory');
  assert.equal(result.status,1);
  assert.match(result.stderr,/memory/i);
});
for(const mode of ['other_docker','other_containerd','crossed','aliases','temp_elsewhere',
                   'shared_work','redirect','other_volume','uncertain_volume','memory']){
  test('withhold the backup workspace after engine restart for '+mode,()=>{
    const result=vmProbe(mode,'require_current429_bound_storage');
    assert.equal(result.status,1);
    assert.match(result.stderr,mode==='memory'?/memory/i:/scratch/i);
  });
}

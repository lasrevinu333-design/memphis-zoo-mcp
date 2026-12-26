// Entirely synthetic. No signing, GitHub requests, database, subprocess workflow or release admission.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stableJson} from '../disaster-recovery-crypto.mjs';
import {release} from '../teton438-release.mjs';
import {prepareOriginalMigrationReceipt,writePrivateReceipt} from '../original-release-migration-commit.mjs';
import {acknowledgedCommit,recordTeton438Readback} from '../teton438-outcome.mjs';
import {readFoundationHandoff} from '../teton438-handoff.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const origin='60000000001',run='60000000002',login='lasrevinu333-design';
const repo=login+'/memphis-zoo-mcp',branch='codex/custodial-429-rehearsal-preparation';
const path='.github/workflows/production-backup-teton438-rehearsal.yml';
const principal={login,id:274282025,type:'User'};
const prefix='current429-production-migration-commit-';
const metadata='c681bfc04e83426c9bd41f1c1c18f0ecb9ab80d45c709f9a30e21bd14b97bc7d';
const time=minute=>'2026-12-26T08:'+minute+':00Z';

function jobSet(id,commit,apply){
  const scope={id:Number(id),head_sha:commit,head_branch:branch};
  const jobs=['rehearse','sign_current429_vm','apply_current429'].map((name,i)=>({
    name,run_id:scope.id,run_attempt:1,head_sha:commit,status:'completed',steps:[],
    started_at:time(['00','12','18'][i]),completed_at:time(['11','15','21'][i]),
    conclusion:(i===2)===apply?'success':'skipped'}));
  return {run:{...scope,repository:{full_name:repo,id:1211694350},head_repository:{full_name:repo},
    actor:principal,triggering_actor:principal,event:'workflow_dispatch',path,run_attempt:1,status:'completed',conclusion:'success'},
    jobs:{total_count:3,jobs},artifacts:{total_count:1,artifacts:[{
      name:apply?'current429-apply-receipt-'+id+'-1':'production-backup-migration-rehearsal-'+id,
      id:apply?78:77,expired:false,workflow_run:scope}]}};
}

function archive(directory,group,files){
  const item=group.artifacts.artifacts[0];
  const file=join(directory,item.name+'.zip');
  execFileSync('python3',['-I','-B','-c',[
    'import json, os, sys, zipfile','os.umask(0o077)',
    'with zipfile.ZipFile(sys.argv[1],"w") as z:',
    '    for name, data in json.load(sys.stdin).items(): z.writestr(name,data)'].join('\n'),file],
    {input:JSON.stringify(files),stdio:'pipe'});
  const bytes=readFileSync(file);
  item.digest='sha256:'+hash(bytes);
  item.size_in_bytes=bytes.length;
}

export async function syntheticHandoff(sample,inspect){
  const directory=mkdtempSync(join(tmpdir(),'test-foundation-'));
  try{
    const result={...sample,qualification_run_id:origin,completed_at:time('10')};
    const {source_commit:commit,source_tree:tree,teton438_target_capture:{target,plan_sha256}}=result;
    const receipt=JSON.stringify(result)+'\n',digest=hash(receipt);
    const envelope={format:'memphis-zoo-release-migration-rehearsal-attestation.v1',algorithm:'hmac-sha256',
      key_id:'fictional',signature:'0'.repeat(64),attestation:{repository:repo,workflow_ref:repo+'/'+path+'@refs/heads/'+branch,
        workflow_sha:commit,run_id:origin,run_attempt:'1',backup_run_id:release.runId,result_completed_at:result.completed_at,
        attested_at:time('13'),receipt_sha256:digest,result_sha256:hash(stableJson(result))}};
    const rehearsal=jobSet(origin,commit,false),apply=jobSet(run,commit,true);
    apply.approvals=[{state:'approved',user:principal,environments:[{id:30536069148,name:'custodial-production'}],
      comment:['apply',run,origin,commit,digest].join(' ')}];
    const signed={'production-backup-migration-rehearsal.jsonl':receipt,
      'production-backup-migration-rehearsal-attestation.json':JSON.stringify(envelope),
      'current429-vm-cleanup.json':JSON.stringify({encrypted_scratch_closed:true,runner_restored:true})};
    const attempt={schema:'custodial.current429-original-migration-commit.v1',postgres_transaction_id:'98765',
      project_ref:release.projectRef,candidate_commit:commit,candidate_tree:tree,run_id:run,run_attempt:'1',
      verified_rehearsal_receipt_sha256:digest,rehearsal_run_id:origin,rehearsal_artifact_id:'77',
      backup_run_id:release.runId,archive_digest:release.archiveDigest,plan_sha256,
      source_catalog_fingerprint:release.sourceCatalog,source_ledger_sha256:release.sourceLedgerSha256,
      target_catalog_fingerprint:target.catalog.fingerprint,target_ledger_sha256:target.ledger_sha256,
      outcome:'UNKNOWN',retry_safe:false};
    prepareOriginalMigrationReceipt(attempt,directory);
    const ack=acknowledgedCommit(attempt);
    writePrivateReceipt(directory,prefix+'acknowledged.json',ack);
    const observed={original_transaction_readback:'COMMITTED',application_locks_release_verified:true,
      production_target_verified:true,target_ledger_metadata_sha256:metadata,
      sql_operational_day_0400_chicago:{service_date:'2026-12-25',status:'current',roster_rows:5,published:true,projection_bound:true},
      sql_employee_week_civil_chicago:{today:'2026-12-26',dates_checked:['2026-12-26','2026-12-27'],
        dates_missing_coverage:[],working_coverage:true,coverage_version:2,explicit_off_days:[]}};
    const {project_ref,...entry}=await recordTeton438Readback({directory,attempt,target,observed,
      probe:async()=>({ok:true,http_status:200}),elapsed:()=>701});
    const files=Object.fromEntries(readdirSync(directory).map(n=>[n,readFileSync(join(directory,n),'utf8')]));
    const log='current429-apply-receipt.jsonl';
    files[log]=[{...attempt,phase:'PREPARED_FOR_COMMIT'},ack,entry].map(r=>JSON.stringify(r)+'\n').join('');
    archive(directory,rehearsal,signed);
    archive(directory,apply,files);
    const input=join(directory,'input.json');
    const save=payload=>writeFileSync(input,JSON.stringify(payload),{mode:0o600});
    const read=()=>readFoundationHandoff(input,{commit,tree},
      {stage:'Foundation',entries:438,selectionSha256:plan_sha256,ledgerSha256:metadata});
    save({rehearsal,apply});
    const packet=read();
    assert.ok(!('current_chicago_week' in packet.result.teton438_target_capture.target));
    assert.equal(packet.executionAuthorized,false);
    assert.equal(packet.verified.phase,'READBACK_VERIFIED');
    assert.equal(packet.archive.apply_receipt_sha256,hash(files[log]));
    if(inspect)return await inspect({input,directory,packet});
    for(const change of [
      p=>p.rehearsal.jobs.jobs[0].started_at=time('05'),
      p=>p.rehearsal.jobs.jobs[0].completed_at=time('09'),
      p=>p.rehearsal.jobs.jobs[0].completed_at=time('14'),
      p=>delete p.rehearsal.jobs.jobs[0].started_at,
      p=>{p.apply.jobs.jobs[2].started_at='2026-12-26T10:01:00Z';p.apply.jobs.jobs[2].completed_at='2026-12-26T10:03:00Z';},
      p=>p.apply.approvals[0].comment+='x',p=>p.rehearsal.jobs.jobs[1].run_attempt++,
      p=>p.apply.run.conclusion='failure',p=>p.apply.jobs.jobs[2].started_at=time('14'),
      p=>p.apply.artifacts.artifacts[0].digest='sha256:'+'0'.repeat(64),
      p=>p.rehearsal.artifacts.artifacts[0].workflow_run.head_sha='0'.repeat(40),
      p=>p.apply.artifacts.artifacts[0].expired=true,
      p=>{p.apply.artifacts.artifacts.push(p.apply.artifacts.artifacts[0]);p.apply.artifacts.total_count++;}
    ]){
      const payload=JSON.parse(JSON.stringify({rehearsal,apply}));
      change(payload);save(payload);assert.throws(read);
    }
    for(const change of [
      f=>delete f[prefix+'readback.json'],f=>f[prefix+'unknown.json']='{}',
      f=>f[log]+='{}\n',f=>f[prefix+'verified.json']=f[prefix+'readback.json'],
      f=>f[prefix+'readback.json']=f[prefix+'readback.json'].replace('98765','98766'),
    ]){
      const altered={...files};change(altered);archive(directory,apply,altered);
      save({rehearsal,apply});assert.throws(read);
    }
    archive(directory,apply,files);
    const altered={...signed,'production-backup-migration-rehearsal.jsonl':receipt+'\n'};
    archive(directory,rehearsal,altered);save({rehearsal,apply});assert.throws(read);
    assert.ok(!readdirSync(directory).some(n=>n.startsWith('.foundation-')));
  }finally{rmSync(directory,{recursive:true,force:true});}
}

import {SCHEMA_CATALOG_NAMES} from '../schema-fingerprint-catalog.mjs';
import {readCurrent437TetonPlan} from '../current437-teton-forward-source.mjs';
export function sampleResult(summarizeCurrentWeekCoverage){
 const week=Array.from({length:7},(_,i)=>({today:'2026-12-26',transaction_at:'2026-12-26T08:04:00.000Z',service_date:'2026-12-'+String(21+i).padStart(2,'0'),
   governed:true,projection_status:'current',roster_employees:2,current_employees:2,normal_assignments:3,
   assignment_differences:0,employees_missing_assignments:0,lunch_coverage_current:true,employee_days_sha256:'a'.repeat(64),
   reader_execute:true,coverage_version:2,capacity_rows:0,invalid_capacity_rows:0,explicit_off_day:false}));
 const cap={filesystem_type:'ext4',free_bytes:14*1024**3,free_inodes:80000};const phase={pgdata:cap,wal:cap};
 const candidate='a'.repeat(40),tree='b'.repeat(40),runId='123';
 const plan=readCurrent437TetonPlan();
 const sourceCounts={...Object.fromEntries(SCHEMA_CATALOG_NAMES.map(k=>[k,5])),
   sequence_grants:0,tables:99,recovery_schema_owners:1,private_schema_owners:3};
 const counts={...sourceCounts,functions:9,routine_grants:9};
 const result={source_commit:candidate,source_tree:tree,qualification_run_id:runId,backup_run_id:release.runId,archive_digest:release.archiveDigest,
   ok:true,scope:'backup_only',provider_verified:true,isolated_reconciliation_observed:true,cleanup_checked:true,
   completed_at:'2026-12-26T08:10:00.000Z',disposable_database_restore_outcome:'RESULT_RETURNED',production_restore_performed:false,
   scratch:{layout:'owned_local_volume',volume_removed:true,samples:2,minimum_bytes:12*1024**3,minimum_inodes:64*1024,admission:phase,minimum:phase,final:phase},
   current428_baseline:{scope:'original_owner_paused_restore_readback',archive_digest:release.archiveDigest,ledger_count:437,ledger_head:release.sourceHead,restored_recipes:52,registry_rows:7820,forwards_applied:false,reconciliation_required:true,open_discrepancies:[],application_data_tables:99,application_data_sha256:'c'.repeat(64)},
   teton438_target_capture:{scope:'isolated_teton438_rollback_target',archive_digest:release.archiveDigest,candidate_commit:candidate,candidate_tree:tree,
    plan_sha256:plan.plan_sha256,rollback_verified:true,runtime_admission:false,production_written:false,original_data_preserved:true,application_tables_preserved:99,
    target:{teton_delta_verified:true,checked_routine_and_grant_delta:true,recovery_inventory_exact:true,event_guards_preserved:true,event_guard_sha256:'d'.repeat(64),
      registry_sha256:'e'.repeat(64),ledger_count:438,ledger_head:plan.expected_target_ledger_head,ledger_sha256:'f'.repeat(64),source_catalog_counts:sourceCounts,catalog:{fingerprint:'a'.repeat(64),counts},
      current_chicago_week:week,current_chicago_week_coverage:summarizeCurrentWeekCoverage(week,{requireVersion2:true})}}};
 return result;
}

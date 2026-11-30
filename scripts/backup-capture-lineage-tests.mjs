import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {assertBackupCaptureLineage}from './backup-capture-lineage.mjs';
const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root)),state=JSON.parse(read('release/production-migration-state.json')),profile=JSON.parse(read('release/production-target-schema-profile.json'));
assertBackupCaptureLineage(state,profile,read);let checks=1;
for(const mutate of [s=>s.backup_evidence.last_verified.reviewed_target_report=s.target.normal_source_capture.report,s=>s.backup_evidence.last_verified.archive_digest='0'.repeat(64),s=>s.target.normal_source_capture.original_backup_run_id++,s=>s.target.normal_source_capture.runtime_admission=true,s=>s.target.normal_source_capture.report.sha256='0'.repeat(64),s=>s.target.normal_source_capture.rollback_evidence.committed=true]){const s=structuredClone(state);mutate(s);assert.throws(()=>assertBackupCaptureLineage(s,profile,read));checks++;}
assert.throws(()=>assertBackupCaptureLineage(state,profile,path=>{const b=read(path);if(path.includes('SOURCE303_PREDECESSOR'))return Buffer.concat([b,Buffer.from(' ')]);return b;}));checks++;
for(const mutate of [p=>p.capture.report_sha256='0'.repeat(64),p=>p.capture.candidate_commit='0'.repeat(40),p=>p.archive_digest='0'.repeat(64),p=>p.capture.target_ledger_count++,p=>p.source_migrations++,p=>p.evidence.find(r=>r.path.includes('SOURCE311_PRODUCTION_ROLE_ORDER_TARGET_CAPTURE')).sha256='0'.repeat(64)]){const p=structuredClone(profile);mutate(p);assert.throws(()=>assertBackupCaptureLineage(state,p,read));checks++;}
for(const needle of ['SOURCE311_PRODUCTION_ROLE_ORDER_TARGET_CAPTURE','SOURCE304_PREDECESSOR_PRODUCTION_MIGRATION_STATE','SOURCE304_PREDECESSOR_PRODUCTION_TARGET_PROFILE']){assert.throws(()=>assertBackupCaptureLineage(state,profile,path=>{const bytes=read(path);return path.includes(needle)?Buffer.concat([bytes,Buffer.from(' ')]):bytes}));checks++;}
// The predecessor backup and the later rollback capture used different
// archives. Substituting either legitimate identity for the other must fail.
const previousBackup=state.backup_evidence.last_verified;
const measured=state.target.normal_source_capture;
assert.notEqual(previousBackup.workflow_run_id,measured.original_backup_run_id);
assert.notEqual(previousBackup.archive_digest,measured.archive_digest);
for(const field of ['workflow_run_id','archive_digest']){
 const changed=structuredClone(state);
 changed.backup_evidence.last_verified[field]=field==='workflow_run_id'?measured.original_backup_run_id:measured.archive_digest;
 assert.throws(()=>assertBackupCaptureLineage(changed,profile,read));checks++;
}
const wrongCapture=structuredClone(state);
wrongCapture.target.normal_source_capture.original_backup_run_id=previousBackup.workflow_run_id;
assert.throws(()=>assertBackupCaptureLineage(wrongCapture,profile,read));checks++;
console.log(JSON.stringify({status:'PASS_EXACT_ANCESTOR_BACKUP_AND_SEPARATE_ROLLBACK_CAPTURE_LINEAGE',checks,backup_reference_unchanged:true,production:false,release_admission:false,runtime_admission:false,full_rehearsal:false}));

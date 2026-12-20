// Private synthetic test helpers. No credentials, database connection or execution path.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,openSync,closeSync,writeSync,fsyncSync,mkdirSync,lstatSync,fstatSync,realpathSync,constants} from 'node:fs';
import {resolve,isAbsolute,dirname} from 'node:path';
import {PRODUCTION_DATABASE_IDENTITY} from '../production-database-identity.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const fail=code=>{throw Object.assign(new Error(code),{code});};
export const PREPARATION_SQL=Object.freeze({
 snapshot:'select public.static_weekly_manual_roster_snapshot(public.sch_service_date(statement_timestamp())) as snapshot',
 interpret:'set local jit = off',
 prepare:'select public.static_weekly_prepare_coverall_activation($1::jsonb) as receipt',
});
export function parsePreparationArgs(argv){
 const values={apply:false};const names=new Map([['--expected-project','project'],['--ca-file','caFile'],['--out','out'],['--expected-date','date'],['--expected-revision','revision']]);
 for(let n=0;n<argv.length;n++){
  const key=argv[n];if(key==='--apply'){if(values.apply)fail('DUPLICATE_APPLY_FLAG');values.apply=true;continue;}
  const prop=names.get(key);if(!prop||Object.hasOwn(values,prop)||n+1>=argv.length||argv[n+1].startsWith('--'))fail('INVALID_PACKET_PREPARATION_ARGUMENT');values[prop]=argv[++n];
 }
 assert.equal(values.project,PRODUCTION_DATABASE_IDENTITY.project_ref,'Exact expected project argument required');
 assert.ok(isAbsolute(values.caFile??'')&&isAbsolute(values.out??''),'Absolute CA/output paths required');
 assert.match(values.date??'',/^\d{4}-\d{2}-\d{2}$/);assert.equal(new Date(values.date+'T12:00Z').toISOString().slice(0,10),values.date);
 assert.match(values.revision??'',/^(0|[1-9]\d*)$/);values.revision=Number(values.revision);assert.ok(Number.isSafeInteger(values.revision)&&values.revision<Number.MAX_SAFE_INTEGER);
 return values;
}
export function validatePreparationTarget(row){
 if(!row||row.enabled!==true||!UUID.test(row.cohort_principal_id??'')||!Array.isArray(row.permissions)||!row.permissions.includes('custodialManagementAdmin')
  ||row.active!==true||row.revoked_at!==null||row.is_system_principal!==true||!row.approved_by||!row.approved_at||!row.approval_ref
  ||!Number.isSafeInteger(row.policy_version)||row.policy_version<1||!Number.isSafeInteger(row.security_epoch)||row.security_epoch<1)
  fail('APPROVED_ENABLED_COHORT_PREPARATION_TARGET_REQUIRED');
 // A packet target, not a chosen name/actor, owner assertion or browser token.
 return {managerId:row.cohort_principal_id,policyVersion:row.policy_version,securityEpoch:row.security_epoch,permission:'custodialManagementAdmin'};
}
export function createPrivatePacketIntent(out,intent){
 assert.ok(isAbsolute(out));assert.equal(realpathSync(dirname(out)),dirname(out),'Output parent must be a real existing directory');
 mkdirSync(out,{mode:0o700});assert.equal(lstatSync(out).mode&0o777,0o700);
 const parentFd=openSync(dirname(out),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{fsyncSync(parentFd);}finally{closeSync(parentFd);} // Existing path/intent is never adopted/retried.
 const write=(name,value)=>{
  assert.match(name,/^[A-Z0-9_.-]+\.json$/);const path=resolve(out,name),v=Buffer.from(JSON.stringify(value,null,2)+'\n'),fd=openSync(path,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);
  try{assert.ok(fstatSync(fd).isFile());let pos=0;while(pos<v.length){const n=writeSync(fd,v,pos);assert.ok(n>0);pos+=n;}fsyncSync(fd);}finally{closeSync(fd);}
  const dfd=openSync(out,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{fsyncSync(dfd);}finally{closeSync(dfd);}
  const check=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);let current;
  try{current=readFileSync(check);}finally{closeSync(check);}assert.equal(sha(current),sha(v));return{path,sha256:sha(v),bytes:v.length};
 };
 write('INTENT.json',intent);return write;
}
export function validatePacketPreparationProfile(profile,client){
 assert.deepEqual([profile.actor,profile.original_actor,profile.database_name,profile.ledger_owner,profile.release_membership,profile.replication_role,profile.tls],
  ['postgres','postgres','postgres','postgres',true,'origin',true],'Actual original postgres ledger owner, release membership and TLS required');
 assert.ok(['TLSv1.2','TLSv1.3'].includes(profile.tls_version));assert.ok(Number.isSafeInteger(profile.backend_pid)&&profile.backend_pid>0);
 assert.equal(client.connection?.stream?.encrypted,true);assert.equal(client.connection?.stream?.authorized,true,'Verified certificate chain required');return profile;
}

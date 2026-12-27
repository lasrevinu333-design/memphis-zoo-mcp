import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const container=`mz_recorder_test_${process.pid}`;
const socket=mkdtempSync(join(tmpdir(),'mz-recorder-socket-'));
chmodSync(socket,0o1777);
const image='supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed';
const docker=(args,timeout=30000)=>execFileSync('docker',args,{encoding:'utf8',timeout,stdio:['ignore','pipe','pipe']});
let ownedId, ownerLabel;
console.log(JSON.stringify({owned_container:container,owned_socket:socket,image,cleanup:'exact container and temporary socket in finally',network:'none',production:false}));
try {
  docker(['image','inspect',image]);
  ownerLabel=`mz.recorder=${randomUUID()}`;
  const id=docker(['run','--pull=never','-d','--label',ownerLabel,'--network','none','--name',container,'--tmpfs','/var/lib/postgresql/data:rw,size=512m',
    '--mount',`type=bind,source=${socket},target=/var/run/postgresql`,'-e','POSTGRES_PASSWORD=postgres',image]).trim();
  assert.match(id,/^[a-f0-9]{64}$/);
  ownedId=id;
  // The pinned image starts and stops a socket-only server during initdb.
  // Only the final primary accepts TCP inside this network-disabled container.
  const query="select current_database(),pg_is_in_recovery()::text,"+
    "(select count(*) from pg_roles where rolname in ('anon','authenticated','service_role','supabase_admin')),"+
    "extract(epoch from pg_postmaster_start_time())::text";
  // Preserve the sample cap, but reserve time for cleanup on a slow daemon.
  const deadline=performance.now()+120000;
  let ready=0, previous;
  for(let i=0;i<120 && ready<4;i++){
    const remaining=Math.floor(deadline-performance.now());
    if(remaining<=0)break;
    let current;
    try {
      current=docker(['exec','-e','PGPASSWORD=postgres','-e','PGCONNECT_TIMEOUT=2',id,'psql',
        '-X','-q','-At','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-U','supabase_admin','-d','postgres','-c',query],Math.min(30000,remaining)).trim();
    } catch {
      // A failed connection breaks the consecutive sample sequence.
    }
    if(current && /^postgres[|]false[|]4[|][0-9]+(?:[.][0-9]+)?$/.test(current)){
      ready=current===previous?ready+1:1;
    }else ready=0;
    previous=current;
    if(ready<4 && performance.now()+500<deadline)await new Promise(resolve=>setTimeout(resolve,500));
    else break;
  }
  assert.equal(ready,4,'isolated recorder requires four checks of one final PostgreSQL primary');
  console.log('ISOLATED_RECORDER_PRIMARY_READY',id,previous);
  const child=spawn(process.execPath,['scripts/production-release-recorder-database-tests.mjs'],{stdio:'inherit',
    env:{...process.env,RECORDER_TEST_CONTAINER:container,RECORDER_TEST_SOCKET:socket},timeout:120000});
  const result=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
  assert.equal(result.signal,null);
  process.exitCode=result.code||0;
} finally {
  // A detached run can allocate a container before reporting a start error.
  // Never adopt a same-name container without the unique label from this run.
  if(ownerLabel && !ownedId){
    const found=docker(['ps','-a','--no-trunc','--filter',`name=^/${container}$`,
      '--filter',`label=${ownerLabel}`,'--format','{{.ID}}']).trim();
    if(found){assert.match(found,/^[a-f0-9]{64}$/);ownedId=found;}
  }
  if(ownedId){
    // The image changes ownership of its socket directory. Restore ownership of
    // only this task-owned mount before removing the container and its sockets.
    try{docker(['exec','-u','0',ownedId,'chown','-R',`${process.getuid()}:${process.getgid()}`,'/var/run/postgresql']);}
    catch {
      // A stopped container cannot exec. Keep the failure and finish cleanup.
      process.exitCode ||= 1;
      console.error('ISOLATED_RECORDER_CHOWN_FAILED',ownedId);
    }
    assert.equal(docker(['rm','-f',ownedId]).trim(),ownedId);
    assert.equal(docker(['ps','-a','--no-trunc','--filter',`id=${ownedId}`,'--format','{{.ID}}']).trim(),'');
  }
  rmSync(socket,{recursive:true,force:true});
  assert.equal(docker(['ps','-a','--filter',`name=^/${container}$`,'--format','{{.Names}}']).trim(),'');
  console.log('ISOLATED_RECORDER_RESOURCES_REMOVED',container,socket);
}

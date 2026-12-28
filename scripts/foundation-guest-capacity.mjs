// This read-only capacity probe runs only on the dedicated Foundation guest.
// Keep the real staffing meter and its deadline. Report timing separately
// from the verified processor layout and the host's admission checks.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {availableParallelism} from 'node:os';
import {performance} from 'node:perf_hooks';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {canonicalJson} from '../src/static-weekly-schedule-model.js';
import {createStaffingPreparationMeter} from '../src/static-weekly-staffing-preparation.js';

const digest='322a5c86a885faf3cd90fc17bb234167f87cf38577e6660fc0f49767f0d9067b';
const cpus=[0,1,2,3];

// An Ubuntu cloud image can be due for a missed package run at boot.
// Require both timers to be active and outside the entire guest lifetime.
// A normal listener exit does not attest to an uninterrupted Docker engine.
const guestLifetimeMs=7_200_000;
export function checkMaintenanceWindow(state,now){
 assert.ok(Number.isSafeInteger(now)&&now>0);
 for(const key of ['docker','containerd','refresh','upgrade','refreshTimer','upgradeTimer']){
  assert.equal(state[key].Job,'','A guest service or timer has pending work or unknown queue state');
 }
 for(const name of ['refresh','upgrade']){
  const service=state[name],timer=state[name+'Timer'];
  assert.deepEqual([service.ActiveState,service.SubState,service.Result],['inactive','dead','success'],
   'Package maintenance is unfinished or failed');
  assert.deepEqual([timer.ActiveState,timer.SubState,timer.Persistent],['active','waiting','yes']);
  assert.equal(timer.RandomizedDelayUSec,'0');
  const next=timer.NextElapseUSecRealtime;
  assert.match(next,/^[A-Z][a-z]{2} \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);
  const ms=Date.parse(next.slice(4,14)+'T'+next.slice(15,23)+'Z');
  assert.ok(Number.isSafeInteger(ms)&&ms-now>guestLifetimeMs,'Scheduled maintenance overlaps the guest lifetime');
  assert.equal(new Date(ms).toISOString().slice(0,19),next.slice(4,23).replace(' ','T'));
  assert.equal(new Date(ms).toUTCString().slice(0,3),next.slice(0,3));
 }
 const ids=[state.docker,state.containerd].map(service=>{
  assert.deepEqual([service.ActiveState,service.SubState],['active','running']);
  assert.match(service.InvocationID,/^[0-9a-f]{32}$/);
  assert.notEqual(service.InvocationID,'0'.repeat(32));
  return service.InvocationID;
 });
 assert.notEqual(ids[0],ids[1]);
 return createHash('sha256').update(ids.join('\n')+'\n').digest('hex');
}

export function readMaintenanceWindow(){
 const state={};
 for(const [key,unit] of Object.entries({
  docker:'docker.service',containerd:'containerd.service',refresh:'apt-daily.service',
  upgrade:'apt-daily-upgrade.service',refreshTimer:'apt-daily.timer',upgradeTimer:'apt-daily-upgrade.timer'
 })){
  const rows=execFileSync('/usr/bin/systemctl',['--no-pager','--all','show',unit,
   '--property=LoadState,ActiveState,SubState,InvocationID,Persistent,NextElapseUSecRealtime,Result,Job,RandomizedDelayUSec'],{
    encoding:'utf8',timeout:2500,maxBuffer:4096,
    env:{PATH:'/usr/bin:/bin',LC_ALL:'C',TZ:'UTC',SYSTEMD_COLORS:'0'}
  }).trim().split('\n');
  const values=Object.create(null);
  for(const row of rows){
   const i=row.indexOf('='),name=row.slice(0,i);
   assert.ok(i>0&&!Object.hasOwn(values,name));
   values[name]=row.slice(i+1);
  }
  assert.equal(values.LoadState,'loaded');
  state[key]=values;
 }
 return checkMaintenanceWindow(state,Date.now());
}

export function checkLayout(layout){
 assert.deepEqual(layout,{online:'0-3',allowed:'0-3',parallelism:4,siblings:cpus.map(String)},
  'Expected the four dedicated guest cores before running the timed Scheduler fixture');
}

function sample(){
 const rows=Array.from({length:323},(_,n)=>({area:'synthetic-'+n%23,employee:n%7,
  from:420+n%80,to:480+n%80,duty:n%10?'assigned':'lunch',day:n%7,points:n%4,ordinal:n}));
 const meter=createStaffingPreparationMeter();
 const hash=createHash('sha256');
 for(let i=0;i<1600;i++){
  hash.update(canonicalJson(rows));
  meter.checkpoint();
 }
 return hash.digest('hex');
}

if(!isMainThread&&workerData==='foundation-capacity'){
 parentPort.postMessage(sample());
}

export async function measureCapacity(){
 assert.ok(isMainThread);
 const services=readMaintenanceWindow();
 const read=name=>readFileSync(name,'utf8').trim();
 const root='/sys/devices/system/cpu/';
 const layout={online:read(root+'online'),
  allowed:read('/proc/self/status').match(/^Cpus_allowed_list:\s*(.+)$/m)?.[1],
  parallelism:availableParallelism(),
  siblings:cpus.map(i=>read(root+'cpu'+i+'/topology/thread_siblings_list'))};
 checkLayout(layout);
 const workers=[];
 const start=performance.now();
 try{
  const jobs=cpus.map(()=>new Promise((resolve,reject)=>{
   const child=new Worker(new URL(import.meta.url),{execArgv:[],workerData:'foundation-capacity'});
   workers.push(child);
   const replies=[];
   child.on('message',value=>replies.push(value));
   child.once('error',reject);
   child.once('exit',code=>resolve({code,replies}));
  }));
  for(const result of await Promise.all(jobs))assert.deepEqual(result,{code:0,replies:[digest]});
  assert.equal(readMaintenanceWindow(),services,'Guest container services restarted during qualification');
  return {fixture:'foundation-capacity',services,layout,workers:workers.length,
   elapsed_ms:Math.ceil(performance.now()-start),digest};
 }finally{
  await Promise.all(workers.map(child=>child.terminate()));
 }
}

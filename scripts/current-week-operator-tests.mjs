import assert from 'node:assert/strict';
import {mkdtempSync,cpSync,readdirSync,lstatSync,readFileSync,existsSync,rmSync,symlinkSync,realpathSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {readCurrentWeekSource} from '../src/accepted-seven-manual-week.js';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
// Exercise the complete checked-out program with no path filters. A retired
// reader, packet or dangling link is a failure even if it was never imported.
assert.deepEqual(readdirSync(join(root,'config/schedules')),['accepted-seven-20261115']);
assert.throws(()=>lstatSync(join(root,'src/approved-manual-week.js')),{code:'ENOENT'});
for(const name of readdirSync(join(root,'src')).filter(name=>name.endsWith('.js'))){
 assert.doesNotMatch(readFileSync(join(root,'src',name),'utf8'),
  /custodial-six-person-handout|manual-approved-20261030|approved-manual-week\.js|scripts\/fixtures\/schedule-history/,name);
}
const temp=mkdtempSync(join(tmpdir(),'current-week-'));
const expected=readCurrentWeekSource().week;
const release='scripts/prepare-approved-manual-release-packet.mjs';
const preview='scripts/prepare-approved-manual-week.mjs';
try{
 for(const p of ['package.json','src','config/custodial-component-weight-authority-v1.json','config/schedules',preview])
  cpSync(join(root,p),join(temp,p),{recursive:true});
 assert.equal(existsSync(join(temp,'src/approved-manual-week.js')),false);
 symlinkSync(realpathSync(join(root,'node_modules')),join(temp,'node_modules'),'dir');
 const run=(...args)=>spawnSync(process.execPath,[preview,...args],{cwd:temp,encoding:'utf8',timeout:30000,env:{TZ:'UTC'}});
 for(const f of ['generate-owner-corrected-static-weekly-schedule','generate-weighted-static-weekly-schedule-packet',
   'static-weekly-friday-candidate-diagnostic'])assert.ok(!existsSync(join(root,'scripts',f+'.mjs')),'Obsolete generator available');
 const priorAdapter=await import(pathToFileURL(join(temp,'src/static-weekly-recurring-staffing-adaptation.js')));
 assert.ok(!Object.hasOwn(priorAdapter,'deriveRecurringStaffingPattern'));
 assert.deepEqual(Object.keys(priorAdapter).sort(),['mapApprovedStaticTemplateCandidate',
  'prepareApprovedPendingStaffingWeekProjection','prepareApprovedRecurringMappedProblem',
  'prepareApprovedStaticTemplateProjection']);
 for(const name of ['morning-solver','week-commitment','phase-authority','repair-basis'])
  assert.throws(()=>lstatSync(join(temp,'src/static-weekly-recurring-'+name+'.js')),{code:'ENOENT'});
 const result=join(temp,'week.json');
 const x=run('--output',result,'--day','thursday','--time','12:15');
 assert.equal(x.status,0,x.stderr.slice(0,400));
 const out=JSON.parse(readFileSync(result));
 assert.deepEqual(out.week,expected);
 assert.equal(out.preview.dataDigest,expected.dataDigest);
 assert.equal(out.compilerData.assignmentInputs.length,323);
 assert.equal(out.sourceDraft.sourceDraft.version.assignments.length,323);
 assert.equal(out.sourceDraft.sourceDraft.version.slotAvailability.length,35);
 assert.equal(out.sourceDraft.restrictionConflicts.length,0);
 assert.equal(out.sourceDraft.published,false);
 assert.equal(Object.keys(out.sourceDraft.ownerConfig.slots).length,7);
 const slotIds=new Set(expected.referenceBindings.people.map(p=>p.slotId));
 assert.ok(out.sourceDraft.sourceDraft.version.assignments.every(a=>slotIds.has(a.ownerSlotId)));
 assert.ok(out.sourceDraft.sourceDraft.version.slotAvailability.every(a=>slotIds.has(a.slotId)));
 const staged=async file=>import(pathToFileURL(join(temp,'src',file)));
 // Exercise the actual operator command before testing every minute in process.
 const opening=join(temp,'opening.json');
 const atSeven=run('--output',opening,'--day','monday','--time','07:00');
 assert.equal(atSeven.status,0,atSeven.stderr.slice(0,400));
 const first=JSON.parse(readFileSync(opening));
 assert.equal(first.preview.owners.length,15,'Keep the 15 areas already staffed by 7 a.m. Monday');
 assert.equal(new Set(first.preview.owners.map(o=>o.employeeId)).size,4);
 assert.deepEqual(first.compilerData,out.compilerData);
 assert.deepEqual(first.sourceDraft,out.sourceDraft);
 const {prepareCurrentWeekPreview}=await staged('accepted-seven-preview.js');
 const plan=prepareCurrentWeekPreview();
 assert.deepEqual(first.preview,plan.at('monday','07:00'));
 assert.deepEqual(out.preview,plan.at('thursday','12:15'));
 for(const input of [['monday','24:00'],['friday','5:10'],['friday','07:60'],['bad','09:00'],['monday',null]])
  assert.throws(()=>plan.at(...input));
 const onCall=new Map(),clock=n=>String(n).padStart(2,'0');
 const directory=new Map(expected.referenceBindings.people.map(p=>[p.approvedName,p]));
 let points=0,rows=0,early=0;
 for(const d of expected.days)for(let m=0;m<1440;m++){
  const time=clock(Math.floor(m/60))+':'+clock(m%60);
  const p=plan.at(d.day,time),open=time<d.checkedWindow.start;
  const phase=d.phases.find(x=>x.start<=time&&time<x.end);
  const base=new Map(d.employees.flatMap(e=>e.baseGroups.map(g=>[g,e.name])));
  const active=d.employees.filter(e=>e.shift.start<=time&&time<e.shift.end);
  const owners=new Map(phase?Object.entries(phase.owners):active.flatMap(e=>e.baseGroups.map(g=>[g,e.name])));
  const lunches=d.lunches.filter(l=>l.start<=time&&time<l.end);
  const relief=new Set();
  for(const l of lunches)for(const area of l.groups){
   assert.equal(owners.get(area),l.recipient);
   owners.set(area,l.coverer);
   relief.add(area);
  }
  assert.equal(p.status,owners.size?'APPROVED_PLANNING_PREVIEW_ONLY':'OUTSIDE_STAFFED_COVERAGE');
  assert.equal(p.published,false);
  assert.equal(p.receiptEligible,false);
  assert.equal(p.createsMandatoryInheritedCleaningRoutes,false);
  assert.equal(p.zooWideCoverage,phase?.zooWideCoverage??false);
  assert.equal(p.owners.length,owners.size);
  for(const row of p.owners){
   const member=owners.get(row.group);
   assert.equal(row.employee,member);
   assert.equal(row.employeeId,directory.get(member).employeeId);
   assert.equal(row.slotId,directory.get(member).slotId);
   assert.ok(active.some(e=>e.name===member));
   assert.ok(!lunches.some(l=>l.recipient===member));
   const helper=relief.has(row.group)&&row.group==='Herpetarium'&&member==='Alijah Collins';
   if(helper&&d.day==='monday')assert.equal(row.reason,'FULL_HOUR_LUNCH_RELIEF');
   const special=helper&&['friday','saturday','sunday'].includes(d.day);
   if(special){
    const key=d.day;
    if(!onCall.has(key))onCall.set(key,[]);
    onCall.get(key).push(time);
   }
   assert.equal(row.reason,special?'ON_CALL_LUNCH_RELIEF_ONLY':relief.has(row.group)?'FULL_HOUR_LUNCH_RELIEF':
    base.get(row.group)===member?'BASE':'INHERITED_ALERTS_AND_ISSUES_ONLY');
   assert.ok(owners.delete(row.group));
   rows++;
   if(open)early++;
  }
  assert.equal(owners.size,0);
  points++;
 }
 for(const time of ['10:00','10:59']){
  const owner=plan.at('monday',time).owners.find(x=>x.group==='Herpetarium');
  assert.equal(owner.employee,'Alijah Collins');
  assert.equal(owner.reason,'FULL_HOUR_LUNCH_RELIEF');
 }
 assert.equal(points,7*1440);
 assert.deepEqual([...onCall].map(([day,t])=>[day,t.length,t[0],t.at(-1)]),
  [['friday',60,'10:00','10:59'],['saturday',60,'12:30','13:29'],['sunday',60,'12:30','13:29']]);
 console.log(JSON.stringify({points,rows,early,onCallMinutes:180,openingOwners:first.preview.owners.length}));
 const {prepareApprovedManualAccessProposal}=await staged('approved-manual-gps.js');
 const {readApprovedManualAbsenceObjective,prepareApprovedManualDatedAbsenceDay,solveApprovedManualAbsencePeriod}=await staged('approved-manual-absence.js');
 const {currentManualVersion}=await staged('accepted-manual-week-selection.js');
 const {readCurrentWeekSource}=await staged('accepted-seven-manual-week.js');
 const {week}=readCurrentWeekSource();
 assert.deepEqual(readApprovedManualAbsenceObjective().weights,{proximity:75,load:25,priority:0});
 assert.ok(prepareApprovedManualAccessProposal(week));
 const source=out.sourceDraft.sourceDraft;
 source.version=currentManualVersion(week,source.version);
 const person=name=>week.referenceBindings.people.find(p=>p.approvedName===name).employeeId;
 source.serviceDate='2026-12-21';
 const statuses={};
 const stops=[];
 for(let d=0;d<7;d++){
  const day=week.days[d];
  for(let i=0;i<day.employees.length;i++)for(let j=i;j<day.employees.length;j++){
   const absentPersonIds=[...new Set([i,j].map(k=>person(day.employees[k].name)))];
   const x=prepareApprovedManualDatedAbsenceDay({week,source,ownerConfig:out.sourceDraft.ownerConfig,
    serviceDate:'2026-12-'+(21+d),absentPersonIds});
   if(d===3&&i>0&&i!==j){
    const answer=await solveApprovedManualAbsencePeriod({week,source,ownerConfig:out.sourceDraft.ownerConfig,
      frameStart:source.serviceDate,changes:[{serviceDate:'2026-12-24',absentPersonIds}]});
    assert.equal(answer.status,'COVERAGE_CONSTRAINTS_UNRESOLVED');
    stops.push(answer.issues[0].constraints[0].code);
   }
   statuses[x.status]=(statuses[x.status]||0)+1;
  }
 }
 assert.equal(Object.values(statuses).reduce((a,n)=>a+n,0),107);
 assert.deepEqual(statuses,{PREPARED_FOR_EXPLICIT_OBJECTIVE:106,COVERAGE_CONSTRAINTS_UNRESOLVED:1});
 assert.deepEqual(stops,['NO_ELIGIBLE_LUNCH_RELIEF','NO_ELIGIBLE_OWNER','NO_ELIGIBLE_LUNCH_RELIEF']);
 console.log(JSON.stringify({statuses,stops}));
 const invalid=join(temp,'override.json');
 assert.notEqual(run('--output',invalid,'--catalog',result,'--manifest-sha256','a'.repeat(64)).status,0);
 assert.ok(!existsSync(invalid));
 assert.notEqual(run('--output',result).status,0);
 {
  assert.equal(existsSync(join(root,release)),false,'Retired packet launcher survived outside the Scheduler');
 }
 const facts=join(temp,'config/schedules/accepted-seven-20261115/activation-facts.json');
 writeFileSync(facts,Buffer.concat([readFileSync(facts),Buffer.from(' ')]));
 assert.notEqual(run('--output',invalid).status,0);
 assert.ok(!existsSync(invalid));
 console.log(JSON.stringify({operator:false,staff:7,lunches:35,assignments:323,priorFiles:false}));
}finally{rmSync(temp,{recursive:true,force:true});}

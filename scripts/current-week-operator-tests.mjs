import assert from 'node:assert/strict';
import {mkdtempSync,cpSync,readFileSync,existsSync,rmSync,symlinkSync,realpathSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {readCurrentWeekSource} from '../src/accepted-seven-manual-week.js';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const temp=mkdtempSync(join(tmpdir(),'current-week-'));
const expected=readCurrentWeekSource().week;
const release='scripts/prepare-approved-manual-release-packet.mjs';
const preview='scripts/prepare-approved-manual-week.mjs';
try{
 for(const p of ['package.json','src','config/custodial-component-weight-authority-v1.json','config/schedules/accepted-seven-20261115',preview])
  cpSync(join(root,p),join(temp,p),{recursive:true});
 symlinkSync(realpathSync(join(root,'node_modules')),join(temp,'node_modules'),'dir');
 const run=(...args)=>spawnSync(process.execPath,[preview,...args],{cwd:temp,encoding:'utf8',timeout:30000,env:{TZ:'UTC'}});
 for(const f of ['generate-owner-corrected-static-weekly-schedule','generate-weighted-static-weekly-schedule-packet',
   'static-weekly-friday-candidate-diagnostic'])assert.ok(!existsSync(join(root,'scripts',f+'.mjs')),'Obsolete generator available');
 const priorAdapter=await import(pathToFileURL(join(temp,'src/static-weekly-recurring-staffing-adaptation.js')));
 assert.ok(!Object.hasOwn(priorAdapter,'deriveRecurringStaffingPattern'));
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

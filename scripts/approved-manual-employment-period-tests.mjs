import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {currentSevenPeriod} from './fixtures/current-seven-period.mjs';
import {prepareApprovedManualEmploymentAdmission} from '../src/approved-manual-employment-admission.js';
import {approvedManualEmploymentPeriod,assertApprovedManualEmploymentProjection} from '../src/approved-manual-employment-integration.js';
import {createStaticWeeklyCompilerRuntime} from '../src/static-weekly-schedule-compiler-runtime.js';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const frameStart='2026-12-18',revision=5,managerId='00000000-0000-4000-8000-000000001099',
 {week,source,draft,people}=currentSevenPeriod(frameStart);
const ids=['1318b295-fd70-4e78-8828-62c29302f96f','d5fecc86-659b-464a-bc99-f0d914385db4'],
 commands=ids.map((employeeId,n)=>prepareApprovedManualEmploymentAdmission({employeeId,requestId:'00000000-0000-4000-8000-00000000110'+n,
  managerId,expectedAuthorityRevision:revision,expectedEmploymentRevision:0}).command),
 employmentByDate=Array.from({length:7},(_,n)=>({schema:'custodial.employment-admission-read.v1',
  serviceDate:new Date(Date.parse(frameStart+'T12:00Z')+n*86400000).toISOString().slice(0,10),authorityRevision:revision,
  employees:commands.map(command=>({employeeId:command.employeeId,employmentRevision:1,acceptedByManagerId:managerId,command:structuredClone(command)}))})),
 input={schema:'custodial.approved-manual-period-worker-input.v2',source,ownerConfig:draft.ownerConfig,frameStart,changes:[],priorDays:[],acceptedExceptions:[],
  priorProjection:null,actor:{managerId,managerName:'Synthetic employment component fixture'},expectedRevision:revision,
  idempotencyKey:'local-employment-period-DATA-not-an-accepted-operation',employmentByDate},before=digest({week,source,input}),runtime=createStaticWeeklyCompilerRuntime();
let result;
try{
 const prepared=await runtime.compileAndPrepare(input,{kind:'approved-manual-period'},{deadlineAtMilliseconds:performance.now()+60000});
 assert.equal(prepared.period.status,'COMPLETE_VALIDATED_DATED_DRAFTS',JSON.stringify(prepared.period.issues));
 assert.equal(prepared.nativeProjection.authority.employmentRevisionVector.length,14);
 assert.equal(input.acceptedExceptions.length,0,'Pre-start creates no PTO/absence facts');
 assert.equal(prepared.nativeProjection.authority.acceptedExceptionsDigest,digest([]));
 const p=prepared.nativeProjection,context=approvedManualEmploymentPeriod({frameStart,expectedRevision:revision,employmentByDate});
 assertApprovedManualEmploymentProjection({employment:context,projection:p});
 const xavier=ids[0],jada=ids[1],sat=p.authority.projectionAvailability.filter(a=>a.serviceDate==='2026-12-19'&&a.incumbentPersonId===xavier);
 assert.equal(sat.length,1);assert.equal(sat[0].status,'working');assert.notEqual(sat[0].unavailabilityClassification,'PRE_START_NOT_PTO');
 assert.ok(p.projectionAssignments.some(a=>a.service_date==='2026-12-19'&&a.owner_person_id===xavier));
 assert.ok(p.projectionAssignments.some(a=>a.owner_person_id===jada));
 assert.ok(!p.authority.projectionAvailability.some(a=>a.unavailabilityClassification==='PRE_START_NOT_PTO'),'Current launch has no first-workday exclusions');
 assert.equal(p.projectionAssignments.length,323);
 assert.equal(p.lunchDocument.loans.length,35);
 const daily=[6,6,5,4,5,5,4];
 for(const {serviceDate} of employmentByDate){
  const day=new Date(serviceDate+'T12:00Z').getUTCDay();
  const planned=source.version.slotAvailability.filter(a=>a.dayOfWeek===day&&a.status==='working')
   .map(a=>people.get(a.slotId).employeeId).sort();
  const scheduled=p.authority.projectionAvailability.filter(a=>a.serviceDate===serviceDate&&a.status==='working')
   .map(a=>a.incumbentPersonId).sort();
  assert.equal(planned.length,daily[(day+6)%7]);
  assert.deepEqual(scheduled,planned);
  assert.deepEqual(p.lunchDocument.loans.filter(l=>l.service_date===serviceDate).map(l=>l.normal_owner_person_id).sort(),planned);
 }
 for(const loan of p.lunchDocument.loans){const m=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));assert.equal(m(loan.coverage_end)-m(loan.coverage_start),60);}
 const sunday=p.authority.projectionAvailability.find(a=>a.serviceDate==='2026-12-20'&&a.incumbentPersonId===xavier);
 assert.equal(sunday.status,'working');assert.deepEqual(sunday.lunch,{start:'12:30',end:'13:30'});
 const bad=structuredClone(p);bad.authority.projectionAvailability.find(a=>a.serviceDate==='2026-12-20'&&a.incumbentPersonId===xavier).lunch.end='13:29';
 assert.throws(()=>assertApprovedManualEmploymentProjection({employment:context,projection:bad}),'Approved employee lunch availability remains exact');
 const shortLunch=structuredClone(p),loan=shortLunch.lunchDocument.loans.find(a=>a.service_date==='2026-12-20'&&a.normal_owner_slot_id===sat[0].slotId);
 assert.ok(loan);loan.coverage_end='13:29:59';
 assert.throws(()=>assertApprovedManualEmploymentProjection({employment:context,projection:shortLunch}),'Current approved Xavier lunch must retain its full hour');
 assert.throws(()=>assertApprovedManualEmploymentProjection({employment:structuredClone(context),projection:p}));
 assert.equal(digest({week,source,input}),before,'Approved source/input changed');
 result={status:'PASS',scope:'Actual isolated compiler and dated employment guards with synthetic admission DATA; not SQL or production acceptance',
  frameStart,frameEnd:prepared.period.frameEnd,employmentBindings:14,preStartCreatesPto:false,approvedEmployees:people.size,dailyStaffing:daily,assignments:p.projectionAssignments.length,firstWorkdayExclusions:0,
  xavierAndJadaWorkingOnApprovedDays:true,fullHourLunches:p.lunchDocument.loans.length,approvedLunchPreserved:true,changedApprovedLunchAvailabilityRefused:true,shortenedApprovedLunchRefused:true,serializedContextRefused:true,
  normalSourceChanged:false,productionWritten:false,providerCalls:0};
}finally{await runtime.shutdown();}
assert.equal(runtime.getReadiness().state,'closed');console.log(JSON.stringify(result));

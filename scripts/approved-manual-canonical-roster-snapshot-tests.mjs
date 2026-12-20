import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {projectApprovedManualRosterSnapshot,prepareApprovedManualRosterTransition,prepareApprovedManualCapacityTransition,prepareApprovedManualActivationPackage} from '../src/approved-manual-roster-transition.js';
import {prepareApprovedManualCoverAllActivation} from '../src/approved-manual-coverall-workflow.js';
import * as oldRoster from '../release/worker1-canonical-manual-roster-snapshot-source01-20261031/BEFORE_ROSTER_IMPORT_COUNTERPART.mjs';
import {prepareApprovedManualCoverAllActivation as oldCoverAll} from '../release/worker1-canonical-manual-roster-snapshot-source01-20261031/BEFORE_COVERALL_IMPORT_COUNTERPART.mjs';
import {readApprovedManualWeek} from '../src/approved-manual-week.js';
import {prepareApprovedManualSourceDraft} from '../src/approved-manual-source-draft.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const tests=[],test=(n,f)=>{f();tests.push(n);},copy=structuredClone,uid=n=>`79000000-0000-4000-8000-${String(n).padStart(12,'0')}`,
 D=new URL('../release/worker1-canonical-manual-roster-snapshot-source01-20261031/',import.meta.url),raw=JSON.parse(readFileSync(new URL('./fixtures/manual-live-roster-20261030.json',import.meta.url))).readback,
 ui={schema:'custodial.approved-manual-activation-options.v2',serviceDate:raw.serviceDate,authorityRevision:raw.authorityRevision,choices:[],active:null},decorated={...raw,approvedManualActivation:ui},week=readApprovedManualWeek(),
 draft=prepareApprovedManualSourceDraft({week,referenceBytes:readFileSync(new URL('../'+week.referenceBindings.reference.path,import.meta.url))}),
 selection=draft.sourceDraft.slots.filter(s=>s.contractorCapacity).map((s,n)=>({legacy_slot_id:s.id,new_capacity_id:uid(100+n),capacity_code:`CoverAll${String(n+1).padStart(2,'0')}`})),
 args={week,draft,snapshot:raw,effectiveStart:raw.serviceDate,selection,sourceId:uid(1),versionId:uid(2),templatePublicationId:uid(3),templateId:'PURE_PROJECTOR_NOT_REGISTERED',packetId:uid(4),managerId:uid(5)},before=digest({raw,decorated,draft});
test('Before-fix reproduction was actual and mismatch is retained honestly',()=>{const bytes=readFileSync(new URL('BEFORE_FIX_REPRO_RESULT.json',D));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),'753eea0dd502d0221436010faab44a38baff1b784dece3fc7a1a341e06a9f3c0');
 const r=JSON.parse(bytes);assert.equal(digest(raw),r.rawDigest);assert.equal(digest(decorated),r.decoratedDigest);
 assert.equal(r.state,'CONFIRMED_SOURCE_RAW_VS_DECORATED_HASH_MISMATCH_BEFORE_FIX');assert.notEqual(r.rawDigest,r.decoratedDigest);assert.equal(r.actualFailedSQLRawRosterWasNotSaved,true);});
test('Projector returns exactly SQL six authority fields and no UI sibling',()=>{assert.deepEqual(projectApprovedManualRosterSnapshot(decorated),raw);assert.deepEqual(Object.keys(projectApprovedManualRosterSnapshot(raw)).sort(),['schema','serviceDate','authorityRevision','parentPublication','rosterSlots','employees'].sort());});
for(const [name,current,prior]of [['roster transition',prepareApprovedManualRosterTransition,oldRoster.prepareApprovedManualRosterTransition],['capacity transition',prepareApprovedManualCapacityTransition,oldRoster.prepareApprovedManualCapacityTransition]]){
 test(name+': raw CLI remains byte-identical to complete previous implementation',()=>{assert.deepEqual(current(args),prior(args));});
 test(name+': decorated manager read equals raw authority input exactly',()=>{assert.deepEqual(current({...args,snapshot:decorated}),current(args));});
}
test('Exact historical raw transition from BEFORE-fix run is retained',()=>{
 const bytes=readFileSync(new URL('./fixtures/approved-manual-week-before-start-correction.json',import.meta.url));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),'837fc6f43fc2b5a506a81264bedf449be82def63e3a243a13fbe86e28eeb868b');
 const historicalWeek=JSON.parse(bytes),historicalDraft=prepareApprovedManualSourceDraft({week:historicalWeek,
  referenceBytes:readFileSync(new URL('../'+historicalWeek.referenceBindings.reference.path,import.meta.url))});
 // Match the exact original file bytes without shipping another roster dump.
 const input={...args,week:historicalWeek,draft:historicalDraft};
 const output=prepareApprovedManualRosterTransition(input);
 assert.deepEqual(output,oldRoster.prepareApprovedManualRosterTransition(input));
 const original=JSON.parse(readFileSync(new URL('BEFORE_FIX_REPRO_RESULT.json',D)));
 assert.equal(output.transitionDigest,original.rawTransitionIdentity);
 assert.equal(oldRoster.prepareApprovedManualRosterTransition({...input,snapshot:decorated}).transitionDigest,original.decoratedTransitionIdentity);
 assert.equal(createHash('sha256').update(JSON.stringify(output,null,2)+'\n').digest('hex'),
  '8c69139567652200747356271ccf6b69a75451bfdcb1257ee0c69794d0d030e9');
});
for(const [field,change]of [['schema',s=>s.schema+='-changed'],['serviceDate',s=>s.serviceDate='2026-10-30'],['authorityRevision',s=>s.authorityRevision++],['parentPublication',s=>s.parentPublication.publicationId=uid(80)],['rosterSlots',s=>s.rosterSlots[0].label+=' altered'],['employees',s=>s.employees[0].displayName+=' altered']])test(field+' remains authoritative and tamper changes canonical hash',()=>{const s=copy(raw);change(s);assert.notEqual(digest(projectApprovedManualRosterSnapshot(s)),digest(raw));});
for(const key of ['authority_revision','unknownSource','approvedManualActivationExtra'])test('Unknown top-level '+key+' refuses',()=>assert.throws(()=>projectApprovedManualRosterSnapshot({...raw,[key]:true})));
test('Nonenumerable/symbol unknown fields are not silently ignored',()=>{const x=copy(raw);Object.defineProperty(x,'hidden',{value:true});assert.throws(()=>projectApprovedManualRosterSnapshot(x));const y=copy(raw);y[Symbol('hidden')]=true;assert.throws(()=>projectApprovedManualRosterSnapshot(y));});
test('Required authority getter refuses without executing it',()=>{const x=copy(raw);let count=0;Object.defineProperty(x,'employees',{enumerable:true,get(){count++;throw Error('must not run');}});assert.throws(()=>projectApprovedManualRosterSnapshot(x));assert.equal(count,0);});
test('UI sibling getter/proxy refuses without executing it',()=>{let count=0;const x=copy(raw);Object.defineProperty(x,'approvedManualActivation',{enumerable:true,get(){count++;throw Error('must not run');}});assert.throws(()=>projectApprovedManualRosterSnapshot(x));assert.equal(count,0);const proxy=new Proxy(raw,{get(){count++;throw Error('must not run');}});assert.throws(()=>projectApprovedManualRosterSnapshot(proxy));assert.equal(count,0);});
test('UI schema/unknown/stale date/revision cannot smuggle authority',()=>{for(const mod of [{schema:'unknown'},{unknown:true},{serviceDate:'2026-10-30'},{authorityRevision:raw.authorityRevision+1}])assert.throws(()=>projectApprovedManualRosterSnapshot({...raw,approvedManualActivation:{...ui,...mod}}));});
test('Nested authority data is retained whole, not normalized away',()=>{const x=copy(raw);x.employees[0].notFromSQL=true;assert.equal(projectApprovedManualRosterSnapshot(x).employees[0].notFromSQL,true);assert.notEqual(digest(projectApprovedManualRosterSnapshot(x)),digest(raw));});
test('Original inactive employee, future overlap, wrong date and invalid schema refusals remain',()=>{for(const change of [s=>s.employees[0].active=false,s=>s.rosterSlots.find(s=>s.incumbencies.length).incumbencies.push({...s.rosterSlots.find(s=>s.incumbencies.length).incumbencies[0],incumbencyId:uid(90)}),s=>s.serviceDate='2026-10-30',s=>s.schema='changed']){const s=copy(raw);change(s);assert.throws(()=>prepareApprovedManualRosterTransition({...args,snapshot:s}));}});
test('Callers and all seven locked schedules remain unchanged',()=>{assert.equal(digest({raw,decorated,draft}),before);const c=JSON.parse(readFileSync(new URL('../config/schedules/manual-approved-20261030/catalog.json',import.meta.url)));assert.equal(Object.keys(c.sourcesByDay).length,7);for(const row of c.files){const b=readFileSync(new URL('../config/schedules/manual-approved-20261030/packet/'+row.path,import.meta.url));assert.equal(createHash('sha256').update(b).digest('hex'),row.sha256);}});
console.log(JSON.stringify({status:'PASS',groups:tests.length,tests,SQL:false,scope:'Closed six-field SQL authority projection; exact previous raw behavior and documented decorated DTO equivalence only. No fresh SQL/raw-failure-hash claim.'}));

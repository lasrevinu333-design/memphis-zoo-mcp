import {createPacketPreparationIds,buildApprovedManualReleasePacket} from './fixtures/manual-packet-data.mjs';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,lstatSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {parsePreparationArgs,validatePreparationTarget,validatePacketPreparationProfile,createPrivatePacketIntent,
 PREPARATION_SQL} from './fixtures/manual-packet-test-support.mjs';
import {readApprovedManualWeek} from './fixtures/historical-manual-week.mjs';
import {prepareApprovedManualSourceDraft} from '../src/approved-manual-source-draft.js';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';
import {catalogConnectionOptions} from './schema-catalog-readonly-client.mjs';
import {PRODUCTION_DATABASE_IDENTITY,validateProductionDatabaseUrl} from './production-database-identity.mjs';
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const checks=[],test=(n,f)=>{f();checks.push(n);},copy=structuredClone,uid=n=>`79000000-0000-4000-8000-${String(n).padStart(12,'0')}`,
 source=fileURLToPath(new URL('./fixtures/manual-packet-test-support.mjs',import.meta.url)),root=resolve(fileURLToPath(new URL('..',import.meta.url))),
 parent=mkdtempSync(resolve(tmpdir(),'custodial-approved-manual-release-packet-tests-'));
try{
const argv=['--expected-project',PRODUCTION_DATABASE_IDENTITY.project_ref,'--ca-file','/public/fixture-ca.pem','--out',resolve(parent,'future-packet'),'--expected-date','2026-10-29','--expected-revision','42'];
let options=parsePreparationArgs(argv);
test('Historical preparation argument fixture preserves explicit apply semantics',()=>{assert.equal(options.apply,false);assert.equal(parsePreparationArgs([...argv,'--apply']).apply,true);assert.equal(options.revision,42);});
for(const [name,args]of [['unknown flag',[...argv,'--force']],['duplicate apply',[...argv,'--apply','--apply']],['duplicate target',[...argv,'--expected-date','2026-10-30']],
 ['wrong project',argv.map(x=>x===PRODUCTION_DATABASE_IDENTITY.project_ref?'a'.repeat(20):x)],['impossible date',argv.map(x=>x==='2026-10-29'?'2026-02-30':x)],
 ['unsafe numeric revision',argv.map(x=>x==='42'?'9007199254740992':x)],['missing argument',argv.slice(0,-1)]])test(name+' refuses',()=>assert.throws(()=>parsePreparationArgs(args)));
const policy={enabled:true,cohort_principal_id:uid(1),policy_version:1,security_epoch:2,permissions:['custodial.read','custodial.edit','custodialManagementAdmin'],approved_by:uid(2),approved_at:'2026-10-30T12:00:00Z',approval_ref:uid(3),active:true,revoked_at:null,is_system_principal:true},target=validatePreparationTarget(policy);
test('Exact policy-cohort SYSTEM target is eligibility DATA, never a named/owner/authenticated actor',()=>{assert.equal(target.managerId,uid(1));assert.deepEqual(Object.keys(target).sort(),['managerId','permission','policyVersion','securityEpoch']);assert.ok(!('chosenName'in target)&&!('owner'in target)&&!('credential'in target));});
for(const [name,change]of [['disabled',{enabled:false}],['revoked',{revoked_at:'2026-10-30T00:00:00Z'}],['inactive',{active:false}],['not SYSTEM',{is_system_principal:false}],
 ['no admin permission',{permissions:['custodial.read']}],['missing approval',{approved_by:null}],['missing exact principal',{cohort_principal_id:null}],['wrong epoch type',{security_epoch:'2'}]])test(name+' cohort refuses',()=>assert.throws(()=>validatePreparationTarget({...policy,...change})));
const profile={actor:'postgres',original_actor:'postgres',database_name:'postgres',ledger_owner:'postgres',release_membership:true,replication_role:'origin',tls:true,tls_version:'TLSv1.3',backend_pid:1234},client={connection:{stream:{encrypted:true,authorized:true}}};
test('Actual postgres ledger-owner/session/TLS profile is closed before packet operations',()=>assert.equal(validatePacketPreparationProfile(profile,client),profile));
for(const [n,c]of [['wrong ledger owner',{ledger_owner:'runtime'}],['different session',{original_actor:'backup'}],['no release membership',{release_membership:false}],['replica bypass',{replication_role:'replica'}],['no TLS',{tls:false}],['obsolete TLS',{tls_version:'TLSv1.0'}]])test(n+' refuses',()=>assert.throws(()=>validatePacketPreparationProfile({...profile,...c},client)));
test('Unverified TLS certificate chain refuses even if SQL reports ssl=true',()=>assert.throws(()=>validatePacketPreparationProfile(profile,{connection:{stream:{encrypted:true,authorized:false}}})));
const ca='-----BEGIN CERTIFICATE-----\nSYNTHETIC_PUBLIC_FIXTURE_NOT_A_TRUSTED_CERT\n-----END CERTIFICATE-----\n';
test('Existing URL/project parser and CA machinery keep verification mandatory and strip URL TLS overrides',()=>{const db=validateProductionDatabaseUrl(`postgresql://postgres:UNIT_SENTINEL@db.${PRODUCTION_DATABASE_IDENTITY.project_ref}.supabase.co:5432/postgres?sslmode=disable`,PRODUCTION_DATABASE_IDENTITY.project_ref),o=catalogConnectionOptions({connectionString:db.connectionString,caPem:ca});assert.equal(o.ssl.rejectUnauthorized,true);assert.equal(o.ssl.ca,ca);assert.equal(new URL(o.connectionString).searchParams.has('sslmode'),false);});
const week=readApprovedManualWeek(),draft=prepareApprovedManualSourceDraft({week,referenceBytes:readFileSync(resolve(root,week.referenceBindings.reference.path))}),ids=createPacketPreparationIds(draft),
 snapshot=JSON.parse(readFileSync(new URL('./fixtures/manual-live-roster-20261030.json',import.meta.url))).readback;
snapshot.authorityRevision=42;const before=digest({week,draft,snapshot}),intent={schema:'SYNTHETIC_PRIVATE_INTENT_NOT_OPERATIONAL_ADMISSION',ids};
const out=resolve(parent,'fresh-intent'),write=createPrivatePacketIntent(out,intent);
test('All eight capacity UUIDs and source/packet identities are saved before packet preparation',()=>{assert.equal(ids.selection.length,8);assert.equal(new Set(ids.selection.map(x=>x.new_capacity_id)).size,8);assert.equal(lstatSync(out).mode&0o777,0o700);assert.equal(lstatSync(resolve(out,'INTENT.json')).mode&0o777,0o600);assert.deepEqual(JSON.parse(readFileSync(resolve(out,'INTENT.json'),'utf8')).ids,ids);});
test('Existing intent refuses overwrite/retry; existing output artifact also refuses',()=>{assert.throws(()=>createPrivatePacketIntent(out,intent));write('DATA.json',{fixture:true});assert.throws(()=>write('DATA.json',{fixture:false}));assert.throws(()=>write('../ESCAPE.json',{}));});
test('Output symlink is never adopted',()=>{const link=resolve(parent,'linked');symlinkSync(out,link);assert.throws(()=>createPrivatePacketIntent(link,intent));});
const packet=buildApprovedManualReleasePacket({week,draft,snapshot,target,ids,expectedDate:snapshot.serviceDate,expectedRevision:42});
test('Real fixed-pattern adapter builds exact327/40 DATA with eight new nonemployees and22 preserved histories',()=>{assert.equal(packet.feasibility.projectionAssignments.length,327);assert.equal(packet.feasibility.lunchDocument.loans.length,40);assert.equal(packet.feasibility.solverInvoked,false);assert.equal(packet.newEmployees,0);assert.equal(packet.prospectivePositions,30);assert.equal(packet.capacityTransition.preservedLiveHistoryDigests.length,22);for(const s of packet.source.slots.filter(s=>s.kind==='CONTRACTOR_CAPACITY')){assert.deepEqual(s.incumbencies,[]);assert.ok(!snapshot.rosterSlots.some(old=>old.slotId===s.id));}assert.equal(packet.managerId,target.managerId);assert.equal(packet.registered,false);assert.equal(packet.published,false);});
for(const [name,delta]of [['stale date',{expectedDate:'2026-10-30'}],['stale revision',{expectedRevision:41}]])test(name+' refuses before adapter preparation',()=>assert.throws(()=>buildApprovedManualReleasePacket({week,draft,snapshot,target,ids,expectedDate:snapshot.serviceDate,expectedRevision:42,...delta})));
test('Reused employee/capacity UUID refuses before preparing source',()=>{const bad=copy(ids);bad.selection[0].new_capacity_id=snapshot.employees[0].employeeId;assert.throws(()=>buildApprovedManualReleasePacket({week,draft,snapshot,target,ids:bad,expectedDate:snapshot.serviceDate,expectedRevision:42}));});
test('No source/week/history mutation from real packet building',()=>assert.equal(digest({week,draft,snapshot}),before));
const sql=readFileSync(new URL('../proposals/approved-manual-release-packet-preparation.sql',import.meta.url),'utf8'),original=readFileSync(new URL('../proposals/approved-manual-coverall-workflow.sql',import.meta.url),'utf8'),script=readFileSync(source,'utf8'),
 needle="PERFORM public.static_weekly_v3_manager_actor((p_data->>'managerId')::uuid);",replacement="PERFORM custodial_coverall.assert_packet_preparation_target((p_data->>'managerId')::uuid);",
 body=original.slice(original.indexOf('CREATE FUNCTION public.static_weekly_prepare_coverall_activation('),original.indexOf('CREATE FUNCTION public.static_weekly_coverall_activation_filtered_roster('));
test('Exactly one manager target clause changes and full preparation body restores byte-exact',()=>{assert.equal(body.split(needle).length,2);const changed=body.replace(needle,replacement);assert.equal(changed.replace(replacement,needle),body);assert.ok(changed.includes('PERFORM public.static_weekly_v3_assert_release_operator();'));assert.ok(sql.includes('$before$'+needle+'$before$'));assert.ok(sql.includes('$after$'+replacement+'$after$'));assert.match(sql,/to_jsonb\(p\)-'prosrc'/);});
test('Private target helper has no grants, context fabrication or actor result; named target path stays original',()=>{assert.match(sql,/RETURNS void/);assert.match(sql,/p_manager=p.cohort_principal_id/);assert.match(sql,/PERFORM public.static_weekly_v3_manager_actor\(p_manager\)/);assert.doesNotMatch(sql,/\bGRANT\b|require_context\(|bind.*context\(|jsonb_build_object/i);assert.match(sql,/REVOKE ALL ON FUNCTION custodial_coverall.assert_packet_preparation_target/);});
test('Fixture has no database client, environment read, commit or operator entry point',()=>{
 assert.doesNotMatch(script,/process\.(env|argv)|from ['"]pg['"]|runPacketPreparation|\.query\(|\.connect\(|\bcommit\b/i);
 assert.deepEqual(Object.keys(PREPARATION_SQL).sort(),['interpret','prepare','snapshot']);
});
test('Production packet launcher is absent in this repository',()=>{
 assert.throws(()=>lstatSync(resolve(root,'scripts/prepare-approved-manual-release-packet.mjs')),{code:'ENOENT'});
});
test('Test intent uses no-follow descriptors and is durable before writes',()=>{assert.match(script,/fstatSync\(fd/);assert.match(script,/constants.O_RDONLY\|constants.O_NOFOLLOW/);assert.match(script,/fsyncSync\(parentFd\)/);});
test('All database write choices are exact source-controlled SQL, no caller SQL, PIN or credential reads',()=>{assert.equal(PREPARATION_SQL.prepare,'select public.static_weekly_prepare_coverall_activation($1::jsonb) as receipt');assert.doesNotMatch(Object.values(PREPARATION_SQL).join('\n'),/pin_versions|pin_hash|secret|password|security_scopes|request_contexts|chosen_name/i);assert.ok(!script.includes('error.message'));});
console.log(JSON.stringify({status:'PASS',groups:checks.length,checks,realFixedPatternDataRows:327,lunches:40,solverInvoked:false,syntheticHistoricalSnapshotOnly:true,
 actualSQL:false,device:false,production:false,packetInserted:false,normalPublication:false,activation:false,privateFixtureOutput:parent,privateFixtureCleanedOnExit:true}));
}finally{rmSync(parent,{recursive:true,force:true});}

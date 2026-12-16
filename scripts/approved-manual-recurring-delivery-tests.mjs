import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {assertManualScheduleDeliveryOrigin} from '../src/approved-manual-device-delivery.js';
import {readRecurringNotificationPlan} from '../src/recurring-notification-plan.js';
// Compare against the actual retained migrations, independent of any former worker directory.
const installed=readFileSync(new URL('../supabase/migrations/20261031125902_approved_manual_native_operations.sql',import.meta.url),'utf8');
const prior=readFileSync(new URL('../supabase/migrations/20261022071830_recurring_normal_notification_plan.sql',import.meta.url),'utf8');
const sql=readFileSync(new URL('../proposals/approved-manual-device-delivery.sql',import.meta.url),'utf8');
const sha=x=>createHash('sha256').update(x).digest('hex');
function functions(text){
 const rows=new Map();
 for(const match of text.matchAll(/^CREATE(?: OR REPLACE)? FUNCTION ([a-z_]+\.[a-z_0-9]+)\(/gm)){
  assert.ok(!rows.has(match[1]),'duplicate function source');
  const start=match.index,rest=text.slice(start),tag=/\bAS\s+(\$(?:[a-z_][a-z_0-9]*)?\$)/i.exec(rest);
  assert.ok(tag,'full dollar-delimited body');
  const bodyStart=start+tag.index+tag[0].length,bodyEnd=text.indexOf(tag[1],bodyStart);
  assert.ok(bodyEnd>=bodyStart);rows.set(match[1],text.slice(start,bodyEnd+tag[1].length));
 }
 return rows;
}
assert.equal(sha(installed),'10238c293dda15a52321fa670f3763dd772ab6d976665cf306f737c613696b6d');
assert.equal(sha(prior),'f3083dba31b1973cd42692362ceda5e4c08d505c063ceb505c75214dd4e16c95');
const startOfDelivery=installed.indexOf('-- Source-only proposal. Install AFTER current coverall/native accepted authority.');
const endOfDelivery=installed.indexOf('end $function$;',installed.indexOf('CREATE OR REPLACE FUNCTION public.static_weekly_v27_ack_device_schedule_delivery(',startOfDelivery));
assert.ok(startOfDelivery>=0 && endOfDelivery>startOfDelivery);
const frozen=functions(installed.slice(startOfDelivery,endOfDelivery+'end $function$;'.length)),now=functions(sql),checks=[];
async function test(name,fn){await fn();checks.push(name);console.log('PASS '+name);}

await test('All 17 delivery functions match the independently pinned native operations migration literally',()=>{
 assert.equal(frozen.size,17);assert.deepEqual(now,frozen);
});
await test('private typed proof requires real operation+receipt ownership and exact native staged envelope/lunch, not a prepared flag',()=>{
 const proof=now.get('custodial_coverall.manual_recurring_projection_accepted');
 for(const fragment of ['JOIN custodial_coverall.recurring_materialization_receipts r USING(operation_id)',
  'WHERE operation_id=o.operation_id','s.envelope_json IS DISTINCT FROM p.projection_envelope',
  's.lunch_json IS DISTINCT FROM l.document_json',"jsonb_build_object('envelope',s.envelope_json,'lunch',s.lunch_json)",
  "receipt->>'candidateDigest' IS DISTINCT FROM s.candidate_digest", "receipt->'employmentRevisionVector' IS DISTINCT FROM o.basis_json->'employmentRevisionVector'",
  "{semantic_snapshot,recurringOperation,operationId}","receipt->'authorityRevision' IS DISTINCT FROM to_jsonb(p_revision)"]){assert.ok(proof.includes(fragment),fragment);}
 assert.ok(proof.indexOf('IF NOT FOUND THEN RETURN false')<proof.indexOf('RETURN true'));
 assert.doesNotMatch(proof,/pg_current_xact_id\(\)|pg_backend_pid\(\)|PERSISTED.*RETURN true/,'post-admission read does not rerun/pretend the original transaction');
});
await test('normal repeat proves its own public original receipt/reference/basis and never pretends native schema',()=>{
 const proof=now.get('custodial_coverall.manual_recurring_projection_accepted');
 const normal=proof.slice(proof.indexOf('ELSIF o.repeat_basis IS NOT NULL'));
 for(const part of ['public.static_weekly_manual_repeat_confirmations',"receipt->'originalRepeatReceipt' IS DISTINCT FROM normal.receipt_json",
  "normal.receipt_json->>'referenceDigest' IS DISTINCT FROM public.static_weekly_digest_jsonb(normal.request_json)",
  "normal.request_json->'employmentRevisionVector' IS DISTINCT FROM vector",'custodial.approved-manual-recurring-reference-adapter.v1',
  'custodial.approved-manual-fixed-period-reference.v1',"normal.request_json->'sourceProjectionIdentity' IS DISTINCT FROM o.repeat_basis->'sourceProjectionIdentity'",
  "normal.request_json->'sourceLunchIdentity' IS DISTINCT FROM o.repeat_basis->'sourceLunchIdentity'"]){assert.ok(normal.includes(part),part);}
 assert.doesNotMatch(normal,/period-projection-authority|period-database-adapter/);
});
await test('same stored projection can retain another genuine normal request; NEW receipt trigger remains operation-exact',()=>{
 const proof=now.get('custodial_coverall.manual_recurring_projection_accepted');
 assert.match(proof,/p_operation uuid DEFAULT NULL/);assert.match(proof,/p_operation IS NULL OR operation\.operation_id=p_operation/);
 assert.doesNotMatch(proof,/n<>1|compiled_by_manager_id IS DISTINCT FROM o\.manager_id/);
 const trigger=now.get('custodial_coverall.reconcile_manual_delivery_after_recurring_receipt');
 assert.match(trigger,/NEW\.receipt_json->>'authorityRevision'\)::bigint,NEW\.operation_id/);
 assert.match(trigger,/generate_series\(operation\.frame_start,operation\.frame_start\+6/);
 assert.match(trigger,/a\.projection_id=projection/);
 assert.doesNotMatch(trigger,/materialize_|finalize_|INSERT INTO|UPDATE |DELETE FROM/);
 assert.match(sql,/AFTER INSERT ON custodial_coverall\.recurring_materialization_receipts DEFERRABLE INITIALLY DEFERRED/);
});
await test('old staffing acceptance predicate remains literal while typed current reads recheck actual retained receipts',()=>{
 const oldReconcile=frozen.get('custodial_coverall.reconcile_manual_application_date'),next=now.get('custodial_coverall.reconcile_manual_application_date');
 const a=oldReconcile.indexOf('  select 1 from public.static_weekly_staffing_commands command'),z=oldReconcile.indexOf("  then raise exception 'Prepared native document",a);
 assert.ok(a>=0 && z>a && next.includes(oldReconcile.slice(a,z)));
 assert.match(next,/v_recurring_accepted:=custodial_coverall\.manual_recurring_projection_accepted/);
 assert.match(now.get('custodial_coverall.read_manual_application_target'),/not custodial_coverall\.manual_recurring_projection_accepted\(t\.operation_id,a\.projection_id,a\.projection_authority_revision\)/);
 assert.match(sql,/REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role,static_weekly_control_plane/);
});
await test('v27 original token/principal/clock/reservations/ACK tail is literal and only the manual table lock branch is added',()=>{
 const key='public.static_weekly_v27_ack_device_schedule_delivery';
 const changed=now.get(key),header=frozen.get(key).split('AS $function$')[0];
 const source=prior.slice(prior.indexOf('create function '+key+'('));
 assert.ok(source.startsWith('create function '+key+'('));
 const body=source.split(' as $ack$')[1].split('$ack$')[0];
 const original=header+'AS $function$'+body+'$function$';
 // pg_get_functiondef includes the terminal newline. Use the original migration guard.
 const expected='faa0f55d4896f4363000c5953a2fef8caa864d5db77902a9bf047071d55f3ff2';
 assert.equal(sha(original+'\n'),expected);assert.ok(sql.includes("IS DISTINCT FROM '"+expected+"'"));
 const schedule=" if p_target_type='SCHEDULE' then\n",terminal=" else\n  perform 1 from public.static_weekly_recurring_terminal_intents";
 const start=original.indexOf(schedule),end=original.indexOf(terminal,start);
 const a=changed.indexOf(schedule),z=changed.indexOf(terminal,a);
 assert.ok(start>=0 && end>start && a>=0 && z>a);
 const added=changed.slice(a,z);
 assert.equal(changed.replace(added,original.slice(start,end)),original);
 assert.match(added,/custodial_coverall\.manual_application_intents/);assert.match(added,/for share of p nowait/);assert.match(added,/Ambiguous original manual\/recurring intent owner/);
 assert.ok(added.includes(original.slice(start+" if p_target_type='SCHEDULE' then\n".length,end)), 'original legacy locks literal');
});
await test('no old FK/wire/job-state/due-clock/lease/provider changes are introduced',()=>{
 assert.doesNotMatch(sql,/DROP CONSTRAINT|ALTER TABLE public\.static_weekly_recurring|INSERT INTO public\.static_weekly_recurring/);
 assert.doesNotMatch(sql,/UPDATE public\.(?:operational_notification_jobs|employee_native_push|device_auth)|DELETE FROM|TRUNCATE TABLE|due_at\s*=|lease_(?:token|expires_at)\s*=/i);
 assert.ok(sql.includes("'operationId',b.operation_id"));
 assert.match(sql,/ON CONFLICT DO NOTHING|on conflict do nothing/);
 assert.match(sql,/manual_recurring_projection_accepted.*reconcile_manual_application_date/s);
});
await test('real existing transport carries a later-frame13-field manual target to fixed v27 issuer and retains UNKNOWN without retry',async()=>{
 const id=randomUUID,binding=id(),device=id(),credential=id(),employee=id(),projection=id();
 const target={schema:'static-weekly.recurring-application-target.v1',targetType:'SCHEDULE',operationId:binding,
  publicationId:id(),projectionId:projection,serviceDate:'2026-11-06',authorityRevision:31,lunchDocumentIdentity:sha('synthetic lunch'),
  employeeId:employee,deviceId:device,credentialId:credential,assignmentEpoch:7,viewDigest:sha('synthetic view')};
 assert.equal(Object.keys(target).length,13,'unchanged closed13-field target including schema');
 const delivery={schema:'static-weekly.device-schedule-delivery.v1',mode:'RECURRING_SCHEDULE',authorityOrigin:{kind:'MANUAL_INITIAL',bindingId:binding},delivery:{intentId:id(),target,targetDigest:sha(JSON.stringify(target))}};
 const before=JSON.stringify(delivery);assert.equal(assertManualScheduleDeliveryOrigin(delivery),delivery);
 let calls=0;
 const result=await readRecurringNotificationPlan({serviceDate:target.serviceDate,
  assignment:{canonical_device_pk:device,canonical_device_id:'SYNTHETIC_ONLY',assigned_employee_id:employee,assignment_epoch:7},credentialId:credential,delivery,
  runRpc:async(name,args)=>{calls++;assert.equal(name,'static_weekly_v27_issue_recurring_notification_plan');assert.equal(args.p_date,'2026-11-06');assert.equal(args.p_intent,delivery.delivery.intentId);assert.equal(args.p_target_digest,delivery.delivery.targetDigest);throw Error('synthetic UNKNOWN; no retry');}});
 assert.equal(calls,1);assert.equal(JSON.stringify(delivery),before);assert.equal(result.complete,false);assert.equal(result.receipt_eligible,false);
});
console.log(JSON.stringify({status:'PASS',cases:checks.length,SQL:false,scope:'Exact Source/inverse and real transport with explicitly synthetic RPC UNKNOWN; not PostgreSQL acceptance, native reservation, device ACK or delivery proof'}));

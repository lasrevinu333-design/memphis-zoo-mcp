import {removeCatalogGuard} from './immutable-catalog-guard-source.mjs';
import {removeContextLookup} from './immutable-catalog-guard-source.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {readVerifiedArchiveSourceBinding} from './disaster-recovery-archive.mjs';
import {removeContextBatch} from './immutable-context-batch-source.mjs';
import {projectDeferredOriginalIndex} from './immutable-current-live-data-source.mjs';
import {loadImmutableCurrentPostgresSource} from './immutable-private-postgres-source.mjs';

import {compileReinstatedCompletionAuthority,compileTeton438CompletionAuthority} from './immutable-current429-check-evidence.mjs';
export const current429BackupDigest='b9af0fe84aea83d1e9143198ee4f0ed00f8c58a338121297ca013fd74ea9191f';
const december6ArchiveDigest='fa2f8f53d8535e13c9be82d101a433cc44aaa4e9dcc0c3b49c0ed108fdc7a4ce';
const november30ArchiveDigest='14d1aed54b83374d44f9c1a7de758625e0dcb6637be1d3142af04fccbdef7e62';
const november25ArchiveDigest='f305655a56e2538b41a21293f76750c752ec063196cac452ad11d9fe9865c489';
export function hasCurrent429ReceiptSource(digest) {
  return digest === '67238f11fcf47050248653733271bef8bf04c516ecea9939238dcd70d3a2138f' || digest === current429BackupDigest || digest === december6ArchiveDigest || digest === november30ArchiveDigest || digest === november25ArchiveDigest;
}
export const recurringReceiptIdentity='custodial_coverall.reconcile_manual_delivery_after_recurring_receipt()';
const table='recurring_materialization_receipts';
const trigger='manual_recurring_delivery_after_receipt';
const qualifiedTable=`custodial_coverall.${table}`;
const installedSource=new URL('../release/installed-source/20261031125902_approved_manual_native_operations.sql',import.meta.url);
const originalDefinitionHash='d2e502ffaa6767d8bd0f51e64e1998f2fecfa078a4c55538ec6b2fdb2f4708e2';
const sha=value=>createHash('sha256').update(value).digest('hex');

function readInstalledSource() {
  const source=readFileSync(installedSource);
  assert.equal(sha(source),'10238c293dda15a52321fa670f3763dd772ab6d976665cf306f737c613696b6d');
  return source;
}

// Append one profile to the existing checked cohort. Its initializer verifies
// the original owner, complete trigger shape, freshness and unchanged ACLs.
function appendProfile(sql, delimiter, profile) {
  const parts=sql.split(delimiter);
  assert.equal(parts.length,3);
  const entries=JSON.parse(parts[1]);
  assert.ok(Array.isArray(entries)&&entries.every(row=>row.identity!==profile.identity));
  return [parts[0],JSON.stringify([...entries,profile]),parts[2]].join(delimiter);
}

function replaceOnce(sql, before, after) {
  assert.equal(sql.split(before).length,2,'Exact original SQL boundary required');
  return sql.replace(before,()=>after);
}

// Deferred callbacks inspect the verified row after the final multiset proof,
// while the original PREPARING control, target shape and transaction still match.
function readFinishedContext(target) {
  assert.ok(['ctx','checked'].includes(target));
  return `PERFORM custodial_dr.immutable_import_owner_fence();
 SELECT * INTO STRICT ${target} FROM custodial_dr.immutable_private_import_context c
  WHERE c.database_oid=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
   AND c.backend_pid=pg_backend_pid() AND c.transaction_id=txid_current() FOR UPDATE;
 SELECT to_jsonb(c) INTO STRICT live_control FROM custodial_dr.restore_control c WHERE singleton FOR UPDATE;
 IF ${target}.phase IS DISTINCT FROM 'FINISHED' OR ${target}.active_table_oid IS NOT NULL
  OR ${target}.active_row_sha256 IS NOT NULL OR live_control IS DISTINCT FROM ${target}.original_control
  OR (live_control->>'mutations_paused')::boolean IS DISTINCT FROM true
  OR live_control->>'state' IS DISTINCT FROM 'PREPARING'
  OR custodial_dr.immutable_import_catalog_matches(${target}.target_shape,${target}.catalog_epoch,${target}.expected_live_data) IS NOT TRUE
  OR ((${target}.original_manifest->>'expires_at')::timestamptz>clock_timestamp()) IS NOT TRUE
 THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Exact deferred original context changed'; END IF;`;
}

function verifyDeferredReceipts(sql) {
  const ordinary='CREATE FUNCTION custodial_dr.immutable_import_matches_ordinary_record(table_oid oid,new_row anyelement)';
  const split=sql.split(ordinary);assert.equal(split.length,2);
  const ordinaryBody=split[1].split('END $fn$;',1)[0];
  const ordinaryCheck=' PERFORM custodial_dr.immutable_import_assert_context();';
  const routing=` IF pg_trigger_depth()=1 AND current_user=session_user AND current_user='postgres'
  AND table_oid IN('public.static_weekly_approved_initial_confirmations'::regclass,
   'public.weekly_schedule_lunch_documents'::regclass,'custodial_coverall.recurring_materialization_receipts'::regclass)
  AND EXISTS(SELECT 1 FROM custodial_dr.immutable_private_import_context c
   WHERE c.database_oid=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
    AND c.backend_pid=pg_backend_pid() AND c.transaction_id=txid_current() AND c.phase='FINISHED')
 THEN RETURN false; END IF;
`;
  const routed=replaceOnce(sql,ordinary+ordinaryBody,ordinary+replaceOnce(ordinaryBody,ordinaryCheck,routing+ordinaryCheck));
  const finish="WHERE database_oid=ctx.database_oid AND backend_pid=ctx.backend_pid AND transaction_id=ctx.transaction_id;\n RETURN jsonb_build_object('database_oid',ctx.database_oid::text,'backend_pid',ctx.backend_pid,'transaction_id',ctx.transaction_id::text,\n   'restore_id',ctx.restore_id,'authority_generation',ctx.authority_generation::text,'archive_digest',ctx.archive_digest,\n   'private_rows',total::text";
  const set='public.manual_initial_delivery_complete,public.manual_native_delivery_after_lunch,custodial_coverall.manual_recurring_delivery_after_receipt';
  const drain=` -- Fire precisely the three authenticated application callbacks after verification.
 -- All other deferrable constraints retain their original COMMIT-time behavior.
 IF (SELECT count(*) FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_namespace n ON n.oid=c.connamespace
     WHERE (n.nspname,c.conname) IN (('public','manual_initial_delivery_complete'),
       ('public','manual_native_delivery_after_lunch'),('custodial_coverall','manual_recurring_delivery_after_receipt')))<>3
  OR (SELECT count(*) FROM (VALUES
    ('public.static_weekly_approved_initial_confirmations'::regclass,'manual_initial_delivery_complete','custodial_coverall.bind_manual_delivery_after_acceptance()'::regprocedure),
    ('public.weekly_schedule_lunch_documents'::regclass,'manual_native_delivery_after_lunch','custodial_coverall.reconcile_manual_delivery_after_lunch()'::regprocedure),
    ('custodial_coverall.recurring_materialization_receipts'::regclass,'manual_recurring_delivery_after_receipt','custodial_coverall.reconcile_manual_delivery_after_recurring_receipt()'::regprocedure)
   ) e(rel,name,fn) JOIN pg_catalog.pg_constraint c ON c.conrelid=e.rel AND c.conname=e.name
   JOIN pg_catalog.pg_trigger t ON t.tgconstraint=c.oid AND t.tgrelid=e.rel AND t.tgname=e.name AND t.tgfoid=e.fn
   WHERE c.contype='t' AND c.condeferrable AND c.condeferred AND t.tgdeferrable AND t.tginitdeferred
    AND t.tgtype=5 AND t.tgenabled='O' AND NOT t.tgisinternal)<>3
 THEN RAISE EXCEPTION 'Original deferred callback inventory changed'; END IF;
 SET CONSTRAINTS ${set} IMMEDIATE;
 SET CONSTRAINTS ${set} DEFERRED;
`;
  return replaceOnce(routed,finish,finish.replace(' RETURN jsonb_build_object',drain+' RETURN jsonb_build_object'));
}

function bindFinishedRows(sql) {
  let bound=replaceOnce(sql,'original_projection text;key jsonb;','original_projection text;key jsonb;live_control jsonb;');
  bound=replaceOnce(bound,'ctx:=custodial_dr.immutable_import_assert_context();',readFinishedContext('ctx'));
  bound=replaceOnce(bound,'checked:=custodial_dr.immutable_import_assert_context();',readFinishedContext('checked'));
  bound=replaceOnce(bound,'IF matches<>1 THEN RETURN false;END IF;', "IF matches<>1 THEN RAISE EXCEPTION 'Exact deferred original staged row differs';END IF;");
  bound=replaceOnce(bound,'IF actual_matches<>1 THEN RETURN false;END IF;', "IF actual_matches<>1 THEN RAISE EXCEPTION 'Exact deferred original current row differs';END IF;");
  const lunch=' ELSE\n  SELECT count(*) INTO actual_matches FROM ONLY public.weekly_schedule_lunch_documents r';
  const receipt=` ELSIF p_table_oid='custodial_coverall.recurring_materialization_receipts'::regclass THEN
  SELECT count(*) INTO actual_matches FROM ONLY custodial_coverall.recurring_materialization_receipts r
   WHERE r.operation_id=(key->>'operation_id')::uuid
    AND convert_to(custodial_dr.immutable_import_row_projection(r),'UTF8')=convert_to(projection,'UTF8');
`;
  return replaceOnce(bound,lunch,receipt+lunch);
}

export function compileCurrent429RecurringReceiptSource() {
  const program=loadImmutableCurrentPostgresSource();
  const installedBytes=readInstalledSource();
  const source=installedBytes.toString('utf8');
  assert.ok(installedBytes.equals(Buffer.from(source,'utf8')));
  const marker=`CREATE FUNCTION ${recurringReceiptIdentity}\n`;
  assert.equal(source.split(marker).length,2);
  assert.ok(source.includes(`CREATE CONSTRAINT TRIGGER ${trigger}\n AFTER INSERT ON ${qualifiedTable} DEFERRABLE INITIALLY DEFERRED\n FOR EACH ROW EXECUTE FUNCTION ${recurringReceiptIdentity};`));
  const bodyMatch=source.split(marker)[1].match(/\bAS \$recurring_delivery\$([\s\S]+?)\$recurring_delivery\$;/);
  assert.ok(bodyMatch);
  const originalBody=bodyMatch[1];
  const header=`CREATE OR REPLACE FUNCTION ${recurringReceiptIdentity}\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'pg_catalog', 'public'\nAS $function$`;
  const before=header+originalBody+'$function$\n';
  assert.equal(sha(before),originalDefinitionHash);
  const branch=` -- Historical receipt DATA is checked against the owning transaction's exact archive row.
 IF TG_OP='INSERT' AND TG_LEVEL='ROW' AND TG_WHEN='AFTER' AND TG_NARGS=0
  AND TG_TABLE_SCHEMA='custodial_coverall' AND TG_TABLE_NAME='${table}' AND TG_NAME='${trigger}'
  AND TG_RELID=pg_catalog.to_regclass('${qualifiedTable}') AND current_user=session_user AND current_user='postgres'
  AND (custodial_dr.immutable_import_matches_ordinary_record(TG_RELID,NEW) IS TRUE
   OR custodial_dr.immutable_import_matches_deferred_original_record(TG_RELID,NEW) IS TRUE)
 THEN RETURN NEW; END IF;
`;
  const anchor='\nBEGIN\n';
  assert.equal(originalBody.split(anchor).length,2);
  const afterBody=originalBody.replace(anchor,()=>anchor+branch);
  const after=header+afterBody+'$function$\n';
  assert.equal(after.replace(branch,''),before);
  const recipe=Object.freeze({identity:recurringReceiptIdentity,registry_identity:recurringReceiptIdentity,
    before,after,beforeHash:originalDefinitionHash,afterHash:sha(after),beforeBodyHash:sha(originalBody),afterBodyHash:sha(afterBody)});
  const metadata={schema:'custodial_coverall',table,name:trigger,type:5,enabled:'O',internal:false,constraint:true,
    deferrable:true,initially_deferred:true,when:null,nargs:0,args_hex:'',old_table:null,new_table:null,columns:[]};

  const statements=[...program.statements];
  const first=statements[0];
  const last=statements.at(-1);
  // Bind both the whole previous program and the exact new staging restriction.
  // The recurring callback, guard profile, and finished-row proof stay identical.
  const {assertCurrent:checkProgram,...sourceProgram}=program;
  const catalogProgram=removeContextLookup(sourceProgram);
  const batchProgram=removeCatalogGuard(catalogProgram);
  const previousFirst=removeContextBatch(batchProgram).statements[0];
  const appendGuard=sql=>appendProfile(sql,'$current_original_guard_cohort$',{
    identity:recipe.identity,definition_sha256:recipe.afterHash,security_definer:true,registry_identity:null,...metadata,
  });
  const lookupSql=appendGuard(first.sql);
  const guardSql=appendGuard(catalogProgram.statements[0].sql);
  const batchGuardSql=appendGuard(batchProgram.statements[0].sql);
  const previousGuardSql=appendGuard(previousFirst.sql);
  const tableCheck="'public.weekly_schedule_lunch_documents'::regclass)";
  function installRecurring(sql) {
    assert.equal(sql.split(tableCheck).length,2);
    const matcher=sql.replace(tableCheck,()=>`${tableCheck.slice(0,-1)},'${qualifiedTable}'::regclass)`);
    return appendProfile(matcher,'$current_original_guard_profiles$',{
      identity:recipe.identity,install_before:before,install_before_body_sha256:recipe.beforeBodyHash,after,
      after_body_sha256:recipe.afterBodyHash,security_definer:true,triggers:[metadata],
    });
  }
  const historical=projectDeferredOriginalIndex({statements:[last]},true);
  assert.ok(historical,'Exact indexed deferred-original predecessor required.');
  assert.equal(sha(installRecurring(historical.statements[0].sql)),'01e7514e605d952ca4a42040943829e682351431234a17fba3d980af35985450');
  const installSql=installRecurring(last.sql);
  assert.equal(sha(guardSql),'2cf925ad0f0475f5f0913f1185bb8f6bc9562fb5ef261b22f7612b31cc77deaf');
  assert.equal(sha(batchGuardSql),'51b8eb524631c006927ee465235c2194184ac5540a30e5bebaec64ba2aa70b1d');
  assert.equal(sha(previousGuardSql),'eca560db2a3e5aa3037c81d279e4e3fe90fa1904f0a6429562f3489988204bec');
  assert.equal(sha(installSql),'9d510a522289e899f83bad2948da6392cad659704034d712348b3e6b3d4f8460');
  assert.equal(sha(lookupSql),'f28214695f5e6c2fcd5c2fc4e3e3cd7229b5cfc234c66a1de402060c11147a7d');
  const verifiedGuardSql=verifyDeferredReceipts(lookupSql);
  const finishedInstallSql=bindFinishedRows(installSql);
  assert.equal(sha(verifiedGuardSql),'7b4d443049f1c5ff0aa83dfbe79e5ec7eb6f713475acc087a110adefabf59e9d');
  assert.equal(sha(verifyDeferredReceipts(guardSql)),'5693ac31253a7818e25ee62e3a354084a21892a7cb1d05734af63176c0499e24');
  assert.equal(sha(verifyDeferredReceipts(batchGuardSql)),'edbcaa28d740b7293e9be02a3ea214e792c116d5b2f78ea851b814066ee3ce61');
  assert.equal(sha(verifyDeferredReceipts(previousGuardSql)),'134407f558ccba32438572f9be659c0ef31962b89dd9fb9d8fcde46d92424d91');
  assert.equal(sha(finishedInstallSql),'ec9012a6a8eab1330aa7d2686addf95afb70c18cfc6986fe2606da5bd2733256');
  // The Manager push installer authenticates the ordinary matcher's pg_proc body.
  // Keep its exact-body check aligned with the three-callback routing above.
  const push=statements.at(-2);
  assert.equal(push.sourcePath,'proposals/immutable-original-manager-push-restore.sql');
  assert.equal(sha(push.sql),'9cf1d4ba300cd2e4916cfca4baf0ba181ae5439e8f491712f85df4024163c9c2');
  const ordinaryHash=sql=>sha(sql.split('CREATE FUNCTION custodial_dr.immutable_import_matches_ordinary_record(')[1].split('$fn$')[1]);
  const pushSql=replaceOnce(push.sql,"='"+ordinaryHash(guardSql)+"'","='"+ordinaryHash(verifiedGuardSql)+"'");
  assert.equal(sha(pushSql),'686f5c131e57b6571c33388129153bf01d5dac3e920076c9162f77eafc399e8e');
  statements[0]=Object.freeze({...first,sql:verifiedGuardSql,sourceSha256:sha(verifiedGuardSql)});
  statements[statements.length-2]=Object.freeze({...push,sql:pushSql,sourceSha256:sha(pushSql)});
  statements[statements.length-1]=Object.freeze({...last,sql:finishedInstallSql,sourceSha256:sha(finishedInstallSql)});
  const assertCurrent=function() {
    assert.equal(arguments.length,0);
    checkProgram();
    // Reopen and check the pinned digest on every call, then compare the actual bytes.
    assert.ok(readInstalledSource().equals(installedBytes));
  };
  return Object.freeze({...program,recipes:Object.freeze([...program.recipes,recipe]),statements:Object.freeze(statements),assertCurrent});
}

export function readVerifiedCurrent429RecurringReceiptSource(archive) {
  const binding=readVerifiedArchiveSourceBinding(archive);
  assert.ok(hasCurrent429ReceiptSource(binding.archive_digest));
  const program=compileCurrent429RecurringReceiptSource();
  const teton=binding.archive_digest==='67238f11fcf47050248653733271bef8bf04c516ecea9939238dcd70d3a2138f';
  if(!teton && binding.archive_digest!==current429BackupDigest)return program;
  const statements=[...program.statements];
  statements[9]=(teton?compileTeton438CompletionAuthority:compileReinstatedCompletionAuthority)(statements[9]);
  program.assertCurrent();
  assert.equal(readVerifiedArchiveSourceBinding(archive),binding);
  return Object.freeze({...program,statements:Object.freeze(statements)});
}

import {beforeTeton438} from './teton438-source-history.mjs';
import {beforeOrdinaryCatalogDiagnostic} from './fixtures/before-ordinary-catalog-diagnostic.mjs';
import {beforeCurrent429CommitReceipts} from './fixtures/current429-commit-receipt-workflow.mjs';
// Complete byte inverse for a finite diagnostic. No target or effect port.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha=v=>createHash('sha256').update(v).digest('hex');
// Reverse only the exact rehearsal revisions before checking the historical byte proof.
const rehearsalRevisions={
 '.github/workflows/production-backup-migration-rehearsal.yml':{
  sha256:'0b0555fb95b7c0ef01ae41dadcb59bb49495bca27785da9b2a72f25deaabaf78',
  replacements:[['&& 350 || 45','&& 205 || 45']],
 },
 'scripts/run-private-backup-only-rehearsal.mjs':{
  sha256:'02b16f5e6319ba5c485f76137b21a1d5fd19bc2201ac1bf445f9637eb9bfe337',
  replacements:[['GITHUB_ACTIONS:process.env.GITHUB_ACTIONS,GITHUB_RUN_ID','GITHUB_RUN_ID'],
   ['lifetimeMs===6*60*60*1000','lifetimeMs===4*60*60*1000'],
   ['currentFullRestore?6*60*60*1000','currentFullRestore?4*60*60*1000']],
 },
 'scripts/immutable-private-data-import.mjs':{
  sha256:'8e0d041aed3b88655aece12b101b515c56ee91ac41a83a8243a34f178f83a43c',
  replacements:[
   ["import {prepareLegacyCompletionGuard,stageLegacyCompletionCheck,reinstateLegacyCompletionCheck,readLegacyCompletionCheckEvidence} from './immutable-fresh-legacy-completion-check.mjs';\n",''],
   ['  await prepareLegacyCompletionGuard(db,verifiedArchive,freshIntent,initialized);\n  current();\n',''],
   ['  await stageLegacyCompletionCheck(db,verifiedArchive,freshIntent);\n',''],
   ['  await reinstateLegacyCompletionCheck(db,verifiedArchive,freshIntent,staged);\n  current();\n',''],
   ['    const legacyCheck=readLegacyCompletionCheckEvidence(verifiedArchive,state.freshIntent);\n',''],
   ['retry_allowed:false,rerun_import_allowed:false,resume_allowed:false,\n      ...(legacyCheck?{legacy_completion_check:legacyCheck}:{})','retry_allowed:false,rerun_import_allowed:false,resume_allowed:false'],
  ],
 },
};
export function removePrivateContextCostObservation(name,source){
 assert.equal(arguments.length,2);assert.equal(typeof name,'string');assert.equal(typeof source,'string');
 const raw=readFileSync(new URL('../release/installed-source/20261120_private_context_cost_source_inverse.json',import.meta.url),'utf8');
 assert.equal(sha(raw),'08ef7a34b072b4e076a3ba4878a28a9d1a6e2cc162bd8cfa6c1a55da4f7ab4c8');const data=JSON.parse(raw);assert.equal(data.format,'custodial.private-context-cost-observer-source-inverse.v1');
 assert.deepEqual(Object.keys(data.files).sort(),['.github/workflows/production-backup-migration-rehearsal.yml','scripts/immutable-private-data-import.mjs','scripts/run-private-backup-only-rehearsal.mjs']);
 const file=data.files[name];assert.ok(file,'Only fixed observation sources may be normalized');
 source=removeRehearsalRevisions(name,source);
 if(sha(source)===file.previousSha256)return source;
 assert.equal(sha(source),file.currentSha256);
 for(const h of file.hunks){if(h.before===''){assert.ok(source.endsWith(h.after));source=source.slice(0,-h.after.length);}else{assert.equal(source.split(h.after).length,2);source=source.replace(h.after,()=>h.before);}}
 assert.equal(sha(source),file.previousSha256);return source;
}

export function removeRehearsalRevisions(name,source){
 source=removeCurrent429Qualification(name,source);
 const revision=rehearsalRevisions[name];
 if(revision && sha(source)===revision.sha256){
  for(const [current,previous] of revision.replacements){
   assert.equal(source.split(current).length,2);
   source=source.replace(current,()=>previous);
  }
 }
 return source;
}

// Historical diagnostics compare the complete two source files as originally reviewed.
const receiptProfileRevisions = new Map([
  ['scripts/immutable-private-data-import.mjs', ['5e1045e773a3e4fc2006c621a7b78beed8d56e76851c8b282d003fe7a7ef4707', 'e9764220727b1abb2e74d96eea743399b3a6021506f3e76c28f1d1a5146f4a07']],
  ['scripts/immutable-private-source-initializer.mjs', ['da73d64fc4dccf09ca677e7603392cf468d6a7800e7fedc33c825455f3b3f675', '25135fac8792932e80d6195ebf5c7ec750f1a91c64550ab5fa2d225ca2b465c7']],
]);
export function removeCurrent429Qualification(name,source){
 source=beforeTeton438(name,source);
 source=beforeOrdinaryCatalogDiagnostic(name,source);
 if(name==='scripts/run-private-backup-only-rehearsal.mjs' && sha(source)==='9bd53aed4f151a60000de8d8f480b4273390de543d0e4ee0ff40d109b6d35090'){
  // Remove only this early source check to compare the reviewed predecessor.
  const additions=["import {deriveOriginalAuthEnumDescriptors} from './immutable-original-enum-source.mjs';\n","    if (current429Capture) {\n      // Use the same authenticated input and parser as the post-COMMIT reader\n      // before allocating a database or spending hours importing its rows.\n      phase='verify_original_type_declarations';\n      deriveOriginalAuthEnumDescriptors(readVerifiedImmutableBootstrapInventory(archive).inventory['inventory/application-schema.sql']);\n      phase='authenticate';\n    }\n"];
  for(const addition of additions){assert.equal(source.split(addition).length,2);source=source.replace(addition,'');}
  assert.equal(sha(source),'93f8bda0c6d63304c8fcb6469b2b7dfbf80aa64406ccdffb5411f3b3f20d3dcb');
 }
 if(name==='scripts/immutable-private-data-import.mjs' && sha(source)==='e127a750805a9e414c1505d4c3ae34495fa13ec30c46e789ad04cc8bab08b4bc'){
  const raw=readFileSync(new URL('../release/installed-source/20261204_keyed_readback_source_inverse.json',import.meta.url),'utf8');
  assert.equal(sha(raw),'f65f3f6d0518a0d6bb021af1d0cd95d390485dc7742e263d5c168748ecd542c2');
  const inverse=JSON.parse(raw);
  assert.equal(inverse.source,name);
  assert.equal(sha(source),inverse.current);
  for(const {after,before} of inverse.hunks){
   assert.equal(source.split(after).length,2);source=source.replace(after,()=>before);
  }
  assert.equal(sha(source),inverse.previous);
 }
 if(name==='scripts/immutable-private-data-import.mjs' && sha(source)==='d71814d72e1c69adc89d82591b6e1235b64cc5214fc7a5691877688dea33308a'){
  const decision="    state.phase=commitAttempted?'COMMIT_OUTCOME_UNKNOWN':'COMMIT_NOT_ADMITTED';\n";
  const start=source.indexOf('  }catch(cause){\n'+decision);
  const end=source.indexOf('    // A later ROLLBACK reply',start);
  assert.ok(start>=0&&end>start);
  source=source.slice(0,start)+'  }catch{\n'+decision+source.slice(end);
  source=source.replace(',\n      ...(sqlState?{sql_state:sqlState}:{})});','});');
  assert.equal(sha(source),receiptProfileRevisions.get(name)[0]);
 }
 const receiptProfile=receiptProfileRevisions.get(name);
 if(receiptProfile && sha(source)===receiptProfile[0]){
  source=source.replace('import {hasCurrent429ReceiptSource','import {current429BackupDigest')
   .replaceAll('hasCurrent429ReceiptSource(original.sourceBinding.archive_digest)','original.sourceBinding.archive_digest===current429BackupDigest')
   .replaceAll('hasCurrent429ReceiptSource(source.sourceBinding?.archive_digest)','source.sourceBinding?.archive_digest===current429BackupDigest');
  assert.equal(sha(source),receiptProfile[1]);
 }
 // Older diagnostic fixtures compare complete file bytes. Recognize exactly
 // the two slot-zero parser edits before applying their historical inverses.
 if(name==='scripts/immutable-private-data-import.mjs' && sha(source)==='e9764220727b1abb2e74d96eea743399b3a6021506f3e76c28f1d1a5146f4a07'){
  const current=String.raw`^(?:0|[1-9][0-9]*)\/[1-9][0-9]*$`;
  assert.equal(source.split(current).length,3);
  source=source.replaceAll(current,String.raw`^[1-9][0-9]*\/[1-9][0-9]*$`);
  assert.equal(sha(source),'cbbaef7f2f67e01216ffc015d67303216d5e1987ba5287c8220b92617edd44ad');
 }
 if(name==='.github/workflows/production-backup-migration-rehearsal.yml')source=beforeCurrent429CommitReceipts(source);
 // The later pg_cron repair passes the signed sequence counter through four
 // initializer sites. Project only those exact bytes for this historical test.
 if(name==='scripts/immutable-private-source-initializer.mjs' && sha(source)==='25135fac8792932e80d6195ebf5c7ec750f1a91c64550ab5fa2d225ca2b465c7'){
  source=source.replaceAll(',sourceCounter:source.sourceBinding.summary.source_identity?.cron_jobid_counter','');
  assert.equal(sha(source),'7c7cff9354850ab6e02e2fcbff4c0d162ff79f93f9724e7d60731b955b8dc5aa');
 }
 if(name==='.github/workflows/production-backup-migration-rehearsal.yml'){
  const cleanup=readFileSync(new URL('./fixtures/rehearsal-plaintext-cleanup-source-inverse.json',import.meta.url),'utf8');
  assert.equal(sha(cleanup),'221f7da25c689078b24b8473f89259386b3a02f20671118f2647f7434c21f9d2');
  source=reverseExactFile(JSON.parse(cleanup),source);
 }
 const vmRaw=readFileSync(new URL('../release/installed-source/current429-secondary-drive-vm-inverse.json',import.meta.url),'utf8');
 assert.equal(sha(vmRaw),'700d5ece93cec0735ae10e34f5f71ec92310328f2977c24f3f8dc50189dda841');
 const vm=JSON.parse(vmRaw);
 assert.equal(vm.format,'custodial.current429-secondary-drive-vm-source-inverse.v1');
 source=reverseExactFile(vm.files[name],source);
 const raw=readFileSync(new URL('../release/installed-source/current429-rehearsal-inverse.json',import.meta.url),'utf8');
 assert.equal(sha(raw),'8b403792a86a7148680406a3b4de259d81185a3ba5691c6b310679fc076db60d');
 return reverseExactFile(JSON.parse(raw).files[name],source);
}

function reverseExactFile(revision,source){
 if(!revision||sha(source)!==revision.current_sha256)return source;
 for(const edit of [...revision.reverse_hunks].reverse()){
  assert.equal(source.slice(edit.start,edit.end),edit.current);
  source=source.slice(0,edit.start)+edit.previous+source.slice(edit.end);
 }
 assert.equal(sha(source),revision.previous_sha256);
 return source;
}

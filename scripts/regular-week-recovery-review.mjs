// Offline source composition only. No archive, target, runtime selection or SQL execution.
// Never offer these variants to the original loaders or use them to admit an archive.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,openSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {reviewWeekInputs} from './regular-week-review-inventory.mjs';
import {currentCyclicCohortSql} from './immutable-current-cyclic-cohort-source.mjs';
import {loadImmutableCurrentPostgresSource} from './immutable-private-postgres-source.mjs';
import {compileCurrent429RecurringReceiptSource} from './immutable-current429-recurring-receipt-source.mjs';
import {compileTeton438CompletionAuthority} from './immutable-current429-check-evidence.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const serialize=value=>JSON.stringify(value,null,2)+'\n';
const inventoryPin='5ec43164e2a11919369209fa924fde8270c8f7cefa01eab697f5ff1cb901cbb6';
const consumerPins=['d3091675885a12a1442504ca0f15ffb9d19df9b09b93643af3cb61eef8b0db23','eac5dcebb063ce58ceffa9f576fe8e29eeb16e865f1c5e20c3711562ac5a2cbd'];
const programPins=[
 ['current','182e83ddb0565c4637dc039cae1ae64187b189cf2962c6e5afffff0d1d16476b','e624acd39fa6297742d139c57b35f61b7189eefdb86e69b3b9b5dfd2f42bd88a'],
 ['recurring','45dc2e07168d8fbaa8b58fc8077148465888251919660c1af4e3c2154bfbcfc9','32857abdd37d99a3d72104967b3a006c2aa2bd2a927246be16d8a99d6438409a'],
 ['teton','a2b58d2ce599caf731bcfc41b51c3d9ef0061951b0155ec9e1775961b89ab113','83270d312290d96a00480dadbea9586ba560828801c997a11095a5f1661f5f90'],
];

function change(source,edits,reverse){
 for(const [before,after] of reverse?edits.toReversed():edits){
  const [from,to]=reverse?[after,before]:[before,after];
  assert.equal(source.split(from).length,2,'Unique source boundary required');
  source=source.replace(from,()=>to);
 }
 return source;
}

const orderAnchor='  const index=new Map(),low=new Map(),pending=[],onStack=new Set(),components=[];let ordinal=0;';
const dependencyCheck=`  const schema='custodial_coverall',frame='regular_week_native_frames',receipt='regular_week_continuations';
  const frameKey=JSON.stringify([schema,frame]),receiptKey=JSON.stringify([schema,receipt]);
  function requireReference(child,parent,deferred,fields){
    const references=relations.get(child).dependencies.filter(fk=>fk.parent_schema_name===schema&&fk.parent_table_name===parent);
    const [fk]=references;
    if(references.length!==1||fk.validated!==true||fk.match_type!=='s'
      ||fk.deferrable!==deferred||fk.initially_deferred!==deferred
      ||originals.get(child).data_encoding!==postgresTextColumnsLineEncoding
      ||fk.columns.some(c=>c.generated!==''||c.identity!==''||c.parent_generated!==''||c.parent_identity!=='')
      ||!isDeepStrictEqual(fk.columns.map(c=>[c.name,c.parent_name,c.data_type,c.parent_data_type]),fields))fail();
  }
  // Check the declared references before using row activity to choose an order.
  // A missing reference must never be mistaken for one with no matching rows.
  const admission='regular_week_native_admissions',admissionKey=JSON.stringify([schema,admission]);
  const publication=[admissionKey,frameKey,receiptKey];
  if(publication.some(key=>originals.has(key))){
    if(publication.some(key=>!originals.has(key)||!relations.has(key)
      ||originals.get(key).data_encoding!==postgresTextColumnsLineEncoding))fail();
    const pair=[['publication_id','publication_id','uuid','uuid'],['frame_start','frame_start','date','date']];
    requireReference(frameKey,admission,false,pair.slice(0,1));
    requireReference(receiptKey,frame,false,pair);
    requireReference(frameKey,receipt,true,[...pair,
      ['continuation_manager_id','manager_id','uuid','uuid'],['continuation_key','idempotency_key','text','text']]);
    if(originals.get(frameKey).row_count!=='0'&&originals.get(admissionKey).row_count==='0')fail();
    if(originals.get(receiptKey).row_count!=='0'&&originals.get(frameKey).row_count==='0')fail();
  }
`;
const pairOrder=`      members.sort();
      if(isDeepStrictEqual(members,[receiptKey,frameKey])){
        members.reverse(); // Frame is the SQL anchor. Both INSERTs stay in one statement.
      }else if(members.length>1&&!allowed.some(keys=>isDeepStrictEqual(keys,members)))fail();`;
const setAnchor='  const setTables=new Set(),setCandidates=ordered.filter(table=>';
const requireGuards=`  // The original publication and both week tables require their ALWAYS
  // guards even for an empty file. Do not give ordinary rows batching permission.
  const requiredFences=new Set(['regular_week_native_admissions','regular_week_native_frames','regular_week_continuations']
    .map(name=>identity('custodial_coverall',name)).filter(key=>originals.has(key)));
  if(requiredFences.size&&(!typedCurrent||requiredFences.size!==3||[...requiredFences].some(key=>selfTables.has(key))))fail();
`;
const consumerEdits=[
 ['// Collapse only two fixed active original SCCs.', '// Collapse only three fixed active original SCCs.'],
 [orderAnchor,dependencyCheck+orderAnchor],
 ['      members.sort();if(members.length>1&&!allowed.some(keys=>isDeepStrictEqual(keys,members)))fail();',pairOrder],
 [setAnchor,requireGuards+setAnchor+'\n    requiredFences.has(identity(table.schema_name,table.table_name))||'],
 ["trigger.type===62&&trigger.enabled==='O'&&trigger.internal===false",
  "trigger.type===62&&trigger.enabled===(requiredFences.has(key)?'A':'O')&&trigger.internal===false"],
 ['      if(safe)setTables.add(key);',`      if(requiredFences.has(key)){
        if(!safe||row.insert_triggers.length!==1)fail();
        requiredFences.delete(key);
      }else if(safe)setTables.add(key);`],
 ['  return Object.freeze(ordered.filter(table=>table.schema_name', '  if(requiredFences.size)fail();\n  return Object.freeze(ordered.filter(table=>table.schema_name'],
];

function readConsumer(){
 const fd=openSync(new URL('./immutable-private-data-import.mjs',import.meta.url),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const before=fstatSync(fd,{bigint:true});
  assert.ok(before.isFile()&&before.nlink===1n&&before.size>0n&&before.size<512000n);
  const bytes=readFileSync(fd),after=fstatSync(fd,{bigint:true});
  for(const key of ['size','mtimeNs','ctimeNs','nlink'])assert.equal(after[key],before[key]);
  assert.equal(sha(bytes),consumerPins[0]);
  return bytes.toString('utf8');
 }finally{closeSync(fd);}
}

function reviseProgram(bytes,reverse){
 const program=JSON.parse(bytes),first=program.statements[0];
 assert.equal(sha(first.sql),first.sourceSha256);
 const old=currentCyclicCohortSql(),anchor=' ELSE RETURN NULL;END IF;\n result:=ARRAY[]::oid[];';
 const next=change(old,[
  ['-- Only two fixed original table cohorts;', '-- Only three fixed original table cohorts;'],
  [anchor,` ELSIF anchor_oid=to_regclass('custodial_coverall.regular_week_native_frames') THEN
  names:=ARRAY['custodial_coverall.regular_week_native_frames','custodial_coverall.regular_week_continuations'];
`+anchor],
 ],false);
 first.sql=change(first.sql,[[old,next]],reverse);
 first.sourceSha256=sha(first.sql);
 return serialize(program);
}

// Pure inverse for source review. Only the complete exact successor is eligible.
export function recoverWeekPredecessors(candidate){
 assert.equal(arguments.length,1);
 const {consumer,programs}=candidate;
 assert.equal(sha(consumer),consumerPins[1]);
 const prior=change(consumer,consumerEdits,true);
 assert.equal(sha(prior),consumerPins[0]);
 assert.deepEqual(Object.keys(programs),programPins.map(([name])=>name));
 const originals={};
 for(const [name,prev,next] of programPins){
  assert.equal(sha(programs[name]),next);
  originals[name]=reviseProgram(programs[name],true);
  assert.equal(sha(originals[name]),prev);
 }
 return {consumer:prior,programs:originals};
}

export function reviewWeekRecovery(){
 assert.equal(arguments.length,0);
 const inventory=reviewWeekInputs();
 assert.equal(sha(JSON.stringify(inventory)),inventoryPin,'Week input inventory changed');
 const current=loadImmutableCurrentPostgresSource(),recurring=compileCurrent429RecurringReceiptSource();
 // Mirror the statement transformation, without minting an archive or calling its selector.
 const teton={...recurring,statements:recurring.statements.with(9,compileTeton438CompletionAuthority(recurring.statements[9]))};
 const inputs={current,recurring,teton},programs={},originals={},variants=[];
 for(const [name,previous,successor] of programPins){
  originals[name]=serialize(inputs[name]);
  assert.equal(sha(originals[name]),previous);
  programs[name]=reviseProgram(originals[name],false);
  assert.equal(sha(programs[name]),successor);
  variants.push({name,previous,successor,bytes:Buffer.byteLength(programs[name])});
 }
 const prior=readConsumer(),consumer=change(prior,consumerEdits,false);
 const candidate={consumer,programs};
 assert.deepEqual(recoverWeekPredecessors(candidate),{consumer:prior,programs:originals});
 current.assertCurrent();recurring.assertCurrent();
 assert.equal(readConsumer(),prior);
 const summary={schema:'custodial.regular-week-recovery-review.v1',executionAuthorized:false,
  selected:false,recoveryQualified:false,inventorySha256:inventoryPin,
  consumer:{previous:consumerPins[0],successor:consumerPins[1]},variants};
 return {candidate,summary};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 assert.equal(process.argv.length,2,'This review takes no arguments');
 console.log(JSON.stringify(reviewWeekRecovery().summary,null,2));
}

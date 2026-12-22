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
const inventoryPin='1462dbc17efc31d914a6011fe046b6625543d424602d1a35baf3fbae0ba42ac0';
const consumerPins=['d3091675885a12a1442504ca0f15ffb9d19df9b09b93643af3cb61eef8b0db23','4191a21dfebe51cbe490e4e2c1a6d785aab57f970b3eb1e8e7432af8835e7736'];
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
  const confirmation='regular_week_confirmations',confirmationKey=JSON.stringify([schema,confirmation]);
  const hire='regular_hires',placement='regular_hire_placements';
  const hireKey=JSON.stringify([schema,hire]),placementKey=JSON.stringify([schema,placement]);
  const publication=[confirmationKey,admissionKey,frameKey,receiptKey,hireKey,placementKey];
  if(publication.some(key=>originals.has(key))){
    if(publication.some(key=>!originals.has(key)||!relations.has(key)
      ||originals.get(key).data_encoding!==postgresTextColumnsLineEncoding))fail();
    const pair=[['publication_id','publication_id','uuid','uuid'],['frame_start','frame_start','date','date']];
    requireReference(placementKey,hire,false,[['hire_id','hire_id','uuid','uuid']]);
    if(BigInt(originals.get(placementKey).row_count)>BigInt(originals.get(hireKey).row_count))fail();
    requireReference(admissionKey,confirmation,true,pair.slice(0,1));
    requireReference(frameKey,admission,false,pair.slice(0,1));
    requireReference(receiptKey,frame,false,pair);
    requireReference(frameKey,receipt,true,[...pair,
      ['continuation_manager_id','manager_id','uuid','uuid'],['continuation_key','idempotency_key','text','text']]);
    if(BigInt(originals.get(admissionKey).row_count)>BigInt(originals.get(confirmationKey).row_count))fail();
    if(originals.get(frameKey).row_count!=='0'&&originals.get(admissionKey).row_count==='0')fail();
    if(originals.get(receiptKey).row_count!=='0'&&originals.get(frameKey).row_count==='0')fail();
  }
`;
const pairOrder=`      members.sort();
      if(isDeepStrictEqual(members,[receiptKey,frameKey])){
        members.reverse(); // Frame is the SQL anchor. Both INSERTs stay in one statement.
      }else if(members.length>1&&!allowed.some(keys=>isDeepStrictEqual(keys,members)))fail();`;
const setAnchor='  const setTables=new Set(),setCandidates=ordered.filter(table=>';
const requireGuards=`  // The hiring and publication tables all require their ALWAYS
  // guards even for an empty file. Do not give ordinary rows batching permission.
  const requiredFences=new Set(['regular_hires','regular_hire_placements','regular_week_confirmations',
    'regular_week_native_admissions','regular_week_native_frames','regular_week_continuations']
    .map(name=>identity('custodial_coverall',name)).filter(key=>originals.has(key)));
  if(requiredFences.size&&(!typedCurrent||requiredFences.size!==6||[...requiredFences].some(key=>selfTables.has(key))))fail();
`;
// Compare identifiers from already decoded PostgreSQL text columns. Keep only
// link fields across batches. Never normalize or serialize a DATA row for SQL.
export function createWeekHistoryReview(){
  const publications=new Map(),operations=new Set(),projections=new Set(),requests=new Set();
  const hiresById=new Map(),hireEmployees=new Set(),hireKeys=new Set();
  const placements=new Set(),incumbencies=new Set(),claimed=new Set();
  function refuse(){throw new Error('Inconsistent regular week history');}
  const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
  const digest=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
  function once(values,key){
    if(values.has(key))refuse();
    values.add(key);
  }
  function day(s){
    if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))refuse();
    const ms=Date.parse(s+'T00:00Z');
    if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==s)refuse();
    return ms/86400000;
  }
  // The two writers append real service dates in ascending order. A date
  // outside this receipt cannot excuse missing schedule recipients elsewhere.
  // Keep only the weekdays and leave the original PostgreSQL date[] untouched.
  function emptyWeekdays(text,start,end){
    const days=new Set();
    if(text==='{}')return days;
    if(typeof text!=='string'||!text.startsWith('{')||!text.endsWith('}'))refuse();
    let previous=start-1;
    for(const value of text.slice(1,-1).split(',')){
      const date=day(value);
      if(date<=previous||date>end)refuse();
      days.add(new Date(date*86400000).getUTCDay());
      previous=date;
    }
    return days;
  }
  // One staffed area is enough to rule out a no-recipient date. A weekday
  // without shifts can still require an OFF view. Never infer an empty date.
  function originalWeek(body,manager,start,end){
    const {people,qualifiedHireIds:hires,request}=body;
    const {binding,plan}=request;
    if(request.schema!=='custodial.regular-week-draft.v1'||binding.managerId!==manager
      ||binding.effectiveStart!==request.effectiveStart||!uuid(binding.publicationId)
      ||!uuid(binding.versionId)||!uuid(binding.sourceId)||!digest(binding.sourceDigest)
      ||!digest(binding.admissionsDigest)||!Number.isSafeInteger(binding.authorityRevision)
      ||binding.authorityRevision<0)refuse();
    // Match the approved horizon, including a future start beyond the prior week.
    const weeks=1+Math.max(0,Math.floor((day(binding.previousPublishedThrough)-start)/7));
    if(end!==start+7*weeks-1||!Array.isArray(people)||people.length<7||people.length>9
      ||!Array.isArray(request.people)||request.people.length!==people.length
      ||!Array.isArray(hires)||hires.length>people.length||!Array.isArray(plan?.days)||plan.days.length!==7)refuse();
    const employees=new Set(),positions=new Set(),appointments=[];
    for(const [i,person] of people.entries()){
      if(!uuid(person?.id)||!uuid(person.position)||typeof person.name!=='string'
        ||person.id!==request.people[i]?.id||person.name!==request.people[i].name)refuse();
      once(employees,person.id);
      once(positions,person.position);
      if(Object.hasOwn(person,'hireId')){
        if(!uuid(person.hireId))refuse();
        once(claimed,person.hireId);
        appointments.push({hire:person.hireId,employee:person.id,slot:person.position,name:textIdentity(person.name)});
      }
    }
    const sorted=appointments.map(a=>a.hire).sort();
    if(sorted.length!==hires.length||hires.some((id,i)=>sorted[i]!==id))refuse();
    const staffed=new Set();
    for(const [i,entry] of plan.days.entries()){
      if(entry?.weekday!==(i+1)%7||!Array.isArray(entry.shifts)||entry.shifts.length>employees.size)refuse();
      const assigned=new Set();
      for(const shift of entry.shifts){
        if(!employees.has(shift?.id))refuse();
        once(assigned,shift.id);
      }
      if(assigned.size)staffed.add(entry.weekday);
    }
    // Each new appointment, draft, publication and initial frame increments
    // the same locked counter. Later dated edits run in separate transactions.
    const revision=binding.authorityRevision+hires.length+2+weeks;
    if(!Number.isSafeInteger(revision))refuse();
    return {revision,staffed,appointments};
  }
  function document(text){
    let v;
    try{v=JSON.parse(text);}catch{refuse();}
    if(!v||typeof v!=='object'||Array.isArray(v))refuse();
    return v;
  }
  // Both jsonb columns were written from p_body. Compare the exact exported
  // text as well as the two stored database digests without retaining a full
  // approval or serializing a parsed object. This is a local equality check.
  const textIdentity=text=>createHash('sha256').update(text,'utf8').digest('hex');
  const seenConfirmations=new Set(),approvalKeys=new Set();
  function observe(name,row){
    if(name==='regular_hires'){
      const {hire_id:hire,employee_id:employee,slot_id:slot,actor_id:manager,idempotency_key:key,
        registration_id:registration,claimed_account_id:account,original_request_id:request}=row;
      const actor=[registration,account,request];
      if(!uuid(hire)||hiresById.has(hire)||!uuid(employee)||!uuid(slot)||!uuid(manager)
        ||typeof key!=='string'||typeof row.display_name!=='string'
        ||!(actor.every(v=>v===null)||actor.every(uuid)))refuse();
      once(hireEmployees,employee);
      once(hireKeys,manager+'/'+key);
      hiresById.set(hire,{employee,slot,manager,registration,account,start:day(row.eligible_from),
        name:textIdentity(row.display_name)});
      return;
    }
    if(name==='regular_hire_placements'){
      if(!uuid(row.hire_id)||!uuid(row.incumbency_id))refuse();
      once(placements,row.hire_id);
      once(incumbencies,row.incumbency_id);
      return;
    }
    const pub=row.publication_id;
    if(!uuid(pub))refuse();
    if(name==='regular_week_confirmations'){
      once(seenConfirmations,pub);
      const result=document(row.receipt_json);
      // A previous appointment can retain a pre-native confirmation. It
      // cannot stand in for an approval of a native week, in either order.
      if(result.schema!=='custodial.regular-week-receipt.v1')return;
      const key=row.idempotency_key;
      if(!uuid(row.manager_id)||result.managerId!==row.manager_id||result.publicationId!==pub
        ||!uuid(row.credential_id)||!(row.claimed_account_id===null||uuid(row.claimed_account_id))
        ||!uuid(result.versionId)||!uuid(result.sourceId)||!digest(result.reviewedDigest)
        ||typeof key!=='string'||!/^regular-week-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key)
        ||result.key!==key||!Number.isSafeInteger(result.authorityRevision)||result.authorityRevision<=0
        ||typeof row.request_json!=='string'||!digest(row.request_digest))refuse();
      once(approvalKeys,row.manager_id+'/'+key);
      if(!publications.has(pub))publications.set(pub,{weeks:new Map(),receipts:new Map()});
      const start=day(result.effectiveStart),end=day(result.publishedThrough);
      publications.get(pub).approval={start,end,empty:emptyWeekdays(row.empty_delivery_dates,start,end),
        credential:row.credential_id,account:row.claimed_account_id,
        manager:row.manager_id,version:result.versionId,source:result.sourceId,review:result.reviewedDigest,
        revision:result.authorityRevision,digest:row.request_digest,body:textIdentity(row.request_json)};
      return;
    }
    if(!publications.has(pub))publications.set(pub,{weeks:new Map(),receipts:new Map()});
    const history=publications.get(pub);
    if(name==='regular_week_native_admissions'){
      const body=document(row.body);
      const start=day(body.request?.effectiveStart),end=day(body.request?.binding?.publishedThrough);
      if(!digest(row.body_digest))refuse();
      if(history.origin||body.schema!=='custodial.regular-week-publication.v1'||end<start||(end-start+1)%7
        ||!uuid(row.manager_id)||!uuid(row.version_id)||!uuid(row.source_id)
        ||!digest(row.source_digest)||!digest(body.reviewedDigest))refuse();
      history.origin={start,end,...originalWeek(body,row.manager_id,start,end),digest:row.body_digest,
        body:textIdentity(row.body),manager:row.manager_id,version:row.version_id,source:row.source_id,
        sourceDigest:row.source_digest,review:body.reviewedDigest};
      return;
    }
    const date=day(row.frame_start);
    if(name==='regular_week_native_frames'){
      const {continuation_manager_id:actor,continuation_key:key,continuation_xid:xid}=row;
      if(history.weeks.has(date))refuse();
      if(actor===null&&key===null&&xid===null)history.weeks.set(date,null);
      else{
        if(!uuid(actor)||typeof key!=='string'||typeof xid!=='string'||!/^[1-9][0-9]{0,19}$/.test(xid)
          ||BigInt(xid)>18446744073709551615n)refuse();
        history.weeks.set(date,{actor,key});
      }
      return;
    }
    if(name!=='regular_week_continuations'||history.receipts.has(date))refuse();
    const result=document(row.receipt_json),reference=document(row.reference_json);
    const {manager_id:actor,approving_manager_id:owner,idempotency_key:key}=row;
    const calendar=reference.schema==='custodial.approved-calendar.v1';
    if(!uuid(actor)||!uuid(owner)||!uuid(row.operation_id)||!uuid(row.projection_id)||typeof key!=='string'
      ||result.operationId!==row.operation_id||result.projectionId!==row.projection_id
      ||result.status!=='PERSISTED_CURRENT'||result.key!==key
      ||!Number.isSafeInteger(reference.authorityRevision)||reference.authorityRevision<0
      ||!Number.isSafeInteger(result.authorityRevision)||result.authorityRevision!==reference.authorityRevision+1
      ||result.publishedThrough!==result.frameEnd||day(result.frameEnd)!==date+6
      ||day(calendar?reference.publishedThrough:reference.previousPublishedThrough)!==date-1)refuse();
    for(const value of [reference,result]){
      if(value.publicationId!==pub||value.frameStart!==row.frame_start||value.frameEnd!==result.frameEnd
        ||value.versionId!==result.versionId||value.sourceId!==result.sourceId
        ||value.reviewedDigest!==result.reviewedDigest)refuse();
    }
    if(calendar){
      if(actor!=='2601a2c9-6815-479f-95bc-7ce692ad1f45'||owner===actor
        ||row.credential_id!==null||row.device_id!==null||row.claimed_account_id!==null
        ||result.schema!=='custodial.approved-calendar-receipt.v1'||result.executionId!==actor||result.approvedBy!==owner
        ||reference.state!=='DUE'||reference.pattern!=='REGULAR_WEEK'||result.pattern!==reference.pattern
        ||reference.reviewDigest!==result.reviewedDigest||!digest(reference.basisDigest)
        ||result.basisDigest!==reference.basisDigest||key!=='regular-week-calendar-'+reference.basisDigest)refuse();
    }else if(reference.schema!=='custodial.regular-week-continuation.v1'
      ||result.schema!=='custodial.regular-week-continuation-receipt.v1'
      ||!uuid(row.credential_id)||typeof row.device_id!=='string'
      ||actor!==owner||actor!==reference.managerId||actor!==result.managerId||!/^regular-week-next-[0-9a-f]{64}$/.test(key))refuse();
    once(operations,row.operation_id);once(projections,row.projection_id);once(requests,actor+'/'+key);
    history.receipts.set(date,{actor,key,calendar,owner,empty:emptyWeekdays(row.empty_delivery_dates,date,date+6),
      revision:result.authorityRevision,version:result.versionId,source:result.sourceId,
      review:result.reviewedDigest,sourceDigest:reference.sourceDigest});
  }
  function finish(){
    // A pending hire has no placement. A prior placement can predate native
    // weeks. Only a new appointment consumes a hire in the approved body.
    for(const id of placements)if(!hiresById.has(id))refuse();
    for(const {approval,origin,weeks,receipts} of publications.values()){
      if(!origin||!approval||approval.revision!==origin.revision
        ||[...approval.empty].some(weekday=>origin.staffed.has(weekday))
        ||['start','end','manager','version','source','review','digest','body'].some(key=>approval[key]!==origin[key])
        ||weeks.size!==(origin.end-origin.start+1)/7+receipts.size)refuse();
      for(const a of origin.appointments){
        const h=hiresById.get(a.hire);
        if(!h||!placements.has(a.hire)||h.start>origin.start||h.employee!==a.employee
          ||h.slot!==a.slot||h.name!==a.name||h.manager!==approval.manager||h.account!==approval.account
          ||(h.registration!==null&&h.registration!==approval.credential))refuse();
      }
      let revision=approval.revision;
      // Neither a receipt UUID nor the order of input files defines a date.
      for(let i=0;i<weeks.size;i++){
        const date=origin.start+i*7,link=weeks.get(date),receipt=receipts.get(date);
        if(date<=origin.end){
          if(link!==null||receipt)refuse();
          continue;
        }
        if(!link||!receipt||receipt.actor!==link.actor||receipt.key!==link.key
          ||receipt.source!==origin.source||receipt.version!==origin.version||receipt.review!==origin.review
          ||receipt.sourceDigest!==origin.sourceDigest||(receipt.calendar&&receipt.owner!==origin.manager)
          ||receipt.revision<=revision||[...receipt.empty].some(weekday=>origin.staffed.has(weekday)))refuse();
        // Dated edits can use intermediate revisions. Only compare in week order.
        revision=receipt.revision;
      }
    }
  }
  return {observe,finish};
}

// Reuse the authenticated source stream, typed classification and cleanup for
// both cyclic members. When a member has no cyclic FK, only check its DATA.
const reader='async function inactiveOriginalForeignKeys(verifiedArchive,original,table,foreignKeys,sql,assertContext){';
const rowAnchor='        rows.push(decodeRestoreTableRowLine(line,table));count++;';
const queryAnchor='      const result=await sql(statement,[rows,...foreignKeys.map(fk=>fk.constraint_oid)]);';
const plannerAnchor='  const candidates=new Map(),inactive=new Set();';
const incoming='    const observed=await inactiveOriginalForeignKeys(verifiedArchive,original,originals.get(child),fks,sql,assertContext);';
const plannerHistory=plannerAnchor+String.raw`
  const weekTables=['regular_hires','regular_hire_placements','regular_week_confirmations',
    'regular_week_native_admissions','regular_week_native_frames','regular_week_continuations']
    .map(name=>identity('custodial_coverall',name));
  let history=null;
  if(weekTables.some(key=>originals.has(key))){
    if(weekTables.some(key=>originals.get(key)?.data_encoding!==postgresTextColumnsLineEncoding)
      ||!isDeepStrictEqual(readVerifiedImmutableArchiveOwnerProfile(verifiedArchive),
        {id:'immutable-private-current-postgres',actor:'postgres'}))fail();
    history=createWeekHistoryReview();
    for(const key of weekTables)candidates.set(key,[]);
  }`;
const consumerEdits=[
 [reader,createWeekHistoryReview.toString()+'\n\n'+reader.replace('assertContext){','assertContext,history){')],
 ["||!decimal(table.row_count)||table.row_count==='0')fail();",
  "||!decimal(table.row_count)||(!history&&table.row_count==='0'))fail();"],
 [rowAnchor,rowAnchor+`
        if(history){
          try{history.observe(table.table_name,JSON.parse(rows.at(-1)));}catch{fail();}
        }`],
 [queryAnchor,'      if(!foreignKeys.length)continue;\n'+queryAnchor],
 [plannerAnchor,plannerHistory],
 [incoming,incoming.replace('assertContext);','assertContext,weekTables.includes(child)?history:null);')],
 ["  importValidation='PLANNER_TOPOLOGY';",`  if(history){
    try{history.finish();}catch{fail();}
    history=null;
  }
  importValidation='PLANNER_TOPOLOGY';`],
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

import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';
import {matchesPublishedFrame,matchesPublishedLunchWeek} from './accepted-seven-publication-coverage.js';
import {prepareRegularContinuation,readRegularFrame,matchesRegularFrame,matchesRegularLunchRows} from './regular-week-projection.js';
import {regularWeekScope} from './regular-week-scope.js';

const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const keyFor=storedKey=>'regular-week-next-'+createHash('sha256').update(storedKey).digest('hex');
const kind='RECURRING_MANUAL_MATERIALIZATION';
function check(condition){
 if(!condition)throw Object.assign(Error('Check the saved week, the next unissued dates and the original request before continuing.'),
  {code:'static_manual_period_source_changed'});
}
function credentials(manager){
 check(uuid(manager.credential_id)&&manager.device_id&&manager.access_level);
 return [manager.credential_id,manager.device_id,manager.access_level];
}
function checkReference(ref,managerId){
 check(ref?.schema==='custodial.regular-week-continuation.v1'&&ref.managerId===managerId&&
  ['publicationId','versionId','sourceId'].every(k=>uuid(ref[k]))&&
  ['sourceDigest','reviewedDigest','availabilityDigest'].every(k=>hash(ref[k]))&&
  Number.isSafeInteger(ref.authorityRevision)&&ref.authorityRevision>=0);
 for(const day of [ref.previousPublishedThrough,ref.frameStart,ref.frameEnd]){
  check(typeof day==='string'&&/^\d{4}-\d\d-\d\d$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day);
 }
 check(Date.parse(ref.frameStart)-Date.parse(ref.previousPublishedThrough)===86400000&&
  Date.parse(ref.frameEnd)-Date.parse(ref.frameStart)===6*86400000);
}

// A missing calendar selection is not necessarily the next unissued frame.
// Use the same availability and roster checks as the writer, but return only
// civil dates. Do not send the private publication body back to the browser.
export async function nextRegularPeriod(client,manager,managerId,source){
 const marker=regularWeekScope(source),version=source.compiler_input.version;
 check(marker&&managerId===manager.manager_id&&version.id===source.version_id
   &&version.publicationId===source.publication_id);
 const {rows}=await client.query(
  "select public.static_weekly_read_regular_week_continuation($1,$2,$3,$4,$5)->'reference' as result",
  [managerId,source.publication_id,...credentials(manager)]);
 check(Array.isArray(rows)&&rows.length===1);
 const ref=rows[0]?.result;
 checkReference(ref,managerId);
 const elapsed=Date.parse(ref.frameStart)-Date.parse(version.effectiveStart);
 check(ref.publicationId===source.publication_id&&ref.sourceId===source.source_id
   &&ref.versionId===source.version_id&&ref.reviewedDigest===marker.reviewedDigest
   &&ref.authorityRevision===source.authority_revision&&elapsed>0&&elapsed%604800000===0);
 return {through:ref.previousPublishedThrough,start:ref.frameStart,end:ref.frameEnd};
}

// Preserve the dedicated original proof inside the Manager transport shared
// by both kinds of manual week. Recovery never promises current coverage.
export async function continuationOutcome(client,call,manager,managerId,storedKey,expected=null){
 const key=keyFor(storedKey);
 const row=await call(client,'static_weekly_read_regular_week_continuation_outcome',[managerId,key,...credentials(manager)]);
 if(row===null&&!expected)return null;
 if(expected)check(equal(row,expected));
 const ref=row?.reference,r=row?.receipt;
 checkReference(ref,managerId);
 check(r?.schema==='custodial.regular-week-continuation-receipt.v1'&&r.status==='PERSISTED_CURRENT'&&
  r.key===key&&uuid(r.operationId)&&uuid(r.projectionId)&&hash(r.lunchDocumentIdentity)&&
  r.publishedThrough===ref.frameEnd&&Number.isSafeInteger(r.authorityRevision)&&r.authorityRevision===ref.authorityRevision+1&&
  ['publicationId','versionId','sourceId','managerId','reviewedDigest','frameStart','frameEnd'].every(k=>r[k]===ref[k]));
 const receipt={...r,schema:'custodial.approved-manual-recurring-confirmation.v2',kind,
  origin:'REGULAR_WEEK_CONTINUATION',nativeReceipt:r};
 const request={schema:'custodial.approved-manual-recurring-request.v1',kind,managerId,idempotencyKey:storedKey,
  operationId:r.operationId,publicationId:r.publicationId,expectedRevision:ref.authorityRevision,serviceDate:r.frameStart};
 return {request,receipt,currentReadbackRepeated:false};
}

export async function continueRegularWeek({client,call,manager,managerId,source,publicationId,weekStart,expectedRevision,
 storedKey,snapshotFor,active}){
 const marker=regularWeekScope(source),input=source.compiler_input,version=input.version;
 check(source.publication_id===publicationId&&version.publicationId===publicationId&&input.serviceDate===weekStart&&
  source.version_id===version.id&&marker&&managerId===manager.manager_id);
 const identity=credentials(manager);
 // Reuse of a key belonging to the original schedule must not issue a new week.
 check(await call(client,'static_weekly_read_manual_recurring_outcome',[managerId,storedKey,...identity])===null);
 const previous=await continuationOutcome(client,call,manager,managerId,storedKey);
 const bound=r=>r.publicationId===publicationId&&r.sourceId===source.source_id&&r.versionId===source.version_id&&
  r.reviewedDigest===marker.reviewedDigest&&r.frameStart===weekStart&&r.authorityRevision===expectedRevision;
 let saved=previous,frame;
 if(!previous){
  active();
  const basis=await call(client,'static_weekly_read_regular_week_continuation',[managerId,publicationId,...identity]);
  const ref=basis?.reference;
  checkReference(ref,managerId);
  check(bound(ref)&&source.authority_revision===expectedRevision&&ref.sourceDigest===digest(basis.source)&&
   basis.source.version.publicationId===publicationId&&basis.source.version.id===ref.versionId&&
   basis.source.version.effectiveStart===version.effectiveStart&&equal(basis.source.version.regularWeekRevision,marker));
  frame=prepareRegularContinuation(basis.body,basis.source,weekStart);
  active();
  const r=await call(client,'static_weekly_continue_regular_week',[managerId,keyFor(storedKey),ref,...identity,frame]);
  check(r?.lunchDocumentIdentity===frame.lunchDocument.document_identity);
  saved=await continuationOutcome(client,call,manager,managerId,storedKey,{reference:ref,receipt:r});
 }
 const receipt=saved.receipt;
 check(bound({...receipt,authorityRevision:saved.request.expectedRevision}));
 const readLunch=async date=>{
  active();
  const day=await call(client,'static_weekly_v8_read_lunch_document',[date]);
  return matchesRegularLunchRows(day,frame.lunchDocument,date)?day:null;
 };
 const current=await snapshotFor(client,weekStart);
 let verified=false;
 if(matchesPublishedFrame(current,receipt,version.effectiveStart,receipt.authorityRevision)){
  frame??=await readRegularFrame(client,call,managerId,source,weekStart,current.latest_projection,current.projection_authority_revision);
  verified=matchesRegularFrame(current.latest_projection,frame)&&
   receipt.lunchDocumentIdentity===frame.lunchDocument.document_identity&&
   await matchesPublishedLunchWeek(receipt,await readLunch(weekStart),readLunch);
 }
 if(!previous)check(verified);
 return {operation:'materialize_projection',revision:receipt.authorityRevision,replayed:!!previous,
  data:{projection_id:receipt.projectionId,...(verified?{current_projection:current.latest_projection}:{}),
   ...(previous?{original_receipt:receipt,current_readback_repeated:verified}:{recurring_materialization:receipt})}};
}

import assert from 'node:assert/strict';
import {preserveIssuedSchedule, validatePublicationWindow} from '../src/accepted-seven-publication-coverage.js';
const date = (d,n) => new Date(Date.parse(d+'T00:00Z')+n*86400000).toISOString().slice(0,10);
const start = '2026-12-16';
function arrange(from, end) {
  const basis = {serviceDate:from,windowEnd:date(from,6),previousPublishedThrough:end,expectedRevision:41,managerId:'owner',sourceId:'seven-source'};
  const activation = {frameStart:from,frameEnd:basis.windowEnd,managerId:'owner',operationId:'initial',publicationId:'published',
    sourceId:basis.sourceId,versionId:'seven-version',projectionId:'first',lunchDocumentIdentity:'firstLunch',authorityRevision:47};
  let revision=47;
  const rows = new Map([[from,activation]]), read=[], lunchRead=[], keys=[];
  const materialize = async ({publicationId,weekStart,expectedRevision,idempotencyKey})=>{
    assert.equal(expectedRevision,revision);
    assert.equal(publicationId,'published');
    assert.equal(weekStart,date(from,rows.size*7));
    assert.equal(idempotencyKey,'activation:initial:'+weekStart);
    keys.push(idempotencyKey);
    const receipt={schema:'custodial.approved-manual-recurring-confirmation.v2',frameStart:weekStart,frameEnd:date(weekStart,6),
      kind:'RECURRING_MANUAL_MATERIALIZATION',operationId:idempotencyKey,sourceId:basis.sourceId,versionId:activation.versionId,
      status:'PERSISTED_CURRENT',publicationId,projectionId:'projection'+weekStart,authorityRevision:++revision,
      managerId:'owner',samePhysicalTransaction:true,lunchDocumentIdentity:'lunch'+weekStart};
    rows.set(weekStart,receipt);
    return {operation:'materialize_projection',revision,replayed:false,
      data:{projection_id:receipt.projectionId,recurring_materialization:receipt}};
  };
  const reconcile=async()=>({authorityRevision:revision,processedChangeCount:0,
    invalidations:[],blockedPublications:[],affectedPhonesUpdated:false});
  const readLunch = async serviceDate => {
    lunchRead.push(serviceDate);
    const frame = [...rows.values()].find(r => r.frameStart <= serviceDate && serviceDate <= r.frameEnd);
    return {persistence_status:'PERSISTED',service_date:serviceDate,
      projection_id:frame.projectionId,document_identity:frame.lunchDocumentIdentity,loans:[],responsibilities:[]};
  };
  const verify = async frame => {
    read.push(frame);
    const r=rows.get(frame);
    const expected={envelope:{week_start:frame,week_end:r.frameEnd,compiler_version:'approved-manual-period-v1',
      replay_digest:'a'.repeat(64),authority:{projectionAvailability:[]},
      assignments:Array.from({length:7},(_,n)=>({service_date:date(frame,n)}))},
      lunchDocument:{document_identity:r.lunchDocumentIdentity,loans:[],responsibilities:[]}};
    const view={schema:'custodial.approved-manual-projection-view-basis.v1',publicationId:r.publicationId,
      versionId:r.versionId,projectionId:r.projectionId,frameStart:frame,frameEnd:r.frameEnd,projectionAvailability:[]};
    return {expected,view,snapshot:{projection_status:'current',week_start:frame,week_end:r.frameEnd,authority_revision:revision,
      projection_authority_revision:r.authorityRevision,
      current_publication:{publication_id:'published',version_id:r.versionId,authority_source_id:r.sourceId,effective_start:from},
      latest_projection:{projection_id:r.projectionId,publication_id:r.publicationId,version_id:r.versionId,
        week_start:frame,week_end:r.frameEnd,compiler_version:'approved-manual-period-v1',replay_digest:'a'.repeat(64),
        assignments:Array.from({length:7},(_,n)=>({service_date:date(frame,n)}))}},
      lunch:await readLunch(frame)};
  };
  return {basis,activation,materialize,reconcile,verify,readLunch,read,lunchRead,keys};
}
for(const from of [...Array.from({length:7},(_,i)=>date(start,i)),'2026-12-28','2026-12-29','2027-03-12','2027-11-05','2028-02-27']) {
  for(const offset of [-2,-1,0,6,7,11,13,14,27]) {
    const ctx=arrange(from,date(from,offset));
    const result=await preserveIssuedSchedule(ctx);
    const extra=Math.max(0,Math.floor(offset/7));
    assert.deepEqual(result,{through:date(from,extra*7+6),authorityRevision:47+extra});
    assert.deepEqual(ctx.read,Array.from({length:extra+1},(_,i)=>date(from,7*i)));
    assert.equal(new Set(ctx.keys).size,extra);
  }
}
const fixture=()=>arrange(start,'2026-12-31');
const invalid=async ctx=>assert.rejects(preserveIssuedSchedule(ctx),{code:'static_manual_activation_coverage_mismatch'});
for (const previousPublishedThrough of [undefined,null,'2026-02-31','2026-2-3','unbounded']) {
  const ctx=fixture();ctx.basis.previousPublishedThrough=previousPublishedThrough;
  await invalid(ctx);assert.equal(ctx.keys.length,0);
}
for (const patch of [{frameStart:'2026-12-18'},{frameEnd:'2026-12-29'},{managerId:'other'},{authorityRevision:41}]) {
  const ctx=fixture();Object.assign(ctx.activation,patch);await invalid(ctx);assert.equal(ctx.keys.length,0);
}
for(const patch of [{samePhysicalTransaction:false},{frameStart:start},{frameEnd:start},{status:'UNKNOWN'},{publicationId:'old'},
    {authorityRevision:47},{managerId:'other'},{lunchDocumentIdentity:null},{projectionId:'first'}]) {
  const ctx=fixture();
  await invalid({...ctx,materialize:async arg=>{const r=await ctx.materialize(arg);Object.assign(r.data.recurring_materialization,patch);return r;}});
}
for (const offset of [0,7,14]) for(const field of ['lunch','projection','authority']) {
  const ctx=fixture();
  await invalid({...ctx,verify:async d=>{
    const r=await ctx.verify(d);
    if (d===date(start,offset)) {
      if(field==='lunch')r.lunch.document_identity='wrong';
      if(field==='projection')r.snapshot.latest_projection.projection_id='wrong';
      if(field==='authority')r.snapshot.authority_revision--;
    }
    return r;
  }});
}
const ctx=fixture();
await assert.rejects(preserveIssuedSchedule({...ctx,materialize:async arg=>{
  if(ctx.keys.length===1)throw Error('interrupted');
  return ctx.materialize(arg);
}}),/interrupted/);
assert.equal(ctx.read.length,0);
for(const change of [{authorityRevision:44},{authorityRevision:52},{invalidations:null},{affectedPhonesUpdated:true}]){
  const z=fixture();
  await assert.rejects(preserveIssuedSchedule({...z,reconcile:async()=>({...await z.reconcile(),...change})}));
}
const ordered=fixture(), sequence=[];
const result=await preserveIssuedSchedule({...ordered,
  reconcile:async()=>{sequence.push('reconcile');return {...await ordered.reconcile(),processedChangeCount:1,authorityRevision:50};},
  verify:async frame=>{sequence.push(frame);const row=await ordered.verify(frame);row.snapshot.authority_revision=50;return row;}});
assert.equal(result.authorityRevision,50);
assert.equal(ordered.activation.authorityRevision,47);
assert.deepEqual(sequence,['reconcile','2026-12-16','2026-12-23','2026-12-30']);
console.log('PASS 108 calendar and horizon cases plus rollback controls, reconciliation and final period readbacks');

// Each case runs independently so a failure preserves the complete comparison.
const regressions = [];
const record = async (name, run) => {
  try { await run(); console.log('PASS',name); }
  catch (error) { regressions.push(name); console.error('FAIL',name,error.message); }
};
for (const [name,from,through,frames] of [
  ['midweek overlap','2026-12-16','2026-12-29',2],
  ['dated readback overlap','2026-12-17','2026-12-30',2],
  ['Monday boundary','2026-12-21','2026-12-27',1],
  ['initially missing Monday projection','2026-12-28','2027-01-03',1],
]) await record(name,async()=>{
  const ctx=arrange(from,'2026-12-27');
  const result=await preserveIssuedSchedule(ctx);
  assert.equal(result.through,through);
  assert.equal(ctx.keys.length,frames-1);
  assert.deepEqual(ctx.lunchRead,Array.from({length:frames*7},(_,n)=>date(from,n)));
});
for (const expectedRevision of [undefined,-1,0.5,Number.MAX_SAFE_INTEGER])
  await record('invalid basis revision '+expectedRevision,async()=>{
    assert.throws(()=>validatePublicationWindow({...fixture().basis,expectedRevision}),
      {code:'static_manual_activation_coverage_mismatch'});
  });
for (const [field,value] of [['sourceId','foreign'],['versionId',null],['projectionId',null]])
  await record('initial identity '+field,async()=>{
    const ctx=fixture();
    Object.assign(ctx.activation,{[field]:value});
    await invalid(ctx);
    assert.equal(ctx.keys.length,0);
  });
for (const [name,adjust] of [
  ['foreign recurring source',r=>{r.data.recurring_materialization.sourceId='foreign';}],
  ['foreign recurring version',r=>{r.data.recurring_materialization.versionId='foreign';}],
  ['missing recurring operation',r=>{delete r.data.recurring_materialization.operationId;}],
  ['wrong recurring kind',r=>{r.data.recurring_materialization.kind='other';}],
  ['skipped revision',r=>{r.data.recurring_materialization.authorityRevision=++r.revision;}],
  ['duplicate recurring response',r=>{r.replayed=true;}],
]) await record(name,async()=>{
  const ctx=fixture();
  await invalid({...ctx,materialize:async arg=>{
    const r=await ctx.materialize(arg);
    adjust(r);
    return r;
  }});
  assert.equal(ctx.keys.length,1);
  assert.equal(ctx.read.length,0);
});
for (const [name,adjust] of [
  ['wrong projection authority revision',r=>{r.snapshot.projection_authority_revision++;}],
  ['missing projection authority revision',r=>{delete r.snapshot.projection_authority_revision;}],
  ['truncated snapshot',r=>{r.snapshot.week_end='2026-12-21';}],
  ['wrong projection end',r=>{r.snapshot.latest_projection.week_end='2026-12-21';}],
  ['foreign snapshot version',r=>{r.snapshot.current_publication.version_id='foreign';}],
  ['foreign snapshot source',r=>{r.snapshot.current_publication.authority_source_id='foreign';}],
  ['publication begins before the reviewed date',r=>{r.snapshot.current_publication.effective_start='2026-12-14';}],
  ['missing assignment date',r=>{r.snapshot.latest_projection.assignments.splice(2,1);}],
  ['out-of-frame assignment date',r=>{r.snapshot.latest_projection.assignments.push({service_date:'2026-12-15'});}],
  ['wrong first lunch service date',r=>{r.lunch.service_date='2026-12-18';}],
]) await record(name,async()=>{
  const ctx=fixture();
  await invalid({...ctx,verify:async frame=>{
    const r=await ctx.verify(frame);
    if(frame===start)adjust(r);
    return r;
  }});
});
await record('a later issued day reads its own authority',async()=>{
  const ctx=fixture();
  await invalid({...ctx,readLunch:async serviceDate=>{
    const r=await ctx.readLunch(serviceDate);
    return serviceDate==='2026-12-27'?{...r,projection_id:'retained-eight'}:r;
  }});
});
// An honest gap is publishable. Treat changing or filling it as a different
// schedule, even when the count, dates and saved receipt all still match.
const issuedWithGap=mutate=>{
  const ctx=fixture();
  return {...ctx,verify:async frame=>{
    const row=await ctx.verify(frame);
    if(frame!==date(start,7))return row;
    const {envelope,lunchDocument}=row.expected;
    envelope.assignments.push({service_date:frame,status:'open',owner_slot_id:null,owner_person_id:null,
      work_snapshot:{locationId:'test-area',window:{start:'12:00',end:'13:00'}}});
    row.snapshot.latest_projection.assignments=structuredClone(envelope.assignments);
    for (const [key,id] of [['loans','loan_id'],['responsibilities','responsibility_id']]) {
      lunchDocument[key]=['a','b'].map(value=>({service_date:frame,[id]:value}));
      row.lunch[key]=structuredClone(lunchDocument[key]).reverse();
    }
    mutate?.(row);
    return row;
  }};
};
await record('open area and reordered lunch rows are publishable',async()=>{
  assert.deepEqual(await preserveIssuedSchedule(issuedWithGap()),{through:'2027-01-05',authorityRevision:49});
});
for(const [name,alter] of [
  ['missing prepared frame',r=>{delete r.expected;}],
  ['different projection digest',r=>{r.snapshot.latest_projection.replay_digest='b'.repeat(64);}],
  ['different period in shift readback',r=>{r.view.frameEnd=date(start,14);}],
  ['shortened gap',r=>{r.snapshot.latest_projection.assignments.at(-1).work_snapshot.window.end='12:45';}],
  ['invented gap owner',r=>{r.snapshot.latest_projection.assignments.at(-1).owner_person_id='someone';}],
  ['duplicated lunch',r=>{r.lunch.loans[0]=r.lunch.loans[1];}],
  ['duplicated relief',r=>{r.lunch.responsibilities[1]=r.lunch.responsibilities[0];}],
])await record('reject '+name,()=>invalid(issuedWithGap(alter)));

if (regressions.length) process.exitCode=1;
console.log('Publication boundary regression failures:',regressions.length);

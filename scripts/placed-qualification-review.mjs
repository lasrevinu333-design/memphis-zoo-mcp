// Independent offline source selection. None of these bytes is an input to
// the four release operators or an allocated migration. No target access.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,openSync,readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {prepareRegularWeekPlan} from './regular-week-plan.mjs';
import {reviewReleaseBoundaries} from './release-boundaries.mjs';
import {splitSchemaStatements} from './isolated-event-owner-schema.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const root=new URL('../proposals/placed-qualification/',import.meta.url);
const pinned='dccdb03bf7bd425351a7e090fe19699f1025b2f856c6e910f5829aad806db49f';
const expectedReaders={
 "src/regular-week-service.js": "0da182b08a824ff7b048cf40c54ea39ec7ccc2a89d4d13f9adfbab193f569622",
 "src/regular-week-publication.js": "0e7484b2a510b8aabc580afc43efa3c68c042d8c4eb50b1425a0a317bcf6b9dc",
 "src/regular-week-projection.js": "77576d718544604b552ab464a69941fc77640fbdd9a8ea4e2c086d565b08aac6",
 "src/regular-week-qualifications.js": "39aea3211ab38ba0a3d2f7f58520e15decd1dd6ebe7da021113d71df0a104f27",
 "src/regular-week-absence.js": "e646c464e43d09585ebac068fead61312fd24637272e45862f3131cd92f5ebd0",
 "src/regular-week-absence-day.js": "ec5fc6b2746e4d1efea07c91fc5de304c8b64c7b2f500a7639f9ad0ec4b25d46"
};
function readers(){
 const checked={};
 for(const [path,hash] of Object.entries(expectedReaders)){
  const fd=openSync(new URL('../'+path,import.meta.url),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
   const st=fstatSync(fd);
   assert.ok(st.isFile()&&st.nlink===1&&st.size>0&&st.size<131072);
   checked[path]=sha(readFileSync(fd));
   assert.equal(checked[path],hash,'Different placement implementation '+path);
  }finally{closeSync(fd);}
 }
 return checked;
}
function source(){
 assert.ok(lstatSync(root).isDirectory());
 assert.deepEqual(readdirSync(root),['continuity.review.sql']);
 const fd=openSync(new URL('continuity.review.sql',root),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const st=fstatSync(fd);
  assert.ok(st.isFile()&&st.nlink===1&&st.size>0&&st.size<65536);
  const sql=readFileSync(fd,'utf8');
  assert.equal(Buffer.byteLength(sql),st.size);
  assert.equal(sha(sql),pinned,'Unreviewed qualification proposal');
  return sql;
 }finally{closeSync(fd);}
}

function replaceOnce(body,needle,edit){
 assert.equal(body.split(needle).length,2,'Expected one exact predecessor');
 const result=body.replace(needle,()=>edit);
 assert.equal(result.replaceAll(edit,()=>needle),body,'Inverse differs');
 return result;
}

// Recover the actual body after Manager step 8, not the original step 2
// definition. None of the other five targets is rewritten by a later step.
function predecessor(plan,step,name){
 const file=plan.pending[step-1];
 assert.equal(file.step,step);
 const text=file.sql.split('CREATE FUNCTION '+name+'(');
 assert.equal(text.length,2);
 const match=text[1].match(/ AS (\$\w+\$)([\s\S]*?)\1;/);
 let body=match[2];
 if(step===2){
  const changes=[...plan.pending[7].sql.matchAll(/\(\d,'public\.static_weekly_read_regular_week_basis\(uuid,date\)','(\w+)','(\w+)',\$old\$([\s\S]*?)\$old\$,\$new\$([\s\S]*?)\$new\$/g)];
  assert.equal(changes.length,2);
  for(const [,prior,after,needle,edit] of changes){
   assert.equal(sha(body),prior);body=replaceOnce(body,needle,edit);assert.equal(sha(body),after);
  }
 }
 return body;
}

export function qualificationReview(){
 assert.equal(arguments.length,0);
 const sql=source(),review=reviewReleaseBoundaries();
 const [manager,viewer]=review.stages.slice(-2);
 assert.equal(manager.entries,482);assert.equal(viewer.entries,483);
 assert.equal(manager.planSha256,'79ecab44fba2f689b664481448182272bbb39150013b914b6dc187b4194ae02b');
 assert.equal(viewer.planSha256,'9c297f199947d0bc6b893797257d2ab31e43539feb5b88218a18b6177adc7e3f');
 const bytes=prepareRegularWeekPlan();
 assert.equal(sha(bytes),manager.planSha256);
 const plan=JSON.parse(bytes),parts=splitSchemaStatements(sql);
 assert.equal(parts.psqlGuards,0);
 assert.deepEqual(parts.statements.map(s=>s.tokens[0].value),['begin','set','set','set','do','commit']);
 const patches=[...sql.matchAll(/\((\d),'([^']+)',\s*'([a-f0-9]{64})','([a-f0-9]{64})',\s*\$old\$([\s\S]*?)\$old\$,\s*\$new\$([\s\S]*?)\$new\$/g)];
 assert.equal(patches.length,6);
 const routines=patches.map(([,i,signature,prior,after,needle,edit],index)=>{
  assert.equal(Number(i),index+1);
  const step=[3,2,7,17,9,10][index],body=predecessor(plan,step,signature.split('(')[0]);
  assert.equal(sha(body),prior);
  const result=replaceOnce(body,needle,edit);
  assert.equal(sha(result),after);
  const tokens=splitSchemaStatements(result+';').statements.flatMap(s=>s.tokens);
  let depth=0;
  for(const token of tokens)if(token.kind==='symbol'){
   if(token.value==='(')depth++;
   if(token.value===')')assert.ok(--depth>=0);
  }
  assert.equal(depth,0);
  return {signature,step,prior,after};
 });
 return {schema:'custodial.placed-qualification.review.v1',scope:'SOURCE_ONLY',version:null,
  executionAuthorized:false,production_mutation_authorized:false,recoveryQualified:false,
  predecessor:{manager,viewer},proposal:'proposals/placed-qualification/continuity.review.sql',
  sha256:pinned,readers:readers(),routines};
}

export function verifyQualificationReview(bytes){
 assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<65536);
 const review=qualificationReview();
 assert.ok(bytes.equals(Buffer.from(JSON.stringify(review)+'\n')),'Qualification review mismatch');
 return review;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 assert.equal(process.argv.length,2);
 console.log(JSON.stringify(qualificationReview()));
}

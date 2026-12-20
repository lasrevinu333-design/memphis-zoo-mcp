// Offline source comparison. No SQL execution, version allocation or release selection.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,openSync,readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
import {prepareSchedulerPlan} from './scheduler-post438-plan.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const root=new URL('../proposals/',import.meta.url);
const predecessorHash='234f051460a132691850c8d80740ea8254d959c8d7f5cd5049348d59491be259';
// Direct review dependencies. A dependency never selects its prerequisite for installation.
const units=[
 ['regular-manager-hires',[],false,
  '5ff9c4eec7560e73b3c11fde2c4a0575700dd83bc5afead2e1c12582a773e409'],
 ['regular-week-publication',['regular-manager-hires'],false,
  '8469e4ecfb2144a843851713843b1b75d40e59f11c512a0cdac66fb06fb6c28e'],
 ['regular-week-appointments',['regular-week-publication'],false,
  'ecdd17f9c7e347b4cc4582edca50a474349ecbe0b2fb36e0ad0bb0a4bb98cdff'],
 ['regular-week-native-authority',['regular-week-publication'],false,
  'e512b9b0e55db704a81a19caa6f63e677f3518ba30bdba8c7efe374bd342cd5c'],
 ['regular-week-lunch',['regular-week-native-authority'],false,
  'f34aa39b2c0b09df45bf388410003b57e34c7b27d570e50bfab405f59836a83d'],
 ['regular-week-lunch-readers',['regular-week-lunch'],false,
  'a46f353287dbf8dee6a553c003fd18aecf463ef7204803a68898fb0318d263dc'],
 ['regular-week-native-writer',['regular-week-lunch-readers'],false,
  '3baf7006f6acb981ab3105f7172cef4beb343caa5f014e9f29f912460fc5faaf'],
 ['regular-week-continuation',['regular-week-native-writer'],false,
  '57af8561d04ba91a1541e4296100fafa2479cdab18d2ecbe1f0fa1cc5904d587'],
 ['regular-week-absence-basis',['regular-week-continuation'],false,
  '082d6a89e88ec17ace3afb50618ea16aecaaf69d61297268cd7c2d6c1ad5194b'],
 ['regular-week-absence-pair',['regular-week-absence-basis','regular-week-lunch'],false,
  'b6f7dee29a2608fd27e4e51727eec151d55e7c68effa88bf5ff2afb681080dad'],
 ['regular-week-absence-stage',['regular-week-absence-pair'],false,
  '2b83b1874aea4b1dd677b9d682251bd1b893b3dc3b06d03522e43b167cafd2fb'],
 ['regular-week-absence-accept',['regular-week-absence-stage'],false,
  '807b6a4ab78ea8bdf9afb8f932c1b1cc06c6854ba4b96b637eef91ab72d8df79'],
 ['regular-week-coverall',['regular-week-absence-accept'],false,
  '29a21e74e8a2758f4d1cf9ca3c0924fec3470ce2b677b7f2e59fdf303a8a02d3'],
 ['recurring-current-roster',[],true,
  'baab7c33c9978bc7843e289e3f6c2a4b45659d01be105ec9051733a7e9a8dbbe'],
 ['regular-week-lunch-interval',['recurring-current-roster', 'regular-week-lunch'],true,
  '73ed54dfb85859540e6d315e075e13264f10c645f05f97f71b27e1392095c380'],
];
function read(file){
 const fd=openSync(new URL(file,root),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const stat=fstatSync(fd);
  assert.ok(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<256*1024);
  const bytes=readFileSync(fd);
  assert.equal(bytes.length,stat.size);
  return bytes;
 }finally{closeSync(fd);}
}
export function reviewWeekInputs(names=readdirSync(root),load=read){
 assert.ok(lstatSync(root).isDirectory());
 const members=names.filter(n=>/^(regular-|recurring-current-roster).*\.sql$/.test(n));
 assert.deepEqual(members.sort(),units.map(([name])=>name+'.review.sql').sort(),'Regular week proposal membership changed');
 const seen=new Set(),additionalTables=[];
 const inventory=units.map(([name,requires,rollbackOnly,expected])=>{
  const file=name+'.review.sql',bytes=load(file);
  assert.ok(Buffer.isBuffer(bytes)&&sha(bytes)===expected,'Review source changed in '+file);
  assert.ok(requires.every(key=>seen.has(key))&&!seen.has(name),'Missing or out-of-order review input');
  const sql=bytes.toString('utf8');
  assert.deepEqual(sql.match(/^(?:BEGIN|ROLLBACK|COMMIT);(?=$| SET LOCAL )/gmi)?.map(s=>s.toUpperCase()),
   ['BEGIN;',rollbackOnly?'ROLLBACK;':'COMMIT;']);
  for(const match of sql.matchAll(/^CREATE TABLE (custodial_coverall\.\w+)\(/gmi))additionalTables.push(match[1]);
  seen.add(name);
  return {file,requires:requires.map(key=>key+'.review.sql'),rollbackOnly,sha256:expected,bytes:bytes.length,version:null,selected:false};
 });
 assert.equal(new Set(additionalTables).size,6);
 const bytes=prepareSchedulerPlan(compileSchedulerPackage());
 assert.equal(sha(bytes),predecessorHash,'Prospective Scheduler plan changed');
 const plan=JSON.parse(bytes);
 assert.ok(plan.executionAuthorized===false&&plan.production_mutation_authorized===false);
 assert.ok(plan.pending.every(entry=>!inventory.some(input=>input.sha256===entry.sha256)));
 return {schema:'custodial.regular-week-review-inventory.v1',executionAuthorized:false,
  installedState:'UNVERIFIED',recoveryBound:false,
  predecessor:{sha256:predecessorHash,prospectiveEntries:plan.pending.length,expectedLedgerCount:plan.expected_target_ledger_count},
  additionalTables,units:inventory};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 assert.equal(process.argv.length,2,'This check takes no arguments');
 console.log(JSON.stringify(reviewWeekInputs(),null,2));
}

// Offline source comparison. No SQL execution, version allocation or release selection.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,openSync,readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {splitSchemaStatements} from './isolated-event-owner-schema.mjs';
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
  '6909318ad0fbafd8085b34e8add0662fe79be0720a91fa2897b51c5a3391d7a2'],
 ['regular-week-lunch-readers',['regular-week-lunch'],false,
  'a46f353287dbf8dee6a553c003fd18aecf463ef7204803a68898fb0318d263dc'],
 ['regular-week-native-writer',['regular-week-lunch-readers'],false,
  '3baf7006f6acb981ab3105f7172cef4beb343caa5f014e9f29f912460fc5faaf'],
 ['regular-week-continuation',['regular-week-native-writer'],false,
  'be1a4253fcd4c401813cfb0068477d8893d1d1822ad02f11be8d99db06d5d063'],
 ['regular-week-absence-basis',['regular-week-continuation'],false,
  '082d6a89e88ec17ace3afb50618ea16aecaaf69d61297268cd7c2d6c1ad5194b'],
 ['regular-week-absence-pair',['regular-week-absence-basis','regular-week-lunch'],false,
  '1b4bf887c5a0a49e0d462ddb8b613492ce5d8815ce11786a6a16f42bacd7cc6e'],
 ['regular-week-absence-stage',['regular-week-absence-pair'],false,
  '2b83b1874aea4b1dd677b9d682251bd1b893b3dc3b06d03522e43b167cafd2fb'],
 ['regular-week-absence-accept',['regular-week-absence-stage'],false,
  '807b6a4ab78ea8bdf9afb8f932c1b1cc06c6854ba4b96b637eef91ab72d8df79'],
 ['regular-week-coverall',['regular-week-absence-accept'],false,
  'a513a625000cf69becb90b1057d8a8475e9eaf1eecfe578d965271046119f5b9'],
 ['regular-week-manager-publication',['regular-week-coverall'],false,
  'a474bc6d97b01c50c4c6225dac7c150cb7ce13f0c81eae2bbefde65da9a12ada'],
 ['regular-week-manager-repeat',['regular-week-manager-publication'],false,
  'c29b8f09e3580606b8249b56856d6d458df3bf3ee6160d8339edfd97072992ba'],
 ['regular-week-calendar',['regular-week-manager-repeat'],false,
  '116f60046f293fbdf07e2ce1e199388b5440526bf924d5697e9e70dc0551f6f2'],
 ['regular-week-issuance',['regular-week-calendar'],false,
  '8a80406e8c470ff6d8751011efa0af29d56874c46674274aac31a6379e1d8574'],
 ['regular-week-initial-calendar',['regular-week-issuance'],false,
  '186b09349fae4000e1753cefb650e879ac098e192c064dd93eb2c0c7e1d6ca41'],
 ['regular-week-roster',['regular-week-initial-calendar','regular-week-absence-accept','regular-week-coverall'],false,
  '8235434a67afc78640dedfde96b44c9151044b9714c7762c165e14357ace2bfb'],
 ['regular-week-employee-day',['regular-week-roster'],false,
  'ac5502ea55d16d454c0fa71f591111893850c18824b53c83ef803d6a651d8689'],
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
// The inventory is already bound by the recovery review. Keep its serialized
// form stable and derive transaction boundaries from the very same source read.
function review(names,load,steps){
 assert.ok(lstatSync(root).isDirectory());
 // Reserve the proposal families, including differently cased files, incomplete
 // copies and stale suffixes. Filtering on a lowercase .sql ending hid drift.
 const members=names.filter(n=>/^(?:regular[-_]|recurring[-_]current[-_]roster)/i.test(n));
 assert.deepEqual(members.sort(),units.map(([name])=>name+'.review.sql').sort(),'Regular week proposal membership changed');
 const seen=new Set(),additionalTables=[];
 const inventory=units.map(([name,requires,rollbackOnly,expected])=>{
  const file=name+'.review.sql',bytes=load(file);
  assert.ok(Buffer.isBuffer(bytes)&&sha(bytes)===expected,'Review source changed in '+file);
  assert.ok(requires.every(key=>seen.has(key))&&!seen.has(name),'Missing or out-of-order review input');
  const sql=bytes.toString('utf8');
  assert.ok(Buffer.from(sql).equals(bytes),'SQL encoding changed');
  const {statements,psqlGuards}=splitSchemaStatements(sql);
  assert.equal(psqlGuards,0);
  assert.ok(statements.length>2);
  const ends=[statements[0],statements.at(-1)];
  assert.deepEqual(ends.map(s=>s.tokens.map(t=>t.value)),[['begin',';'],[rollbackOnly?'rollback':'commit',';']]);
  if(steps&&!rollbackOnly)steps.push(boundary(sql,statements,steps.length+1));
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
export function reviewWeekInputs(names=readdirSync(root),load=read){
 return review(names,load);
}

// Inspect only the exact hash-pinned proposals above. SQL inside a function,
// comment or string is never a top-level command. No SQL leaves this check.
function boundary(sql,statements,step){
 const settings={};
 const body=sql.slice(statements[0].end,statements.at(-1).tokens[0].start);
 const parts=splitSchemaStatements(body);
 assert.equal(parts.psqlGuards,0);
 assert.equal(parts.statements.length,statements.length-2);
 for(const [i,s] of parts.statements.entries()){
  const original=statements[i+1],t=s.tokens,verb=t[0].value;
  assert.ok(body.slice(t[0].start,s.end)===sql.slice(original.tokens[0].start,original.end),'SQL boundary changed');
  assert.ok(['set','create','alter','do','revoke','grant'].includes(verb),'Unexpected top-level command');
  if(verb!=='set')continue;
  const name=t[2].value;
  assert.ok(i===Object.keys(settings).length&&!Object.hasOwn(settings,name),'Unexpected setting order');
  assert.ok(['lock_timeout','statement_timeout','search_path'].includes(name));
  assert.equal(t[1].value,'local');
  assert.equal(t[3].value,'=');
  settings[name]=t.slice(4,-1).map(k=>k.value).join('');
 }
 const expected={lock_timeout:'5s',statement_timeout:step===5?'40s':'30s'};
 if(step===6||step>=8)expected.search_path='pg_catalog,public';
 assert.deepEqual(settings,expected);
 return {step,bodySha256:sha(body),statementCount:parts.statements.length,settings,restore:Object.keys(settings).reverse()};
}

export function reviewWeekBoundaries(){
 assert.equal(arguments.length,0,'This check takes no arguments');
 const steps=[];
 const inventory=review(readdirSync(root),read,steps);
 const {units,...facts}=inventory;
 const included=units.filter(u=>!u.rollbackOnly),excluded=units.filter(u=>u.rollbackOnly);
 assert.equal(steps.length,20);
 assert.equal(included.length,steps.length);
 assert.equal(excluded.length,2);
 const seen=new Set(),prior=new Map(),inheritedIfFlattened=[];
 for(const [i,s] of steps.entries()){
  const u=included[i];
  assert.ok(u.requires.every(f=>seen.has(f))&&!seen.has(u.file),'Missing or excluded prerequisite');
  seen.add(u.file);
  for(const [setting,fromStep] of prior)if(!Object.hasOwn(s.settings,setting)){
   inheritedIfFlattened.push({step:s.step,setting,fromStep});
  }
  for(const name of Object.keys(s.settings))prior.set(name,s.step);
  steps[i]={...u,...s};
 }
 return {...facts,schema:'custodial.regular-week-boundaries.v1',steps,excluded,
  statements:steps.reduce((n,s)=>n+s.statementCount,0),
  restorations:steps.reduce((n,s)=>n+s.restore.length,0),inheritedIfFlattened};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);
 assert.ok(!args.length||(args.length===1&&args[0]==='--boundaries'),'Expected no arguments or --boundaries');
 console.log(JSON.stringify(args.length?reviewWeekBoundaries():reviewWeekInputs(),null,2));
}

import {beforeArchiveMove,packetFiles} from './archived-week-comparisons.mjs';
// Execute the genuine historical304 source, never a normalized comparison of
// different current code. Current-runtime qualification remains a separate lane.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFileSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,symlinkSync,writeFileSync} from 'node:fs';
import {dirname,relative,resolve,sep} from 'node:path';
import {withCurrentMigrationSourceFixture} from './current-migration-source-fixtures.mjs';
import {restoreAcceptedSevenHistoricalSource} from './accepted-seven-source-successor.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const PLAN_SHA='4d0ce42a8777bb6493e14ed43207cacd03a80463204c3f9e98182d487c7c4c2d';
const PREDECESSORS_SHA='fb4ce1a406eb82c7cf619d695847aa42505207ff9f64858e8558efdbb2b933f3';
// Only the historical fixture uses these three pre-repair versions. Keep
// the signed plan and its 66 original vendor entries byte-for-byte intact.
const inverseBytes=readFileSync(new URL('./canonical304-events-coverall-inverse.json',import.meta.url));
assert.equal(sha(inverseBytes),'d212fb435559579cbc3b0f704fd0f53ae18c369c93a35859185e828986110c00','Unexpected canonical304 inverse');
const inverse=JSON.parse(inverseBytes);
// Reconstruct only the known changes since the protected source revisions.
// Live code and the original 304 plan remain independent of this fixture.
const changes=readFileSync(new URL('./canonical304-checkout-inverse.json',import.meta.url));
assert.equal(sha(changes),'0102055cc7dce934c8910f71cab25adae8f7d23ed0c469e5db4ed5732a8d9da5','Unexpected checkout inverse');
const checkout=JSON.parse(changes);
// Audit 2 bound GPS history to the visit. Audit 7 verified weekly intervals.
// Undo those two changes only inside this isolated historical comparison.
const auditBytes=readFileSync(new URL('./canonical304-audit-inverse.json',import.meta.url));
assert.equal(sha(auditBytes),'9f504f28d4e300aa2a7311a0f77230d9a088d4dade7d1617de10c68342721f4f','Unexpected audit inverse');
const audit=JSON.parse(auditBytes);
function undoChange(path,current,row){
 assert.equal(sha(current),row.current,'Unknown current source: '+path);
 const lines=current.match(/[^\n]*\n|[^\n]+$/g);
 for(const [start,count,original] of row.undo)lines.splice(start,count,...original);
 const prior=lines.join('');
 assert.equal(sha(prior),row.original,'Genuine canonical304 source required: '+path);
 return prior;
}
export function selectCanonical304Source(path,current){
 if(Object.hasOwn(audit,path))current=undoChange(path,current,audit[path]);
 if(path==='scripts/approved-manual-activation-database-tests.mjs'){
  const archived=beforeArchiveMove(path,current);
  assert.notEqual(archived,current,'Unknown current source: '+path);
  current=archived;
 }
 if(Object.hasOwn(checkout,path))current=undoChange(path,current,checkout[path]);
 if(Object.hasOwn(inverse,path))return undoChange(path,current,inverse[path]);
 return Object.hasOwn(checkout,path)?current:restoreAcceptedSevenHistoricalSource(path,current);
}
function regular(root,path){
 assert.equal(root,resolve(root));const file=resolve(root,path),rel=relative(root,file);
 assert.ok(rel&&!rel.startsWith('..'+sep)&&!rel.startsWith(sep));
 for(let p=file;p!==root;p=dirname(p))assert.equal(lstatSync(p).isSymbolicLink(),false,'No source symlink: '+path);
 assert.ok(lstatSync(file).isFile());return file;
}
function rows(plan){
 const refs=[plan.freshCapture,plan.atomicBatch,plan.postAtomicCapture,...plan.originals,...plan.proposals,
  ...plan.regressions,...plan.afterSignedSql,...plan.modules,...plan.protectedSources,
  ...(plan.frontendSources||[]).map(r=>({...r,path:'release/sealed-repair-frontend-source/'+r.path}))];
 const unique=new Map();
 for(const r of refs){if(unique.has(r.path))assert.deepEqual([r.bytes,r.sha256],[unique.get(r.path).bytes,unique.get(r.path).sha256]);unique.set(r.path,r);}
 return unique;
}
export function verifyCanonical304Predecessors(root){
 root=resolve(root);assert.equal(realpathSync(root),root);
 const planBytes=readFileSync(regular(root,'scripts/fixtures/sealed-repair/CANONICAL304_PLAN.json'));
 assert.equal(sha(planBytes),PLAN_SHA,'Genuine original canonical304 plan required');
 const plan=JSON.parse(planBytes);assert.equal(plan.constructor_migrations,304);
 const bytes=readFileSync(regular(root,'scripts/fixtures/sealed-repair/CANONICAL304_PREDECESSORS.json'));
 assert.equal(sha(bytes),PREDECESSORS_SHA,'Unknown historical source inventory refused');
 const p=JSON.parse(bytes);assert.equal(p.schema,'custodial.sealed-canonical304-genuine-predecessors.v1');
 assert.equal(p.original_plan_sha256,PLAN_SHA);assert.equal(p.historical_pins_rewritten,false);assert.equal(p.runtime_admission,false);
 assert.equal(p.files.length,66);assert.equal(new Set(p.files.map(r=>r.path)).size,66);
 const refs=rows(plan),base='scripts/fixtures/sealed-repair/canonical304-predecessor',observed=[];
 function walk(dir){for(const name of readdirSync(resolve(root,dir)).sort()){
  const path=dir+'/'+name,st=lstatSync(resolve(root,path));assert.equal(st.isSymbolicLink(),false);
  if(st.isDirectory())walk(path);else{assert.ok(st.isFile());observed.push(path.slice(base.length+1));}
 }}walk(base);
 assert.deepEqual(observed.sort(),p.files.map(r=>r.path).sort(),'Complete predecessor set; no unlisted input');
 for(const r of p.files){
  const ref=refs.get(r.path);assert.ok(ref);assert.deepEqual([r.bytes,r.sha256],[ref.bytes,ref.sha256]);
  assert.match(r.git_commit,/^[a-f0-9]{40}$/);const value=readFileSync(regular(root,base+'/'+r.path));
  assert.equal(value.length,r.bytes);assert.equal(sha(value),r.sha256,'Exact genuine predecessor: '+r.path);
 }
 return {plan,predecessors:p,refs};
}
export async function withSealedCanonical304SourceFixture(root,run){
 root=resolve(root);assert.equal(typeof run,'function');const selected=verifyCanonical304Predecessors(root);
 const tracked=execFileSync('git',['ls-files','-z'],{cwd:root}).toString('utf8').split('\0').filter(Boolean);
 // The existing source selector owns the exact SQL/catalog selection and the
 // fixture dev/inode/uid cleanup. It also rechecks original inputs afterward.
 return withCurrentMigrationSourceFixture(root,304,async fixture=>{
  try{
   for(const path of tracked){
    if(path.startsWith('supabase/migrations/')||path.startsWith('scripts/fixtures/sealed-repair/canonical304-predecessor/'))continue;
    const source=regular(root,path),target=resolve(fixture,path);
    assert.ok(target.startsWith(fixture+'/'));
    if(existsSync(target))continue; // Already-selected genuine304 closure wins.
    mkdirSync(dirname(target),{recursive:true});copyFileSync(source,target);
    if(Object.hasOwn(checkout,path) || (path.startsWith('src/')&&path.endsWith('.js'))){
     const current=readFileSync(source,'utf8'),historical=selectCanonical304Source(path,current);
     if(historical!==current)writeFileSync(target,historical);
    }
   }
   // Recreate the exact retired reader and its inputs only inside the
   // temporary historical tree. Never copy these into application config.
   const archived=readFileSync(regular(root,'scripts/fixtures/retired-schedule-inputs-304.json'));
   assert.equal(sha(archived),'3a72389df21d0fe47189c634b320743075d5e00bc2c62e33758e319b838d03cc');
   const {preview,settings}=JSON.parse(archived);
   const text=readFileSync(regular(root,'scripts/fixtures/historical-recurring-preview.mjs'),'utf8');
   assert.equal(sha(text),preview.current);
   const lines=text.match(/[^\n]*\n|[^\n]+$/g);
   for(const [start,count,original] of preview.undo)lines.splice(start,count,...original);
   const prior=lines.join('');
   assert.equal(sha(prior),preview.original);
   const reader='src/static-weekly-recurring-preview.js';
   assert.equal(preview.original,selected.refs.get(reader).sha256);
   writeFileSync(resolve(fixture,reader),prior,{flag:'wx'});
   for(const [name,expected] of Object.entries(settings)){
    const data=readFileSync(regular(root,'scripts/fixtures/schedule-history/'+name));
    assert.equal(sha(data),expected);
    writeFileSync(resolve(fixture,'config',name),data,{flag:'wx'});
   }
   for(const name of ['morning-solver','repair-basis','week-commitment']){
    const file='static-weekly-recurring-'+name+'.js';
    const contents=readFileSync(regular(root,'scripts/fixtures/schedule-history/'+file),'utf8');
    const original=beforeArchiveMove('src/'+file,contents,true);
    writeFileSync(resolve(fixture,'src',file),original,{flag:'wx'});
   }
   // Only the isolated historical fixture needs the original packet layout.
   for(const [name,hash] of Object.entries(packetFiles)){
    const data=readFileSync(regular(root,'scripts/fixtures/schedule-history/manual-approved-20261030/'+name));
    assert.equal(sha(data),hash);
    const output=resolve(fixture,'config/schedules/manual-approved-20261030',name);
    mkdirSync(dirname(output),{recursive:true});
    writeFileSync(output,data,{flag:'wx'});
   }
   for(const name of ['database','calendar']){
    const path='scripts/manual-period-repair-'+name+'-extension.mjs';
    const checked=beforeArchiveMove(path,readFileSync(regular(root,path),'utf8'),true);
    writeFileSync(regular(fixture,path),checked);
   }
   // These two policy files were renamed without changing their bytes.
   // Supply the original names only to the frozen readers in this private tree.
   for(const [input,output,expected] of [
    ['absence-objective.json','absence-objective-proposal.json','7206ca0624d5052c5e69c0321b4e838f49bf5d033be6e6920bc60dcdfb68f5db'],
    ['area-gps.json','gps-reference-20261030.json','651ee0aeba8266f4f2b591c13ccc0af86b6fd62b815516ad7f5f10a749ac1c42']
   ]){
    const data=readFileSync(regular(root,'config/schedules/accepted-seven-20261115/'+input));
    assert.equal(sha(data),expected,'Historical schedule policy mismatch: '+input);
    const name='config/schedules/manual-approved-20261030/'+output;
    assert.throws(()=>lstatSync(resolve(root,name)),{code:'ENOENT'});
    writeFileSync(resolve(fixture,name),data,{flag:'wx',mode:0o600});
   }
   // Never execute current bytes while merely comparing their historical view.
   for(const r of selected.predecessors.files){
    const source=regular(root,'scripts/fixtures/sealed-repair/canonical304-predecessor/'+r.path),target=resolve(fixture,r.path);
    assert.ok(target.startsWith(fixture+'/'));mkdirSync(dirname(target),{recursive:true});copyFileSync(source,target);
   }
   for(const r of selected.refs.values()){
    const value=readFileSync(regular(fixture,r.path));
    assert.equal(value.length,r.bytes,'Original plan length: '+r.path);assert.equal(sha(value),r.sha256,'Original plan source: '+r.path);
   }
   // The sealed activation test reads only PREPARATION_SQL.interpret. Keep
   // the original import and exclusive source freeze intact without ever
   // restoring the retired launcher's CLI, credentials or write functions.
   const historicalInput='scripts/prepare-approved-manual-release-packet.mjs';
   assert.equal(selected.refs.get('scripts/approved-manual-activation-database-tests.mjs').sha256,
    '4c78622cd0490ec37e55e8b85c3e673c4d5783e0c24258bd9995b39bc31164c2');
   assert.ok(!selected.refs.has(historicalInput));
   assert.throws(()=>lstatSync(resolve(root,historicalInput)),{code:'ENOENT'});
   writeFileSync(resolve(fixture,historicalInput),
    "export const PREPARATION_SQL=Object.freeze({interpret:'set local jit = off'});\n",{flag:'wx',mode:0o600});
   const deps=resolve(root,'node_modules');assert.ok(lstatSync(deps).isDirectory()&&!lstatSync(deps).isSymbolicLink());
   assert.equal(existsSync(resolve(fixture,'node_modules')),false);symlinkSync(deps,resolve(fixture,'node_modules'),'dir');
   return await run(fixture,Object.freeze({historical_migrations:304,original_plan_sha256:PLAN_SHA,
    protected_source_refs:selected.refs.size,genuine_predecessors:66,current319_or_production_admission:false}));
  }finally{verifyCanonical304Predecessors(root);}
 });
}

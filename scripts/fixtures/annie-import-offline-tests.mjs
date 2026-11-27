import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import crypto from 'node:crypto';
import vm from 'node:vm';

const source=readFileSync(new URL('../migrate-annie-log.mjs',import.meta.url),'utf8');
const stored=new Map();
async function attempt(refuse) {
 const writes=[],messages=[];
 const notes={notes:[{content:'first original'},{id:'original-second',content:'second original'}]};
 const context=vm.createContext({URL,console:{log:line=>messages.push(String(line)),error:line=>messages.push(String(line))},
  process:{env:{SUPABASE_URL:'https://invalid.example',SUPABASE_SERVICE_ROLE_KEY:'inert',ANNIE_DATA_DIR:'/fixture'},exit:n=>{context.exitCode=n;}}});
 const modules={
  'dotenv/config':{},'node:crypto':{default:crypto},
  'node:fs':{existsSync:p=>p==='/fixture/annies_log.json',readFileSync:p=>{assert.equal(p,'/fixture/annies_log.json');return JSON.stringify(notes);}},
  '@supabase/supabase-js':{createClient:()=>({from:table=>({upsert:async row=>{
   assert.equal(table,'annie_log_notes');writes.push(row.id);
   if(refuse&&row.id==='original-second')return {error:{message:'fixture refusal'}};
   stored.set(row.id,row);return {error:null};
  }})})}
 };
 const entry=new vm.SourceTextModule(source,{context,initializeImportMeta:m=>m.url='file:///fixture/scripts/migrate-annie-log.mjs'});
 await entry.link(name=>{
  assert.ok(Object.hasOwn(modules,name));
  const exports=modules[name];return new vm.SyntheticModule(Object.keys(exports),function(){for(const [k,v] of Object.entries(exports))this.setExport(k,v);},{context});
 });
 await entry.evaluate();
 await new Promise(resolve=>setImmediate(resolve));
 return {writes,messages,status:context.exitCode??0};
}
const partial=await attempt(true);
assert.equal(partial.status,1);assert.equal(stored.size,1);assert.equal(partial.messages.some(line=>line.includes('Migration complete')),false);
const complete=await attempt(false);
assert.equal(complete.status,0);assert.deepEqual(complete.writes,partial.writes);
assert.equal(complete.writes[1],'original-second');assert.equal(stored.size,2);
console.log('PASS partial import failed, original IDs survived retry, and two original notes were retained. Synthetic data only.');

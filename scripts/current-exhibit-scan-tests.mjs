import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createMemphisResponder} from '../src/memphis-ai.js';
import {getGeminiEnvOrder} from '../src/utils/gemini-config.js';

const base=new URL('../',import.meta.url);
const config=JSON.parse(readFileSync(new URL('config/location-classification.json',base),'utf8'));
const areas=[['CAT_COUNTRY','Cat Country','CATX'],['PRIMATE_CANYON','Primate Canyon','PRCX'],
 ['PRIMATE_PAVILLION','Primate Pavillion',null]];
const groups=areas.map(([group_code,group_name])=>({group_code,group_name,included_locations:[group_name]}));
function audit(data){
 const code='globalThis.fetch=async()=>({ok:true,json:async()=>('+JSON.stringify(data)+')});await import("./scripts/location-group-audit-reminder-aware.mjs");';
 return spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',cwd:base,env:{PATH:process.env.PATH}});
}
const full=audit(groups);
assert.equal(full.status,0,full.stderr);
for(const [i,area] of areas.entries()){
 const [key,label,code]=area;
 if(code){
  for(const v of getGeminiEnvOrder())process.env[v]='';
  const calls=[];let unavailable=false;
  const responder=createMemphisResponder({
    async runReadOnlySql(sql){
      if(sql.includes('sch_service_date')||sql.includes("now() at time zone"))return [{service_date:'2027-01-04'}];
      if(sql.includes('msg_get_memphis_thread_context'))return [{data:{}}];
      if(sql.includes('msg_get_user_by_device'))return [{role:'employee',display_name:'Test'}];
      if(sql.includes('from public.location_groups'))return [{group_name:label,group_code:key,aliases:[code]}];
      return [];
    },
    async runRpc(name,args){
      if(name==='tool_get_location_scan_state'){
        calls.push(args.p_location_code);
        if(unavailable==='mismatch')return {location_code:'OTHER',status:'Unrelated scan'};
        if(unavailable)return null;
        return {location_code:code,location_name:label,status:'Test observation'};
      }
      return name==='tool_list_active_employees'?[]:null;
    }
  });
  const reply=await responder.generateReply({deviceId:'KIOSK_SYNTH',threadId:'test'+i,userMessage:label+' '+code+' scan status'});
  assert.deepEqual(calls,[code],reply.text);
  assert.match(reply.text,/Test observation/);
  const byName=await responder.generateReply({deviceId:'KIOSK_SYNTH',threadId:'label'+i,userMessage:label+' scan status'});
  assert.deepEqual(calls,[code,code],byName.text);
  assert.match(byName.text,/Test observation/);
  unavailable=true;
  const lost=await responder.generateReply({deviceId:'KIOSK_SYNTH',threadId:'missing'+i,userMessage:code+' scan status'});
  assert.deepEqual(calls,[code,code,code]);
  assert.match(lost.text,/cannot verify/i);
  assert.doesNotMatch(lost.text,/available|overdue|reminder.only/i);
  unavailable='mismatch';
  const mixed=await responder.generateReply({deviceId:'KIOSK_SYNTH',threadId:'drift'+i,userMessage:label+' scan status'});
  assert.deepEqual(calls,[code,code,code,code]);
  assert.match(mixed.text,/cannot verify/i);
  assert.doesNotMatch(mixed.text,/Unrelated/);
  const both=await responder.generateReply({deviceId:'KIOSK_SYNTH',threadId:'both'+i,userMessage:'Cat Country and Primate Canyon scan status'});
  assert.match(both.text,/one exhibit/);
  assert.equal(calls.length,4);
  assert.doesNotMatch(reply.text,/reminder.only|response.only/i);
 }
 const rule=config.groups[key];
 assert.equal(rule.nfc_scan_required,true);assert.equal(rule.dashboard_status,true);assert.equal(rule.also_valid_empty,false);
 for(const rows of [groups.filter((_,n)=>n!==i),groups.map((v,n)=>n===i?{...v,included_locations:[]}:v),groups.map((v,n)=>n===i?{...v,included_locations:["  "]}:v)]){
  const r=audit(rows);assert.equal(r.status,1);assert.match(r.stdout,new RegExp('ERROR_SCAN_TRACKED_EMPTY.*'+key));
 }
}
assert.equal((full.stdout.match(/^OK_SCAN_TRACKED\s+/gm)||[]).length,3);
assert.equal(Object.keys(config.groups).some(k=>/GIFT_SHOP|ELEPHANT_TRUNK/.test(k)),false);
console.log('PASS eight simulated scan queries, three tracked groups and nine missing or empty mapping failures');

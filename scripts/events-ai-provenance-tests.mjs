// Parser provenance stays testable after retiring external manual intake.
import assert from 'node:assert/strict';
import {retiredEventIntake} from '../src/shared-events-feed.js';
import {createManualEventsRouter} from '../src/manual-events-router.js';
import express from 'express';
import {parseManualEventTexts} from '../src/manual-events-parser.js';
const nativeFetch=globalThis.fetch;
let providerCalls=0, reads=0, writes=0;
globalThis.fetch=()=>{ providerCalls++; throw Error('external provider forbidden'); };
const payload='Event Name: Synthetic Picnic\nEvent Area: Event Center\nDate: 12/22/2026\nStart Time: 10:00 AM\nEnd Time: 12:00 PM';
const auth=(req,res,next)=>{
  if(req.get('X-Test')!=='manager')return res.status(403).end();
  req.memphisAuth={role:'ops_manager',manager_id:'11111111-1111-4111-8111-111111111111',credential_id:'21111111-1111-4111-8111-111111111111',
    device_id:'test',token:'test',expires_at:'2099-01-01T00:00:00Z',access_level:'full_access'};
  next();
};
const app=express.Router();
app.use('/admin-api/events',retiredEventIntake);
app.use('/admin-api/manual-events',createManualEventsRouter({
  requireOpsManagerAuth:auth,requireOpsManagerWrite:()=>assert.fail(),runReadOnlySql:async sql=>{reads++;return sql.includes('custodial_place_event_venue_overlay')?[{overlay:{venues:[]}}]:[];},
  bridge:()=>{writes++;throw Error('parse attempted a mutation');}
}));
try{
  const post=(body,identity='manager',route='manual-events')=>new Promise((resolve,reject)=>{
    const req={method:'POST',url:'/admin-api/'+route+'/parse',body,headers:{},get:k=>k==='X-Test'?identity:undefined};
    const res={headers:new Map(),setHeader(k,v){this.headers.set(k.toLowerCase(),v);},status(n){this.code=n;return this;},
      end(){resolve({status:this.code,headers:this.headers});},json(data){resolve({status:this.code,headers:this.headers,data});}};
    app.handle(req,res,error=>reject(error||Error('Unexpected event route fallthrough')));
  });
  assert.equal((await post({text:payload},'guest')).status,403);
  assert.equal((await post({text:payload},'manager','events')).status,410);
  for(const extra of [{raw_text:'forged'},{source_text:'forged'},{source_index:2},{texts:[payload]},{created_by:'other'},
      {confidence:'high'},{location_group_id:'invented'},{provider:'external'},{source_receipt:{}},{provider_used:'forged'}]){
    assert.equal((await post({text:payload,...extra})).status,410);
  }
  assert.equal(reads,0);
  const response=await post({texts:[payload,'Event Area: Event Center']});
  assert.equal(response.status,410);assert.equal(response.data.code,'EVENT_INPUT_RETIRED');
  assert.match(response.headers.get('cache-control'),/no-store/);
  const data=parseManualEventTexts({texts:[payload,'Event Area: Event Center'],now:new Date('2026-12-01T18:00Z')});
  assert.equal(data[0].event_name,'Synthetic Picnic');
  assert.equal(data[0].raw_text,payload.replaceAll('\n',' | '));
  assert.equal(data[1].source_index,1);
  assert.equal(data[1].raw_text,'Event Area: Event Center');
  assert.ok(data[1].warnings.length>0);
  assert.notEqual(data[1].confidence,'high');
  for(const row of data){
    assert.equal(row.provider_used,'local-parser');assert.equal(row.provider_fallback,false);
    assert.equal(row.created_by,'Input Console Parse');assert.equal(row.location_group_id,'');
    assert.equal(row.primary_venue_id,'');assert.deepEqual(row.venue_ids,[]);
  }
  assert.equal(reads,0);assert.equal(writes,0);assert.equal(providerCalls,0);
}finally{globalThis.fetch=nativeFetch;}
console.log('PASS local event provenance, protected route, retired intake, no provider or mutation');

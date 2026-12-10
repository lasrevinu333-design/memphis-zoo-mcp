import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createGeneralJsonMiddleware} from '../src/request-json-parser.js';
import {positionArguments,phoneLocations,installAssignedPhoneLocationRoutes,PHONE_LOCATION_CONTRACT as schema} from '../src/assigned-phone-location.js';
const id=n=>`11000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const now=Date.parse('2026-11-11T17:00:00.000Z');
const body={schema,employee_id:id(1),assignment_epoch:4,sample_id:id(2),observed_at:new Date(now-1000).toISOString(),latitude:35.15,longitude:-89.99,accuracy_m:8};
const request=()=>({body:structuredClone(body),memphisDeviceAuth:{credentialed:true},memphisDevice:{canonical_device_pk:id(3),assigned_employee_id:id(1),assignment_epoch:4},memphisDeviceCredential:{credential_id:id(4)}});
const row={device_id:'SYNTHETIC_PHONE',employee_id:id(1),employee_name:'Synthetic employee',assignment_epoch:4,sample_id:id(2),observed_at:body.observed_at,received_at:new Date(now).toISOString(),latitude:35.15,longitude:-89.99,accuracy_m:8};
test('no cleaning session is needed; authenticated device controls write identity',()=>{
 const args=positionArguments(request(),now);assert.equal(args.p_device_id,id(3));assert.equal(args.p_credential_id,id(4));assert.ok(!Object.keys(args).some(k=>/session|location_code/.test(k)));
 for(const patch of [{employee_id:id(9)},{assignment_epoch:3},{device_id:id(9)},{sample_id:'fake'},{observed_at:'now'},{observed_at:'2026-02-30T17:00:00.000Z'},{observed_at:new Date(now+1).toISOString()},{latitude:NaN},{latitude:91},{accuracy_m:0},{longitude:'-89'}]){const req=request();Object.assign(req.body,patch);assert.throws(()=>positionArguments(req,now));}
 for(const auth of [{credentialed:false},{credentialed:true,offline_recovery_only:true}]){const req=request();req.memphisDeviceAuth=auth;assert.throws(()=>positionArguments(req,now));}
});
test('capture age, not receipt time or session, decides live versus stale',()=>{
 assert.equal(phoneLocations([row],now)[0].state,'live');
 const stale=phoneLocations([{...row,observed_at:new Date(now-120001).toISOString()}],now)[0];assert.equal(stale.state,'stale');assert.equal(stale.position.latitude,35.15);
 assert.equal(phoneLocations([{...row,sample_id:null,latitude:null}],now)[0].state,'unavailable');
 for(const patch of [{observed_at:new Date(now+1).toISOString()},{latitude:Infinity},{accuracy_m:0},{received_at:null}]){assert.equal(phoneLocations([{...row,...patch}],now)[0].position,null);}
 assert.throws(()=>phoneLocations([row,row],now));
});
test('every assigned phone inside the actual zoo perimeter is visible; outside coordinates are withheld',()=>{
 const rows=Array.from({length:9},(_,i)=>({...row,device_id:`KIOSK_${String(i+2).padStart(2,'0')}`,sample_id:id(i+20)}));
 const phones=phoneLocations(rows,now);assert.equal(phones.length,9);assert.ok(phones.every(x=>x.state==='live'&&x.position));
 for(const point of [[35.145,-89.99],[35.15,-90],[35.1483611,-89.9874406]]){
  const outside=phoneLocations([{...row,latitude:point[0],longitude:point[1]}],now)[0];
  assert.equal(outside.state,'unavailable');assert.equal(outside.position,null);assert.equal(outside.reason,'outside_zoo_perimeter');
  assert.equal(outside.lastObservedAt,row.observed_at);assert.ok(!('latitude' in outside)&&!('longitude' in outside));
 }
});
test('actual HTTP parser preserves signed bytes; anonymous/public cannot read; authority changes withhold response',async()=>{
 const app=express();app.use(createGeneralJsonMiddleware());let writes=0,verifyBytes=null,change=null,allowed=true;
 const manager={role:'ops_manager',manager_id:id(5),credential_id:id(6),device_id:'manager',
  expires_at:new Date(Date.now()+60000).toISOString(),permissions:{schema:'custodial.manager-permissions.v1',read:true}};
 let currentManager=manager;
 installAssignedPhoneLocationRoutes(app,{now:()=>now,
  parseJson:express.json({verify(req,res,bytes){req.scanAuthorityRawBody=Buffer.from(bytes);}}),
  requireDevice(req,res,next){Object.assign(req,{...request(),body:req.body});next();},
  requireManager(req,res,next){
   if(req.headers['x-synthetic-manager']!=='yes')return res.status(403).json({ok:false});
   if(!allowed)return res.status(401).json({ok:false});
   req.memphisAuth={...currentManager};next();
  },
  rateLimit(req,res,next){next();},verifyNative(req){verifyBytes=req.scanAuthorityRawBody;assert.ok(Buffer.isBuffer(verifyBytes));},
  async runRpc(fn,args){if(fn==='custodial_record_phone_position'){writes++;return {ok:true,sample_id:args.p_sample_id};}change?.();return [row];}
 });
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 try{
  const raw=JSON.stringify(body,null,2),post=await fetch(base+'/scan-api/phone-position',{method:'POST',headers:{'content-type':'application/json'},body:raw});assert.equal(post.status,200);assert.equal(verifyBytes.toString(),raw);assert.equal(writes,1);
  assert.equal((await fetch(base+'/dashboard-api/phone-locations')).status,403);
  assert.equal((await fetch(base+'/viewer-api/phone-locations')).status,404);
  const result=await fetch(base+'/dashboard-api/phone-locations',{headers:{'x-synthetic-manager':'yes'}});assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'private, no-store');assert.equal((await result.json()).data.phones[0].state,'live');
  assert.equal((await fetch(base+'/dashboard-api/phone-locations?employee_id='+id(9),{headers:{'x-synthetic-manager':'yes'}})).status,422);
  const get=()=>fetch(base+'/dashboard-api/phone-locations',{headers:{'x-synthetic-manager':'yes'}});
  for(const [status,transition] of [
   [401,()=>{allowed=false;}],
   [403,()=>{currentManager={...manager,manager_id:id(7)};}],
   [403,()=>{currentManager={...manager,expires_at:'2000-01-01T00:00:00.000Z'};}],
   [403,()=>{currentManager={...manager,permissions:{...manager.permissions,read:false}};}],
  ]){
   allowed=true;currentManager=manager;change=transition;
   const denied=await get();assert.equal(denied.status,status);assert.equal((await denied.json()).data,undefined);
  }
 }finally{await new Promise(r=>server.close(r));}
});

test('private HTTP projection applies the frozen perimeter before returning positions', async () => {
  const { default: perimeter } = await import('../src/memphis-zoo-perimeter.cjs');
  const { readFile } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  const geometry = await readFile(new URL('../src/memphis-zoo-perimeter.cjs', import.meta.url));
  assert.equal(createHash('sha256').update(geometry).digest('hex'),
    '098c154525772f66568c7acaecfaaaefb82251541cc58513fef6332d7796cc72');

  const app = express();
  const manager = {
    role: 'ops_manager', manager_id: id(5), credential_id: id(6), device_id: 'test_manager',
    expires_at: new Date(Date.now() + 60000).toISOString(),
    permissions: { schema: 'custodial.manager-permissions.v1', read: true }
  };
  let current = row;
  let reads = 0;
  installAssignedPhoneLocationRoutes(app, {
    now: () => now, parseJson: express.json(),
    requireDevice: (_req, res) => res.sendStatus(405),
    rateLimit: (_req, _res, next) => next(),
    requireManager(req, res, next) {
      const audience = req.get('x-fixture-audience');
      if (!audience) return res.sendStatus(401);
      req.memphisAuth = audience === 'manager' ? manager : { ...manager, role: 'read_only' };
      next();
    },
    verifyNative() { assert.fail('Fixture permits reads only'); },
    async runRpc(fn) {
      assert.equal(fn, 'custodial_read_phone_positions');
      reads++;
      return [current];
    }
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const endpoint = origin + '/dashboard-api/phone-locations';
  async function managerRow() {
    const response = await fetch(endpoint, {headers: {'x-fixture-audience': 'manager'}});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const data = await response.json();
    assert.equal(data.meta.contract, schema);
    assert.equal(data.data.phones.length, 1);
    return data.data.phones[0];
  }
  try {
    const [edgeLon, edgeLat] = perimeter.record.geometry.coordinates[0][0];
    const outside = {latitude: edgeLat + 1, longitude: edgeLon};
    assert.equal(perimeter.contains(row.latitude, row.longitude), true);
    assert.equal(perimeter.contains(edgeLat, edgeLon), true);
    assert.equal(perimeter.contains(outside.latitude, outside.longitude), false);
    for (const [latitude, longitude] of [[row.latitude, row.longitude], [edgeLat, edgeLon]]) {
      for (const [age, state] of [[120000, 'live'], [120001, 'stale']]) {
        current = {...row, latitude, longitude, observed_at: new Date(now - age).toISOString()};
        const phone = await managerRow();
        assert.equal(phone.state, state);
        assert.equal(phone.position.latitude, latitude);
        assert.equal(phone.position.longitude, longitude);
        assert.equal(phone.position.accuracyM, current.accuracy_m);
        assert.equal(phone.position.observedAt, current.observed_at);
      }
    }
    current = {...row, ...outside};
    assert.deepEqual(await managerRow(), {
      deviceIdentifier: row.device_id, employeeId: row.employee_id, employeeName: row.employee_name,
      assignmentEpoch: row.assignment_epoch, state: 'unavailable',
      reason: 'outside_zoo_perimeter', lastObservedAt: row.observed_at, position: null
    });
    const previous = reads;
    assert.equal((await fetch(endpoint)).status, 401);
    const guest = await fetch(endpoint, {headers:{'x-fixture-audience':'guest'}});
    assert.equal(guest.status, 403);
    assert.equal((await guest.json()).data, undefined);
    assert.equal((await fetch(origin+'/viewer-api/phone-locations')).status, 404);
    assert.equal(reads, previous);
  } finally {
    await new Promise(done => server.close(done));
  }
});

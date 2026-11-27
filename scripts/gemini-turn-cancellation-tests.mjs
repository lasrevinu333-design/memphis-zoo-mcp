import assert from 'node:assert/strict';
import {test} from 'node:test';
import express from 'express';
import {createGeminiConsoleRouter} from '../src/gemini-console-api.js';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const original=id(1),owner=id(2),credential=id(3);
const cases=[
  ['confirmed conditional write','generating','cancelled',200,'cancelled',1],
  ['already cancelled','cancelled',null,200,'cancelled',0],
  ['already complete','completed',null,409,'completed',0],
  ['concurrent completion','generating','completed',409,'completed',1],
  ['failed original','failed',null,409,'failed',0],
  ['queued original','queued',null,409,'queued',0],
  ['acknowledgement lost after commit','generating','commit then throw',200,'cancelled',1],
  ['write unavailable','generating','error',503,'generating',1],
  ['conditional write silently ignored','generating','ignored',503,'generating',1],
  ['readback unavailable','generating','readback unavailable',503,null,1],
  ['unavailable initial read','read unavailable',null,503,null,0],
  ['no visible original','missing',null,404,undefined,0],
];
for(const [label,initial,transition,http,outcome,writes] of cases) {
  test(label,async()=>{
    let state=initial, writeCount=0;
    const db={from(table){
      assert.equal(table,'gemini_console_messages');
      const filters={};
      return {select(){return this;},eq(k,v){filters[k]=v;return this;},
        async maybeSingle(){
          assert.deepEqual(filters,{message_id:original,manager_id:owner,role:'user'});
          if(state==='read unavailable')return {error:new Error('fixture read unavailable')};
          return {data:state==='missing'?null:{message_id:original,manager_id:owner,state}};
        }};
    },async rpc(fn,args){
      assert.equal(fn,'gemini_console_fail_turn');assert.equal(args.p_user_message_id,original);assert.equal(args.p_state,'cancelled');
      writeCount++;
      if(transition==='error')return {error:new Error('fixture store unavailable')};
      if(transition==='commit then throw'){state='cancelled';throw Error('fixture write receipt lost');}
      if(transition==='readback unavailable')state='read unavailable';
      else if(transition!=='ignored')state=transition;
      return {data:state==='cancelled'?{message_id:original,state}:null};
    }};
    const app=express();
    app.use(createGeminiConsoleRouter({supabase:db,requireOpsManagerAuth(req,res,next){
      req.memphisAuth={manager_id:owner,credential_id:credential,read_only:false};next();
    }}));
    const server=app.listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    try {
      const response=await fetch('http://127.0.0.1:'+server.address().port+'/messages/'+original+'/cancel',{method:'POST'});
      const receipt=await response.json();
      assert.equal(response.status,http);assert.equal(receipt.ok,http===200);
      assert.equal(receipt.data?.state,outcome);assert.equal(writeCount,writes);
      if(http!==404)assert.equal(receipt.data.message_id,original);
      if(http===503)assert.equal(receipt.code,'turn_cancellation_unconfirmed');
    }finally{await new Promise(resolve=>server.close(resolve));}
  });
}

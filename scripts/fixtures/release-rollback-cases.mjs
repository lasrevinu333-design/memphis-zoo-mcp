import assert from 'node:assert/strict';
import {test} from 'node:test';

export function checkRollbackCases(label,bound,fixture){
  function probe(fault){
    const {owner}=fixture();
    let rolled=false;
    const trace=[];
    const intercept=(name,action)=>{
      const original=owner[name].bind(owner);
      owner[name]=(...args)=>action(original,...args);
    };
    intercept('rollback',async fn=>{
      await fn();rolled=true;trace.push('rollback');
    });
    intercept('rollbackSession',async(fn,id)=>{
      assert.equal(rolled,true);trace.push('outcome');
      const result=await fn(id);
      if(fault==='loss')throw Error('connection lost during readback');
      if(fault==='backend')result.backend++;
      if(fault==='role')result.currentRole='other';
      if(['COMMITTED','UNRESOLVED'].includes(fault))result.outcome=fault;
      return result;
    });
    intercept('ledger',async fn=>{
      const rows=await fn();
      if(!rolled)return rows;
      trace.push('history');
      if(fault==='extra'||fault==='interrupted')return [...rows,rows.at(-1)];
      if(fault==='changed')return rows.with(-1,{...rows.at(-1),name:'changed'});
      return rows;
    });
    intercept('settings',async(fn,sql)=>{
      const entry=await fn(sql);
      if(rolled){
        trace.push('settings');
        if(fault==='settings')entry.search_path+=' , other';
      }
      return entry;
    });
    intercept('releaseSessionLock',async(fn,name)=>{trace.push('unlock');return fn(name);});
    intercept('discard',async fn=>{trace.push('discard');return fn();});
    if(fault==='interrupted')owner.append=async()=>{throw Error('interrupted after body');};
    return {owner,trace};
  }
  test(label+' rollback proof verifies the original transaction and history before unlocking',async()=>{
    const {owner,trace}=probe();
    const answer=await bound.checkIsolated(owner);
    assert.equal(answer.result,'ROLLED_BACK');assert.equal(answer.executionAuthorized,false);
    assert.equal(answer.rollbackVerified,true);
    assert.deepEqual(trace,['rollback','outcome','history','settings',...Array(4).fill('unlock')]);
  });
  for(const [fault,reason] of [['COMMITTED',/rollback outcome/i],['UNRESOLVED',/rollback outcome/i],
    ['role',/rollback session/i],['backend',/rollback session/i],['loss',/connection lost during readback/],
    ['extra',/migration count/],['changed',/migration metadata/],['settings',/rollback settings/i],
    ['interrupted',/migration count/]]){
    test(label+' rollback proof discards without an unlock on '+fault,async()=>{
      const {owner,trace}=probe(fault);
      await assert.rejects(bound.checkIsolated(owner),reason);
      assert.equal(trace.at(-1),'discard');
      assert.equal(trace.includes('unlock'),false);
      assert.equal(trace.filter(e=>e==='rollback').length,1);
    });
  }
}

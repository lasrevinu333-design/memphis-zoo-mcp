// Historical publication tests exercise the shared transaction adapter.
// Publication and staging of this retired plan exist only in tests.
import {createDatedTransaction} from '../../src/static-weekly-dated-transition-postgres.js';
import {DATED_TRANSITION_STORE_CONTRACT} from '../../src/static-weekly-dated-transition-materialization.js';

export function createOctoberDatedPostgresStore({plan,...options}){
 const run=createDatedTransaction(options);
 return {contract:DATED_TRANSITION_STORE_CONTRACT,transaction(work){
  return run(invoke=>{
   let managerId=null;
   const call=(operation,args={})=>invoke(operation,{managerId,...args});
   const tx={
    async snapshot(id,start,end,authorityOnly=false){managerId=id;return call('snapshot',{plan,start,end,authorityOnly});},
    receipt:(id,key)=>call('receipt',{managerId:id,key}),
    stage:value=>call('stage',{plan:value}),readStaged:()=>call('staged'),
    finalize:(request,record)=>call('finalize',{request,record}),
    current:planDigest=>call('current',{planDigest}),
    appendRollback:(request,record)=>call('rollback',{request,record}),
    readCurrentDay:date=>call('day',{date}),
   };
   return work(tx);
  });
 }};
}

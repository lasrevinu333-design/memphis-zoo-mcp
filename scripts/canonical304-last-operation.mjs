// Failure diagnostics only. The fixture may catch an expected error and
// continue. The greatest numbered marker describes the last observed call,
// and does not establish the cause of a failure or its acceptance.
import {lstatSync,readdirSync} from 'node:fs';

export function lastSchedulingMarker(out){
 try{
  if(!lstatSync(out).isDirectory())return null;
  let operation=0;
  const markers=new Set();
  for(const entry of readdirSync(out,{withFileTypes:true})){
   if(!entry.isFile())continue;
   const match=/^SCHEDULING_OPERATION_([1-9][0-9]{0,2})_(BEFORE|RETURNED|ERROR)\.json$/.exec(entry.name);
   if(!match)continue;
   const n=Number(match[1]);
   if(n<operation)continue;
   if(n>operation){operation=n;markers.clear();}
   markers.add(match[2]);
  }
  if(!markers.has('BEFORE')||markers.size>2)return null;
  const marker=markers.has('ERROR')?'ERROR':markers.has('RETURNED')?'RETURNED':'BEFORE';
  return {operation,marker};
 }catch{
  // Missing or unreadable evidence must never mask the original test error.
  return null;
 }
}

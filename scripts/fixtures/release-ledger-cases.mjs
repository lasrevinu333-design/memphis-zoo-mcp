import {test} from 'node:test';
import assert from 'node:assert/strict';

// The same mix-ups must fail independently at each release boundary.
export function checkLedgerCases(label,compare,{bytes,before,after,earlier,later}){
  test(label+' recovery refuses ledger rows without a complete source list',()=>{
    assert.throws(()=>compare(bytes,before),/source|ledger/i);
    assert.throws(()=>compare(bytes,after,later.slice(0,-1)),/source/i);
  });
  test(label+' recovery refuses sources from the other boundary in both directions',()=>{
    assert.throws(()=>compare(bytes,before,later),/source/i);
    assert.throws(()=>compare(bytes,after,earlier),/source/i);
  });
  test(label+' recovery checks order and original SQL even when ledger rows match',()=>{
    assert.throws(()=>compare(bytes,after,later.toReversed()),/source/i);
    assert.throws(()=>compare(bytes,before,earlier.with(-1,{...earlier.at(-1),sql_sha256:'0'.repeat(64)})),/source/i);
  });
  test(label+' recovery refuses contradictory extra evidence instead of silently dropping it',()=>{
    const rows=before.with(-1,{...before.at(-1),statements:['unreviewed']});
    const sources=later.with(-1,{...later.at(-1),selected:false});
    assert.throws(()=>compare(bytes,rows,earlier),/ledger/i);
    assert.throws(()=>compare(bytes,after,sources),/source/i);
  });
  test(label+' recovery also requires the reviewed plan and the original file name',()=>{
    assert.throws(()=>compare(bytes.subarray(0,-1),after,later),/plan mismatch/);
    const stale=later.with(-1,{...later.at(-1),source_file:earlier.at(-1).source_file});
    assert.throws(()=>compare(bytes,after,stale),/source mismatch/);
  });
}

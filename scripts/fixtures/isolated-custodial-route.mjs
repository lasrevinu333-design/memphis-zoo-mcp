// Exact offline comparison only. Never execute these historical views.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha=source=>createHash('sha256').update(source).digest('hex');
const bytes=readFileSync(new URL('./isolated-custodial-route.json',import.meta.url));
assert.equal(sha(bytes),'9d8294c0d39c73b725a51eca46e168a66f0387de65e1043b0111e1a79137f8e7');
const revisions=JSON.parse(bytes);
export function beforeDedicatedRoute(path,source){
  const row=revisions[path];
  if(!row || row.current!==sha(source))return source;
  let restored=source.toString();
  for(const [after,before] of row.edits){
    assert.equal(restored.split(after).length,2);
    restored=restored.replace(after,()=>before);
  }
  assert.equal(sha(restored),row.original);
  return restored;
}

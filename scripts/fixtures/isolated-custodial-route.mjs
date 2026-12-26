// Exact offline comparison only. Never execute these historical views.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha=source=>createHash('sha256').update(source).digest('hex');
const bytes=readFileSync(new URL('./isolated-custodial-route.json',import.meta.url));
assert.equal(sha(bytes),'d310970c377ee36f8834933f74511a94a4454b2111c0c02f5f771eb146df362b');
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

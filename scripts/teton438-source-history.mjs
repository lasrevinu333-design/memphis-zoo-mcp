import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
const sha=value=>createHash('sha256').update(value).digest('hex');
const bytes=readFileSync(new URL('./fixtures/teton438-source-inverse.json',import.meta.url));
assert.equal(sha(bytes),'41f4b57a4e60886d9b88270323032ed58d0d3b7dbc8462c3c00bc348ff19d61c');
const profiles=JSON.parse(bytes);
export function beforeTeton438(name,source){
  const match=profiles[name.replace(/^scripts\//,'')];
  if(!match||sha(source)!==match[0])return source;
  for(const [start,end,after,before] of match[2]){
    assert.equal(source.slice(start,end),after);
    source=source.slice(0,start)+before+source.slice(end);
  }
  assert.equal(sha(source),match[1]);
  return source;
}

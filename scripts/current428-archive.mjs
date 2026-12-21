// Only the historical 428 checks may consume these three superseded drafts.
// Never search the live migration directory for a missing archive member.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';

export const refs=Object.freeze([
 Object.freeze({file:'20261115205201_accepted_seven_pattern_update_reuse_existing_capacity.sql',version:'20261115205201',bytes:1326046,sha256:'ebbf6b7ff9c2c11d711be7e222c3b27c176cd22993de2ae1cd295cd3991f35bd'}),
 Object.freeze({file:'20261120002521_messenger_direct_reopen_intents_v2.sql',version:'20261120002521',bytes:19878,sha256:'61789ecdf60c55f953ab234dc6a61f42e83dc86e414e7373f2d8af9f8b3d0848'}),
 Object.freeze({file:'20261120010931_messenger_direct_intent_cleanup.sql',version:'20261120010931',bytes:2836,sha256:'1aed43cb28f280d7a42ac2764795c94b6cf8643954b9dfc2076f85b23283bee4'}),
]);

const directory='scripts/fixtures/current428-archive';
const names=refs.map(ref=>ref.file);
export function archivePath428(file){
  assert.ok(names.includes(file),'Unknown historical 428 file');
  return directory+'/'+file+'.fixture';
}

export function archiveRows428(root,active){
  const dir=resolve(root,directory);
  assert.equal(realpathSync(dir),dir,'Historical fixtures must not be linked');
  assert.deepEqual(readdirSync(dir).sort(),names.map(n=>n+'.fixture'),'Unexpected historical 428 inventory');
  const versions=new Set(active.map(name=>name.slice(0,14)));
  return refs.map(({file,version,bytes,sha256})=>{
    assert.ok(!versions.has(version),'Superseded migration version in active sources: '+version);
    const path=resolve(root,archivePath428(file));
    const st=lstatSync(path);
    assert.ok(st.isFile()&&st.nlink===1&&st.size===bytes,'Invalid historical fixture: '+file);
    assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),sha256,'Changed historical fixture: '+file);
    return [file,sha256];
  });
}

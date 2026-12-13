import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,existsSync,realpathSync,lstatSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {withCurrentMigrationSourceFixture} from './current-migration-source-fixtures.mjs';
import {OBSERVED_OPERATIONAL_DAY_SOURCE} from '../release-migration-observed-prefix.mjs';

// Stages only the immutable inputs accepted by the earlier release preflight.
export function withCaptured311ReleaseFixture(checkout,run){
 return withCurrentMigrationSourceFixture(checkout,311,async root=>{
  const retain=(file,sha256,original=file)=>{
   assert.match(file,/^release\/(?:[A-Za-z0-9_-]+\/)?[A-Za-z0-9_.-]+$/);
   const source=resolve(checkout,original);
   assert.equal(realpathSync(source),source);
   assert.ok(lstatSync(source).isFile());
   const bytes=readFileSync(source);
   assert.equal(createHash('sha256').update(bytes).digest('hex'),sha256);
   const target=resolve(root,file);
   if(existsSync(target))assert.deepEqual(readFileSync(target),bytes);
   else {mkdirSync(dirname(target),{recursive:true,mode:0o700});writeFileSync(target,bytes,{flag:'wx',mode:0o600});}
   return bytes;
  };
  retain('release/current291-staged-source-binding.json','41cc607f076e6faaa1ef21331f9d7ff88bf2e0eeb772eccfec21e92bd17bcb23');
  retain('release/frontend-release-manifest.json','6ed1487785a6a2f262fdb49f8bc48c62ece6cc80b7b8278c2bcd697935d657d4',
   'scripts/fixtures/build52-source311-frontend-release-manifest.json');
  retain('release/schema-alignment-input.json','c34cc6fd091289052740575af2c85b5349ea57f5d145ac4425da0c434eefa156',
   'scripts/fixtures/build52-source311-schema-alignment-input.json');
  const profile=JSON.parse(retain('release/production-target-schema-profile.json',
   '2bc17896019d8ff1880f646de1370d529ef12b07e317cdecee115d719bb3f9bd'));
  for(const evidence of profile.evidence)retain(evidence.path,evidence.sha256);
  retain(OBSERVED_OPERATIONAL_DAY_SOURCE.source_file,OBSERVED_OPERATIONAL_DAY_SOURCE.sha256);
  return run(root);
 });
}

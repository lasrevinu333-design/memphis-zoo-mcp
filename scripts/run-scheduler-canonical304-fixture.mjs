// Run the original sealed SQL checks with their pinned source files.
// This only selects the historical constructor. It cannot qualify current SQL.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {lstatSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withSealedCanonical304SourceFixture} from './fixtures/sealed-canonical304-source-fixture.mjs';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const args=process.argv.slice(2);
assert.equal(args.length,2);
assert.equal(args[0],'--out');
assert.equal(resolve(args[1]),args[1],'Exact absolute evidence path required');
assert.equal(lstatSync(args[1],{throwIfNoEntry:false}),undefined,'Never reuse an evidence directory');
await withSealedCanonical304SourceFixture(root,async(fixture,proof)=>{
  console.log(JSON.stringify({status:'SELECTED_ORIGINAL_304_INPUTS',...proof,SQL_executed:false}));
  const run=spawnSync(process.execPath,[
    '--max-old-space-size=384','scripts/sealed-repair-canonical-database-tests.mjs',...args
  ],{cwd:fixture,env:process.env,stdio:'inherit'});
  assert.equal(run.error,undefined);
  assert.equal(run.signal,null,'Interrupted historical SQL test');
  assert.equal(run.status,0,'Original sealed database checks failed');
});

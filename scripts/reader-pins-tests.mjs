import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const read = path => readFileSync(new URL('../'+path, import.meta.url), 'utf8');
const sha = value => createHash('sha256').update(value).digest('hex');
const packages = ['package.json', 'package-lock.json'];
const workflows = ['foundation-security-gate', 'custodial-production-repair'].map(name => '.github/workflows/'+name+'.yml');

test('document, attendance and HTTP packages are pinned in both release jobs', () => {
  const manifest = JSON.parse(read(packages[0])), lock = JSON.parse(read(packages[1]));
  for (const [name,version] of Object.entries({mammoth:'1.12.3',parse5:'8.1.1',hono:'4.13.26','@hono/node-server':'2.1.6','fast-uri':'3.1.9','ip-address':'10.7.4'})) {
    assert.equal(manifest.dependencies[name] ?? manifest.overrides[name],version);
    assert.equal(lock.packages['node_modules/'+name].version,version);
  }
  for (const path of workflows) for (const file of packages) {
    assert.equal(read(path).split(sha(read(file))+'  '+file+'\n').length,2);
  }
});

test('historical comparisons never admit earlier or tampered inputs as current', async () => {
  const {beforeReaderUpdate,requireReaderInput} = await import('./fixtures/reader-inputs.mjs');
  for (const path of [...packages,...workflows]) {
    const source = read(path);
    const prior = requireReaderInput(path,source);
    assert.ok(sha(prior)!==sha(source));
    assert.equal(sha(beforeReaderUpdate(path,Buffer.from(source))),sha(prior));
    for (const changed of [prior,source+'\n',source.replace(/\w/,'_')]) {
      assert.throws(() => requireReaderInput(path,changed));
      assert.ok(beforeReaderUpdate(path,changed)===changed);
    }
    assert.throws(() => requireReaderInput(path+'.other',source));
  }
});

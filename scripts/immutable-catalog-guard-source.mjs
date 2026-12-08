// Offline reconstruction only. No archive capability, runtime selector or client.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const sha = value => createHash('sha256').update(value).digest('hex');
const programHash = value => sha(JSON.stringify(value, null, 2) + '\n');
const prior = 'b67ff14edf3bd7f132384a4dfc6428a4f8b87b9ef61c3d38047a4943033e18b8';
const current = '827f5d5b83bec950a7a65fedb05cb5a3746491fa3c7a40c20ffc97b93045890c';

function inverse(file, expected) {
  const bytes = readFileSync(file);
  assert.equal(sha(bytes), expected);
  return JSON.parse(bytes);
}

function rewrite(source, proof, reverse) {
  assert.equal(typeof source, 'string');
  assert.equal(sha(source), reverse ? proof.currentSha256 : proof.previousSha256);
  for (const {before, after} of reverse ? proof.hunks.toReversed() : proof.hunks) {
    const [from, to] = reverse ? [after, before] : [before, after];
    assert.equal(source.split(from).length, 2);
    source = source.replace(from, () => to);
  }
  assert.equal(sha(source), reverse ? proof.previousSha256 : proof.currentSha256);
  return source;
}

function reviseProgram(original, reverse) {
  assert.equal(programHash(original), reverse ? current : prior);
  const proof = inverse(new URL('../release/installed-source/20261207_direct_catalog_guard_inverse.json', import.meta.url),
    '63133f5d94faab43a0333baeeb444ab17a4c36513fc7f7afe8756d433781f016');
  const program = structuredClone(original);
  const first = program.statements[0];
  assert.equal(first.sourceSha256, sha(first.sql));
  first.sql = rewrite(first.sql, proof, reverse);
  first.sourceSha256 = sha(first.sql);
  assert.equal(programHash(program), reverse ? prior : current);
  return program;
}

export function extendCatalogGuard(program) {
  assert.equal(arguments.length, 1);
  return reviseProgram(program, false);
}

export function removeCatalogGuard(program) {
  assert.equal(arguments.length, 1);
  return reviseProgram(program, true);
}

// Every probe still reads this backend's current transaction row under MVCC.
// A primary-key range with identical endpoints lets PostgreSQL walk backwards
// past obsolete versions. LIMIT is unbounded without the exact unique key.
const lookup = '182e83ddb0565c4637dc039cae1ae64187b189cf2962c6e5afffff0d1d16476b';
function reviseContextLookup(original, reverse) {
  assert.equal(programHash(original), reverse ? lookup : current);
  const proof = inverse(new URL('../release/installed-source/20261208_context_lookup_inverse.json', import.meta.url),
    '3d9d438f3077f2889b7cb20aa14f8c9f20105c4f55525e8fc1094e533cc9541a');
  const program = structuredClone(original);
  const first = program.statements[0];
  assert.equal(first.sourceSha256, sha(first.sql));
  first.sql = rewrite(first.sql, proof, reverse);
  first.sourceSha256 = sha(first.sql);
  assert.equal(programHash(program), reverse ? current : lookup);
  return program;
}

export function extendContextLookup(program) {
  assert.equal(arguments.length, 1);
  return reviseContextLookup(program, false);
}

export function removeContextLookup(program) {
  assert.equal(arguments.length, 1);
  return reviseContextLookup(program, true);
}

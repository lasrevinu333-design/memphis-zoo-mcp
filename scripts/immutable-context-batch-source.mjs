import {beforeTeton438} from './teton438-source-history.mjs';
// Offline reconstruction only. No archive capability, runtime selector or client.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const sha = value => createHash('sha256').update(value).digest('hex');
const programHash = value => sha(JSON.stringify(value, null, 2) + '\n');
const prior = '293066fa5a723776f34d2e89466f4207e3e7ebe36f8e3b7bf1f6677c52f944af';
const current = 'b67ff14edf3bd7f132384a4dfc6428a4f8b87b9ef61c3d38047a4943033e18b8';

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
  const proof = inverse(new URL('../release/installed-source/20261207_context_batch_statement_inverse.json', import.meta.url),
    'abe99f5134a7ce8345f8d46e910808f6a4054af4bac6d87f21f19a511bdb689d');
  const program = structuredClone(original);
  const first = program.statements[0];
  assert.equal(first.sourceSha256, sha(first.sql));
  first.sql = rewrite(first.sql, proof, reverse);
  first.sourceSha256 = sha(first.sql);
  assert.equal(programHash(program), reverse ? prior : current);
  return program;
}

export function extendContextBatch(program) {
  assert.equal(arguments.length, 1);
  return reviseProgram(program, false);
}

export function removeContextBatch(program) {
  assert.equal(arguments.length, 1);
  return reviseProgram(program, true);
}

export function removeContextBatchConsumer(source) {
  source=beforeTeton438('immutable-private-data-import.mjs',source);
  assert.equal(arguments.length, 1);
  const proof = inverse(new URL('../release/installed-source/20261207_context_batch_consumer_inverse.json', import.meta.url),
    '4ec9a40f192db964f214b25315d768af8068feeb00fb8d94c5cbdb2ad5a7dea4');
  return rewrite(source, proof, true);
}

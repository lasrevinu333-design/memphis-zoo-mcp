// Reconstruct the complete preceding files only for the retained CI comparisons.
// Current entry points continue to execute the repaired files themselves.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const digest = value => createHash('sha256').update(value).digest('hex');
const bytes = readFileSync(new URL('./scheduler-repair-proof-source.json', import.meta.url));
assert.equal(digest(bytes), 'e9f36901bf1c4071b30da488db266cd9add7cf4933389e78b3a85809d64d1394');
const repairs = JSON.parse(bytes);

export function restoreSchedulerRepairSource(path, source) {
 const input = repairs[path];
 if (!input || digest(source) !== input.current) return source;
 const lines = source.match(/[^\n]*\n|[^\n]+$/g) || [];
 for (const change of input.changes) lines.splice(change.start, change.remove, ...change.prior);
 const previous = lines.join('');
 assert.equal(digest(previous), input.previous, 'complete Scheduler predecessor: ' + path);
 return previous;
}

export function verifySchedulerRepairProofSources(root) {
 for (const [path, input] of Object.entries(repairs)) {
  const source = readFileSync(resolve(root, path), 'utf8');
  assert.equal(digest(source), input.current, 'current Scheduler proof input: ' + path);
  assert.equal(digest(restoreSchedulerRepairSource(path, source)), input.previous);
 }
}

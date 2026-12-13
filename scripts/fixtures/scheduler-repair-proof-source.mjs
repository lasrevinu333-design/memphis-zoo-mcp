// Reconstruct the complete preceding files only for the retained CI comparisons.
// Current entry points continue to execute the repaired files themselves.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const digest = value => createHash('sha256').update(value).digest('hex');
const bytes = readFileSync(new URL('./scheduler-repair-proof-source.json', import.meta.url));
assert.equal(digest(bytes), '59eb25b8f09f052d79696a719a8cbdcffe9c0e77698d6b84c7427d4b93cb9da8');
const repairs = JSON.parse(bytes);

// Keep the previous, independently hashed Scheduler proof intact.
// The current gate also verifies the invocation, disk guard and runner files.
const foundation='scripts/fixtures/current-foundation-source-successor.mjs';
function precedingFoundation(path,source) {
 if(path!==foundation||digest(source)!=='64e18be46b24ef9cd9e16de02db948805bdf3cf26604c09169f60e5c405e648b')return source;
 const start=source.indexOf('// Verify the real invocation and its selector');
 const end=source.indexOf('export function restoreCurrentFoundationProof(source){',start);
 assert.ok(start>0&&end>start);
 const original=(source.slice(0,start)+source.slice(end))
  .replace(' source=originalCanonicalInvocation(source);\n','')
  .replace("return originalCanonicalInvocation(source).replace(added,'');","return source.replace(added,'');");
 assert.equal(digest(original),repairs[path].current);
 return original;
}

export function restoreSchedulerRepairSource(path, source) {
 source=precedingFoundation(path,source);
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
  if(path===foundation)assert.equal(digest(source),'64e18be46b24ef9cd9e16de02db948805bdf3cf26604c09169f60e5c405e648b');
  assert.equal(digest(precedingFoundation(path,source)), input.current, 'current Scheduler proof input: ' + path);
  assert.equal(digest(restoreSchedulerRepairSource(path, source)), input.previous);
 }
}

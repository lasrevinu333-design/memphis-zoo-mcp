// Historical source comparisons only. The workflow executes today's actual files.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const sha = value => createHash('sha256').update(value).digest('hex');
const bytes = readFileSync(new URL('./reader-inputs.json',import.meta.url));
assert.equal(sha(bytes),'a58266fe4d36224cefc567f7ef433910be9b09e39c81c6f73e82f6c11090e1fc');
const revisions = new Map(Object.entries(JSON.parse(bytes)));

export function beforeReaderUpdate(path,source) {
  const entry = revisions.get(path);
  if (!entry || sha(source)!==entry.current) return source;
  const lines = source.toString().split('\n');
  for (const [offset,count,...oldLines] of entry.restore) lines.splice(offset,count,...oldLines);
  const restored = lines.join('\n');
  assert.equal(sha(restored),entry.previous,path);
  return Buffer.isBuffer(source) ? Buffer.from(restored) : restored;
}

export function requireReaderInput(path,source) {
  const restored = beforeReaderUpdate(path,source);
  assert.ok(restored!==source,'Exact current fixed-week input required for '+path);
  return restored;
}

export function verifyReaderInputs(root) {
  for (const path of revisions.keys()) requireReaderInput(path,readFileSync(new URL(path,root)));
}

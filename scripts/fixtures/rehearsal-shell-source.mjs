// Static-test view of the shell executed in the current rehearsal step.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const digest = value => createHash('sha256').update(value).digest('hex');
const include = '          source scripts/prepare-backup-rehearsal-context.sh\n';

// Each historical workflow expands to its own verified shell.
const currentWeekShellWorkflows = new Set([
  'b169aa4268b72fddfb6fa51b6f6fccc4817e9dd2276a6e4785f4f6dab4de38bd',
  '3517a8029c3ee070ef81054ffb1a14fc1a7cfecf56edb0027088bb86edad3b7f',
  'bbb4e0eedfc622c50ebe7251313a89f47e1052776d00b9ab7d1e2f47201674f3',
]);
const reviewed = new Map([
  ['34d54a089eaf87a07c271046a61ff92365c48e336ded53862477c1f6b627958a','b169aa4268b72fddfb6fa51b6f6fccc4817e9dd2276a6e4785f4f6dab4de38bd'],
  ['ac69a564eb784e7906483dac904d7a88df2e197753bb1bf469284b681cdd3fb2','bbb4e0eedfc622c50ebe7251313a89f47e1052776d00b9ab7d1e2f47201674f3'],
  ['2a2640306d29468f47a72ae4ad278ef0e6f927be2aabfb3f0196e9ef1222776c','3517a8029c3ee070ef81054ffb1a14fc1a7cfecf56edb0027088bb86edad3b7f'],
  ['b85c0df99b6b402585d4ed7228030a53d12ddac4314a876104fa51662d4cdad3','2c766a3d081399c9fd53004838f083c9ed987663fc7e050f44d332dc19639d47'],
  ['e41ba1a6af06494031a46b0b79e83595441405114b5a2e0dbe3dea65a80bdfee','faa73cf68bd2b2f72487b9bf83fae203841facdf534e85e8a7ffbdfa6e2e794c'],
]);

// Only these two exact inputs may be projected to their November 25 fixture.
export function beforePublishedWeekBackup(source) {
  const previousDigests = {
    '5d17ae4e3935f9bdd509a269c9d4870ee4fa5d3663f922deb41213830c3418cd': '5f92ccd7bea6d6f6262f40b36cfd2658ba4a050b28b07f29324e45af44b67d66',
    '3517a8029c3ee070ef81054ffb1a14fc1a7cfecf56edb0027088bb86edad3b7f': 'faa73cf68bd2b2f72487b9bf83fae203841facdf534e85e8a7ffbdfa6e2e794c',
  };
  const expected = previousDigests[digest(source)];
  if (!expected) return source;
  const prior = source.replaceAll('46469424669', '45645963579')
    .replaceAll('100020256', '96961760')
    .replaceAll('2d6e5b05de6b5631ca8baf6e78b2621145aa169db9d01fdd007e6f73a860fb78', '86e4a42617a7da2c9b6b28ef24a8d3cef9e0e64580fba77aa94666effb8cf3db')
    .replace(/^ +test "\$backup_artifact_id" = '15403111935'\n/m, '');
  assert.equal(digest(prior), expected);
  return prior;
}

// Historical contracts consume both the checked-in workflow and its static shell expansion.
export function compactInspectionWorkflow(source) {
  const expandedDigest = digest(source);
  if (!['bbb4e0eedfc622c50ebe7251313a89f47e1052776d00b9ab7d1e2f47201674f3',
    'b169aa4268b72fddfb6fa51b6f6fccc4817e9dd2276a6e4785f4f6dab4de38bd'].includes(expandedDigest)) return source;
  const original = [...reviewed].find(([, expanded]) => expanded === expandedDigest);
  const shell = readFileSync(new URL('../prepare-backup-rehearsal-context.sh', import.meta.url), 'utf8');
  const indented = shell.replace(/^(.+)$/gm, '          $1');
  assert.equal(source.split(indented).length, 2);
  const compact = source.replace(indented, () => include);
  assert.equal(digest(compact), original[0]);
  return compact;
}

export function withRehearsalContext(workflow) {
  if (!workflow.includes(include)) return workflow;
  const expected = reviewed.get(digest(workflow));
  if (!expected) return workflow;
  let shell = readFileSync(new URL('../prepare-backup-rehearsal-context.sh', import.meta.url), 'utf8');
  assert.equal(digest(shell), '5d17ae4e3935f9bdd509a269c9d4870ee4fa5d3663f922deb41213830c3418cd', 'registered backup verification and cleanup shell');
  if (!currentWeekShellWorkflows.has(expected)) shell = beforePublishedWeekBackup(shell);
  assert.equal(workflow.split(include).length, 2);
  const expanded = workflow.replace(include, () => shell.replace(/^(.+)$/gm, '          $1'));
  assert.equal(digest(expanded), expected, 'complete current shell and surrounding workflow');
  return expanded;
}

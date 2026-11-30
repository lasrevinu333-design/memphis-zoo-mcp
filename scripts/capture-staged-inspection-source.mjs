import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { targetCaptureCommand } from './run-release-migration-target-capture.mjs';

const controller = fileURLToPath(new URL('../', import.meta.url));
const revision = 'c7b44ed1e2f3566750ba5b90950eb7954517f786';
const tree = '9b302b640d5a68c1a0a734f55b1eb2ec5b816f7d';
const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding:'utf8'}).trim();
const env = process.env;
assert.equal(env.GITHUB_REF, 'refs/heads/codex/inspection-retained-backup-20261129');
assert.equal(env.GITHUB_EVENT_NAME,'workflow_dispatch');
assert.equal(env.GITHUB_SHA,revision,'The reviewed capture producer binds the candidate to the dispatched revision');
assert.equal(env.GITHUB_SHA,git(controller,'rev-parse','HEAD'));
assert.equal(git(controller,'status','--porcelain'),'');
const checkout = resolve(env.RUNNER_TEMP,'inspection-candidate');
assert.equal(revision,git(checkout,'rev-parse','HEAD'));
assert.equal(tree,git(checkout,'rev-parse','HEAD^{tree}'));
assert.equal(git(checkout,'status','--porcelain'),'');
git(checkout,'merge-base','--is-ancestor','745262b3a16bf8cd7aece91f0694fa37bd7eb5d9',revision);
assert.equal(process.argv.length,4);
const [container,port] = process.argv.slice(2);
const backupDir = resolve(env.RUNNER_TEMP,'production-backup');
// The authenticated dispatch selects this controller; its fixed input identifies
// a separate private checkout. The database child verifies that checkout itself.
const command = targetCaptureCommand({backendRoot:checkout, backupDir, container,port,env,
  git:args=>git(checkout,...args)});
assert.equal(command.env.RELEASE_MIGRATION_REHEARSAL,'true');
assert.equal(command.env.RELEASE_MIGRATION_TARGET_CAPTURE,'true');
assert.equal(command.env.RELEASE_MIGRATION_CANDIDATE_TREE,tree);
assert.equal(command.env.RELEASE_MIGRATION_CANDIDATE_COMMIT,revision);
delete command.env.GH_TOKEN;
const result=spawnSync(process.execPath,[command.file],{cwd:checkout,env:command.env,stdio:'inherit'});
if(result.error)throw result.error;
assert.equal(result.status,0,'The private candidate refused target preparation');
const receipt=JSON.parse(readFileSync(command.env.RELEASE_MIGRATION_TARGET_CAPTURE_OUTPUT));
assert.equal(receipt.candidate_commit,revision);
assert.equal(receipt.candidate_tree,tree);
assert.equal(receipt.canonical_source_count,330);
assert.equal(receipt.canonical_replay_manifest_sha256,'ee444398b9b6600264d123d98a0c95d59b53257074fc2f774ef8da506022e65c');
assert.equal(receipt.applied.length,196);
assert.equal(receipt.source_ledger_count,235);
assert.equal(receipt.target_ledger_count,431);
assert.equal(receipt.rollback_verified,true);
for(const k of ['committed','production_authorized','candidate_migration_admission','runtime_admission','full_rehearsal_attestation'])assert.equal(receipt[k],false);

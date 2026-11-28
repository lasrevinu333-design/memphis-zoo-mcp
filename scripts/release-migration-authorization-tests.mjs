#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  archiveSignatureBinding,
  releaseMigrationAuthorizationBinding,
  releaseMigrationRehearsalAttestationBinding,
  signBinding,
  stableJson,
  stableJsonFile,
  verifyBinding,
} from "./disaster-recovery-crypto.mjs";
import { releaseMigrationPlanIdentity, resolveReleaseMigrationSource } from "./production-forward-source.mjs";

const execFileAsync = promisify(execFile);
const root = resolve(new URL("..", import.meta.url).pathname);
const state = JSON.parse(readFileSync(resolve(root, "release/production-migration-state.json"), "utf8"));
const work = mkdtempSync(join(tmpdir(), "release-migration-authorization-"));
const backupDir = join(work, "backup");
mkdirSync(backupDir, { mode: 0o700 });
const receiptPath = join(work, "rehearsal.jsonl");
const attestationPath = join(work, "rehearsal-attestation.json");
const key = "release-migration-authorization-test-key-00000001";
const keyId = "release-migration-authorization-test-v1";
const archiveKey = "release-migration-archive-test-key-000000000001";
const archiveKeyId = "release-migration-archive-test-v1";
const rehearsalAttestationKey = "release-migration-rehearsal-attestation-test-key-0001";
const rehearsalAttestationKeyId = "release-migration-rehearsal-attestation-test-v1";
const candidateCommit = "a".repeat(40);
const candidateTree = "b".repeat(40);
const now = Date.now();
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const ledger = Array.from({ length: Number(state.observed_production.production_ledger_count) }, (_, index) => ({
  version: index === Number(state.observed_production.production_ledger_count) - 1
    ? state.observed_production.ledger_head
    : `202601${String(index + 1).padStart(8, "0")}`,
  name: index === Number(state.observed_production.production_ledger_count) - 1
    ? state.observed_production.source_migration_name
    : `fixture_${index + 1}`,
  statements: [],
}));
const ledgerBytes = Buffer.from(stableJsonFile(ledger));
const ledgerSha256 = sha256(ledgerBytes);
let archiveDigest = null;
const localExecutionId = "123e4567-e89b-42d3-a456-426614174000";

function writeReceipt({ expiredLeases = 0, provenanceKind = "github-actions", executionId = localExecutionId } = {}) {
  const receipt = {
    ok: true,
    backup_run_id: "fixture-100",
    archive_digest: archiveDigest,
    source_commit: candidateCommit,
    source_tree: candidateTree,
    source_migration_head: state.observed_production.ledger_head,
    source_migration_count: state.observed_production.production_ledger_count,
    source_migration_ledger_sha256: ledgerSha256,
    source_catalog_fingerprint: state.observed_production.catalog_privilege_fingerprint,
    target_migration_head: state.target.source_migration_version,
    target_migration_count: state.target.production_ledger_count,
    target_catalog_fingerprint: state.target.canonical_source_schema_fingerprint,
    active_mutation_leases: 0,
    expired_mutation_leases: expiredLeases,
    authority_health: true,
    direct_dml_denied: true,
    live_production_reads: 0,
    completed_at: new Date(now - 1_000).toISOString(),
    ...(provenanceKind === "task-local" ? {
      provenance_kind: "task-local",
      local_execution_id: executionId,
      archive_local_only: true,
      external_uploads: 0,
    } : {}),
  };
  writeFileSync(receiptPath, `${JSON.stringify({ started: true }, null, 2)}\n${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
}
async function writeAttestation({ provenanceKind = "github-actions", executionId = localExecutionId, extraEnv = {} } = {}) {
  const env = {
    ...process.env,
    RELEASE_MIGRATION_REHEARSAL_RECEIPT: receiptPath,
    RELEASE_REHEARSAL_ATTESTATION_SIGNING_KEY: rehearsalAttestationKey,
    RELEASE_REHEARSAL_ATTESTATION_SIGNING_KEY_ID: rehearsalAttestationKeyId,
    ...(provenanceKind === "task-local" ? {
      RELEASE_REHEARSAL_PROVENANCE_KIND: "task-local",
      RELEASE_REHEARSAL_LOCAL_EXECUTION_ID: executionId,
      RELEASE_MIGRATION_CANDIDATE_COMMIT: candidateCommit,
      RELEASE_MIGRATION_CANDIDATE_TREE: candidateTree,
    } : {
      GITHUB_REPOSITORY: "lasrevinu333-design/memphis-zoo-mcp",
      GITHUB_WORKFLOW_REF: "lasrevinu333-design/memphis-zoo-mcp/.github/workflows/production-backup-migration-rehearsal.yml@refs/heads/fixture",
      GITHUB_SHA: candidateCommit,
      GITHUB_RUN_ID: "100",
      GITHUB_RUN_ATTEMPT: "1",
    }),
    ...extraEnv,
  };
  if (provenanceKind === "task-local") {
    for (const name of ["GITHUB_ACTIONS", "GITHUB_REPOSITORY", "GITHUB_WORKFLOW_REF", "GITHUB_SHA", "GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT"]) {
      if (!Object.hasOwn(extraEnv, name)) delete env[name];
    }
  } else {
    for (const name of ["RELEASE_REHEARSAL_PROVENANCE_KIND", "RELEASE_REHEARSAL_LOCAL_EXECUTION_ID", "RELEASE_MIGRATION_CANDIDATE_COMMIT", "RELEASE_MIGRATION_CANDIDATE_TREE"]) {
      if (!Object.hasOwn(extraEnv, name)) delete env[name];
    }
  }
  const result = await execFileAsync(process.execPath, [resolve(root, "scripts/create-release-migration-rehearsal-attestation.mjs")], {
    env,
  });
  assert.notEqual(result.stdout.trim(), "", "rehearsal attestation signer must emit a non-empty JSON envelope");
  writeFileSync(attestationPath, result.stdout, { mode: 0o600 });
}
async function createAuthorization(extraEnv = {}) {
  return execFileAsync(process.execPath, [resolve(root, "scripts/create-release-migration-authorization.mjs")], {
    env: {
      ...process.env,
      RELEASE_MIGRATION_BACKUP_DIR: backupDir,
      RELEASE_MIGRATION_REHEARSAL_RECEIPT: receiptPath,
      RELEASE_MIGRATION_REHEARSAL_ATTESTATION: attestationPath,
      RELEASE_MIGRATION_CANDIDATE_COMMIT: candidateCommit,
      RELEASE_MIGRATION_CANDIDATE_TREE: candidateTree,
      RELEASE_MIGRATION_AUTHORIZATION_NAMED_ACTOR: "release authorization test operator",
      RELEASE_MIGRATION_AUTHORIZATION_SIGNING_KEY: key,
      RELEASE_MIGRATION_AUTHORIZATION_SIGNING_KEY_ID: keyId,
      RELEASE_MIGRATION_ARCHIVE_VERIFY_KEY: archiveKey,
      RELEASE_MIGRATION_ARCHIVE_VERIFY_KEY_ID: archiveKeyId,
      RELEASE_REHEARSAL_ATTESTATION_VERIFY_KEY: rehearsalAttestationKey,
      RELEASE_REHEARSAL_ATTESTATION_VERIFY_KEY_ID: rehearsalAttestationKeyId,
      ...extraEnv,
    },
  });
}

try {
  mkdirSync(join(backupDir, "inventory"), { mode: 0o700 });
  writeFileSync(join(backupDir, "inventory/migration-ledger.json"), ledgerBytes, { mode: 0o600 });
  const summary = {
    ok: true,
    format: "memphis-zoo-disaster-recovery.v4",
    consistent_database_snapshot: true,
    completed_at: new Date(now - 2_000).toISOString(),
    project_ref: state.project_ref,
    source_identity: {
      backup_tool_commit: candidateCommit,
      backup_tool_tree: candidateTree,
      migration_head: state.observed_production.ledger_head,
      migration_ledger_count: state.observed_production.production_ledger_count,
      migration_ledger_sha256: ledgerSha256,
    },
  };
  writeFileSync(join(backupDir, "backup-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
  const checksumBytes = Buffer.from([
    `${sha256(readFileSync(join(backupDir, "backup-summary.json")))}  backup-summary.json`,
    `${sha256(ledgerBytes)}  inventory/migration-ledger.json`,
  ].join("\n") + "\n");
  writeFileSync(join(backupDir, "SHA256SUMS"), checksumBytes, { mode: 0o600 });
  archiveDigest = sha256(checksumBytes);
  writeFileSync(join(backupDir, "archive-signature.json"), `${JSON.stringify({
    format: "memphis-zoo-disaster-recovery-signature.v1",
    algorithm: "hmac-sha256",
    key_id: archiveKeyId,
    archive_digest: archiveDigest,
    signature: signBinding(archiveSignatureBinding({
      archiveDigest,
      projectRef: summary.project_ref,
      sourceIdentity: summary.source_identity,
      archiveFormat: summary.format,
    }), archiveKey),
  }, null, 2)}\n`, { mode: 0o600 });
  writeReceipt();
  await writeAttestation();
  const envelope = JSON.parse((await createAuthorization()).stdout);
  assert.equal(envelope.format, "memphis-zoo-release-migration-authorization.v1");
  assert.equal(envelope.intent.candidate_commit, candidateCommit);
  assert.equal(envelope.intent.source_migration_ledger_sha256, ledgerSha256);
  assert.equal(envelope.intent.backup.archive_signature_key_id, archiveKeyId);
  assert.equal(envelope.intent.rehearsal.expired_mutation_leases, 0);
  assert.equal(envelope.intent.rehearsal.repository, "lasrevinu333-design/memphis-zoo-mcp");
  assert.equal(envelope.intent.rehearsal.workflow_sha, candidateCommit);
  assert.match(envelope.intent.rehearsal.attestation_sha256, /^[0-9a-f]{64}$/);
  assert.equal(verifyBinding(releaseMigrationAuthorizationBinding(envelope.intent), envelope.signature, key), true);
  // The normal producer's actual signed output must match the same current
  // mixed canonical/explicit-forward identity consumed by the executor.
  const canonicalItem = state.pending_migrations.find(item => !item.forward_source);
  const forwardItem = state.pending_migrations.find(item => item.forward_source);
  assert.ok(canonicalItem && forwardItem, "current plan must exercise canonical and explicit forward SQL");
  const expectedPlanSha256 = sha256(stableJson(releaseMigrationPlanIdentity(state.pending_migrations)));
  assert.equal(envelope.intent.pending_migration_plan_sha256, expectedPlanSha256,
    "normal authorization and executor must bind the same complete current plan");
  const strippedLegacyPlan = state.pending_migrations.map(({order,source_migration_version,file,sha256}) =>
    ({order,source_migration_version,file,sha256}));
  assert.notEqual(sha256(stableJson(strippedLegacyPlan)), expectedPlanSha256,
    "dropping explicit forward-source counterparts must change the signed current plan");
  assert.deepEqual(releaseMigrationPlanIdentity([canonicalItem]),
    [{order:canonicalItem.order,source_migration_version:canonicalItem.source_migration_version,
      file:canonicalItem.file,sha256:canonicalItem.sha256}], "canonical-only identity remains literal");
  for (const [name, mutate] of [
    ["executed SQL digest", item => { item.sha256 = "0".repeat(64); }],
    ["canonical preimage digest", item => { item.forward_source.canonical_sha256 = "0".repeat(64); }],
    ["forward counterpart identity", item => { item.forward_source.file += ".changed"; }],
  ]) {
    const changedPlan = structuredClone(state.pending_migrations);
    mutate(changedPlan.find(item => item.forward_source));
    const changedDigest = sha256(stableJson(releaseMigrationPlanIdentity(changedPlan)));
    assert.notEqual(changedDigest, expectedPlanSha256, name + " is covered by the complete identity");
    const alteredIntent = {...envelope.intent,pending_migration_plan_sha256:changedDigest};
    assert.equal(verifyBinding(releaseMigrationAuthorizationBinding(alteredIntent), envelope.signature, key), false,
      name + " cannot reuse the valid original authorization signature");
  }
  // Actual maintained resolver validates full owning source bytes, not just
  // an identity helper or a hand-written equivalent. Mutate private copies.
  assert.equal(resolveReleaseMigrationSource(root, canonicalItem).canonical_sha256, canonicalItem.sha256);
  assert.equal(resolveReleaseMigrationSource(root, forwardItem).canonical_sha256, forwardItem.forward_source.canonical_sha256);
  const sourceRoot = join(work, "exact-current-source-counterpart");
  const sourceFiles = new Set(["release/production-forward-source/manifest.json",
    "supabase/migrations/" + canonicalItem.file, "supabase/migrations/" + forwardItem.file,
    forwardItem.forward_source.file]);
  for (const name of sourceFiles) {
    const file = join(sourceRoot, name);mkdirSync(dirname(file), {recursive:true,mode:0o700});
    writeFileSync(file, readFileSync(join(root, name)), {flag:"wx",mode:0o600});
  }
  assert.equal(resolveReleaseMigrationSource(sourceRoot, forwardItem).canonical_sha256, forwardItem.forward_source.canonical_sha256);
  for (const [name, message] of [
    ["supabase/migrations/" + forwardItem.file, /Canonical source preimage changed/],
    [forwardItem.forward_source.file, /Executed forward-source bytes changed/],
  ]) {
    const file = join(sourceRoot, name), originalBytes = readFileSync(file);
    try {
      writeFileSync(file, Buffer.concat([originalBytes,Buffer.from("\n-- private test counterpart tamper\n")]));
      assert.throws(() => resolveReleaseMigrationSource(sourceRoot, forwardItem), message);
    } finally { writeFileSync(file, originalBytes); }
  }
  assert.throws(() => resolveReleaseMigrationSource(sourceRoot, {...forwardItem,sha256:"0".repeat(64)}),
    /Plan digest must identify actual executed SQL/);
  assert.throws(() => resolveReleaseMigrationSource(sourceRoot,
    {...forwardItem,forward_source:{...forwardItem.forward_source,file:forwardItem.forward_source.file + ".changed"}}));
  writeReceipt({ provenanceKind: "task-local" });
  await writeAttestation({ provenanceKind: "task-local" });
  const localEnvelope = JSON.parse((await createAuthorization()).stdout);
  assert.equal(localEnvelope.intent.rehearsal.provenance_kind, "task-local");
  assert.equal(localEnvelope.intent.rehearsal.local_execution_id, localExecutionId);
  assert.equal(localEnvelope.intent.rehearsal.candidate_commit, candidateCommit);
  assert.equal(localEnvelope.intent.rehearsal.candidate_tree, candidateTree);
  assert.equal(localEnvelope.intent.rehearsal.archive_digest, archiveDigest);
  assert.equal(localEnvelope.intent.rehearsal.archive_local_only, true);
  assert.equal(localEnvelope.intent.rehearsal.external_uploads, 0);
  assert.equal(localEnvelope.intent.rehearsal.authority_health, true);
  assert.equal(localEnvelope.intent.rehearsal.direct_dml_denied, true);
  assert.equal(localEnvelope.intent.rehearsal.live_production_reads, 0);
  assert.equal(Object.hasOwn(localEnvelope.intent.rehearsal, "repository"), false);
  assert.equal(Object.hasOwn(localEnvelope.intent.rehearsal, "workflow_ref"), false);
  assert.equal(Object.hasOwn(localEnvelope.intent.rehearsal, "run_id"), false);
  assert.equal(verifyBinding(releaseMigrationAuthorizationBinding(localEnvelope.intent), localEnvelope.signature, key), true);
  await assert.rejects(writeAttestation({
    provenanceKind: "task-local",
    extraEnv: { GITHUB_REPOSITORY: "lasrevinu333-design/memphis-zoo-mcp" },
  }), /cannot include GitHub Actions provenance/i,
  "task-local signing rejects mixed GitHub provenance inputs");
  await assert.rejects(writeAttestation({
    provenanceKind: "task-local",
    executionId: "123e4567-e89b-42d3-a456-426614174001",
  }), /exact task-local execution/i,
  "task-local signing rejects an execution ID not recorded by the rehearsal");
  const mixedLocalAttestation = JSON.parse(readFileSync(attestationPath, "utf8"));
  mixedLocalAttestation.attestation.repository = "lasrevinu333-design/memphis-zoo-mcp";
  mixedLocalAttestation.signature = signBinding(
    releaseMigrationRehearsalAttestationBinding(mixedLocalAttestation.attestation),
    rehearsalAttestationKey,
  );
  writeFileSync(attestationPath, `${JSON.stringify(mixedLocalAttestation)}\n`, { mode: 0o600 });
  await assert.rejects(createAuthorization(), /mixes mutually exclusive provenance fields/i,
    "authorization rejects a validly signed mixed-provenance attestation");
  await assert.rejects(createAuthorization({ RELEASE_MIGRATION_ARCHIVE_VERIFY_KEY: key }), /must be independent/i,
    "the archive signer and production migration authorizer must remain separate authorities");
  for (const invalid of [1, null, false, "", [], "0"]) {
    writeReceipt({ expiredLeases: invalid });
    await assert.rejects(writeAttestation(), /successful result for the attested candidate/,
      "attestation requires the original numeric zero for expired mutation leases");
  }
  writeReceipt();
  await writeAttestation();
  writeFileSync(receiptPath, `${readFileSync(receiptPath, "utf8")}\n`, { mode: 0o600 });
  await assert.rejects(createAuthorization(), /do not bind the exact candidate/i,
    "authorization must reject a fabricated or modified rehearsal receipt after run attestation");
  writeReceipt();
  await writeAttestation();
  const tamperedAttestation = JSON.parse(readFileSync(attestationPath, "utf8"));
  tamperedAttestation.signature = `${tamperedAttestation.signature.slice(0, -1)}${tamperedAttestation.signature.endsWith("0") ? "1" : "0"}`;
  writeFileSync(attestationPath, `${JSON.stringify(tamperedAttestation)}\n`, { mode: 0o600 });
  await assert.rejects(createAuthorization(), /attestation signature verification failed/i,
    "authorization must reject a rehearsal attestation with a modified signature");
  writeReceipt();
  await writeAttestation();
  const tamperedSummary = { ...summary, completed_at: new Date(now).toISOString() };
  writeFileSync(join(backupDir, "backup-summary.json"), `${JSON.stringify(tamperedSummary, null, 2)}\n`, { mode: 0o600 });
  await assert.rejects(createAuthorization(), /checksum verification failed/,
    "authorization must reject a freshness timestamp changed after the signed archive was created");
  console.log("RELEASE_MIGRATION_AUTHORIZATION_TESTS_PASS");
} finally {
  rmSync(work, { recursive: true, force: true });
}

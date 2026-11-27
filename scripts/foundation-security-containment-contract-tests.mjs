import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { updateFile, writeFile } from "../src/github/write.js";
import {
  githubDeleteFileInputSchema,
  githubReplaceTextInputSchema,
  githubRestoreFileFromRefInputSchema,
  githubUpdateFileInputSchema,
  githubWriteFileInputSchema,
} from "../src/mcp/schemas.js";
import { resolveCompatibilityExpectedSha } from "../src/mcp/github-tools.js";

const migration = await readFile(new URL(
  "../supabase/migrations/20260820120831_contain_release_recovery_ddl_authority.sql",
  import.meta.url,
), "utf8");
const auth = await readFile(new URL("../src/auth/mcp-connector-auth.js", import.meta.url), "utf8");
const residualMigration = await readFile(new URL(
  "../supabase/migrations/20260820121025_revoke_residual_public_security_definer_execute.sql",
  import.meta.url,
), "utf8");
const triggerMigration = await readFile(new URL(
  "../supabase/migrations/20260820121117_revoke_public_trigger_function_rpc_execute.sql",
  import.meta.url,
), "utf8");
const githubTools = await readFile(new URL("../src/mcp/github-tools.js", import.meta.url), "utf8");

for (const schema of [
  githubUpdateFileInputSchema,
  githubReplaceTextInputSchema,
  githubRestoreFileFromRefInputSchema,
  githubDeleteFileInputSchema,
]) {
  assert.equal(schema.expected_sha.safeParse(undefined).success, false,
    "existing-file mutation schemas must require expected_sha");
}
assert.equal(githubWriteFileInputSchema.expected_sha.safeParse(undefined).success, true,
  "new-file creation does not have an existing SHA to pin");
assert.match(githubTools, /expected_sha is required for every GitHub file deletion/i);
assert.equal(
  (githubTools.match(/resolveCompatibilityExpectedSha\(expected_sha, command\)/g) || []).length,
  3,
  "replace_text, replace_many, and restore compatibility commands must all use the top-level SHA guard",
);

for (const op of ["replace_text", "replace_many", "restore_file_from_ref"]) {
  assert.throws(
    () => resolveCompatibilityExpectedSha("stale-top-level-sha", {
      op,
      expected_sha: "current-embedded-sha",
    }),
    /conflicts with the authoritative top-level expected_sha/i,
    `${op} must reject conflicting embedded SHA authority`,
  );
  assert.equal(
    resolveCompatibilityExpectedSha("authoritative-sha", {
      op,
      expected_sha: "authoritative-sha",
      expectedSha: "authoritative-sha",
    }),
    "authoritative-sha",
    `${op} must preserve the top-level expected_sha when aliases agree`,
  );
}

const existing = {
  type: "file",
  sha: "current-file-sha",
  content: Buffer.from("old content", "utf8").toString("base64"),
  encoding: "base64",
  size: 11,
  html_url: "https://example.invalid/file",
};
let mutationCalls = 0;
const github = {
  owner: "lasrevinu333-design",
  defaultRepo: "memphis-zoo-mcp",
  branch: "main",
  allowedRepos: ["memphis-zoo-mcp"],
  octokit: {
    rest: {
      repos: {
        async getContent() { return { data: existing }; },
        async createOrUpdateFileContents() {
          mutationCalls += 1;
          return { data: { content: { sha: "next-file-sha" }, commit: {} } };
        },
      },
    },
  },
};

await assert.rejects(
  () => updateFile({ github, path: "README.md", content: "new content", commitMessage: "test", dryRun: true }),
  /expectedSha is required/i,
  "full-file updates must reject omitted caller-pinned SHA even during preview",
);
await assert.rejects(
  () => writeFile({ github, path: "README.md", content: "new content", commitMessage: "test", overwrite: true, dryRun: true }),
  /expectedSha is required/i,
  "overwrite mode must reject omitted caller-pinned SHA",
);
const pinnedPreview = await updateFile({
  github,
  path: "README.md",
  content: "new content",
  commitMessage: "test",
  expectedSha: existing.sha,
  dryRun: true,
});
assert.equal(pinnedPreview.dry_run, true);
assert.equal(mutationCalls, 0, "negative and preview paths must never mutate GitHub");

for (const identity of [
  "custodial_release_authority_reset_grants\\(text\\)",
  "custodial_release_authority_restore_column\\(text,text,text,text,text,text,text,boolean\\)",
  "custodial_release_authority_restore_column_set\\(text,text\\[\\]\\)",
  "custodial_release_authority_restore_constraint\\(text,text,text\\)",
]) {
  assert.match(
    migration,
    new RegExp(`revoke all privileges on function public\\.${identity}\\s+from public, anon, authenticated, service_role;`, "i"),
    `${identity} must deny every ordinary API role`,
  );
}

assert.match(auth, /isMcpFullNoAuthEnabled\([^)]*\)\s*\{[\s\S]*?return false;/);
assert.match(auth, /MCP_ALLOW_READONLY_NOAUTH \?\? "false"/);
assert.doesNotMatch(auth, /authMode:\s*"noauth_full"/);

for (const identity of [
  "custodial_claim_offline_reconciliation_notification_recipients",
  "custodial_close_maintenance_ticket_authoritative",
  "custodial_finish_offline_reconciliation_notification_recipient",
  "custodial_manager_dispose_offline_reconciliation",
  "custodial_record_offline_authority_activation_boundary",
]) {
  assert.match(residualMigration, new RegExp(`revoke all privileges on function public\\.${identity}\\(`, "i"));
}
assert.match(residualMigration, /alter default privileges for role postgres in schema public\s+revoke execute on functions from public, anon, authenticated;/i);
assert.match(triggerMigration, /p\.prorettype = 'pg_catalog\.trigger'::regtype/);
assert.match(triggerMigration, /revoke all privileges on function %s from public, anon, authenticated, service_role/);

console.log("Foundation security containment contracts passed.");

// Command-shaped compatibility content must respect the outer dry-run choice.
// Disagreement is rejected before the adapter needs a repository or a client.
{
  const {registerGithubTools}=await import('../src/mcp/github-tools.js');
  const handlers=new Map();
  registerGithubTools({registerTool(name,_spec,handler){handlers.set(name,handler);}});
  const fixtureAuth={authInfo:{scopes:['mcp:read','mcp:write']}};
  for (const [route,ops] of [['github_write_file',['create_branch','open_pr']],
    ['github_update_file',['replace_many','replace_text','restore_file_from_ref','restore_from_ref']]]) {
    for (const op of ops) for (const key of ['dry_run','dryRun']) {
      await assert.rejects(handlers.get(route)({content:JSON.stringify({op,[key]:false}),dry_run:true},fixtureAuth),
        /conflicts with the top-level dry_run mode/);
      await assert.rejects(handlers.get(route)({content:JSON.stringify({op,[key]:true}),dry_run:false},fixtureAuth),
        /conflicts with the top-level dry_run mode/);
    }
  }
  console.log('Nested command preview-mode conflicts rejected for all six operations');
}

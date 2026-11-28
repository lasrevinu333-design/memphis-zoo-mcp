#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, open, chmod, readFile, rename, link, unlink, rm } from "node:fs/promises";
import { dirname } from "node:path";
import argon2 from "argon2";
import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";

dotenv.config();

const OUT = "/home/eric/.config/memphis-zoo/device-security-app.env";
const ACTION = String(process.argv[2] || "verify-config").trim();

function strongPassword() {
  return randomBytes(24).toString("base64url");
}

async function hashPassword(password) {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 64 * 1024,
    timeCost: 3,
    parallelism: 1,
  });
}

async function stagePrivatePasswordFile(password, version) {
  await mkdir(dirname(OUT), { recursive: true, mode: 0o700 });
  await chmod(dirname(OUT), 0o700);
  const content = [
    "# Memphis Zoo Device Security application password",
    "# Keep this file private. Do not commit, paste, screenshot, or upload it.",
    `DEVICE_SECURITY_APP_PASSWORD=${password}`,
    `DEVICE_SECURITY_APP_PASSWORD_VERSION=${version}`,
    `DEVICE_SECURITY_APP_CREATED_AT=${new Date().toISOString()}`,
    "",
  ].join("\n");
  const pending = OUT + ".pending";
  // Publish a completely written candidate without replacing a competing or
  // unresolved rotation. A crashed or failed first write cannot claim .pending.
  const staging = await mkdtemp(OUT + ".stage-");
  const draft = staging + "/candidate";
  let linked = false;
  try {
    try {
      const file = await open(draft, "wx", 0o600);
      try {
        await file.writeFile(content);
        await file.sync();
      } finally {
        await file.close();
      }
      await link(draft, pending);
      linked = true;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    const directory = await open(dirname(OUT), "r");
    try { await directory.sync(); } finally { await directory.close(); }
  } catch (error) {
    // No provider call has been made and no competing caller can acquire
    // this link until it is removed. Never remove a pre-existing candidate.
    if (linked) await unlink(pending);
    throw error;
  }
  return pending;
}

function supabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

async function currentPasswordVersion(client) {
  const { data: current, error: readError } = await client
    .from("ops_manager_device_security_config")
    .select("password_version")
    .eq("singleton", true)
    .maybeSingle();
  if (readError) throw readError;
  const before = current?.password_version ?? 0;
  if (!Number.isSafeInteger(before) || before < 0) throw new Error("Invalid current password version.");
  if (!Number.isSafeInteger(before + 1)) throw new Error("Password version exhausted.");
  return current;
}

async function applyHash(client, hash, action, current) {
  const before = current?.password_version ?? 0;
  const nextVersion = before + 1;
  const at = new Date().toISOString();
  const next = {
    singleton: true,
    password_hash: hash,
    password_version: nextVersion,
    rotated_at: at,
    sessions_revoked_at: at,
    metadata_json: { updated_by: "scripts/device-security-password-admin.mjs", action },
  };
  const config = client.from("ops_manager_device_security_config");
  const update = current
    ? config.update(next).eq("singleton", true).eq("password_version", before)
    : config.insert(next);
  const { data, error } = await update.select("password_version").single();
  if (error || data?.password_version !== nextVersion) {
    throw new Error("Password update could not be confirmed. Preserve the old and pending password files for reconciliation.");
  }
  return nextVersion;
}

async function verifyConfig() {
  let local = false;
  try {
    const content = await readFile(OUT, "utf8");
    local = /DEVICE_SECURITY_APP_PASSWORD=.+/.test(content);
  } catch {}
  const client = supabase();
  let remote = false;
  if (client) {
    const { data, error } = await client
      .from("ops_manager_device_security_config")
      .select("password_version,rotated_at")
      .eq("singleton", true)
      .maybeSingle();
    if (error) throw error;
    remote = Boolean(data?.password_version);
  }
  console.log(JSON.stringify({ ok: true, local_password_file: local, remote_config_present: remote, path: OUT }));
}

async function main() {
  if (ACTION === "init" || ACTION === "rotate") {
    const client = supabase();
    if (!client) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required to change the password.");
    const current = await currentPasswordVersion(client);
    const password = strongPassword();
    const hash = await hashPassword(password);
    const pending = await stagePrivatePasswordFile(password, (current?.password_version ?? 0) + 1);
    const version = await applyHash(client, hash, ACTION, current);
    await rename(pending, OUT);
    const { error } = await client.from("ops_manager_device_security_sessions")
      .update({ revoked_at: new Date().toISOString(), revoked_reason: "password_rotation" })
      .is("revoked_at", null).lt("password_version", version);
    if (error) throw new Error("The confirmed password was retained, but revocation of older sessions is unresolved.");

    console.log(`DEVICE_SECURITY_PASSWORD_${ACTION.toUpperCase()}_COMPLETE`);
    console.log(`PASSWORD_FILE=${OUT}`);
    return;
  }
  if (ACTION === "revoke-sessions") {
    const client = supabase();
    if (!client) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required to revoke sessions.");
    const { error } = await client
      .from("ops_manager_device_security_sessions")
      .update({ revoked_at: new Date().toISOString(), revoked_reason: "local_admin_revoke_all" })
      .is("revoked_at", null);
    if (error) throw error;
    console.log("DEVICE_SECURITY_SESSIONS_REVOKED");
    return;
  }
  await verifyConfig();
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exit(1);
});

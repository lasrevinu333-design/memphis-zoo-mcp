#!/usr/bin/env node

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { closeSync, mkdirSync, openSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";

const requested = String(process.argv[2] || "");
assert.ok(process.argv.length === 3 && isAbsolute(requested),
  "usage: create-release-signing-key.mjs /absolute/external/private-key.pem");
const destination = resolve(requested);
const worktree = realpathSync(new URL("../", import.meta.url));
const requireExternal = (path) => {
  const rel = relative(worktree, path);
  assert.ok(rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel),
    "release private key must remain outside the project worktree");
};
requireExternal(destination);
mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
const canonicalParent = realpathSync(dirname(destination));
requireExternal(canonicalParent);
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const privatePath = resolve(canonicalParent, basename(destination));
const privateFd = openSync(privatePath, "wx", 0o600);
try { writeFileSync(privateFd, privateKey.export({ type: "pkcs8", format: "pem" })); } finally { closeSync(privateFd); }
const publicPath = `${privatePath}.pub`;
const publicFd = openSync(publicPath, "wx", 0o444);
try { writeFileSync(publicFd, publicKey.export({ type: "spki", format: "pem" })); } finally { closeSync(publicFd); }
console.log(JSON.stringify({ ok: true, private_key_path: privatePath, public_key_path: publicPath }, null, 2));

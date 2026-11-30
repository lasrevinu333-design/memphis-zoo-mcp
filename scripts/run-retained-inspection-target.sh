#!/usr/bin/env bash
# Run only from the Inspections candidate. Use the signed archive's original
# restore tooling for the backup, and the dispatched checkout for migrations.
set -Eeuo pipefail
umask 077
action=${1:-}
[[ $# == 1 && ( $action == preflight || $action == capture ) ]]
export BACKUP_RUN_ID=41769104306
export REVIEWED_DISPOSITION_SHA256=fbb35d8a6cd822f7191ad816d04e6392caaa604da44b24385b46f98f15b4fd26
controller=6115005e4331917b186be1ac70e14f78b9aff510
candidate=$(pwd -P)
test "$candidate" = "$GITHUB_WORKSPACE"
inbox=/run/custodial-inspection-41769104306
file_inbox=/run/custodial-file-inbox
expected_ciphertext=90e04532d936dca07e5624cea9e63a63d4708e1062e4218b47ae2849af16e811
expected_archive=2dd0146f64d910fca19016c8915467b83f386daa8802daa1a71a4a75ddeef3dc
producer=745262b3a16bf8cd7aece91f0694fa37bd7eb5d9
image='supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed'
test "$GITHUB_ACTIONS" = true && test "$RUNNER_ENVIRONMENT" = self-hosted || exit 1
test "$RUNNER_NAME" = custodial-foundation-zorin
test "$GITHUB_REPOSITORY" = lasrevinu333-design/memphis-zoo-mcp
test "$GITHUB_REF" = refs/heads/codex/manager-inspections-preflight
test "$GITHUB_WORKFLOW_REF" = "$GITHUB_REPOSITORY/.github/workflows/production-backup-migration-rehearsal.yml@$GITHUB_REF"
test "$GITHUB_WORKFLOW_SHA" = "$GITHUB_SHA"
test "$GITHUB_EVENT_NAME" = workflow_dispatch
test "$GITHUB_ACTOR" = lasrevinu333-design
test "$GITHUB_TRIGGERING_ACTOR" = "$GITHUB_ACTOR"
test "$GITHUB_RUN_ATTEMPT" = 1
[[ "$GITHUB_RUN_ID" =~ ^[1-9][0-9]*$ ]]
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
jq -e --arg backup "$BACKUP_RUN_ID" --arg digest "$REVIEWED_DISPOSITION_SHA256" --arg action "$action" '
  .inputs as $i |
  $i.backup_run_id == $backup and $i.reviewed_disposition_sha256 == $digest and
  ($i.official_local_storage_provider | tostring) == "false" and
  ($i.rehearsal_scope == "retained_reviewed_target_capture" or
   ($i.rehearsal_scope == "retained_input_preflight" and $action == "preflight"))
' "$GITHUB_EVENT_PATH" >/dev/null
select_input() {
  local slot=$1 retained=$2 expected_size=$3 digest=$4
  local directory=$inbox file=$retained owner=root
  if [[ -e "$file_inbox/$slot" || -L "$file_inbox/$slot" ]]; then
    directory=$file_inbox
    file=$slot
    owner=custodial-filein
  fi
  local input="$directory/$file"
  [[ -d "$directory" && ! -L "$directory" && -f "$input" && ! -L "$input" ]] || return 1
  [[ $(findmnt -n -o FSTYPE -T "$directory") == tmpfs ]] || return 1
  [[ $(stat -c '%U:%G:%a' "$directory") == "$owner:runner:750" ]] || return 1
  [[ $(stat -c '%U:%G:%a:%h:%s' "$input") == "$owner:runner:440:1:$expected_size" ]] || return 1
  printf '%s  %s\n' "$digest" "$input" | sha256sum --check --status || return 1
  printf '%s\n' "$input"
}
ciphertext=$(select_input backup.enc memphis-zoo-backup.tar.gz.enc 15485840 "$expected_ciphertext")
test -z "$(git status --porcelain)"
git merge-base --is-ancestor 198d4da78419f83f820b7a818d359fb50acfcdb4 "$GITHUB_SHA"
git merge-base --is-ancestor "$producer" "$GITHUB_SHA"
if ! git cat-file -e "$controller^{commit}" 2>/dev/null; then
  git fetch --no-tags origin "$controller"
fi
git cat-file -e "$controller^{commit}"
test "$(git rev-parse "$producer^{tree}")" = 382c7c1d05fb8ac1bf08498bbdf2c668133738ee

# The ordinary job credentials are unnecessary for dependency installation.
install_deps() {
  env -u GH_TOKEN -u BACKUP_ENCRYPTION_PASSPHRASE -u RESTORE_ARCHIVE_VERIFY_KEY \
    npm ci --ignore-scripts --no-audit --no-fund
}
if [[ "$action" == preflight ]]; then
  install_deps
fi
/usr/bin/sha256sum --check --status <<< '2360ef3bf5ee0762e01e938db0039ad974d3d156c2073f1f53972ce4aa83f28e  scripts/run-release-migration-target-capture.mjs'
node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import {readTargetCaptureSourceClosure} from './scripts/release-migration-target-capture.mjs';
const closure = readTargetCaptureSourceClosure(process.cwd());
assert.equal(closure.canonical_source_count, 330);
assert.equal(closure.pending.length, 196);
assert.equal(closure.canonical_replay_manifest_sha256, 'ee444398b9b6600264d123d98a0c95d59b53257074fc2f774ef8da506022e65c');
NODE
test -z "$(git status --porcelain)"

# Pin the archive reader that verified this backup independently of the
# candidate. The GitHub run, candidate tree and capture producer stay bound.
tools_dir=$(mktemp -d "$RUNNER_TEMP/inspection-archive-tools.XXXXXXXX")
archive_tools=$tools_dir/controller
remove_tools() {
  if [[ -e "$archive_tools/.git" ]]; then
    git -C "$candidate" worktree remove --force -- "$archive_tools" || return 1
  fi
  rmdir "$tools_dir"
}
trap remove_tools EXIT
git worktree add --quiet --detach "$archive_tools" "$controller"
cd "$archive_tools"
test "$(git rev-parse HEAD)" = "$controller"
test -z "$(git status --porcelain)"
source scripts/current429-vm-scratch.sh
test "$(findmnt -n -o TARGET -T /mnt/actions-runner)" = /mnt
test "$(findmnt -n -o SOURCE -T /mnt/actions-runner)" = /dev/vdb1
test "$(df -B1 --output=avail /mnt/actions-runner | tail -1)" -ge 68719476736
test "$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)" -ge 8388608
swap_devices=$(swapon --noheadings --show=TYPE)
test -z "$swap_devices"
test "$(docker info --format '{{.DockerRootDir}}')" = /mnt/docker
require_current429_unmounted /mnt/docker
require_current429_unmounted /var/lib/containerd
containers=$(docker ps -q)
test -z "$containers"
systemctl is-active --quiet docker.service docker.socket containerd.service
node --check scripts/restore-isolated-event-owner-schema.mjs
node --check scripts/inspection-digest-predecessor.mjs
openssl x509 -in scripts/inspection-report-recipient.pem -noout -checkend 3600
install_deps
test -z "$(git status --porcelain)"
if [[ "$action" == preflight ]]; then
  printf 'Preflight passed. Candidate %s, archive tools %s, backup %s, 330 source files, 196 pending migrations.\n' "$GITHUB_SHA" "$controller" "$BACKUP_RUN_ID"
  exit 0
fi
: "${BACKUP_ENCRYPTION_PASSPHRASE:?}" "${RESTORE_ARCHIVE_VERIFY_KEY:?}" "${RESTORE_ARCHIVE_VERIFY_KEY_ID:?}"
container="mz_schema_rebuild_$GITHUB_RUN_ID"
export_dir="$RUNNER_TEMP/inspection-diagnostic-$GITHUB_RUN_ID"
mkdir -m 0700 "$export_dir"
stage=admission
seal_report() {
  local input="$1" output="$2"
  openssl cms -encrypt -aes-256-gcm -binary -outform DER \
    -in "$input" -out "$export_dir/$output.partial" scripts/inspection-report-recipient.pem || return 1
  mv -- "$export_dir/$output.partial" "$export_dir/$output"
}
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  set +e
  if [[ -n ${work:-} && -f "$work/diagnostic.log" && $status != 0 ]]; then
    # Only structured failure metadata may leave the isolated database.
    python3 scripts/inspection-safe-error.py "$work/diagnostic.log" "$work/schema-error.json" &&
      seal_report "$work/schema-error.json" schema-error.cms || status=1
    jq -n --arg stage "$stage" --argjson code "$status" \
      '{stage:$stage,exit_code:$code}' >"$work/failure.json" &&
      seal_report "$work/failure.json" error.cms || status=1
  fi
  if [[ -n ${container_id:-} ]]; then
    docker rm -f "$container_id" >/dev/null || status=1
  fi
  if ! close_current429_vm_scratch; then
    echo 'The runner could not verify closure of its encrypted scratch.'
    status=1
  fi
  cd "$candidate"
  remove_tools || status=1
  printf 'Inspection diagnostic finished at %s (exit %s).\n' "$stage" "$status"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
stage=encrypted-scratch
open_current429_vm_scratch
work="$RUNNER_TEMP"
export RESTORE_SOURCE_DIR="$work/production-backup"
log="$work/diagnostic.log"
touch "$log"
# Freeze and recheck the complete bytes inside this run's encrypted scratch.
# A subsequent upload can atomically replace its slot while the job runs.
cp -- "$ciphertext" "$work/retained-backup.enc"
ciphertext="$work/retained-backup.enc"
printf '%s  %s\n' "$expected_ciphertext" "$ciphertext" | sha256sum --check --status
stage=decrypt
openssl enc -d -aes-256-cbc -pbkdf2 -iter 250000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
  -in "$ciphertext" -out "$work/backup.tar.gz"
unset BACKUP_ENCRYPTION_PASSPHRASE
python3 scripts/extract-rehearsal-archive.py "$work/backup.tar.gz" "$RESTORE_SOURCE_DIR" >>"$log" 2>&1
rm -- "$work/backup.tar.gz"
stage=signed-archive-and-producer
npm run --silent restore:verify >>"$log" 2>&1
metadata="$(node scripts/production-backup-rehearsal-scope.mjs metadata 2>>"$log")"
read -r format source_sha source_tree project head ledger_count ledger_hash archive_hash <<< "$metadata"
test "$format" = memphis-zoo-disaster-recovery.v4
test "$archive_hash" = "$expected_archive" && test "$source_sha" = "$producer" || exit 1
test "$source_tree" = 382c7c1d05fb8ac1bf08498bbdf2c668133738ee
test "$project" = rqquvtjdmugpigbndmne
test "$ledger_count" = 235 && test "$head" = 20261021111917 || exit 1
test "$ledger_hash" = 2f80104d2f1fe54a6604c2c84436f823b1a78542bc4ba3d7975236951db93b66
(cd "$candidate"; node "$archive_tools/scripts/production-backup-rehearsal-scope.mjs" source-binding) >>"$log" 2>&1
echo 'The archive signature, original producer, and 235 ledger entries match.'
stage=postgres
docker pull "$image" >>"$log" 2>&1
container_id="$(docker run -d --name "$container" --tmpfs /var/lib/postgresql/data:rw,size=1g \
  -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=postgres -e PGPASSWORD=postgres \
  "$image" postgres -D /etc/postgresql -c listen_addresses='*' \
  -c shared_preload_libraries=pg_cron,pg_net,pg_stat_statements \
  -c cron.database_name="$container" -c cron.launch_active_jobs=off)"
[[ "$container_id" =~ ^[a-f0-9]{64}$ ]]
ready=false
for ((attempt = 0; attempt < 680; attempt++)); do
  if health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}unconfigured{{end}}' "$container_id")" &&
     [[ "$health" == healthy || "$health" == unconfigured ]] &&
     docker exec "$container_id" psql -X -U supabase_admin -d postgres -Atc 'select 1' 2>/dev/null | grep -qx 1; then
    ready=true; break
  fi
  sleep 1
done
test "$ready" = true
# The original producer gives the image's first-start initialization time to finish.
sleep 10
docker exec -i "$container_id" psql -v ON_ERROR_STOP=1 -U supabase_admin -d postgres \
  <supabase/canonical/production-source-role-catalog.sql >>"$log" 2>&1
docker exec "$container_id" createdb -U supabase_admin -O postgres -T template0 "$container" >>"$log" 2>&1
address="$(docker port "$container_id" 5432/tcp)"
[[ "$address" =~ ^127\.0\.0\.1:([0-9]+)$ ]]
export SUPABASE_DB_URL="postgresql://supabase_admin:postgres@$address/$container"
export SUPABASE_PROJECT_REF="$project"
stage=isolated-schema
node scripts/restore-isolated-event-owner-schema.mjs --retained-archive-pgcrypto-owner >>"$log" 2>&1
stage=prepare-isolated
npm run --silent restore:prepare-isolated >>"$log" 2>&1
stage=populated-restore
intent_key="$(openssl rand -hex 32)"
intent_id="isolated-rehearsal-$GITHUB_RUN_ID"
RESTORE_NAMED_ACTOR='GitHub isolated restore rehearsal' \
  RESTORE_INTENT_SIGNING_KEY="$intent_key" RESTORE_INTENT_SIGNING_KEY_ID="$intent_id" \
  npm run --silent restore:intent >"$work/intent.json" 2>>"$log"
RESTORE_APPLY=true RESTORE_DATABASE_ONLY=true RESTORE_CONFIRM_PROJECT_REF="$project" \
  RESTORE_INTENT_VERIFY_KEY="$intent_key" RESTORE_INTENT_VERIFY_KEY_ID="$intent_id" \
  RESTORE_INTENT_JSON="$(cat "$work/intent.json")" npm run --silent restore:verify \
  >"$work/backup-only-owned-restore-result.json" 2>>"$log"
node scripts/production-backup-rehearsal-scope.mjs restore-result >>"$log" 2>&1
stage=verify-fresh-review
export RESTORE_REHEARSAL_EXPECTED_ARCHIVE_DIGEST="$expected_archive"
node scripts/export-isolated-pre-reconcile-metadata.mjs --reviewed-target-capture >>"$log" 2>&1
stage=isolated-reconciliation
export RESTORE_RECONCILIATION_NAMED_ACTOR='Root reviewed isolated target capture'
RESTORE_RECONCILIATION_SIGNING_KEY="$intent_key" RESTORE_RECONCILIATION_SIGNING_KEY_ID="$intent_id" \
  RESTORE_RECONCILIATION_RESOLUTIONS_JSON="$(<"$work/target-capture-reviewed-resolutions.json")" \
  npm run --silent restore:reconciliation:create >"$work/signed-reconciliation.json" 2>>"$log"
RESTORE_RECONCILIATION_CONFIRM_PROJECT_REF="$project" RESTORE_RECONCILIATION_VERIFY_KEY="$intent_key" \
  RESTORE_RECONCILIATION_VERIFY_KEY_ID="$intent_id" RESTORE_RECONCILIATION_JSON="$(<"$work/signed-reconciliation.json")" \
  npm run --silent restore:reconciliation:apply >>"$log" 2>&1
unset intent_key
node scripts/verify-isolated-source-lease-state.mjs >>"$log" 2>&1
stage=populated-candidate-and-rollback
node scripts/inspection-digest-predecessor.mjs >"$work/extension-binding.json" 2>>"$log"
seal_report "$work/extension-binding.json" extension-binding.cms
jq -e '.differences == []' "$work/extension-binding.json" >/dev/null
capture_status=0
(cd "$candidate"; env -u GH_TOKEN node scripts/run-release-migration-target-capture.mjs "$RESTORE_SOURCE_DIR" "$container" "${address##*:}") >>"$log" 2>&1 || capture_status=$?
if [[ "$capture_status" != 0 ]]; then
  if [[ -f "$work/production-migration-target-capture-refusal.json" ]]; then
    seal_report "$work/production-migration-target-capture-refusal.json" refusal.cms
  fi
  python3 scripts/inspection-safe-error.py "$log" "$work/candidate-error.json"
  seal_report "$work/candidate-error.json" candidate-error.cms
  exit "$capture_status"
fi
jq -e --arg commit "$GITHUB_SHA" --arg tree "$(git -C "$candidate" rev-parse 'HEAD^{tree}')" --arg archive "$expected_archive" '
  .candidate_commit == $commit and .candidate_tree == $tree and .archive_digest == $archive and
  .canonical_source_count == 330 and .canonical_replay_manifest_sha256 == "ee444398b9b6600264d123d98a0c95d59b53257074fc2f774ef8da506022e65c" and
  .source_ledger_count == 235 and (.applied|length) == 196 and .target_ledger_count == 431 and
  .rollback_verified == true and .committed == false and .production_authorized == false and
  .candidate_migration_admission == false and .runtime_admission == false and .full_rehearsal_attestation == false
' "$work/production-migration-target-capture.json" >/dev/null
seal_report "$work/production-migration-target-capture.json" target.cms
stage=verified-target-and-rollback

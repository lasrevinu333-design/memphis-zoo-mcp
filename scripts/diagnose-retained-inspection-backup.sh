#!/usr/bin/env bash
# Diagnostic for the private, retained copy of backup 41769104306.
set -Eeuo pipefail
umask 077
export BACKUP_RUN_ID=41769104306
inbox=/run/custodial-inspection-41769104306
file_inbox=/run/custodial-file-inbox
bundle_digest=3d5fc2e1b7763b675c1c25f09ac5679b65cb39240f3c2f4c622592e9b222d141
expected_ciphertext=90e04532d936dca07e5624cea9e63a63d4708e1062e4218b47ae2849af16e811
expected_archive=2dd0146f64d910fca19016c8915467b83f386daa8802daa1a71a4a75ddeef3dc
producer=745262b3a16bf8cd7aece91f0694fa37bd7eb5d9
image='supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed'
test "$GITHUB_ACTIONS" = true && test "$RUNNER_ENVIRONMENT" = self-hosted || exit 1
test "$RUNNER_NAME" = custodial-foundation-zorin
test "$GITHUB_REPOSITORY" = lasrevinu333-design/memphis-zoo-mcp
test "$GITHUB_REF" = refs/heads/codex/inspection-retained-backup-20261129
test "$GITHUB_EVENT_NAME" = workflow_dispatch
test "$GITHUB_ACTOR" = lasrevinu333-design
test "$GITHUB_TRIGGERING_ACTOR" = "$GITHUB_ACTOR"
test "$GITHUB_RUN_ATTEMPT" = 1
[[ "$GITHUB_RUN_ID" =~ ^[1-9][0-9]*$ ]]
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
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
capture_review=fbb35d8a6cd822f7191ad816d04e6392caaa604da44b24385b46f98f15b4fd26
mode="${INSPECTION_MODE:-target_capture}"
if [[ "$mode" == reviewed_target_capture || "$mode" == isolated_schema_check ]]; then
  test "${REVIEWED_DISPOSITION_SHA256:-}" = "$capture_review"
  bundle=$(select_input source.bundle manager-inspections-c7b44ed.bundle 5119183 "$bundle_digest")
else
  [[ "$mode" == target_capture || "$mode" == archive_schema_readback ]]
fi
if [[ $# == 1 && $1 == --check-input ]]; then
  echo 'The isolated runner verified the staged input.'
  exit 0
fi
test "$#" = 0
if [[ "$mode" == reviewed_target_capture ]]; then
  test "$GITHUB_SHA" = c7b44ed1e2f3566750ba5b90950eb7954517f786 || {
    echo 'The reviewed full target capture must run on the candidate revision.'
    exit 1
  }
fi
: "${BACKUP_ENCRYPTION_PASSPHRASE:?}" "${RESTORE_ARCHIVE_VERIFY_KEY:?}" "${RESTORE_ARCHIVE_VERIFY_KEY_ID:?}"
source scripts/current429-vm-scratch.sh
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
  printf 'Inspection diagnostic finished at %s (exit %s).\n' "$stage" "$status"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
stage=launcher-syntax
node --check scripts/restore-isolated-event-owner-schema.mjs
node --check scripts/inspection-digest-predecessor.mjs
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
if [[ "$mode" == reviewed_target_capture || "$mode" == isolated_schema_check ]]; then
  stage=private-source
  cp -- "$bundle" "$work/retained-source.bundle"
  bundle="$work/retained-source.bundle"
  printf '%s  %s\n' "$bundle_digest" "$bundle" | sha256sum --check --status
  candidate="$work/inspection-candidate"
  git clone --quiet --no-checkout --no-hardlinks --local "$GITHUB_WORKSPACE" "$candidate" >>"$log" 2>&1
  git -C "$candidate" bundle verify "$bundle" >>"$log" 2>&1
  git -C "$candidate" fetch --no-tags "$bundle" HEAD >>"$log" 2>&1
  test "$(git -C "$candidate" rev-parse FETCH_HEAD)" = c7b44ed1e2f3566750ba5b90950eb7954517f786
  git -C "$candidate" -c advice.detachedHead=false checkout --detach FETCH_HEAD >>"$log" 2>&1
  test "$(git -C "$candidate" rev-parse 'HEAD^{tree}')" = 9b302b640d5a68c1a0a734f55b1eb2ec5b816f7d
  (cd "$candidate"; env -u GH_TOKEN -u BACKUP_ENCRYPTION_PASSPHRASE -u RESTORE_ARCHIVE_VERIFY_KEY npm ci --ignore-scripts --no-audit --no-fund) >>"$log" 2>&1
fi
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
node scripts/production-backup-rehearsal-scope.mjs source-binding >>"$log" 2>&1
echo 'The archive signature, original producer, and 235 ledger entries match.'
if [[ "$mode" == archive_schema_readback ]]; then
  stage=authenticated-schema-readback
  node scripts/retained-digest-archive-readback.mjs >"$work/schema-readback.json" 2>>"$log"
  seal_report "$work/schema-readback.json" schema-readback.cms
  exit 0
fi
stage=postgres
docker pull "$image" >>"$log" 2>&1
container_id="$(docker run -d --name "$container" --tmpfs /var/lib/postgresql/data:rw,size=1g \
  -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=postgres -e PGPASSWORD=postgres \
  "$image" postgres -D /etc/postgresql -c listen_addresses='*' \
  -c shared_preload_libraries=pg_cron,pg_net,pg_stat_statements \
  -c cron.database_name="$container" -c cron.launch_active_jobs=off)"
[[ "$container_id" =~ ^[a-f0-9]{64}$ ]]
ready=false
for attempt in $(seq 1 680); do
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
if [[ "$mode" == isolated_schema_check ]]; then
  stage=restored-schema-extension-readback
  node scripts/inspection-digest-predecessor.mjs >"$work/extension-binding.json" 2>>"$log"
  seal_report "$work/extension-binding.json" extension-binding.cms
  jq -e '.differences==[]' "$work/extension-binding.json" >/dev/null
  exit 0
fi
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
if [[ "$mode" == reviewed_target_capture ]]; then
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
  capture_status=0
  node scripts/capture-staged-inspection-source.mjs "$container" "${address##*:}" >>"$log" 2>&1 || capture_status=$?
  if [[ "$capture_status" != 0 ]]; then
    if [[ -f "$work/production-migration-target-capture-refusal.json" ]]; then
      seal_report "$work/production-migration-target-capture-refusal.json" refusal.cms
    fi
    # Only the fixed correction diagnostic is exported, encrypted for this host.
    # SQL, row values, and process environments stay on the disposable disk.
    python3 scripts/inspection-safe-error.py "$log" "$work/candidate-error.json"
    seal_report "$work/candidate-error.json" candidate-error.cms
    exit "$capture_status"
  fi
  seal_report "$work/production-migration-target-capture.json" target.cms
  stage=verified-target-and-rollback
  exit 0
fi
unset intent_key
stage=measure-reconciliation
code=0
RESTORE_REHEARSAL_EXPECTED_ARCHIVE_DIGEST="$expected_archive" \
  node scripts/export-isolated-pre-reconcile-metadata.mjs >>"$log" 2>&1 || code=$?
test "$code" = 78
report="$work/target-capture-pre-reconcile-discrepancies.json"
jq -e --arg id "$GITHUB_RUN_ID" --arg sha "$expected_archive" '
  .run_id == $id and .archive_digest == $sha and
  .state == "HOLD_ROOT_DISPOSITION_BEFORE_ANY_RESOLVE_OR_UNPAUSE" and
  .resolve_performed == false and .unpause_performed == false and .target_capture_performed == false' "$report" >/dev/null
seal_report "$report" reconciliation.cms
stage=verified-reconciliation-report

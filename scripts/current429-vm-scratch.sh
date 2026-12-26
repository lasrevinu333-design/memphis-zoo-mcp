#!/usr/bin/env bash
# Sourced by the exact signed-backup workflow on the existing dedicated VM.

require_current429_unmounted() {
  local status
  if mountpoint -q -- "$1"; then
    printf 'Scratch target already mounted: %s\n' "$1" >&2
    return 1
  else
    status=$?
  fi
  # util-linux returns 32 for an existing path that is not a mountpoint.
  # Permission, path and system errors cannot establish that it is safe to bind.
  if [[ "$status" != 32 ]]; then
    printf 'Could not verify scratch mount state: %s (status %s)\n' "$1" "$status" >&2
    return 1
  fi
}

# Retained evidence is never scratch. Refuse any incomplete archive or writable mount.
require_current429_retention() {
  local retained
  retained="$(find "$1" -mindepth 1 -maxdepth 1 -name 'custodial-retained-*' -print)" || return 1
  if [[ -z "$retained" ]]; then
    [[ "$1" != /dev/mapper || ( ! -e /mnt/custodial-retained && ! -L /mnt/custodial-retained ) ]]
    return
  fi
  [[ "$retained" == /dev/mapper/custodial-retained-48992642681 ]] || return 1
  python3 -IB - "$retained" <<'CHECK'
import os,stat,sys,re
from pathlib import Path
if not __debug__:raise SystemExit(1)
root=Path('/mnt/custodial-retained')
s=root.lstat()
assert stat.S_ISDIR(s.st_mode) and s.st_uid==0 and (s.st_mode & 0o777)==0o700
assert s.st_dev==Path('/mnt/actions-runner').stat().st_dev
device=os.stat(sys.argv[1])
assert stat.S_ISBLK(device.st_mode)
identity=f'{os.major(device.st_rdev)}:{os.minor(device.st_rdev)}'
mounts=[l.split() for l in Path('/proc/self/mountinfo').read_text().splitlines()]
matching=[m for m in mounts if m[2]==identity or m[4].startswith(str(root)+'/')]
assert len(matching)==1
m=matching[0]
assert m[2]==identity and m[3]=='/' and re.fullmatch(r'/mnt/custodial-retained/\.signed-current429\.48992642681\.[A-Za-z0-9]{8}/encrypted',m[4])
assert {'ro','nodev','noexec','nosuid'}<=set(m[5].split(','))
assert m[m.index('-')+1]=='ext4'
CHECK
}

require_current429_clean_runner() {
  local pending
  require_current429_retention "$2" || {
    echo 'Cannot verify retained evidence. Check the protected read-only mount before reuse.' >&2
    return 1
  }
  pending="$(find "${1:?}" -mindepth 1 -maxdepth 1 -name '.signed-current429.*' -print -quit)" || return 1
  test -z "$pending" || { echo 'Parked or incomplete rehearsal on runner. Reconcile before reuse.' >&2; return 1; }
  pending="$(find "${2:?}" -mindepth 1 -maxdepth 1 -name 'custodial-rehearsal-*' -print -quit)" || return 1
  test -z "$pending" || { echo 'Existing encrypted rehearsal mapper. Reconcile before reuse.' >&2; return 1; }
}

require_current429_runner_identity() {
  local repo=lasrevinu333-design/memphis-zoo-mcp
  local ref=refs/heads/codex/custodial-429-rehearsal-preparation
  local expected
  case "${GITHUB_WORKFLOW_REF:-}" in
    "$repo/.github/workflows/production-backup-teton438-rehearsal.yml@$ref")
      [[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_EVENT_NAME:-} == workflow_dispatch &&
         ${GITHUB_REPOSITORY:-} == "$repo" && ${GITHUB_REPOSITORY_ID:-} == 1211694350 &&
         ${GITHUB_REF:-} == "$ref" && ${GITHUB_JOB:-} == rehearse &&
         ${GITHUB_ACTOR:-} == lasrevinu333-design && ${GITHUB_ACTOR_ID:-} == 274282025 &&
         ${GITHUB_TRIGGERING_ACTOR:-} == lasrevinu333-design ]] || return 1
      expected="custodial-438-rehearse-${GITHUB_RUN_ID:-}"
      ;;
    "$repo/.github/workflows/production-backup-migration-rehearsal.yml@refs/heads/"*) expected=custodial-foundation-zorin ;;
    *) return 1 ;;
  esac
  if [[ ${RUNNER_ENVIRONMENT:-} != self-hosted || ${RUNNER_NAME:-} != "$expected" ||
        ${GITHUB_RUN_ATTEMPT:-} != 1 || ! ${GITHUB_RUN_ID:-} =~ ^[1-9][0-9]*$ ]]; then
    echo 'Unexpected dedicated runner or run identity.' >&2
    return 1
  fi
}

require_current429_secondary_source() {
  local source
  if ! source="$(findmnt -n -o SOURCE -T /mnt/actions-runner)" || [[ "$source" != /dev/vdb1 ]]; then
    echo 'Could not verify the dedicated runner disk.' >&2
    return 1
  fi
}

require_current429_docker_root() {
  local root
  if ! root="$(docker info --format '{{.DockerRootDir}}')" || [[ "$root" != /mnt/docker ]]; then
    echo 'Docker is unavailable or its data directory differs from /mnt/docker.' >&2
    return 1
  fi
}

require_current429_idle_runner() {
  local unit running
  require_current429_clean_runner /mnt/actions-runner /dev/mapper || return 1
  require_current429_unmounted /mnt/docker || return 1
  require_current429_unmounted /var/lib/containerd || return 1
  for unit in docker.service docker.socket containerd.service; do
    systemctl is-active --quiet "$unit" ||
      { printf 'VM service %s is inactive.\n' "$unit" >&2; return 1; }
  done
  require_current429_docker_root || return 1
  running="$(docker ps -q)" || { echo 'Cannot inventory running containers.' >&2; return 1; }
  test -z "$running" ||
    { echo 'The VM has a running container. Scratch cannot replace its engine mounts.' >&2; return 1; }
}

# Check command status separately from output. A failed probe can print a
# plausible value or no value at all. Neither establishes a safe workspace.
require_current429_scratch_storage() {
  local target workspace root usage available swap config refused=0
  require_current429_secondary_source || return 1
  if ! target="$(findmnt -n -o TARGET -T /mnt/actions-runner)" || [[ "$target" != /mnt ]] ||
     ! workspace="$(stat -c %d /mnt/actions-runner)" || ! root="$(stat -c %d /)" ||
     [[ ! "$workspace" =~ ^[0-9]+$ || ! "$root" =~ ^[0-9]+$ || "$workspace" == "$root" ]]; then
    echo 'Runner workspace is not verified on the dedicated secondary disk.' >&2
    return 1
  fi
  require_current429_idle_runner || refused=1
  if ! usage="$(LC_ALL=C df -B1 --output=avail /mnt/actions-runner)" ||
     [[ ! "$usage" =~ ^[[:blank:]]*Avail[[:blank:]]*$'\n'[[:blank:]]*([0-9]+)$ ]]; then
    echo 'Cannot measure VM scratch space.' >&2
    refused=1
  else
    available="${BASH_REMATCH[1]}"
    if ! test "$available" -ge 68719476736; then
      printf 'Insufficient VM scratch space: %s bytes available, 68719476736 required.\n' "$available" >&2
      refused=1
    fi
  fi
  if ! swap="$(swapon --noheadings --show=TYPE)"; then
    echo 'Cannot verify VM swap state.' >&2
    refused=1
  elif [[ -n "$swap" ]]; then
    echo 'The rehearsal VM has active swap.' >&2
    refused=1
  fi
  if ! config="$(containerd config dump)" || ! grep -Fx "root = '/var/lib/containerd'" >/dev/null <<<"$config"; then
    echo 'Cannot verify the expected containerd data directory.' >&2
    refused=1
  fi
  return "$refused"
}

# Reuse the Storage verifier's memory floor. A completed download and a
# restart of the engines can each change the memory available to the job.
require_current429_restore_memory() {
  if ! node --input-type=module <<'NODE'
import {requirePinnedPgRestoreMemory} from './scripts/run-official-local-storage-rehearsal.mjs';
requirePinnedPgRestoreMemory('immutable-private-fresh-postgres', observed => {
  if (!observed.floor_met) console.error(JSON.stringify(observed));
});
NODE
  then
    echo 'Cannot confirm sufficient VM memory for the Storage verifier.' >&2
    return 1
  fi
}

# Report both failures before download. Neither the free space nor the
# memory needed for a new run is required to verify cleanup of a prior run.
verify_current429_vm_ready() {
  local refused=0
  require_current429_runner_identity || return 1
  require_current429_scratch_storage || refused=1
  require_current429_restore_memory || refused=1
  return "$refused"
}

# A bind mount has the same device and inode as its source directory.
# Checking the filesystem alone would accept swapped or shared directories.
require_current429_scratch_directories() {
  local volume workspace dir identity
  local -A ids=() seen=()
  volume="$(LC_ALL=C stat -Lc %r:%F "/dev/mapper/$vm_mapper")" || return 1
  [[ "$volume" =~ ^([1-9][0-9]*):block\ special\ file$ ]] || return 1
  volume="${BASH_REMATCH[1]}"
  workspace="$(stat -c %d /mnt/actions-runner)" || return 1
  [[ "$workspace" =~ ^[0-9]+$ && "$workspace" != "$volume" ]] || return 1
  for dir in docker containerd work process-tmp; do
    identity="$(LC_ALL=C stat -c %d:%i:%F "$vm_mount/$dir")" || return 1
    [[ "$identity" =~ ^[0-9]+:[1-9][0-9]*:directory$ && "${identity%%:*}" == "$volume" ]] || return 1
    [[ -z "${seen[$identity]:-}" ]] || return 1
    seen[$identity]=1
    ids[$dir]="$identity"
  done
  identity="$(LC_ALL=C stat -c %d:%i:%F /mnt/docker)" || return 1
  [[ "$identity" == "${ids[docker]}" ]] || return 1
  identity="$(LC_ALL=C stat -c %d:%i:%F /var/lib/containerd)" || return 1
  [[ "$identity" == "${ids[containerd]}" ]]
}

require_current429_bound_storage() {
  local all
  require_current429_docker_root || return 1
  if ! all="$(docker ps -aq)" || [[ -n "$all" ]]; then
    echo 'Could not confirm an empty Docker inventory on scratch.' >&2
    return 1
  fi
  if ! require_current429_scratch_directories; then
    echo 'Cannot verify the exact engine, work and temporary directories on isolated scratch.' >&2
    return 1
  fi
  require_current429_restore_memory || return 1
}

open_current429_vm_scratch() {
  verify_current429_vm_ready || return 1
  ulimit -c 0

  vm_scratch="$(mktemp -d /mnt/actions-runner/.signed-current429."$GITHUB_RUN_ID".XXXXXXXX)"
  vm_mapper="custodial-rehearsal-$GITHUB_RUN_ID"
  vm_mount="$vm_scratch/encrypted"
  mkdir -m 700 "$vm_mount"
  test ! -e "/dev/mapper/$vm_mapper"
  truncate -s 48G "$vm_scratch/volume"
  vm_loop="$(sudo -n losetup --find --show --nooverlap "$vm_scratch/volume")"
  [[ "$vm_loop" =~ ^/dev/loop[0-9]+$ ]]
  sudo -n cryptsetup open --type plain --cipher aes-xts-plain64 --key-size 512 \
    --key-file /dev/urandom "$vm_loop" "$vm_mapper"
  vm_mapper_open=true
  sudo -n mkfs.ext4 -q -F -E nodiscard "/dev/mapper/$vm_mapper"
  sudo -n mount -o nodev,nosuid "/dev/mapper/$vm_mapper" "$vm_mount"
  vm_mount_open=true
  sudo -n install -d -m 0700 "$vm_mount/docker" "$vm_mount/containerd"
  sudo -n install -d -m 0700 -o "$(id -u)" -g "$(id -g)" "$vm_mount/work" "$vm_mount/process-tmp"

  vm_docker_displaced=true
  sudo -n systemctl stop docker.socket docker.service containerd.service
  sudo -n mount --bind "$vm_mount/docker" /mnt/docker
  vm_docker_bound=true
  sudo -n mount --bind "$vm_mount/containerd" /var/lib/containerd
  vm_containerd_bound=true
  sudo -n systemctl start containerd.service docker.socket docker.service
  require_current429_bound_storage || return 1
  export RUNNER_TEMP="$vm_mount/work" TMPDIR="$vm_mount/process-tmp"
}

close_current429_vm_scratch() {
  if test "${vm_docker_displaced:-false}" = true; then
    sudo -n systemctl stop docker.socket docker.service containerd.service || return 1
  fi
  if test "${vm_docker_bound:-false}" = true; then
    sudo -n umount /mnt/docker || return 1
  fi
  if test "${vm_containerd_bound:-false}" = true; then
    sudo -n umount /var/lib/containerd || return 1
  fi
  if test "${vm_mount_open:-false}" = true; then
    sudo -n umount "$vm_mount" || return 1
  fi
  if test "${vm_mapper_open:-false}" = true; then
    sudo -n cryptsetup close "$vm_mapper" || return 1
    test ! -e "/dev/mapper/$vm_mapper" || return 1
  fi
  if test -n "${vm_loop:-}"; then
    sudo -n losetup -d "$vm_loop" || return 1
  fi
  if test -n "${vm_scratch:-}"; then
    rm -f -- "$vm_scratch/volume" || return 1
    rmdir -- "$vm_mount" "$vm_scratch" || return 1
  fi
  if test "${vm_docker_displaced:-false}" = true; then
    sudo -n systemctl start containerd.service docker.socket docker.service || return 1
    require_current429_unmounted /mnt/docker || return 1
    require_current429_unmounted /var/lib/containerd || return 1
    require_current429_docker_root || return 1
  fi
}

# Also called by a separate workflow step if the main shell is interrupted.
# Never delete an interrupted import or close a key based on a path alone.
verify_current429_vm_restored() {
  require_current429_runner_identity || return 1
  require_current429_secondary_source || return 1
  require_current429_idle_runner
}

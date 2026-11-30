set -eu
test "$RUNNER_NAME" = custodial-foundation-zorin
printf 'runner backing: '; findmnt -n -o SOURCE,TARGET -T /mnt/actions-runner
printf 'bytes available: '; df -B1 --output=avail /mnt/actions-runner | tail -1
printf 'swap devices: '; swapon --noheadings --show=TYPE | wc -l
for unit in docker.service docker.socket containerd.service; do printf '%s %s\n' "$unit" "$(systemctl is-active "$unit" || true)"; done
for point in /mnt/docker /var/lib/containerd; do findmnt -n -o SOURCE,TARGET -T "$point"; done
docker info --format 'DockerRootDir={{.DockerRootDir}}' || true
docker ps -a --format '{{.Names}} {{.Status}}' || true
containerd config dump | awk '/^root =/{print; found=1} END{if(!found)print "containerd root not reported"}'
lsblk -n -o NAME,TYPE,MOUNTPOINT | awk '/custodial-rehearsal|signed-current429/ {print}'

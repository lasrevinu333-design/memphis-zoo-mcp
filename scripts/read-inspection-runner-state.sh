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
# Report only fixed data-port metadata. The input bytes and admin port are private.
intake=/dev/virtio-ports/org.memphiszoo.custodial.files
printf 'intake port device: '
stat -L -c '%F %a %U:%G major:minor=%t:%T' "$intake" || true
printf 'intake kernel driver: '
awk '$2 ~ /^virtio-ports/ {print $1, $2; seen=1} END {if (!seen) print "absent"}' /proc/devices
printf 'intake inbox: '
stat -c '%a %U:%G' /run/custodial-file-inbox || true
systemctl show custodial-file-inbox.service -p ActiveState -p SubState -p Result -p ExecMainStatus -p NRestarts -p DeviceAllow
journalctl -u custodial-file-inbox.service --since='30 min ago' -n 20 -o cat --no-pager 2>/dev/null |
  awk '/^WARNING:root:Transfer refused \((PermissionError|BlockingIOError|OSError|ValueError)\)$/ {seen[$0]=1} END {for (k in seen) print k}'

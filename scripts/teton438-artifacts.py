"""Unpack only the two original GitHub foundation archives in a new private staging directory."""
import hashlib
import io
import os
import stat
import sys
import zipfile
from pathlib import Path

LIMIT = 32 * 1024**2
RECEIPT = 'current429-production-migration-commit-'
FILES = {
    'rehearsal': {'production-backup-migration-rehearsal.jsonl',
                  'production-backup-migration-rehearsal-attestation.json', 'current429-vm-cleanup.json'},
    'apply': {'current429-apply-receipt.jsonl'} |
             {RECEIPT + name + '.json' for name in ('attempt', 'acknowledged', 'readback', 'verified')},
}


def require(ok):
    if not ok:
        raise ValueError('Unverified foundation archive')


def private(info):
    require(info.st_uid == os.getuid() and not info.st_mode & 0o077)


def unpack(role, source, digest, size, output):
    names = FILES[role]
    for directory in (source.parent, output):
        info = directory.lstat()
        require(stat.S_ISDIR(info.st_mode))
        private(info)
    fd = os.open(source, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(fd)
        private(info)
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size == size < LIMIT)
        data = stream.read(size + 1)
    require(len(data) == size and hashlib.sha256(data).hexdigest() == digest)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = archive.infolist()
        require(len(members) == len(names) and set(archive.namelist()) == names)
        require(sum(i.file_size for i in members) <= LIMIT)
        for member in members:
            require(member.orig_filename == member.filename and 0 < member.file_size < LIMIT)
            require(stat.S_IFMT(member.external_attr >> 16) in (0, stat.S_IFREG))
            require(not member.flag_bits & 1)
            raw = archive.read(member)
            require(len(raw) == member.file_size)
            with (output / member.filename).open('xb') as file:
                file.write(raw)


if __name__ == '__main__':
    os.umask(0o077)
    try:
        _, kind, path, expected, length, destination = sys.argv
        unpack(kind, Path(path), expected, int(length), Path(destination))
    except Exception:
        sys.exit('Foundation archive refused')

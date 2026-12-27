#!/bin/sh
set -eu

if [ "$#" -ne 3 ]; then
    echo "usage: $0 FIRECRACKER KERNEL OUTPUT_DIR" >&2
    exit 2
fi

repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
firecracker=$(realpath -- "$1")
kernel=$(realpath -- "$2")
output=$(realpath -m -- "$3")
mkdir -p -- "$output/rootfs/sbin" "$output/rootfs/bin" "$output/rootfs/dev" \
    "$output/rootfs/proc" "$output/rootfs/workspace"
cc -static -O2 -std=c11 -Wall -Wextra -Werror "$repo/src/guest-agent.c" \
    -o "$output/rootfs/sbin/tryacct-agent"
printf 'int main(void){return 0;}\n' > "$output/guest-true.c"
cc -static -O2 "$output/guest-true.c" -o "$output/rootfs/bin/true"
cc -static -O2 -std=c11 -Wall -Wextra -Werror "$repo/src/guest-sleep5.c" \
    -o "$output/rootfs/bin/sleep5"
truncate -s 128M "$output/rootfs.ext4"
mkfs.ext4 -q -F -d "$output/rootfs" "$output/rootfs.ext4"
python3 - "$firecracker" "$kernel" "$output/rootfs.ext4" "$output/manifest.json" <<'PY'
import hashlib
import json
from pathlib import Path
import sys

paths = dict(zip(('firecracker', 'kernel', 'rootfs'), map(Path, sys.argv[1:4])))
pins = {name: {'path': str(path), 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
        for name, path in paths.items()}
Path(sys.argv[4]).write_text(json.dumps(pins, indent=2) + '\n')
PY
echo "$output/manifest.json"

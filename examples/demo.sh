#!/bin/sh
# Run the supervisor sequence. Ledgers remain in $XDG_STATE_HOME/tryacct/attempts.
set -u
repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
scratch=$(mktemp -d)
workspace="demo-$$"
server_pid=
failed=0
cleanup() {
    if [ -n "$server_pid" ]; then kill "$server_pid" 2>/dev/null || :; wait "$server_pid" 2>/dev/null || :; fi
    "$repo/tryacct" drop "$workspace" >/dev/null 2>&1 || :
    rm -rf -- "$scratch"
}
trap cleanup EXIT HUP INT TERM
step() {
    label=$1 expected=$2
    shift 2
    "$@"
    code=$?
    printf '%s exit code: %s (expected %s)\n' "$label" "$code" "$expected"
    if [ "$code" -ne "$expected" ]; then failed=1; fi
}

cd "$repo" || exit 1
step build 0 make
step probe 0 ./tryacct probe
cd "$scratch" || exit 1
step normal 0 "$repo/tryacct" run --timeout 10 -- /bin/sleep 1
cp tryacct-ledger.json normal.json
step orphan 6 "$repo/tryacct" run --timeout 10 -- "$repo/fixtures/orphan-server.sh"
cp tryacct-ledger.json orphan.json
mkdir source
printf 'original\n' > source/data.txt
step fork 0 "$repo/tryacct" fork source --name "$workspace"
step workspace 0 "$repo/tryacct" run --workspace "$workspace" -- /bin/sh -c 'printf "changed\n" > data.txt'
cp tryacct-ledger.json workspace.json
if [ "$(cat source/data.txt)" = original ]; then
    printf 'source unchanged exit code: 0\n'
else
    printf 'source unchanged exit code: 1\n'
    failed=1
fi
step report 0 "$repo/tryacct" report workspace.json
step compare 0 "$repo/tryacct" compare normal.json workspace.json

if [ -n "${TRYACCT_MICROVM_CONFIG:-}" ]; then
    guest_probe=$("$repo/tryacct" probe)
    if printf '%s\n' "$guest_probe" | grep -q '"microvmAvailable":true'; then
        guest_rootfs=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["rootfs"]["path"])' "$TRYACCT_MICROVM_CONFIG")
        if [ -z "$guest_rootfs" ]; then
            printf 'guest image manifest exit code: 1 (expected 0)\n'
            failed=1
        else
            for guest_exe in /sbin/tryacct-agent /bin/true /bin/sleep5; do
                if debugfs -R "stat $guest_exe" "$guest_rootfs" 2>/dev/null | grep -q '^Inode:'; then
                    printf 'guest image %s exit code: 0 (expected 0)\n' "$guest_exe"
                else
                    printf 'guest image %s exit code: 1 (expected 0)\n' "$guest_exe"
                    failed=1
                fi
            done
        fi
        step microvm-success 0 "$repo/tryacct" run --backend microvm --workspace "$workspace" --timeout 10 -- /bin/true
        step microvm-timeout 124 "$repo/tryacct" run --backend microvm --workspace "$workspace" --timeout 2 -- /bin/sleep5
    else
        printf 'microVM required but unavailable: %s\n' "$guest_probe"
        failed=1
    fi
else
    printf 'microVM unavailable: set TRYACCT_MICROVM_CONFIG to a pinned guest manifest to enable the guest demonstration.\n'
fi

cd "$repo/dashboard" || exit 1
step dashboard-build 0 npm run build
cd "$repo" || exit 1
port=${TRYACCT_DEMO_PORT:-8787}
./tryacct serve --port "$port" > "$scratch/server.log" 2>&1 &
server_pid=$!
ready=0
count=0
while [ "$count" -lt 30 ]; do
    if ! kill -0 "$server_pid" 2>/dev/null; then break; fi
    if curl -fsS "http://127.0.0.1:$port/api/probe" > "$scratch/probe.json" 2>/dev/null; then ready=1; break; fi
    count=$((count+1))
    sleep 0.2
done
if [ "$ready" -eq 1 ]; then
    step dashboard-overview 0 curl -fsS -o "$scratch/index.html" "http://127.0.0.1:$port/"
    step dashboard-attempts 0 curl -fsS -o "$scratch/attempts.json" "http://127.0.0.1:$port/api/attempts"
    step dashboard-archive-match 0 python3 -c 'import json,sys; a=json.load(open(sys.argv[1])); b=json.load(open(sys.argv[2])); raise SystemExit(0 if any(x["attemptId"]==a["attemptId"] for x in b) else 1)' "$scratch/normal.json" "$scratch/attempts.json"
    printf 'dashboard URL: http://127.0.0.1:%s (HTTP checks passed; open with ./tryacct serve)\n' "$port"
else
    printf 'dashboard HTTP check exit code: 1\n'
    cat "$scratch/server.log"
    failed=1
fi
step drop 0 ./tryacct drop "$workspace"
printf 'demo exit code: %s\n' "$failed"
exit "$failed"

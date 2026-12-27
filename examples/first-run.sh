#!/bin/sh
set -u
make
./tryacct probe
./tryacct run --timeout 10 -- ./fixtures/orphan-server.sh
printf 'exit:%s\n' "$?"
./tryacct report tryacct-ledger.json
./tryacct serve

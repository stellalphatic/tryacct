# Live demo

From the repository root, build the dashboard and run the full supervisor sequence:

```sh
cd dashboard && npm run build && cd ..
./examples/demo.sh
./tryacct serve
```

This lab host has a scratch copy of `make` rather than a system installation. For the measured setup on this host, run `export PATH=/home/rizwan/Documents/Codex/2026-12-27/this-is-the-pat-token-github/work/make-local/usr/bin:$PATH` before the commands above. Set `XDG_STATE_HOME` to a writable state directory and `TRYACCT_MICROVM_CONFIG` to the pinned manifest before the script if you want the archived records and guest run in that state directory. On a normal Ubuntu development host, install `make` through the system package manager.

Open <http://127.0.0.1:8787>. Use Overview to see the CLI attempts after Refresh. Open an attempt to inspect its ledger, trace, process events, and measured charts. New run accepts an argv array; start `/bin/sleep 2` to watch the live memory chart update, then open its archived ledger and trace. Compare two process attempts; a mixed backend or measurement method is refused. Host probe shows the current capabilities and disables the microVM choice when unavailable. The server binds to `127.0.0.1` by default.

`examples/demo.sh` prints the exit code for each step. The normal run exits 0, the orphan fixture exits 6 with a `leftover-reap` trace event, and the workspace source remains `original` after the copy changes. `report` and `compare` print measurements or `unknown`. Ledgers and traces remain archived in `$XDG_STATE_HOME/tryacct/attempts` or `~/.local/state/tryacct/attempts` after the script removes its temporary workspace.

For a live guest demonstration, configure `TRYACCT_MICROVM_CONFIG` as described in [microvm.md](microvm.md) before running the script. The pinned guest image must contain `/bin/true` and `/bin/sleep5`; the latter must run longer than one second. The script expects guest success exit 0 and timeout exit 124. If a capability is unavailable, say: **“This host does not provide that capability to this user; TryAcct reports the reason and uses only the recorded available backend.”** The microVM path never runs the guest command on the host.

The sequence demonstrates fork, exec, and wait through process supervision; process groups, signals, and reaping through the orphan fixture; copy-on-write files or full copying through the workspace; cgroup accounting only where a delegated child cgroup is available; and `/proc` sampling plus memory PSI through probe and traces. Explain that RSS includes shared pages and is distinct from anonymous memory, which is `unknown` without cgroup `memory.stat`. Describe the guest boundary only after a successful live microVM run, using its archived guest ledger as evidence. Process supervision and cgroup limits are resource control, not a security sandbox.

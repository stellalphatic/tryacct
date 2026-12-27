# Design

`tryacct run` is the source of truth. It creates a new process group, becomes a child subreaper with `PR_SET_CHILD_SUBREAPER`, forks, gates the child before `execvp`, and samples its process group every 200 ms. If a writable child cgroup is available, the parent sets requested limits and attaches the child before releasing the gate. Otherwise it uses `/proc` sampling and final `wait4` rusage, records `proc-rusage` with enforcement `none`, or fails if `--require-cgroup` was passed. Timeout sends SIGTERM, then SIGKILL. Remaining group members are reaped and cause exit 6. Cgroup lifecycle uses `memory.max`, `cpu.max`, `pids.max`, `cpu.stat`, `memory.current`, and `memory.peak` where available.

Admission control reads `/proc/meminfo` MemAvailable and `/proc/pressure/memory` `some avg10`. It refuses a run if available memory is below a 256 MiB reserve plus the requested memory limit, or memory PSI is at least 50%. Refusal exits 3 with a ledger. These fixed thresholds are a conservative lab policy, not a guarantee of admission safety.

`fork` stores workspaces under the XDG state directory. It attempts `FICLONE` for each regular file and falls back to a full copy. Source files are never opened for writing. Overlay mounting is not yet implemented. Symbolic links are copied as links; special files are rejected. `drop` accepts only simple workspace names and removes that workspace tree.

Every run writes a ledger and trace in its working directory and copies them to the state directory. The dashboard server lists those archived records and starts the same binary with an argv array. Browser timers only display elapsed UI time; CPU and memory charts use trace samples. The browser never calculates kernel counters.

The microVM command path never falls back to host execution. It writes `infra-error` while the external runtime integration is unfinished. See [microVM](microvm.md).

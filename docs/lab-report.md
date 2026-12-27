# Operating Systems lab report — 2026-12-27

## Environment

Host: HP EliteBook 845 G7, x86_64. Kernel: `7.0.0-48-generic`. Distribution: Ubuntu 26.04 LTS. Date: 2026-12-27. KVM API version: 12. Cgroup v2 is mounted, but this user has no delegated memory/CPU controller subtree. Firecracker v1.18.0 ran successfully through `/dev/kvm` outside the Codex filesystem sandbox.

The live VM used the official Firecracker v1.18.0 x86_64 release tarball, verified against its published SHA-256 `1ac8eec866dd5eea14efecf6323e22b23eea24054545338a5b34bc5bca6623cd`. The extracted binary pin was `b33f46cd6d88834cf6a4f8d184f08f219809c636236bffd286d233a60602a2ba`; the official CI `vmlinux-6.1.188` kernel pin was `9cb9fd35172f639bbdf0ccde6274e0a13175efb8278117fc5d1b0db1f039afef`. The documented smoke-image build script generated rootfs pin `e48fc6760e26a77a0f4bcd9eaa8bb708f4eb5e03b8930fa15980d5a39f3d3338`. The timeout test used a separate rootfs that also contained `/bin/sleep5`, pinned to `41de734b89cf393cdc67eec3cde3c893bde717fc341de97f212f39bf6118168c`.

## Concepts and demonstrations

1. **fork/exec/wait:** The process I/O fixture exited 0; its trace contained start, exec, process samples, and exit. The runner gated the child until cgroup attachment was attempted.
2. **Process groups, signals, and reaping:** The orphan fixture produced a `leftover-reap` event, one leftover, and runner exit 6. Its leader had exited before cleanup.
3. **Workspace isolation:** Reflink and overlay were unavailable here, so `fork` selected `copy`. Changing the workspace file to `changed` left the source file at `original`; `drop` removed the workspace.
4. **Cgroup accounting:** `probe.cgroupWritable=false`. The process attempt used `proc-rusage` with enforcement `none`; `--require-cgroup` returned `infra-error`/4. No claim of enforced limits is made.
5. **`/proc` and PSI:** Process samples included PID, PPID, command, and RSS. At the sampled time, `/proc/meminfo` reported `MemAvailable: 16022072 kB`, and memory PSI `some avg10=0.00`.
6. **RSS versus anonymous memory:** The process I/O fixture had sampled peak RSS 9,842,688 bytes. Cgroup `memory.stat anon` was unavailable, so `anonMemoryBytes=null`. RSS cannot be treated as private anonymous memory.
7. **Guest/host boundary:** The guest rootfs contained a static `/bin/true` and `/sbin/tryacct-agent`. The pinned Firecracker guest returned status `ok`/0 and guest-agent CPU and peak RSS metrics. The timeout test ran guest `/bin/sleep5` with a one-second limit, returned 124, emitted `timeout`, and left no Firecracker process. The host never executed either guest command.

## Measured attempts

| Attempt ID | Backend | Method | Wall ms | CPU ns | Peak memory bytes | I/O read / write bytes | Notes |
|---|---|---|---:|---:|---:|---:|---|
| `1798383843155-199575` | microvm | microvm-runtime | 1,089 | 1,503,000 | 589,824 | null / null | `/bin/true`, status ok, built by documented smoke-image script |
| `1798383844525-199599` | microvm | microvm-runtime | 1,051 | null | null | null / null | `/bin/sleep5`, timeout 124, VMM reaped |
| `1798383267171-191515` | process | proc-rusage | 614 | 28,559,000 | 9,842,688 | 8,192 / 4,194,304 | `dd` 4 MiB plus sleep; three samples, no cgroup enforcement |
| `1798383279704-191734` | process | proc-rusage | 205 | 2,394,000 | 0 sampled | 0 / 0 | orphan fixture, one leftover, exit 6 |

## Checks not run or features unavailable

- **Cgroup memory/CPU/PID enforcement and OOM event:** Not run live. The current user scope allowed an empty child cgroup, but its child had no `memory.max`; a temporary `systemd-run --user` unit with `Delegate=yes` could not move its process or enable controllers (`I/O error`). Noninteractive sudo was unavailable. The cgroup parser and event path are implemented, but enforcement and OOM need a host with a writable delegated subtree.
- **Overlay mount:** Not run live. `probe.overlay=false` on this host, so the workspace test exercised the full-copy fallback. Overlay mount and teardown need a host with mount permission.
- **Guest I/O bytes and periodic guest samples:** Not implemented; the ledger reports null guest I/O and zero guest samples. The VM result uses the guest agent's `wait4` CPU and peak RSS only.

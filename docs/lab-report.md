# Operating Systems lab report — 2026-12-27

## Environment and commands run

Host: HP EliteBook 845 G7, x86_64, Ubuntu 26.04 LTS, kernel `7.0.0-48-generic`. KVM API version 12. The local shell lacked `make`, so the Ubuntu `make` package was extracted into a scratch directory and added to `PATH` without installing a system package. `make` built the C runner, `make test` passed 11 runner tests, and `cd dashboard && npm run build && npm test` passed four dashboard tests when localhost binding was available. The README first-run `/bin/echo hello` returned 0 and its `report` printed measured CPU and memory; the orphan command returned 6. `./examples/demo.sh` exited 0 with a pinned guest manifest and a scratch `XDG_STATE_HOME`.

The live VM used the official Firecracker v1.18.0 x86_64 release tarball, verified against its published SHA-256 `1ac8eec866dd5eea14efecf6323e22b23eea24054545338a5b34bc5bca6623cd`. Its binary pin was `b33f46cd6d88834cf6a4f8d184f08f219809c636236bffd286d233a60602a2ba`; the Firecracker CI `vmlinux-6.1.188` kernel pin was `9cb9fd35172f639bbdf0ccde6274e0a13175efb8278117fc5d1b0db1f039afef`. The smoke rootfs built by `scripts/build-smoke-guest.sh` was pinned to `e48fc6760e26a77a0f4bcd9eaa8bb708f4eb5e03b8930fa15980d5a39f3d3338`. The final demo used a separate local rootfs containing `/bin/true` and `/bin/sleep5`, pinned to `41de734b89cf393cdc67eec3cde3c893bde717fc341de97f212f39bf6118168c`. Images were not committed.

The final demo probe, run outside the restricted Codex sandbox with that manifest, returned:

```json
{"linux":true,"cgroupV2":true,"cgroupWritable":false,"reflink":false,"overlay":false,"copy":true,"memoryPeak":false,"memoryPsi":true,"kvm":true,"firecracker":true,"microvmAvailable":true,"microvmReason":"pinned Firecracker guest ready","dashboard":"build with npm run build in dashboard"}
```

Without the manifest and KVM access inside the restricted sandbox, the probe reported `microvmAvailable=false` with `TRYACCT_MICROVM_CONFIG is unset`; a separate bad-pin test reported a SHA-256 mismatch. Neither path executed the guest command on the host.

## Final demo results

The script built, probed, ran a normal command, observed orphan exit 6, forked a workspace, verified that changing `data.txt` in the workspace left the source at `original`, printed a report and compare delta, completed guest success and timeout runs, built the dashboard, checked its HTTP overview and attempts endpoints, and dropped the workspace. Every step returned its expected exit code. The orphan trace contained `leftover-reap` and recorded one leftover. The workspace printed `overlay mount unavailable; using copy fallback` and its ledger recorded `workspaceBackend=copy`.

| Archived attempt ID | Backend and result | Wall ms | CPU ns | Peak memory bytes | I/O read / write bytes | Method and workspace |
|---|---|---:|---:|---:|---:|---|
| `1798387096281-342450` | process, ok/0 | 1,023 | 7,767,000 | 8,056,832 | 0 / 0 | `proc-rusage`, none |
| `1798387097330-342454` | process, leftovers/6 | 206 | 2,440,000 | 1,732,608 | 0 / 0 | `proc-rusage`, none; one reaped child |
| `1798387097702-342469` | process, workspace ok/0 | 204 | 1,239,000 | 1,732,608 | null / null | `proc-rusage`, copy; quick run ended before I/O was sampled |
| `1798387098159-342483` | microvm, ok/0 | 986 | 1,505,000 | 585,728 | null / null | `microvm-runtime`, copy; guest `/bin/true` |
| `1798387099361-342499` | microvm, timeout/124 | 1,050 | null | null | null / null | `microvm-runtime`, copy; guest `/bin/sleep5` |

The guest success trace has `start`, `exec`, and `exit`; the timeout trace has `start`, `exec`, `timeout`, and `exit`. Both are archived with the ledgers above. A process check after the timeout found no Firecracker process. The guest agent supplied CPU and peak RSS only for a completed guest command. The host VMM's RSS was not used as guest memory.

A separate crash cleanup check started guest `/bin/sleep5`, confirmed a live Firecracker process and temporary VM directory, then killed the runner with SIGKILL (exit 137). Two seconds later neither the Firecracker process nor the temporary VM directory remained. This check does not produce a completed attempt ledger because the runner was killed.

The dashboard served `http://127.0.0.1:8787` on loopback. HTTP checks returned the page, probe, and archived attempts. A headless Chrome click-through opened Overview, New run, a live `/bin/sleep 2` run with a measured memory line, its archived detail with ledger and trace links, Compare with a real delta and mixed-backend refusal, and Host probe. A fresh-state browser session showed the empty, loading, and error states and the disabled microVM control with an unavailable probe. The browser interaction passed; a human visual design review was not performed.

The final demo script also matched its normal run's archived attempt ID against the dashboard's attempts API.

## OS concepts and capability limits

- **fork/exec/wait and `/proc`:** Process traces include `start`, `exec`, process snapshots, samples, and `exit`. Final `wait4` rusage supplies CPU and leader peak RSS when sampled peaks miss a short command.
- **Process groups, signals, and reaping:** The orphan fixture returned 6 after the leftover child was signaled and reaped.
- **Copy-on-write files:** `fork` tried reflink, then overlay, then copy. The demo state's probe found reflink and overlay unavailable, so the actual workspace used a full copy. A separate scratch filesystem did support reflink; backend selection is path-dependent.
- **Cgroup accounting:** Cgroup v2 exists, but this user has no delegated memory/CPU controller subtree. The live process ledgers used `proc-rusage` and enforcement `none`. `--require-cgroup` exited 4 with archived attempt `1798386164685-309919` and an `error: cgroup unavailable` trace. Cgroup memory, CPU, PID enforcement and a known OOM event were not verified on this host.
- **PSI, RSS, and anonymous memory:** `probe.memoryPsi=true`. Process RSS and I/O were sampled from `/proc` when available; a short workspace run's I/O stayed null. Cgroup anonymous memory was unavailable and stayed null. RSS includes shared pages and is not private anonymous memory.
- **Guest boundary:** A real pinned Firecracker guest ran `/bin/true`; the guest `/bin/sleep5` timed out and the VMM was reaped. No guest network interface was configured. Guest I/O byte accounting and periodic guest samples are not implemented, so those fields remain null or zero samples. The launcher does not use Firecracker's production jailer, and the guest can alter its own command disk result.

The overlay mount and cgroup enforcement paths still need a host with the required mount and delegation permissions. GitHub Actions completed successfully for the [branch push](https://github.com/stellalphatic/tryacct/actions/runs/52137959724) and [pull request](https://github.com/stellalphatic/tryacct/actions/runs/52138017721); these jobs cover the C runner and dashboard checks, not a live KVM run.

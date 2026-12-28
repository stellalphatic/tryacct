# TryAcct: problem, design, and working

This page is the long explanation of TryAcct. It is written so a reader can learn the system from the problem through the records, without already knowing the code. Every behavior described here is implemented in the current tree. Measurements from a specific machine belong in the lab report. This page does not invent those numbers.

## The problem

A coding agent, a test script, or a person can start a command and receive only an exit code. That answer is too small.

A command can finish while a child is still running. It can use more memory than the machine can spare. It can write into the original source tree. It can look limited when no limit was applied. It can look isolated when the command still ran on the host. An exit code reports none of that.

Correctness is a different question. Spec2Eval grades whether a task was solved. AgentTape records agent input and output. TryAcct answers a narrower operating-systems question: what happened while this one command ran, which measurements are real, and which claims the host could not support?

The operator needs four things after an attempt:

1. A final record of status, exit code, and counters.
2. A timeline that shows when those counters were sampled.
3. A clear statement of the backend, the measurement method, and whether limits were enforced.
4. An honest refusal when a requested isolation or limit was not available.

## The solution

TryAcct is a Linux attempt lab. One command is one attempt. The runner starts the command, watches the process tree, and writes two records:

- a JSON ledger with the final counters
- a JSONL trace with the timeline

A local dashboard reads those same files. The browser never calculates CPU or memory from its own timers.

The default backend is process supervision. When the current user can create a child cgroup and the needed controllers work, the runner also uses cgroup v2 for measurement and optional limits. That is resource control. It is not a security sandbox. A same-user process can still read other files and signal other processes.

The optional microVM backend launches a pinned Firecracker guest. A microVM attempt counts only when that guest actually started. If KVM, the pinned binary, the kernel, or the guest image is missing, TryAcct records an infrastructure error and does not run the command on the host.

Workspaces keep an attempt from editing the original tree. `tryacct fork` copies or overlays a source directory. A later run can change the workspace. The source should stay unchanged.

## What TryAcct is not

TryAcct does not grade a patch, score an agent, or replace a production hypervisor. It does not claim that a process run is sandboxed. It does not fill a missing counter with zero. It does not treat a Firecracker process on the host as proof that the guest command ran. It does not compare two ledgers that used different backends or different measurement methods.

Those refusals are part of the product. A smaller honest record is more useful than a complete-looking record that mixed two different measurements.

## How to run one attempt

Build the runner, probe the host, then run a command:

```sh
make
./tryacct probe
./tryacct run --timeout 10 -- /bin/sleep 1
./tryacct report tryacct-ledger.json
```

`probe` prints JSON describing what this user can do on this host. `run` writes `tryacct-ledger.json` and `tryacct-trace.jsonl` in the current directory and copies both into the state directory. `report` prints the important ledger fields. A missing counter prints as `unknown`.

The command after `--` is an argument array. TryAcct calls `execvp`. It does not pass the command through a shell. If an argument needs spaces or shell syntax, the caller must pass that argument explicitly, or invoke a shell as the command.

Useful run options:

| Option | Meaning |
|---|---|
| `--backend process` | Supervise a host process group. This is the default. |
| `--backend microvm` | Launch the pinned guest. Requires a named workspace. |
| `--workspace NAME` | Change into a workspace created by `tryacct fork`. |
| `--memory BYTES` | Memory limit in bytes. The dashboard form accepts MiB and converts it. |
| `--cpus N` | CPU quota in cores for a process run, or guest vCPU count for a microVM run. |
| `--pids N` | Process-count limit. Process backend only. |
| `--timeout SECONDS` | Stop the attempt after this many seconds. |
| `--require-cgroup` | Fail instead of falling back when cgroup setup does not work. Process backend only. |
| `--trace PATH` | Write the trace to this path. The default is `tryacct-trace.jsonl`. |

Other commands:

```text
tryacct fork SOURCE --name NAME
tryacct drop NAME
tryacct compare BEFORE.json AFTER.json
tryacct serve [--bind 127.0.0.1] [--port 8787]
```

## Where records live

Each run overwrites the current-directory ledger and trace. The archive keeps one directory per attempt:

- `$XDG_STATE_HOME/tryacct/attempts/ATTEMPT_ID/ledger.json`
- `$XDG_STATE_HOME/tryacct/attempts/ATTEMPT_ID/trace.jsonl`

If `XDG_STATE_HOME` is unset, the base is `~/.local/state`. Workspaces live under the same `tryacct` state directory. The dashboard lists the archive. A CLI run appears in the dashboard after refresh, as long as the CLI and the server used the same state directory.

The attempt ID is the runner start time in milliseconds, a hyphen, and the runner process ID. That pair is unique enough for a local lab and is also the archive directory name.

## Ledger fields

The ledger uses schema version 1.

| Field | Meaning |
|---|---|
| `attemptId` | Timestamp and process ID of the runner |
| `backend` | `process` or `microvm` |
| `status` | `ok`, `command-failed`, `timeout`, `leftovers`, `admission-refused`, or `infra-error` |
| `exitCode` | Runner exit code for this attempt |
| `measurementMethod` | `cgroup-v2`, `proc-rusage`, or `microvm-runtime` |
| `enforcement` | `cgroup-v2`, `microvm-runtime`, or `none` |
| `wallTimeMs` | Elapsed time in milliseconds |
| `cpuTimeNs` | CPU time in nanoseconds when the method can measure it |
| `peakMemoryBytes` | Peak memory for that method |
| `anonMemoryBytes` | Anonymous memory when cgroup `memory.stat` provides it |
| `ioReadBytes`, `ioWriteBytes` | I/O bytes when the kernel exposed them during the run |
| `peakPids` | Highest observed process count |
| `leftoverCount` | Children still present after the command leader exited |
| `workspace` | Workspace name, or empty when the run used the current directory |
| `workspaceBackend` | `reflink`, `overlay`, `copy`, or `none` |
| `sampleIntervalMs` | Intended sample interval. The process backend uses 200 ms. |
| `observability.sampleCount` | Number of sample records written |
| `observability.droppedSamples` | Number of sample-gap events |
| `command` | Argument array recorded for the attempt. Older ledgers may omit it. |
| `memoryLimitBytes`, `cpuLimit`, `pidsLimit`, `timeoutSeconds` | Requested limits. A limit that was not requested is JSON `null`. |

A counter that was not observed is JSON `null`. The CLI prints `unknown`. The dashboard prints `unknown`. A missing value is never drawn as zero.

Read `measurementMethod` and `enforcement` together. A process run can be measured with `/proc` while enforcement is `none`. That means TryAcct watched the command and did not apply a cgroup limit.

RSS is resident memory. It includes shared pages, so it is not private memory. Anonymous memory is reported separately only when the cgroup file provides it. Guest peak RSS comes from the guest agent's `wait4` result. Host Firecracker memory is not reported as guest memory.

## Status and exit codes

The runner exit code and the ledger status describe the same attempt from two angles.

| Exit | Status | Meaning |
|---|---|---|
| 0 | `ok` | The command succeeded and no leftover remained. |
| command code | `command-failed` | The command itself failed. |
| 3 | `admission-refused` | The host failed the memory reserve or memory-pressure check. The command did not start. |
| 4 | `infra-error` | Setup failed: workspace, cgroup requirement, trace, or microVM launch. |
| 6 | `leftovers` | The leader exited, and TryAcct found and reaped remaining children. |
| 124 | `timeout` | The timeout fired. TryAcct signaled the process group. |
| 2 | none, or no new ledger | Usage error, such as a bad option. |

A leftover takes priority over a clean command exit. The orphan fixture starts `sleep 30` in the background and lets the shell exit. TryAcct returns 6 after reaping that child. That is the demonstration that an exit code of 0 from the leader is not the whole attempt.

## Trace records

The trace is JSONL. Each line is one record.

The first record is a `header` with attempt ID, backend, sample interval, host name, and measurement method. For a process run, the header is written after the child is placed in its process group and, when possible, in its cgroup. The header method therefore matches the method the run actually used, including a fallback to `proc-rusage` if attaching the child to the cgroup failed.

A `sample` record carries a timestamp, CPU usage, current memory, peak memory, PID count, I/O bytes, and the source of each counter. Process samples are written about every 200 ms. A null field means that counter was not available at that sample. The dashboard omits null points. It does not interpolate.

A `process` record is a snapshot of one PID in the group: PID, parent PID, command name, and RSS. Each sampling pass records at most 32 process snapshots.

An `event` record marks a lifecycle point: `start`, `exec`, `timeout`, `leftover-reap`, `oom`, `sample-gap`, `admission-refused`, `error`, or `exit`. A sample gap increments `droppedSamples`.

The microVM trace has a header and lifecycle events. It has no periodic guest samples, because no guest sampler is installed. The dashboard says that periodic guest samples are unavailable and still shows the events.

A very short command can exit before a useful sample. The trace can still contain the header and events. The ledger can still contain final `wait4` counters for a process run.

## How a process run works

The source of truth is `tryacct run`.

1. The runner creates an attempt ID and opens a trace file.
2. If a workspace name was given, the runner resolves that workspace under the state directory and reads its recorded backend. A missing workspace is an infrastructure error.
3. The runner reads `MemAvailable` and memory PSI. If available memory is below a 256 MiB reserve plus the requested limit, or memory PSI `some avg10` is at least 50, the run is refused with exit 3. Those thresholds are a conservative lab policy. They are not a guarantee that the machine will stay healthy.
4. The runner tries to create a child cgroup under the current cgroup path, or under `TRYACCT_CGROUP_PARENT` when that override is set and stays inside `/sys/fs/cgroup`.
5. A usable child cgroup must expose readable `memory.current`. Requested memory, CPU, and PID limits are written before the command starts. CPU quota is written as `cpu.max` with a 100000 microsecond period. The host probe also checks that a temporary child cgroup exposes `cpu.stat`.
6. If cgroup setup fails, the default path continues with `/proc` sampling. The ledger records measurement method `proc-rusage` and enforcement `none`. `--require-cgroup` turns that failure into an infrastructure error.
7. The runner becomes a child subreaper with `PR_SET_CHILD_SUBREAPER`. A subreaper adopts orphaned descendants, so a child that outlives its parent can still be found.
8. The runner forks. The child creates a new process group and waits on a pipe. The parent places the child in that process group and, when the cgroup is usable, writes the child PID to `cgroup.procs`. If that attach fails, the run falls back to `/proc` before the command is released.
9. The parent writes the trace header with the method that will actually be used, records `start`, releases the child, and records `exec`.
10. The child changes into the workspace when one was named, then calls `execvp`.
11. While the leader is running, the parent samples the process group. With a live cgroup it reads cgroup CPU, memory, and I/O. PID count still comes from `/proc`. Without a live cgroup it reads `/proc` and later `wait4`.
12. If the gap between sampling passes exceeds 2.5 times the 200 ms interval, the trace records a sample-gap event.
13. A timeout, or SIGINT or SIGTERM to the runner, sends SIGTERM and then SIGKILL to the process group and adopted children. A live cgroup is also killed through `cgroup.kill`.
14. After the leader exits, remaining group members and adopted children are signaled and reaped. A leftover produces exit 6.
15. Final counters are written. Cgroup CPU comes from `cpu.stat`. Cgroup peak memory comes from `memory.peak`. The `/proc` path uses sampled RSS, leader `wait4` maximum RSS, and `wait4` CPU time. The larger of sampled peak RSS and leader `ru_maxrss` is kept.
16. If cgroup `memory.events` `oom_kill` increased during the run, the trace records an `oom` event.
17. The ledger and trace are written in the working directory and copied into the state directory. The child cgroup directory is removed.

The child is held behind the pipe so it cannot `exec` before the parent has placed it in the process group and cgroup. Without that gate, the first samples could miss the command or miss the limit.

## Why cgroup and /proc are different measurements

cgroup v2 can account a whole subtree, including children that `/proc` sampling might miss between passes. `memory.peak` is a kernel high-water mark. Sampled RSS is the highest sum observed at a sample. Those two numbers answer different questions, so compare refuses to subtract them.

`/proc` I/O is read from each visible process. A short-lived child can exit between samples, so process I/O can be lower than the real total. Cgroup `io.stat` is the better source when the child cgroup is live.

Probe field `cgroupWritable` means this user could create a temporary child cgroup and read its memory and CPU files. A later run can still fall back if a requested limit cannot be written or the child cannot be attached. The ledger, not the probe, is the record of what that run used.

On a host where the current user cannot create a writable child cgroup, the honest result is `proc-rusage` with enforcement `none`. Limits typed into the form are not applied in that case. The dashboard still shows the method that was recorded.

## How admission control works

Before a process command starts, TryAcct checks two host signals.

`MemAvailable` is the kernel estimate of memory that can be given to a new workload without swapping heavily. TryAcct keeps a 256 MiB reserve and adds the requested memory limit. If available memory is below that sum, the run is refused.

Memory PSI `some avg10` is the share of the last 10 seconds in which some task was stalled on memory. A value of 50 or higher refuses the run.

A refused run still writes a ledger with status `admission-refused` and exit 3. The command does not start. Compare refuses admission records because there is no completed attempt to subtract.

If `MemAvailable` or PSI cannot be read, that check is skipped. The run can still proceed. Missing admission data is not treated as a pass that the host was healthy. It is treated as a check that could not be made.

## How workspaces work

`tryacct fork SOURCE --name NAME` creates a workspace under the state directory. The source tree is never opened for writing.

The runner tries backends in this order:

1. reflink, using `FICLONE` for every regular file
2. overlay mount, with a separate upper directory and work directory
3. full copy

The workspace metadata records the backend that actually succeeded. An empty source is recorded as copy, because no file was cloned. Symbolic links are copied as links. Special files are rejected. Source paths that contain characters unsafe for an overlay mount skip straight to the later backends.

`drop` accepts only a simple workspace name, unmounts an overlay when needed, and removes that workspace. It does not accept a path.

A run with `--workspace NAME` changes into that workspace before exec. After the workspace copy is edited, the source content should stay unchanged. The demo checks that a source file still contains `original` after the workspace run writes `changed`.

A workspace protects the source tree from ordinary writes by the supervised command. It does not confine the command. A process run can still open other host paths.

## How the microVM path works

The microVM backend is a lab launcher around Firecracker v1.18.0. It does not use the Firecracker jailer. The C runner does not execute the guest command. It sets environment variables and replaces itself with the Python helper.

Before a guest starts, the launcher checks a manifest named by `TRYACCT_MICROVM_CONFIG`. The manifest pins the Firecracker binary, the guest kernel, and the rootfs by absolute path and SHA-256. It also checks KVM read and write access, the Firecracker version string, `mkfs.ext4`, `debugfs`, and the presence of `/sbin/tryacct-agent` in the rootfs.

The guest image used by the demo contains:

- `/sbin/tryacct-agent`
- `/bin/true`
- `/bin/sleep5`

The launcher requires a named workspace. It copies that workspace onto a temporary ext4 disk, writes the argument array to `.tryacct-command` on that disk, and starts Firecracker with no network device. The rootfs is read-only. The guest agent mounts the workspace disk, executes the command, writes exit status, CPU time, and peak RSS to `.tryacct-result`, then the guest reboots or exits. The host reads that result with `debugfs`.

`--memory` becomes guest memory, with a minimum of 128 MiB. `--cpus` becomes the guest vCPU count, default 1. `--pids` and `--require-cgroup` are rejected for this backend.

Guest CPU and peak RSS come from the agent after a completed command. Guest I/O, anonymous memory, peak PID count, and periodic guest samples are not implemented, so those fields stay null and the trace has no samples.

Timeout kills the Firecracker process group and records exit 124. A parent-death signal stops the virtual machine if the launcher dies. A cleanup watcher removes the temporary directory if the launcher is killed before its own cleanup runs.

If any pin or prerequisite fails, the helper writes an infrastructure-error ledger and returns 4. It does not run the command on the host. Running the command on the host and labeling it microVM would falsify the isolation claim.

The guest command runs as root inside the guest and can change the temporary disk, including the result file. The ledger is a lab record, not tamper-proof evidence against an adversarial guest.

A microVM result counts as a launched guest only when that guest actually started and the result was read back. A missing `/dev/kvm` means this backend cannot be demonstrated on that host.

## How compare works

`tryacct compare BEFORE AFTER` and the dashboard Compare view use the same rule. Both ledgers must have the same backend and the same measurement method. Neither ledger may be an admission refusal.

The printed delta is the after value minus the before value for wall time, CPU time, and peak memory. If either side is null, the delta is unknown. A negative delta means the after run was smaller. A single pair of runs is descriptive. It is not statistical evidence.

The dashboard shows both ledgers, the signed deltas, and both memory and CPU traces. Each trace is aligned to its own first sample, because the two runs usually happened at different clock times. The solid blue line is the before attempt. The dashed copper line is the after attempt.

## How the dashboard works

`tryacct serve` starts the Node.js server in `dashboard/dist/server.js`. Build it first with `npm run build` in `dashboard`. The default bind is `127.0.0.1:8787`. A non-loopback bind requires `TRYACCT_ACCESS_TOKEN`, sent as a bearer token. The dashboard is a local tool. It can start commands. Do not publish that ability without access control.

The server:

- lists archived ledgers from the state directory
- returns one ledger or trace by attempt ID
- starts the same `tryacct` binary with an argument array
- refuses a microVM run without a named workspace
- runs a fresh probe immediately before a microVM launch
- compares two ledgers and refuses mixed backends or measurement methods
- serves the learning page at `/learn.md`

Host probe is asynchronous. A successful probe may be reused for 2 seconds so Overview and New run do not each pay the full probe cost. Host probe itself requests a fresh result and shows the probe duration. A microVM launch never uses the cached answer.

The interface stores the current view in the URL. Refresh and Back restore Overview, Proofs, History, New run, Compare, Host probe, Docs, a live run, or an attempt.

Overview lists archived attempts. Filters and search narrow the table. Empty state points to New run. History lists every archived attempt with the recorded command, exit code, counters, sample counts, and workspace. A median uses only recorded values. CSV export leaves a missing counter blank. Older attempts without a stored command show `unknown`.

New run sends argv to the runner. Memory is entered in MiB. Presets fill `/bin/sleep 2`, the orphan fixture, and guest `/bin/true` when the probe says the guest is ready. The guest preset stays disabled when the probe says the guest is unavailable. A validation error stays on the form.

Overview shows the status mix, recent wall time, peak memory, and ledger CPU bars, then a wall-time trend and the attempt table. Those charts use ledger values only. A null peak or CPU time is omitted. Filters and search narrow that table.

Live run polls the in-memory run and its trace every 200 ms while the command is active. Memory, CPU, process count, and I/O charts update in place. Elapsed time uses the server clock from the run record. After the runner archives the attempt, the live status contains the ledger attempt ID, and the page offers the archived ledger and trace.

Attempt detail shows the recorded command, requested limits, ledger counters, sample counts, those same four charts, every sample, the latest process snapshot, every process snapshot, and events. Hovering a chart reads the nearest recorded sample. Download links save the same ledger and trace the page is showing.

Compare aligns both memory traces and both CPU traces to each run's first sample. Docs renders this page. Unknown stays unknown in every view. Charts omit null points.

## Architecture

```text
CLI or dashboard
        |
        v
   tryacct C runner
        |
        +-- process backend: fork, exec, wait, /proc or cgroup v2
        |
        +-- microVM backend: Python helper, pinned Firecracker guest, guest agent
        |
        v
 ledger JSON + trace JSONL
        |
        v
 state directory archives
        |
        v
 local dashboard
```

The C runner is the authority for process attempts. The Python helper is the authority for microVM attempts. The dashboard is a reader and a launcher. It does not keep a second measurement system. Spec2Eval and AgentTape sit beside TryAcct. They do not write TryAcct ledgers.

Data flow for one dashboard run:

1. The form posts an argv array to `/api/run`.
2. The server validates the array and starts `tryacct run` with `shell` disabled.
3. The runner writes the trace while the command runs.
4. The live view reads `/api/runs/ID/trace`.
5. When the runner exits, the server reads the attempt ID from the trace header and checks that the archived ledger and trace exist.
6. The detail view reads those archived files.

## Technology choices

- C11 for the runner, because the work is process control, `/proc`, cgroups, mounts, `prctl`, and `wait4`. Those interfaces are the operating system. A higher-level runtime would hide the same calls without making the record more true.
- A small Python helper for Firecracker, because the launcher needs JSON manifests, SHA-256 pins, temporary disks, `debugfs`, and process cleanup. The helper still passes the user command only to the guest disk.
- A C guest agent, because the demo rootfs needs a static init that can exec the command and write a three-field result.
- Node.js 22 for the local dashboard server, with no package dependencies. The server is a file reader and a process launcher.
- The dashboard source is copied from `.ts` files to `.js` files. The source stays valid JavaScript so the build needs no compiler.
- JSON and JSONL for records that a person and a program can both read.
- Firecracker for the optional guest boundary, because it is an external virtual machine monitor. TryAcct does not implement a hypervisor.
- System UI fonts for the dashboard, so the interface stays readable without a font download. Numbers and attempt IDs use a monospace face.

## Decisions and why

**One attempt, one ledger.** A single record is easier to audit than a hidden aggregate.

**Unknown stays unknown.** A missing kernel counter is not the same as a measured zero. Charts omit null points for the same reason.

**The child waits before exec.** The parent must place the process in its group, and in the cgroup when that is available, before the command can create children of its own.

**The runner is a subreaper.** Leftover detection depends on seeing children that outlive the leader.

**No host fallback for microVM.** The isolation claim is true only if the guest ran the command.

**Pinned guest files.** A version string alone is not enough. The launcher checks SHA-256 on every probe and run.

**Workspace order is reflink, overlay, copy.** The ledger must name the backend that succeeded, not the backend that was preferred.

**Compare refuses mixed methods.** A cgroup peak and a `/proc` RSS peak are not the same measurement.

**Admission writes a ledger.** A refused run is still an attempt record. It is not a silent skip.

**`--require-cgroup` exists.** The default fallback keeps the lab usable on a host without delegated controllers. The flag is for a demonstration that must not fall back.

**Dashboard stays local by default.** The server can start commands. Publishing it without access control would expose that ability.

**No correctness grading.** TryAcct records the attempt. Spec2Eval remains the grader.

**Probe is a capability check, not a result.** The ledger records what one run actually used.

## How to read a result

Start with status and exit code. A status of `ok` means the command exited 0 and no leftover remained. Status `leftovers` means the leader may have exited 0 and children were still found.

Then read measurement method and enforcement together. A process run with enforcement `none` was measured, and limits were not applied.

Then read peak memory with the method in mind. Cgroup `memory.peak`, sampled RSS, and guest `wait4` RSS are different quantities.

Then open the trace. Confirm that chart points come from `sample` records. Confirm that a leftover run has a `leftover-reap` event. Confirm that a timeout has a `timeout` event.

If the host probe says a capability is unavailable, the honest sentence is that this user cannot use that capability here, and TryAcct recorded the backend that was actually available.

## A short learning sequence

1. Run `./tryacct probe` and write down which capabilities are unavailable.
2. Run `/bin/sleep 1` and read the ledger. Note the measurement method.
3. Run the orphan fixture and confirm exit 6 and a leftover count.
4. Fork a small source tree, edit a file in the workspace, and confirm the source file is unchanged.
5. Open the dashboard, refresh Overview, and open the same attempts.
6. Start `/bin/sleep 2` from New run and watch the live samples.
7. Compare two process runs that used the same measurement method.
8. Try a microVM run only on a host where the probe says the pinned guest is ready.

If step 8 is unavailable, stop there and record the probe reason. Do not describe a process run as a microVM run.

## Limits that remain part of the design

- Native Windows, macOS, and WSL 1 are unsupported.
- Process and cgroup runs are not a sandbox.
- The microVM launcher is a lab launcher without the production jailer.
- Guest periodic samples and guest I/O are not implemented.
- Process I/O can miss short-lived children.
- A single compare delta is descriptive.
- Live cgroup enforcement and overlay mounting depend on the permissions of the user running TryAcct.
- The dashboard run list lives in server memory. After a server restart, an old live URL cannot be resumed. The archived ledger remains if the runner finished.
- The current-directory ledger is overwritten by the next run. The archive is the durable copy.

Read the lab report for measured runs on a specific host. Read the security note before treating any backend as isolation. Read the microVM note before building the pinned guest.

## Glossary

| Term | Meaning in TryAcct |
|---|---|
| Attempt | One supervised command and the records it produced |
| Ledger | Final JSON record for one attempt |
| Trace | JSONL timeline for one attempt |
| Process group | The leader and descendants that share one group ID, used for sampling and signals |
| Subreaper | A process that adopts orphaned descendants |
| cgroup v2 | Linux resource-control hierarchy used for optional measurement and limits |
| Enforcement | Whether a limit mechanism was actually applied |
| Measurement method | Which source produced the counters |
| Workspace | A forked copy or overlay of a source tree |
| Reflink | A copy-on-write file clone |
| Overlay | A mount that keeps writes in an upper directory |
| Pinned guest | Firecracker binary, kernel, and rootfs checked by SHA-256 |
| Unknown | The display form of a JSON null counter |

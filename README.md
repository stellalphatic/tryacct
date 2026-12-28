# TryAcct

TryAcct is a Linux attempt lab for commands run by coding agents or fixture scripts. The C11 runner supervises a process group, samples `/proc` or cgroup v2, reaps leftover children, and writes a JSON ledger plus JSONL trace. A local TypeScript dashboard reads those same records. It does not grade whether a patch is correct: [Spec2Eval](https://github.com/stellalphatic/spec2eval) handles correctness, while [AgentTape](https://github.com/waqas-rashid1/agent-tape) records agent I/O.

## Platform and current scope

Linux and WSL 2 are supported targets. Native Windows, macOS, and WSL 1 are unsupported. The process backend uses cgroup v2 when a delegated controller subtree is available. Workspace creation tries reflink, overlay, then a full copy. The optional Firecracker v1.18.0 backend requires KVM and locally pinned runtime, kernel, and guest image files; it records an infrastructure error if those are missing. See [microVM setup](docs/microvm.md) and [design](docs/design.md).

The default backend is process supervision, cgroup resource control when this user can create a child cgroup with active controllers, and a reflink or overlay workspace when available. **Cgroup limits are resource control, not a security sandbox.** A same-user process can read other host files and signal other host processes. The microVM lab launcher uses Firecracker without its production jailer. Missing counters are JSON `null`; the dashboard shows `unknown`. RSS is not private memory; cgroup `anon` is reported separately when available. If cgroup controllers are unavailable, the measurement method is `proc-rusage` and enforcement is `none`.

## Build and first run

```sh
make
./tryacct probe
./tryacct run -- /bin/echo hello
./tryacct report tryacct-ledger.json
./tryacct run --timeout 10 -- ./fixtures/orphan-server.sh; echo exit:$?
./tryacct report tryacct-ledger.json
```

The orphan fixture exits its leader while a child is alive. TryAcct returns 6 after reaping the leftover child. A normal command is `./tryacct run -- /bin/echo hello`. Each run writes `tryacct-ledger.json` and `tryacct-trace.jsonl` in the current directory and copies both into `$XDG_STATE_HOME/tryacct/attempts` or `~/.local/state/tryacct/attempts`. The latest current-directory files are overwritten by the next run; archived attempts remain distinct.

For a complete supervisor sequence, run `./examples/demo.sh`. It prints every expected exit code, checks workspace source isolation, and exercises the dashboard HTTP endpoint. See the [live demo guide](docs/demo.md) for clean-host setup. Set `TRYACCT_MICROVM_CONFIG` to the pinned manifest built by [the guest instructions](docs/microvm.md) to require both live guest checks; otherwise the script labels them unavailable. A configured but unavailable guest causes the script to fail.

## Dashboard

```sh
cd dashboard
npm run build
cd ..
./tryacct serve
```

Open <http://127.0.0.1:8787>. The long explanation of the problem, design, and working is in [docs/learn.md](docs/learn.md), and the dashboard Docs view renders that same page. The dashboard needs Node.js 22 or newer and has no package dependencies. The server binds to `127.0.0.1` by default. A non-loopback bind requires `TRYACCT_ACCESS_TOKEN`; do not expose a command-running API on an untrusted network. The browser receives ledgers, traces, probe results, and run status, never host credentials. Starting a run requires submitting the New run form. Process runs chart measured samples; guest runs show lifecycle events and explicitly say periodic guest samples are unavailable. A finished run opens its archived ledger and trace. A CLI run appears after refresh. See [dashboard details](docs/dashboard.md).

## CLI

```text
tryacct probe
tryacct fork SOURCE --name NAME
tryacct run [--backend process|microvm] [--workspace NAME] [--memory BYTES]
             [--cpus N] [--pids N] [--timeout SECONDS] [--trace PATH]
             [--require-cgroup] -- COMMAND [ARGS]
tryacct report LEDGER.json
tryacct compare BEFORE.json AFTER.json
tryacct drop NAME
tryacct serve [--bind 127.0.0.1] [--port 8787]
tryacct --help | --version
```

`compare` refuses mixed backends, mixed measurement methods, and admission refusals. A single-run delta is descriptive, not statistically significant. Unknown fields remain unknown.

## Workspace demo

```sh
mkdir source && printf 'original\n' > source/data.txt
./tryacct fork source --name trial
./tryacct run --workspace trial -- /bin/sh -c 'printf "changed\n" > data.txt'
cat source/data.txt  # original
./tryacct drop trial
```

The workspace lives in the state directory. `drop` removes only the named workspace. The example uses a shell explicitly as the command; the runner itself calls `execvp` with an argument array and does no shell interpolation.

## Tests and related work

Run `make test`, then `cd dashboard && npm run build && npm test`. GitHub Actions runs those checks on Ubuntu; live KVM is a local check when the required devices and pinned images are present. The runner tests cover process exit, timeout, I/O traces, workspace isolation, compare refusal, orphan reaping, and microVM pin failure. This host's live feature results and skipped capability checks are in the [lab report](docs/lab-report.md). See [related work](docs/related-work.md) for Microsandbox, Sandstorm, LayerFS, AgentCgroup, Cordon, and AgentRAMBench. TryAcct records attempts; it does not replace their sandboxing, workspace, or per-tool resource-control roles.

Licensed under Apache-2.0. See [LICENSE](LICENSE).

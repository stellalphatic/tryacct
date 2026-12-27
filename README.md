# TryAcct

TryAcct is a Linux attempt lab for commands run by coding agents or fixture scripts. The C11 runner supervises a process group, samples `/proc` or cgroup v2, reaps leftover children, and writes a JSON ledger plus JSONL trace. A local TypeScript dashboard reads those same records. It does not grade whether a patch is correct: [Spec2Eval](https://github.com/stellalphatic/spec2eval) handles correctness, while [AgentTape](https://github.com/waqas-rashid1/agent-tape) records agent I/O.

## Platform and current scope

Linux and WSL 2 are supported targets. Native Windows, macOS, and WSL 1 are unsupported. This 0.1.0 source tree implements the process backend and an honest unavailable path for microVM. The microVM launcher itself is **not implemented**; even with KVM, `--backend microvm` returns an infrastructure error without running the command on the host. Workspace creation attempts reflink, then copies files. Overlay mounting is **not implemented**. See [microVM status](docs/microvm.md) and [design](docs/design.md).

The default backend is process supervision, cgroup resource control when this user can create a child cgroup, and a copy-on-write reflink workspace when the filesystem permits one. **Cgroup limits are resource control, not a security sandbox.** A same-user process can read other host files and signal other host processes. Optional microVM isolation would belong to the external runtime and the host KVM setup. Missing counters are JSON `null`; the dashboard shows `unknown`. RSS is not private memory; cgroup `anon` is reported separately when available. If cgroup creation is denied, the measurement method is `proc-rusage` and enforcement is `none`.

## Build and first run

```sh
make
./tryacct probe
./tryacct run --timeout 10 -- ./fixtures/orphan-server.sh; echo exit:$?
./tryacct report tryacct-ledger.json
```

The orphan fixture exits its leader while a child is alive. TryAcct returns 6 after reaping the leftover child. A normal command is `./tryacct run -- /bin/echo hello`. Each run writes `tryacct-ledger.json` and `tryacct-trace.jsonl` in the current directory and copies both into `$XDG_STATE_HOME/tryacct/attempts` or `~/.local/state/tryacct/attempts`. The latest current-directory files are overwritten by the next run; archived attempts remain distinct.

## Dashboard

```sh
cd dashboard
npm run build
cd ..
./tryacct serve
```

Open <http://127.0.0.1:8787>. The dashboard needs Node.js 22 or newer and has no package dependencies. The server binds to `127.0.0.1` by default. A non-loopback bind requires `TRYACCT_ACCESS_TOKEN`; do not expose a command-running API on an untrusted network. The browser receives ledgers, traces, probe results, and run status, never host credentials. Starting a run requires submitting the New run form. A CLI run appears after refresh. See [dashboard details](docs/dashboard.md).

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

Run `make test`, then `cd dashboard && npm run build && npm test`. The runner tests cover process exit, timeout, trace, workspace isolation, compare refusal, orphan reaping, and microVM unavailable behavior. This host's live feature results belong in [lab report](docs/lab-report.md), not in invented charts. See [related work](docs/related-work.md) for Microsandbox, Sandstorm, LayerFS, AgentCgroup, Cordon, and AgentRAMBench. TryAcct records attempts; it does not replace their sandboxing, workspace, or per-tool resource-control roles.

Licensed under Apache-2.0. See [LICENSE](LICENSE).

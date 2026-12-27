# Ledger contract — schemaVersion 1

`attemptId` is a timestamp and process ID pair. `backend` is `process` or `microvm`. `status` is one of `ok`, `command-failed`, `timeout`, `leftovers`, `admission-refused`, or `infra-error`. `measurementMethod` is `cgroup-v2`, `proc-rusage`, or `microvm-runtime`; `enforcement` is `cgroup-v2`, `microvm-runtime`, or `none`. Other fields include `exitCode`, `leftoverCount`, `wallTimeMs`, `cpuTimeNs`, `peakMemoryBytes`, `anonMemoryBytes`, `ioReadBytes`, `ioWriteBytes`, `peakPids`, `workspace`, `workspaceBackend`, `tracePath`, `sampleIntervalMs`, and `observability.sampleCount` and `observability.droppedSamples`.

Counters are integers in the named units or JSON `null` when unavailable. The dashboard renders null as `unknown`. RSS is not private memory; `anonMemoryBytes` is separate when cgroup `memory.stat` is available. Current-directory ledgers are overwritten by the next run; archived copies are keyed by `attemptId`.

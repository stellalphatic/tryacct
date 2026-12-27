# Operating Systems lab report — measurement template

## Environment

Host kernel: ______  Distribution: ______  Date: ______  cgroup writable: ______  KVM/runtime: ______

## Concepts and demonstrations

1. **fork/exec/wait:** Trace the runner's `fork`, gated `execvp`, and `wait4` path; record command exit code: ______.
2. **Process groups, signals, and reaping:** Run the orphan fixture. Record leader exit, cleanup event, leftover count, and runner exit: ______.
3. **Copy-on-write files:** Fork a workspace, modify its copy, verify source content, and record reflink or copy backend: ______.
4. **Cgroup accounting:** Run with a writable cgroup if available. Record actual measurement method and whether limits were enforced: ______.
5. **`/proc` and PSI:** Inspect process snapshots and admission inputs. Record observed MemAvailable and PSI: ______.
6. **RSS versus anonymous memory:** Compare RSS observations with cgroup `anon` when available; note that RSS is not private memory: ______.
7. **Guest/host boundary:** Complete only after a live microVM backend has been implemented and verified. Current result: not verified.

## Measurements to fill from real runs

| Attempt ID | Backend | Method | Wall ms | CPU ns | Peak memory bytes | Leftovers | Notes |
|---|---|---|---:|---:|---:|---:|---|
| ______ | ______ | ______ | ______ | ______ | ______ | ______ | ______ |

## Checks not run or features unavailable

Record each skipped live check and its probe reason here: ______.

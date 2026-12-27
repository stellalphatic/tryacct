# Security boundary

The default backend combines process supervision, optional cgroup resource control, and workspace copy-on-write or full copying. **Cgroup limits are resource control, not a security sandbox.** A same-user process can read other host files and signal other processes. Workspace copies protect the source tree from ordinary writes but do not confine arbitrary file access.

The local dashboard binds to `127.0.0.1` by default. A non-loopback bind requires an access token, and the server executes only explicitly submitted argv arrays. Do not expose it publicly. Browser clients receive ledgers, traces, and run status, not host secrets. Avoid placing secrets in command arguments because process snapshots and records are intended for local inspection.

The optional microVM backend would depend on KVM and an external Firecracker runtime. Isolation belongs to that runtime and the host virtualization setup. This release has no guest launcher; the backend refuses instead of mislabeling a host process. If cgroup creation is denied, TryAcct measures with `wait4` and `/proc`, records `proc-rusage` and enforcement `none`. Missing counters remain JSON null; the dashboard displays `unknown`. RSS is not private memory; cgroup `anon` is separate from file cache when available.

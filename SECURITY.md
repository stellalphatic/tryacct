# Security

The default backend uses process supervision, optional cgroup resource control, and workspace reflinks, overlay mounts, or copies. It is **not a security sandbox**. A same-user command can read other files and signal other processes. Do not run untrusted commands with this backend.

The dashboard binds to loopback by default. A non-loopback bind requires `TRYACCT_ACCESS_TOKEN`, but this prototype has no TLS or user accounts. Put it behind a trusted local channel if remote access is necessary. The server validates command arrays and invokes the C runner without a shell. Do not place credentials in a command, workspace, ledger, or trace.

The optional microVM backend boots only when KVM, a pinned Firecracker runtime, kernel, and guest image validate. It never runs a guest command on the host and calls it a microVM attempt. The lab launcher does not use Firecracker's production jailer. A guest command runs as root and can alter the temporary command disk, including its reported result; do not treat guest metrics as tamper-proof evidence. See [docs/security.md](docs/security.md) and [docs/microvm.md](docs/microvm.md).

Report vulnerabilities privately to the repository maintainer before public disclosure.

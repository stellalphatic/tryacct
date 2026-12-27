# Security

The default backend uses process supervision, optional cgroup resource control, and workspace reflinks or copies. It is **not a security sandbox**. A same-user command can read other files and signal other processes. Do not run untrusted commands with this backend.

The dashboard binds to loopback by default. A non-loopback bind requires `TRYACCT_ACCESS_TOKEN`, but this prototype has no TLS or user accounts. Put it behind a trusted local channel if remote access is necessary. The server validates command arrays and invokes the C runner without a shell. Do not place credentials in a command, workspace, ledger, or trace.

The optional microVM backend currently refuses all runs. A future implementation must depend on an external runtime and KVM; its isolation will belong to that runtime and host virtualization setup. No host process may be reported as a microVM attempt. See [docs/security.md](docs/security.md).

Report vulnerabilities privately to the repository maintainer before public disclosure.

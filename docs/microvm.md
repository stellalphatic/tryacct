# microVM backend status

The chosen future runtime is Firecracker with KVM. This release does **not** launch a guest. It has no pinned guest image digest or tested runtime binary because no image is shipped and no launch integration exists. Setting image environment variables does not enable the backend. Probe reports microVM unavailable; `run --backend microvm` writes an `infra-error` ledger and never executes the requested command on the host. This behavior has an automated test.

Before enabling this backend, pin and verify a Firecracker binary version and guest image digest, pass only the prepared workspace and command to the guest, default guest networking off, and add teardown for success, failure, timeout, and runner crash. Only report guest metrics returned by the runtime or a guest agent. Host Firecracker RSS is not guest memory. Missing guest metrics must be null.

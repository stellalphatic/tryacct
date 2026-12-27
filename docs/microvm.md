# Firecracker microVM backend

TryAcct boots a pinned Firecracker v1.18.0 guest when KVM and the configured images are available. The host creates a temporary ext4 command disk from a named workspace. Firecracker receives that disk, a read-only rootfs, and a kernel; it receives no network interface. The guest's `/sbin/tryacct-agent` executes the argv array and writes exit status, CPU time, and peak RSS. The host reads those results from the disk. The requested command is never executed by the host runner.

## Reproduce the demo guest on x86_64 Linux or WSL 2

Install `build-essential`, `curl`, `e2fsprogs`, and `python3`. Make `/dev/kvm` readable and writable by the presenter. Keep the downloaded files and generated rootfs outside the repository. The commands below use a temporary directory; run them in one shell from the repository root.

```sh
export TRYACCT_DEMO_ASSETS="$(mktemp -d)"
curl -fL -o "$TRYACCT_DEMO_ASSETS/firecracker-v1.18.0-x86_64.tgz" \
  'https://github.com/firecracker-microvm/firecracker/releases/download/v1.18.0/firecracker-v1.18.0-x86_64.tgz'
printf '%s  %s\n' \
  '1ac8eec866dd5eea14efecf6323e22b23eea24054545338a5b34bc5bca6623cd' \
  "$TRYACCT_DEMO_ASSETS/firecracker-v1.18.0-x86_64.tgz" | sha256sum -c -
tar -xzf "$TRYACCT_DEMO_ASSETS/firecracker-v1.18.0-x86_64.tgz" -C "$TRYACCT_DEMO_ASSETS"
export TRYACCT_FIRECRACKER="$TRYACCT_DEMO_ASSETS/release-v1.18.0-x86_64/firecracker-v1.18.0-x86_64"
printf '%s  %s\n' \
  'b33f46cd6d88834cf6a4f8d184f08f219809c636236bffd286d233a60602a2ba' \
  "$TRYACCT_FIRECRACKER" | sha256sum -c -

curl -fL -o "$TRYACCT_DEMO_ASSETS/vmlinux-6.1.155" \
  'https://s3.amazonaws.com/spec.ccfc.min/firecracker-ci/v1.15/x86_64/vmlinux-6.1.155'
printf '%s  %s\n' \
  'e20e46d0c36c55c0d1014eb20576171b3f3d922260d9f792017aeff53af3d4f2' \
  "$TRYACCT_DEMO_ASSETS/vmlinux-6.1.155" | sha256sum -c -

./scripts/build-smoke-guest.sh "$TRYACCT_FIRECRACKER" \
  "$TRYACCT_DEMO_ASSETS/vmlinux-6.1.155" "$TRYACCT_DEMO_ASSETS/guest"
export TRYACCT_MICROVM_CONFIG="$TRYACCT_DEMO_ASSETS/guest/manifest.json"
./tryacct probe
```

The kernel URL is an [official Firecracker CI artifact](https://github.com/firecracker-microvm/firecracker/blob/main/docs/getting-started.md#getting-a-rootfs-and-guest-kernel-image). Its SHA-256 above was checked after download for this demo. The builder compiles the agent and static `/bin/true` and `/bin/sleep5` executables, creates one ext4 rootfs, and writes `manifest.json` with absolute paths and SHA-256 pins for all three files. Re-run the builder command after changing any guest source; the generated rootfs pin changes on rebuild. Do not commit images or manifests.

```sh
mkdir -p demo-source
./tryacct fork demo-source --name vm-trial
./tryacct run --backend microvm --workspace vm-trial --timeout 10 -- /bin/true
./tryacct run --backend microvm --workspace vm-trial --timeout 2 -- /bin/sleep5
./tryacct drop vm-trial
```

The first guest run should exit 0; the second should exit 124. `probe.microvmAvailable` is true only when the pinned runtime, kernel, rootfs agent, KVM, and required tools validate. A missing file or mismatched pin produces an infrastructure error rather than a host execution. `--memory` is a VM memory cap in bytes (minimum 128 MiB); `--cpus` sets guest vCPUs. `--pids` and `--require-cgroup` are unsupported for the microVM backend.

Timeout kills the Firecracker process group. A parent-death signal terminates the VMM if the launcher crashes, and a cleanup watcher removes the temporary VM directory. Guest CPU time and peak RSS come from the guest agent. Guest I/O byte counters, anonymous memory, and peak PID count remain `null`; the trace has lifecycle events and no periodic guest samples. The dashboard says that guest samples are unavailable and shows those events.

This is a lab launcher without Firecracker's production jailer. Root inside the guest is trusted to report its own result and can modify the temporary command disk. Do not treat its ledger as tamper-proof evidence against an adversarial guest. See Firecracker's [production host setup](https://github.com/firecracker-microvm/firecracker/blob/main/docs/prod-host-setup.md) for stronger multi-tenant isolation.

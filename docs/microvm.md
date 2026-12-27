# Firecracker microVM backend

TryAcct boots a pinned Firecracker v1.18.0 guest when KVM and a configured guest image are available. The host creates an ext4 command disk from a named workspace. Firecracker receives that disk, a read-only rootfs, and a kernel; it receives no network interface. The guest's `/sbin/tryacct-agent` mounts the command disk, executes the argv array, writes exit status and `wait4` CPU and peak RSS counters, then reboots to stop the VM. The host reads the result with `debugfs`. The requested command is never executed by the host runner.

The launcher checks SHA-256 pins for the Firecracker binary, kernel, and rootfs on every probe and run, and checks the Firecracker version. A missing dependency or mismatched pin produces an `infra-error` ledger. The local smoke image is built from `src/guest-agent.c`; it contains only `/bin/true`. To run other commands, build a rootfs with the agent at `/sbin/tryacct-agent`, directories `/dev`, `/proc`, and `/workspace`, and the desired guest executables.

The verified 2026-12-27 lab run used these exact pins: Firecracker v1.18.0 x86_64 binary SHA-256 `b33f46cd6d88834cf6a4f8d184f08f219809c636236bffd286d233a60602a2ba`, Firecracker CI `vmlinux-6.1.188` SHA-256 `9cb9fd35172f639bbdf0ccde6274e0a13175efb8278117fc5d1b0db1f039afef`, and the locally built smoke rootfs SHA-256 `e48fc6760e26a77a0f4bcd9eaa8bb708f4eb5e03b8930fa15980d5a39f3d3338`. The rootfs is not committed; its pin changes when it is rebuilt. The manifest pins the files used for each run.

## Configure

Download the official [Firecracker v1.18.0 x86_64 release](https://github.com/firecracker-microvm/firecracker/releases/tag/v1.18.0) and verify its published `.tgz.sha256.txt` before extracting it. Obtain a Firecracker-compatible [guest kernel](https://github.com/firecracker-microvm/firecracker/blob/main/docs/getting-started.md#rootfs-and-guest-kernel-image). Then build the smoke rootfs and a local manifest:

```sh
./scripts/build-smoke-guest.sh /absolute/path/to/firecracker-v1.18.0-x86_64 \
  /absolute/path/to/vmlinux /absolute/path/to/guest-output
export TRYACCT_MICROVM_CONFIG=/absolute/path/to/guest-output/manifest.json
./tryacct probe
mkdir -p source
./tryacct fork source --name vm-trial
./tryacct run --backend microvm --workspace vm-trial --timeout 10 -- /bin/true
./tryacct drop vm-trial
```

The manifest has `firecracker`, `kernel`, and `rootfs` objects, each with an absolute `path` and a 64-character `sha256`. Keep images and the manifest outside the repository. Recompute the rootfs pin after changing its contents. `probe.microvmAvailable` is true only when the pinned files, KVM, image agent, and required tools validate. `--memory` is a VM memory cap in bytes; values below 128 MiB are rejected and higher values are rounded down to MiB. `--cpus` sets guest vCPUs. `--pids` and `--require-cgroup` are unsupported for the microVM backend and return an infrastructure error.

Timeout kills the Firecracker process group. The launcher also sets a parent-death signal so a crashed launcher terminates the VMM. A small cleanup watcher removes the temporary VM directory if the launcher is killed before its normal cleanup runs. The guest disk is temporary; changes made inside the VM are discarded after the attempt. No guest network device is configured. Guest CPU time and peak RSS come from the agent; guest I/O byte counters, anonymous memory, and peak PID count remain `null`. The VM trace records lifecycle events but no periodic guest samples.

This is a lab launcher without Firecracker's production jailer. Root inside the guest is trusted to report its own result, and the guest command can modify the command disk. Do not treat its ledger as tamper-proof evidence against an adversarial guest. Firecracker's [production host setup](https://github.com/firecracker-microvm/firecracker/blob/main/docs/prod-host-setup.md) and jailer are needed for stronger multi-tenant isolation.

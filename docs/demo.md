# Live demo guide

## Prepare a clean Ubuntu or WSL 2 checkout

Use an x86_64 Linux host with system `make`, a C compiler, Python 3, `mkfs.ext4`, `debugfs`, `curl`, and Node.js 22 or newer with npm. Firecracker also needs read/write access to `/dev/kvm`. From the repository root:

```sh
sudo apt-get update
sudo apt-get install -y build-essential curl e2fsprogs python3
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)'
npm --version
export XDG_STATE_HOME="$(mktemp -d)"
make
cd dashboard && npm run build && cd ..
./tryacct probe
```

If Node.js 22 is not installed, install it before this sequence using the [Node.js downloads](https://nodejs.org/en/download) for your host. Keep the same shell and `XDG_STATE_HOME` for the CLI and dashboard so they show the same attempts. The server binds to `127.0.0.1` by default.

## Process-only sequence

```sh
unset TRYACCT_MICROVM_CONFIG
./examples/demo.sh
./tryacct serve
```

The script prints each step's exit code. Expect normal command 0, orphan fixture 6 after its leftover child is reaped, workspace 0 with the source file still `original`, report and compare 0, dashboard HTTP checks 0, and final demo exit 0. It labels the guest steps unavailable when the manifest is unset. Open <http://127.0.0.1:8787>. Overview lists the CLI attempts after Refresh; Detail shows their ledgers, traces, and measured charts; Compare shows real deltas or refuses incompatible records; Host probe shows available capabilities.

In New run, enter `/bin/sleep 2`, keep **Process / cgroup**, and submit. The live memory line should update from measured trace samples. After completion, click **Open archived ledger and trace** to open that exact attempt. Null counters display as `unknown`.

Stop `./tryacct serve` with Ctrl+C before continuing in the same shell, or use a second terminal with the same `XDG_STATE_HOME`.

## Add the pinned guest demonstration

Keep the same shell. Download the official Firecracker v1.18.0 release and Firecracker CI kernel, verify both pins, and build the single demo image outside the repository:

```sh
export TRYACCT_DEMO_ASSETS="$(mktemp -d)"
curl -fL -o "$TRYACCT_DEMO_ASSETS/firecracker-v1.18.0-x86_64.tgz" \
  'https://github.com/firecracker-microvm/firecracker/releases/download/v1.18.0/firecracker-v1.18.0-x86_64.tgz'
printf '%s  %s\n' '1ac8eec866dd5eea14efecf6323e22b23eea24054545338a5b34bc5bca6623cd' \
  "$TRYACCT_DEMO_ASSETS/firecracker-v1.18.0-x86_64.tgz" | sha256sum -c -
tar -xzf "$TRYACCT_DEMO_ASSETS/firecracker-v1.18.0-x86_64.tgz" -C "$TRYACCT_DEMO_ASSETS"
export TRYACCT_FIRECRACKER="$TRYACCT_DEMO_ASSETS/release-v1.18.0-x86_64/firecracker-v1.18.0-x86_64"
printf '%s  %s\n' 'b33f46cd6d88834cf6a4f8d184f08f219809c636236bffd286d233a60602a2ba' \
  "$TRYACCT_FIRECRACKER" | sha256sum -c -
curl -fL -o "$TRYACCT_DEMO_ASSETS/vmlinux-6.1.155" \
  'https://s3.amazonaws.com/spec.ccfc.min/firecracker-ci/v1.15/x86_64/vmlinux-6.1.155'
printf '%s  %s\n' 'e20e46d0c36c55c0d1014eb20576171b3f3d922260d9f792017aeff53af3d4f2' \
  "$TRYACCT_DEMO_ASSETS/vmlinux-6.1.155" | sha256sum -c -
./scripts/build-smoke-guest.sh "$TRYACCT_FIRECRACKER" \
  "$TRYACCT_DEMO_ASSETS/vmlinux-6.1.155" "$TRYACCT_DEMO_ASSETS/guest"
export TRYACCT_MICROVM_CONFIG="$TRYACCT_DEMO_ASSETS/guest/manifest.json"
./tryacct probe
./examples/demo.sh
```

The image contains `/sbin/tryacct-agent`, `/bin/true`, and `/bin/sleep5`. The manifest stores the generated rootfs SHA-256; rebuilding changes that pin. See [microvm.md](microvm.md) for guest boundary and image details. With the manifest set, guest success and timeout are required demo steps: the script expects `/bin/true` exit 0 and `/bin/sleep5` with a two-second timeout exit 124. It checks that all three required files exist in the guest image. If prerequisites or a guest binary are missing, the script fails rather than claiming a guest pass.

For a browser guest run, prepare a named workspace and keep the manifest set when starting the server:

```sh
mkdir -p demo-source
./tryacct fork demo-source --name presenter-vm
./tryacct serve
```

Open <http://127.0.0.1:8787>, choose **New run**, **microVM**, workspace `presenter-vm`, and command `/bin/true`. The live view shows `start`, `exec`, and `exit`; it states that periodic guest samples are unavailable. The archived button opens the guest ledger and trace after completion. Entering microVM without a named workspace is refused before launch. After the presentation, run `./tryacct drop presenter-vm`.

## What to say when probe reports a limit

- Cgroup: “This user cannot create a delegated child cgroup here, so TryAcct records process measurements without cgroup enforcement.”
- Reflink: “This filesystem does not support the reflink TryAcct attempted, so the recorded workspace uses the next available backend.”
- Overlay: “This user cannot mount overlay here, so the recorded workspace uses a full copy when reflink also fails.”
- microVM: “KVM or a pinned guest prerequisite is unavailable, so TryAcct disables microVM and does not execute the guest command on the host.”

Process and cgroup accounting is not a security sandbox. The microVM launcher does not use the Firecracker jailer. The demo shows fork/exec/wait, process groups, signals and reaping, file copy-on-write where available, cgroup accounting only where delegated, `/proc` sampling and PSI, and the distinction between RSS and anonymous memory. Describe the guest boundary only after a live guest attempt succeeds and its ledger is archived.

## Dashboard presentation flow and measured response times

Build the dashboard with `cd dashboard && npm run build && cd ..`, then start `./tryacct serve` in the same `XDG_STATE_HOME` environment used for the demo script. Open <http://127.0.0.1:8787>. Click **Overview** and confirm the CLI attempts appear after Refresh. Choose **New run → /bin/sleep 2**; watch the measured memory point and subsequent trace samples update without replacing the form or live page. After the run finishes, click **Open archived ledger and trace**. Refresh the detail URL and use Back to confirm the same attempt and live view return. Click **Compare** for two process attempts with the same measurement method, then **Host probe** for capability and bind status. At 390 px, use the overview table's horizontal scroll to inspect every column.

When the pinned guest manifest, KVM, and a named workspace are available, choose the microVM `/bin/true` preset, run it, and show its lifecycle events and the periodic-guest-samples notice. Without those prerequisites, the option remains disabled with the probe reason and no host execution is labeled microVM. If the user cannot create a child cgroup, say: “This host records process measurements without cgroup enforcement.”

On this host, 30 loopback requests per endpoint measured p50/p95 of 2.3/5.6 ms for `/`, 2.4/3.4 ms for `/api/attempts`, 1.7/3.7 ms for cached `/api/probe`, and 1.6/2.3 ms for a live `/api/runs/:id/trace`. Twenty uncached probes measured 65.8/147.1 ms. In one browser run, the first sample appeared 77 ms after form submission. See [dashboard.md](dashboard.md) for the method and limits of these measurements.

#!/usr/bin/env python3
"""Pinned Firecracker launcher. User commands are passed only to the guest disk."""

import hashlib
import ctypes
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time

VERSION = "1.18.0"
STATE = Path(os.environ.get("XDG_STATE_HOME", str(Path.home() / ".local/state"))) / "tryacct"
MANIFEST = os.environ.get("TRYACCT_MICROVM_CONFIG", "")


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def config():
    if not MANIFEST:
        raise RuntimeError("TRYACCT_MICROVM_CONFIG is unset")
    data = json.loads(Path(MANIFEST).read_text())
    for key in ("firecracker", "kernel", "rootfs"):
        item = data[key]
        path = Path(item["path"]).resolve(strict=True)
        expected = item["sha256"].lower()
        if len(expected) != 64 or any(c not in "0123456789abcdef" for c in expected):
            raise RuntimeError(f"invalid {key} sha256 pin")
        if digest(path) != expected:
            raise RuntimeError(f"{key} sha256 mismatch")
        item["path"] = str(path)
    if not os.access("/dev/kvm", os.R_OK | os.W_OK):
        raise RuntimeError("/dev/kvm is unavailable")
    result = subprocess.run([data["firecracker"]["path"], "--version"],
                            capture_output=True, text=True, timeout=5, check=True)
    if f"v{VERSION}" not in result.stdout.split():
        raise RuntimeError(f"Firecracker version must be {VERSION}")
    if not shutil.which("mkfs.ext4") or not shutil.which("debugfs"):
        raise RuntimeError("mkfs.ext4 and debugfs are required")
    check = subprocess.run(["debugfs", "-R", "stat /sbin/tryacct-agent",
                            data["rootfs"]["path"]], capture_output=True, text=True,
                           timeout=10, check=True)
    if "Inode:" not in check.stdout:
        raise RuntimeError("rootfs lacks /sbin/tryacct-agent")
    return data


def probe():
    firecracker = False
    if MANIFEST:
        try:
            candidate = json.loads(Path(MANIFEST).read_text())["firecracker"]["path"]
            firecracker = Path(candidate).is_file() and os.access(candidate, os.X_OK)
        except (OSError, KeyError, ValueError):
            pass
    try:
        config()
        return {"available": True, "firecracker": firecracker,
                "reason": "pinned Firecracker guest ready"}
    except (OSError, KeyError, ValueError, subprocess.SubprocessError, RuntimeError) as e:
        return {"available": False, "firecracker": firecracker, "reason": str(e)}


def trace_event(f, name, reason=None):
    event = {"type": "event", "timeMs": int(time.time() * 1000), "event": name}
    if reason:
        event["reason"] = reason
    f.write(json.dumps(event) + "\n")
    f.flush()


def write_result(result, trace_path):
    Path("tryacct-ledger.json").write_text(json.dumps(result, separators=(",", ":")) + "\n")
    out = STATE / "attempts" / result["attemptId"]
    out.mkdir(parents=True, exist_ok=True)
    shutil.copyfile("tryacct-ledger.json", out / "ledger.json")
    shutil.copyfile(trace_path, out / "trace.jsonl")


def cleanup_on_parent_exit(parent_pid, root):
    """Remove the command disk if the launcher is killed without Python cleanup."""
    path = Path(root).resolve()
    if path.parent != Path(tempfile.gettempdir()).resolve() or not path.name.startswith("tryacct-vm-"):
        return 2
    while path.exists() and os.getppid() == parent_pid:
        time.sleep(0.2)
    if path.exists():
        # Firecracker has a parent-death SIGKILL; give it time to release the disk.
        time.sleep(0.5)
        shutil.rmtree(path, ignore_errors=True)
    return 0


def main(command):
    attempt = os.environ["TRYACCT_ATTEMPT_ID"]
    trace_path = Path(os.environ["TRYACCT_TRACE"])
    workspace = os.environ["TRYACCT_WORKSPACE"]
    timeout = int(os.environ["TRYACCT_TIMEOUT"])
    memory = int(os.environ["TRYACCT_MEMORY"])
    cpus = int(os.environ["TRYACCT_CPUS"])
    result = {"schemaVersion": 1, "attemptId": attempt, "backend": "microvm",
              "status": "infra-error", "exitCode": 4, "leftoverCount": 0,
              "wallTimeMs": None, "cpuTimeNs": None, "peakMemoryBytes": None,
              "anonMemoryBytes": None, "ioReadBytes": None, "ioWriteBytes": None,
              "peakPids": None, "measurementMethod": "microvm-runtime",
              "enforcement": "microvm-runtime", "workspace": workspace,
              "workspaceBackend": "none", "tracePath": str(trace_path),
              "sampleIntervalMs": 200,
              "observability": {"sampleCount": 0, "droppedSamples": 0},
              "command": command, "memoryLimitBytes": memory or None,
              "cpuLimit": cpus or None, "pidsLimit": None,
              "timeoutSeconds": timeout or None}
    with trace_path.open("w") as trace:
        trace.write(json.dumps({"type": "header", "attemptId": attempt,
                                "backend": "microvm", "sampleIntervalMs": 200,
                                "host": os.uname().nodename,
                                "measurementMethod": "microvm-runtime"}) + "\n")
        try:
            if not workspace or "/" in workspace or workspace in (".", ".."):
                raise RuntimeError("microVM requires a named workspace")
            if os.environ.get("TRYACCT_PIDS", "0") != "0":
                raise RuntimeError("microVM does not support --pids")
            if os.environ.get("TRYACCT_REQUIRE_CGROUP") == "1":
                raise RuntimeError("--require-cgroup applies only to process runs")
            if memory and memory < 128 * 1048576:
                raise RuntimeError("microVM memory must be at least 128 MiB")
            data = config()
            source = STATE / "workspaces" / workspace
            if not source.is_dir():
                raise RuntimeError("workspace not found")
            meta = source / ".tryacct-workspace.json"
            if meta.exists():
                result["workspaceBackend"] = json.loads(meta.read_text())["backend"]
            trace_event(trace, "start")
            start = time.monotonic()
            with tempfile.TemporaryDirectory(prefix="tryacct-vm-") as tmp:
                tmp = Path(tmp)
                subprocess.Popen([sys.executable, __file__, "cleanup", str(os.getpid()), str(tmp)],
                                 stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL, start_new_session=True,
                                 close_fds=True)
                staging = tmp / "staging"
                shutil.copytree(source, staging, symlinks=True)
                for reserved in (".tryacct-command", ".tryacct-result"):
                    if (staging / reserved).exists() or (staging / reserved).is_symlink():
                        raise RuntimeError(f"workspace contains reserved {reserved}")
                (staging / ".tryacct-command").write_bytes(
                    b"\0".join(os.fsencode(x) for x in command) + b"\0")
                # Sparse image sized for the workspace plus headroom for guest writes.
                used = sum(p.lstat().st_size for p in staging.rglob("*") if p.is_file())
                size = max(128 * 1024 * 1024, used * 2 + 64 * 1024 * 1024)
                image = tmp / "workspace.ext4"
                with image.open("wb") as f:
                    f.truncate(size)
                subprocess.run(["mkfs.ext4", "-q", "-F", "-d", str(staging), str(image)],
                               check=True, stdout=subprocess.DEVNULL, timeout=120)
                vmconfig = {"boot-source": {"kernel_image_path": data["kernel"]["path"],
                             "boot_args": "console=ttyS0 reboot=k panic=1 pci=off root=/dev/vda ro init=/sbin/tryacct-agent"},
                            "drives": [{"drive_id": "rootfs", "path_on_host": data["rootfs"]["path"],
                                        "is_root_device": True, "is_read_only": True},
                                       {"drive_id": "workspace", "path_on_host": str(image),
                                        "is_root_device": False, "is_read_only": False}],
                            "machine-config": {"vcpu_count": cpus or 1,
                                               "mem_size_mib": max(128, memory // 1048576),
                                               "smt": False}}
                conf = tmp / "firecracker.json"
                conf.write_text(json.dumps(vmconfig))
                log = tmp / "console.log"
                trace_event(trace, "exec")
                parent_pid = os.getpid()
                def child_setup():
                    # The VMM dies if this launcher crashes or is killed.
                    if ctypes.CDLL(None).prctl(1, signal.SIGKILL, 0, 0, 0) != 0 or os.getppid() != parent_pid:
                        os._exit(127)
                with log.open("wb") as console:
                    proc = subprocess.Popen([data["firecracker"]["path"], "--no-api",
                                             "--config-file", str(conf)], stdin=subprocess.DEVNULL,
                                            stdout=console, stderr=subprocess.STDOUT,
                                            start_new_session=True, preexec_fn=child_setup)
                    try:
                        proc.wait(timeout=timeout or None)
                    except subprocess.TimeoutExpired:
                        trace_event(trace, "timeout")
                        os.killpg(proc.pid, signal.SIGKILL)
                        proc.wait()
                        result.update(status="timeout", exitCode=124)
                        return finish(result, trace, trace_path, start)
                guest = subprocess.run(["debugfs", "-R", "cat /.tryacct-result", str(image)],
                                       capture_output=True, text=True, timeout=10)
                if guest.returncode or not guest.stdout.strip():
                    raise RuntimeError("guest result missing; Firecracker console: " +
                                       log.read_text(errors="replace")[-300:])
                fields = guest.stdout.strip().split()
                if len(fields) != 3:
                    raise RuntimeError("invalid guest result")
                code, cpu_ns, peak_bytes = map(int, fields)
                result.update(status="ok" if code == 0 else "command-failed",
                              exitCode=code, cpuTimeNs=cpu_ns, peakMemoryBytes=peak_bytes)
                return finish(result, trace, trace_path, start)
        except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError) as e:
            trace_event(trace, "error", str(e))
            write_result(result, trace_path)
            print(f"microVM unavailable: {e}", file=sys.stderr)
            return 4


def finish(result, trace, trace_path, start):
    result["wallTimeMs"] = int((time.monotonic() - start) * 1000)
    trace_event(trace, "exit")
    write_result(result, trace_path)
    return result["exitCode"]


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "probe":
        print(json.dumps(probe()))
    elif len(sys.argv) > 2 and sys.argv[1] == "run":
        sys.exit(main(sys.argv[2:]))
    elif len(sys.argv) == 4 and sys.argv[1] == "cleanup":
        sys.exit(cleanup_on_parent_exit(int(sys.argv[2]), sys.argv[3]))
    else:
        sys.exit(2)

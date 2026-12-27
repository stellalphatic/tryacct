# Trace format

Each run writes JSONL. The first record is a `header` with attempt ID, backend, sample interval, host, and measurement method. Process `sample` records carry timestamp, CPU usage, memory current and peak, PID count, I/O read and write bytes, and source fields for CPU, memory, PIDs, and I/O. `process` records contain PID, PPID, command name, and RSS, capped at 32 process snapshots per sampling pass. `event` records include start, exec, timeout, leftover reap, known cgroup OOM kills, sample gaps, and exit. A sample gap increments `observability.droppedSamples`. Unknown fields remain null; no point is interpolated. The dashboard charts only recorded samples and omits null fields. The microVM trace has lifecycle events only, because no periodic guest sampler is installed.

The current process backend samples every 200 ms. A very short command can exit before a useful sample is captured. Traces may still include an early sample and event records.

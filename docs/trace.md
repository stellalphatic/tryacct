# Trace format

Each run writes JSONL. The first record is a `header` with attempt ID, backend, sample interval, host, and measurement method. Subsequent `sample` records carry timestamp, CPU usage, memory current and peak, PID count, and a `source`. `process` records contain PID, PPID, command name, and RSS, capped at 32 process snapshots per sampling pass. `event` records include start, exec, timeout, leftover reap, and exit. If a sample cannot be taken, its unknown fields remain null; no interpolated point is written. The dashboard charts only recorded samples and omits null fields.

The current process backend samples every 200 ms. A very short command can exit before a useful sample is captured. Traces may still include an early sample and event records.

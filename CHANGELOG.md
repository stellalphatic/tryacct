# Changelog

## Unreleased — production dashboard

- Rebuilt the dashboard as a light operations console with system fonts, SVG icons, and measured charts for memory, CPU, process count, and I/O.
- Added overview status mix, recent wall-time, peak-memory, and ledger CPU bars, a wall-time trend, chart hover, and process snapshots. Compare now aligns both memory and CPU traces.
- Added a Proofs view for the leftover-child and workspace cases, plus an attempt verdict, claim list, timeline, and process tree.
- Record the command and requested limits in each new ledger, and add a History view with full counters, sample history, medians, and CSV export.

## Unreleased — dashboard and learning docs

- Rebuilt the local dashboard as a light instrument panel with URL views, attempt filters, presenter presets, labeled charts, and a Docs view.
- Made host probe asynchronous, cached a successful probe for 2 seconds, and kept a fresh probe before microVM launch.
- Added docs/learn.md as the long explanation of the problem, solution, architecture, and design decisions.
- Write the process trace header after cgroup attach or fallback, so the header method matches the ledger.

## Unreleased — demo hardening

- Removed private setup paths from the presenter guide and documented exact Firecracker release and fetchable CI kernel URLs with SHA-256 pins.
- Made the single generated guest image contain the agent, `/bin/true`, and `/bin/sleep5`; a configured but unavailable guest now fails the demo script.
- Added guest lifecycle and unavailable-sample explanations to the dashboard, named-workspace validation, and a longer probe timeout.
- Record an empty workspace as a copy because no file was actually reflinked.
- Added the process-only demo path to Ubuntu CI and refreshed the lab report with new runs.

## Unreleased — 0.2.0

- Added pinned Firecracker guest launch, a static guest agent, a smoke-image builder, and live KVM verification.
- Added overlay workspace fallback between reflink and copy.
- Added cgroup and sampled process I/O accounting, sample-gap and known OOM trace events, and dashboard display.
- Recorded measured VM and process results plus unavailable cgroup and overlay checks in the lab report.
- Added a repeatable supervisor demo script, a live dashboard run-to-ledger link, NDJSON trace loading, and browser-verified live charts.
- Added Ubuntu GitHub Actions checks for the runner and dashboard. Live cgroup enforcement and overlay mounting remain unverified on this host; guest I/O and periodic guest samples remain unknown.

## 0.1.0

- Added the C runner, process supervision, `/proc` sampling, ledger and trace records, workspace copy and reflink attempts, local dashboard, and unavailable microVM path.

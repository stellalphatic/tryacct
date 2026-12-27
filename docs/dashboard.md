# Dashboard

Build with `cd dashboard && npm run build`, then run `./tryacct serve` from the project root and open <http://127.0.0.1:8787>. Node.js 22 or newer is required. The server and browser stay local; the default bind is `127.0.0.1`. A non-loopback bind requires `TRYACCT_ACCESS_TOKEN` and should be put behind appropriate transport security. The dashboard has no accounts or cloud sync.

## Presenter flow

1. Open **Overview**. It reads archived ledgers from `$XDG_STATE_HOME/tryacct/attempts` or `~/.local/state/tryacct/attempts`. Refresh after a CLI run. The table shows status, backend, measurement method, enforcement, wall time, peak memory, I/O write, and leftovers. Scroll horizontally on narrow screens.
2. Open **New run** and choose `/bin/sleep 2` or the orphan fixture preset. Arguments are passed as argv, without shell expansion. The memory form accepts MiB and converts to bytes for the runner. The microVM `/bin/true` preset is available only when a workspace is named and the live host probe says the pinned guest is ready. The server runs a fresh probe immediately before a microVM start.
3. Submit. **Live run** polls the real trace every 200 ms, updates measured memory, CPU, elapsed time, sample count, and newest lifecycle event in place, and keeps focus on stable page elements. After completion, **Open archived ledger and trace** opens the exact attempt ID returned by the runner. A microVM trace shows lifecycle events and explicitly states when periodic guest samples are unavailable.
4. **Attempt detail** presents formatted ledger values and time-ordered process and lifecycle events. Download the original ledger and trace with the two buttons. Unknown values remain `unknown`, and charts omit null points.
5. **Compare** displays compatible attempts side by side, then descriptive deltas and the two measured memory series. Mixed backends, mixed methods, and admission refusals remain refused.
6. **Host probe** shows each capability, the microVM reason, bind address, and the duration of the last executed probe.

The current view and selected attempt use a URL hash such as `#/attempt/123-456`; Refresh and Back restore it. The interface has loading skeletons, empty and error states, a retry action, visible keyboard focus, and layouts checked at 1440 px and 390 px. Process and cgroup accounting are not a security sandbox.

## Measured loopback latency on this host

Measured 2026-12-28 local time with `TRYACCT_MICROVM_CONFIG` unset, Node.js 22, on 127.0.0.1. Each endpoint had 30 sequential HTTP requests, including body reads. `/api/runs/:id/trace` used an active `/bin/sleep 3` run. Probe calls in the endpoint set could use the two-second successful-result cache. An additional 20 probe calls were spaced 2.05 seconds apart to measure uncached behavior. These are measurements, not benchmark guarantees.

| Request | Count | p50 | p95 |
| --- | ---: | ---: | ---: |
| `/` | 30 | 2.3 ms | 5.6 ms |
| `/api/attempts` | 30 | 2.4 ms | 3.4 ms |
| `/api/probe` | 30 | 1.7 ms | 3.7 ms |
| `/api/runs/:id/trace` | 30 | 1.6 ms | 2.3 ms |
| `/api/probe`, uncached | 20 | 65.8 ms | 147.1 ms |

In the browser click-through, the first process sample was visible 77 ms after submitting `/bin/sleep 2`. This includes runner startup and polling; it is one observed run. A simultaneous static request completed in 50 ms while a pinned-guest probe took 246.4 ms, showing the probe no longer blocks the Node event loop. The duration of the last probe is returned as `probeDurationMs` and displayed on Host probe.

Headless Chrome was used to click the views and inspect desktop and narrow screenshots. This is an agent visual review; an independent human design review has not been recorded.

# Dashboard

Build with `cd dashboard && npm run build`, then run `./tryacct serve` from the project root and open <http://127.0.0.1:8787>. The TypeScript server uses Node.js and no external packages. Overview lists local archived attempts; New run sends a validated argv array to the C runner; Live run polls its trace; Attempt detail downloads the raw ledger and trace; Compare applies the CLI refusal rules and overlays measured memory traces; Host probe displays real capability results. Empty, loading, and error states are shown for each view.

Records come from `$XDG_STATE_HOME/tryacct/attempts` or `~/.local/state/tryacct/attempts`. A CLI run appears after refresh. Attempt detail shows I/O read and write bytes, sample gap count, and event reasons alongside CPU and memory. The browser never computes CPU or memory from its own timers. Null is displayed as `unknown` and omitted from charts. Old ledger command text is never executed.

Live traces are newline-delimited JSON and are read as text. Once the runner archives a record, the live status contains its ledger `attemptId`; the finished-run button opens that exact attempt's ledger and trace. The server's temporary live-run ID is used only while polling the process.

`tryacct serve --bind ADDRESS --port PORT` defaults to loopback port 8787. A non-loopback bind requires `TRYACCT_ACCESS_TOKEN`, sent as a bearer token. This prototype is meant for local use and does not provide TLS. Do not put a token in client-side code.

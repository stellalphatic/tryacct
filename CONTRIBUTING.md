# Contributing

Build with `make`, run `make test`, then build and test the dashboard with `cd dashboard && npm run build && npm test`. Keep ledgers truthful: unknown counters must remain `null`, and backend or measurement method changes require contract tests and documentation. Do not commit secrets, VM images, build artifacts, or workspace state. See [docs/design.md](docs/design.md) for the process and data flow.

# Graphify

Graphify adds a protocol v1 code intelligence drawer to Quiteer Loom. The
standalone adapter uses the pinned Graphify 0.9.129 CLI implementation in
`--code-only` mode with tree-sitter and seeded Leiden clustering. Python
3.11.5 through 3.14 is supported.

The adapter reuses compatible Python installations on PATH or an existing Graphify tool environment. Set `QUITEER_GRAPHIFY_PYTHON` to prefer a specific interpreter.

The initial managed download supports Windows x64. If Graphify or Leiden is missing, choose **插件市场 → 下载组件** or run `shadow-check plugin resources install graphify --json`. The component includes Python, Graphify and Leiden. Use **插件详情 → 运行组件** to check for updates or roll back. Workspaces share the downloaded runtime. Each project retains its own graph cache and settings.

Run from the Quiteer Loom checkout. Each command writes one compact JSON line.
Pass `--project <directory>` to select the host. It defaults to the current
working directory.

```sh
node modules/plugins/graphify/src/cli.mjs doctor --project /path/to/project --json
node modules/plugins/graphify/src/cli.mjs build --project /path/to/project --json
node modules/plugins/graphify/src/cli.mjs build --full --project /path/to/project --json
node modules/plugins/graphify/src/cli.mjs query node <id-or-label> --project /path/to/project --json
node modules/plugins/graphify/src/cli.mjs query neighbors <id-or-label> --project /path/to/project --json
node modules/plugins/graphify/src/cli.mjs query path <from> <to> --project /path/to/project --json
node modules/plugins/graphify/src/cli.mjs god-nodes --project /path/to/project --json
node modules/plugins/graphify/src/cli.mjs status --project /path/to/project --json
node modules/plugins/graphify/src/cli.mjs cache clear --project /path/to/project --json
```

The adapter scans the working tree. Incremental builds reuse a complete graph
and its upstream manifest. Full builds start with fresh staging. A successful
build publishes graph data, parser version, input scope and upstream diagnostics
under `~/.cache/shadow-toolchain/<project-hash>/plugins/graphify/`. Queries read
that snapshot with source locations. Paths are shortest paths respecting edge
direction and `god-nodes` ranks total incident edges. Files outside Graphify's
supported formats are reflected in the upstream build diagnostics.

From the repo root, run `npm --prefix modules/plugins/graphify test` after
`npm ci` and `npm run build:ts`. Set `QUITEER_GRAPHIFY_TEST_PYTHON` to an
environment with the pinned dependency to include the real CLI fixture.
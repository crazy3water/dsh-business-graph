# Contributing

Thanks for helping. This plugin has one rule above the others:

> A rule that cannot be traced to a line of code does not belong in the
> knowledge base.

Everything below follows from that.

## Before you start

You need Node 22.19+ or 24+, and a CodeGraph index for the project you want
to analyse:

```bash
npm install -g @colbycode/codegraph
cd /path/to/your/project
codegraph init
```

The plugin does not build a code index of its own; the core reads the one
CodeGraph keeps.

## The two packages

This workspace holds two packages that must stay in step:

| Package | Directory | Role |
| --- | --- | --- |
| `business-graph` (core) | `../business-graph` | The engine: graph model, SQLite store, CodeGraph adapter, query layer, HTML renderer, CLI. |
| `dsh-business-graph` (plugin) | `.` (this directory) | The DSH binding: seven agent tools, thirteen IPC routes, the sidebar tab and the title-bar button. |

The plugin declares the core as a **dev** dependency:

```json
"devDependencies": { "business-graph": "file:../business-graph" }
```

and esbuild bundles the core's `lib/` into the plugin's `lib/index.js`. The
published plugin therefore pulls in **no npm dependency of its own** — the
`@deepseek-ai/*` peer imports are provided by the host — so it can be
installed on an air-gapped machine.

## Working on the two packages

Build the core **first**. The plugin's build resolves `business-graph` through
that link, and `npm install` in the plugin runs the build through the
`prepare` script, so the core's `lib/` has to exist before the plugin is
installed or built.

```bash
# 1. the core
cd ../business-graph
npm install
npm run build       # tsc -p tsconfig.build.json -> lib/
npm run typecheck   # tsc -p tsconfig.json
npm test            # node --test test/*.test.mjs

# 2. the plugin
cd ../dsh-business-graph
npm install         # runs `prepare` -> node scripts/build.mjs
npm run build       # esbuild: lib/index.js + client/client.js
npm run typecheck   # tsc --noEmit
npm test            # build, then node --test "test/*.test.mjs"
npm run watch       # rebuild lib/ and client/ on change
npm run icon        # redraw assets/icon-180.png
```

If you change the core, rebuild it and then rebuild the plugin. A plugin
build with a stale core silently ships stale behaviour.

## Running it inside a harness

Link the plugin into a profile instead of installing it from the registry:

```json
// ~/.dsh/profiles/web/package.json
{
  "dependencies": {
    "dsh-business-graph": "link:/path/to/dsh-business-graph"
  },
  "dsh": { "profile": { "bundles": ["dsh-business-graph"] } }
}
```

The profile loads `lib/index.js` and `client/client.js`, so run `npm run
build` before you start the profile. The plugin logs one line when it is
ready:

```text
business-graph: library ready at /home/you/.business-graph/business-graph.db (schema v4)
```

## Where things live

| Path | What it holds |
| --- | --- |
| `src/host/index.ts` | Plugin entry: config, database lifetime, registrations. |
| `src/host/tools.ts` | The seven agent-facing tools. |
| `src/host/ipc.ts` | The thirteen POST routes under `/api/dsh-business-graph/`. |
| `src/client/panel.tsx` | The sidebar panel: rail, canvas, drawer, impact bar. |
| `src/client/i18n.ts` | The strings the panel uses. |
| `src/shared/protocol.ts` | The types both halves agree on. Change these together. |
| `docs/DETAIL.md` | The design: graph model, layers, storage, evidence rule. |

## The rules the code follows

- **Every rule carries evidence.** A rule is stored with the `file:line` it
  was read from, and `business_confirm` refuses a decision that the analysis
  did not report. If you add a code path that writes rules, keep that
  refusal.
- **No runtime dependency in the published plugin.** The core is bundled;
  `@deepseek-ai/*` stays external because the host provides it. Anything else
  that ends up in `import` statements of the host half must be a Node
  builtin.
- **Type-only imports for `@deepseek-ai/*`.** A plugin installed in a profile
  cannot resolve those packages, so every such import is `import type` and
  the bundler erases it.
- **One renderer.** The panel and the command line both call
  `renderGraphHtml` from the core. Do not write a second layout for the
  browser.
- **The two halves must agree.** Whatever the sidebar shows has to be exactly
  what the agent sees. Both call the same `GraphService`.
- **A tool's `execute` is `async`** and returns lossless JSON; a tool's
  `render` says what the result *means*, not what it contains.
- **If a feature is not implemented, say so** in the schema and in the docs.
  A reserved field that is always empty is fine; a field that pretends to
  hold data it does not have is not.

## Releasing

1. Build and check the core:

   ```bash
   cd ../business-graph
   npm install && npm run build && npm run typecheck && npm test
   ```

2. Build and check the plugin:

   ```bash
   npm install
   npm run build
   npm run typecheck
   npm test
   ```

3. Update `CHANGELOG.md` and bump `version` in both `package.json` files.

4. Look at what would be published:

   ```bash
   npm pack --dry-run
   ```

   The file list must be exactly the one in `package.json`: `lib`, `client`,
   `locale`, `docs`, `assets`, `cordis.patch.yml`, `README.md`,
   `README.zh-CN.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `LICENSE`. Anything
   else — a stray `node_modules`, a `.env`, a local database — is a bug in
   `files`, not a coincidence.

5. Publish the core first, then the plugin:

   ```bash
   cd ../business-graph && npm publish
   cd ../dsh-business-graph && npm publish
   ```

6. Tag the release in the plugin repository:
   `git tag v<version> && git push --tags`.

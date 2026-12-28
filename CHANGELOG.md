# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **A relation the code cannot show.** `business_bind` records a **runtime
  binding**: the place where the product is assembled by data instead of by
  code — the code says "read the configuration, then run every rule it names",
  while *which* rules that is lives in a table, a file or a service. The
  binding names the site in code, the data that decides, the implementations
  the site may hand the control to, and the evidence behind the claim.
- **The graph draws the data-driven path.** A binding becomes a `resource`
  node with the entry that writes the data, the entry that reads it and the
  implementations it dispatches to. Two doors that no code connects are
  connected through the data they share.
- **`business_bindings`** lists the bindings of a project or of one entry, so
  an agent can read back what is already known before claiming it again.
- **An analysis is remembered.** `business_analyze` now stores what it found:
  the call chain and the decision points go into the entry's profile, so the
  graph shows the branches of an entry instead of only the rules that were
  confirmed by hand. An analysis never overwrites a rule — it only says what
  the code looks like.
- **The graph draws the branches.** Decision points become `decision` nodes;
  the ones a rule points at turn `confirmed`, the rest stay `candidate`. A
  decision point that no symbol owns hangs under its entry
  (`entry_contains_decision`).
- **`business_analyze` answers with `remembered`**: the profile it wrote, how
  many rules it left alone and how many branches it stored.
- **A round of decision points, judged in one call.** `business_review` takes
  the whole round of an entry: for every point, either *this line is a business
  rule* (with title, statement and kind — the rule is written with its
  evidence) or *this line is plumbing* (with a reason). A dismissed point is
  remembered as looked-at-and-empty, so the next round does not raise the same
  line again. A point that already carries a rule cannot be dismissed: the two
  facts would contradict each other, and the tool refuses instead of picking
  one.
- **The knowledge coverage map.** `business_coverage` measures five
  dimensions — entry, capability, rules, decisions and sources — and gives one
  row per entry, the worst-known first. A route that was never analysed is a
  *blank* row, not an empty one: a blank row is an instruction to go and look.
  This is the honest answer to "the graph cannot know what nobody recorded".
- **The sidebar judges too.** The entry drawer lists the decision points that
  have no rule yet, each with a *keep* / *dismiss* choice, and the choices go
  out as one round. The **覆盖率** tab draws the coverage map next to the
  graph.

### Changed

- **The plugin says which core it carries.** The core is embedded at build
  time, so a bug report has to name the engine that produced it. The build
  reads the core's `package.json` and writes the version into the artifact;
  the plugin reports `core_version` and `plugin_version` in the `state`
  route, `core_version` in the `business_graph` tool output, and the panel
  shows both in its toolbar. The core's own plan for what each version is
  for — and the compatibility policy between the core, its database and the
  plugins that embed it — is `business-graph/ROADMAP.md`.
- The knowledge store is at schema version 5 (`api_reviews`, the reviewed
  rounds), the graph document format at version 2.
- **The coverage map speaks in codes.** Its `warnings` are no longer plain
  sentences: every warning carries a stable `code`, the English `text` and the
  numbers it talks about (`{ count, limit }`), so the panel can say the same
  thing in the reader's language. `business_coverage` returns them in the same
  shape; the command line still prints the English sentence.
- The coverage map, its five dimension hints and its warnings are now written
  in the reader's language in the sidebar — the core's English is the
  fallback, not the only voice.
- A resource node keeps **every** mode it was seen in (`read`, `dispatch`,
  `write`) instead of only the first one, and the site that stores the data is
  drawn as writing it (`symbol_writes_resource`) rather than reading it.
- The README now states the wedge the tool is built for today — **product
  knowledge handover** — and the three metrics that tell whether it is working:
  repeat-question rate, time to first change, and assessment rework rate.
  They are measured by hand, before and after the first handover tasks.
- The honest-limits section now names the gap that is easy to hide: the graph
  cannot know what nobody recorded. The knowledge coverage map answers it —
  it is built, and it is the tool to measure the handover with.

## [0.1.0] - 2026-12-28

The first release. It ships the whole idea in two packages: the `business-graph`
core engine, and this plugin, which binds that engine to a DeepSeek Harness
profile.

### Added

- **The core engine** (`business-graph`): the graph model (capabilities,
  entries, rules, code decisions, symbols, resources), the SQLite knowledge
  store, the CodeGraph adapter, the query layer and the HTML renderer. The
  core is a standalone library and CLI and needs no harness.
- **Six agent tools**, registered by the plugin:
  - `business_catalog` — list the product entries of an indexed repository,
    ordered by the signals that show which ones matter.
  - `business_analyze` — resolve one entry to its real call chain and list
    every decision point on it with file and line.
  - `business_resolve` — resolve a business term into the entries, rules and
    code places it refers to.
  - `business_paths` — trace what a change on a business term would touch:
    known rules, uncovered decision points, knowledge gaps and a rough effort
    level. This is the requirement-assessment tool.
  - `business_confirm` — store one business rule. The decision must be a
    `file:line` the analysis reported; a rule without evidence is refused.
  - `business_graph` — return the whole graph as nodes and edges.
- **A sidebar tab** ("业务图谱") in the right pane and a title-bar button
  ("打开业务图谱"): a project picker, an entry search, a "只显示已确认"
  toggle, the graph canvas, an entry detail drawer (effort, knowledge gaps,
  confirmed rules, decision points, call chain) and a bottom bar that takes a
  business phrase and reports the impact of changing it.
- **One renderer, two surfaces**: the panel draws the graph with
  `renderGraphHtml` from the core — the same function the command line uses.
- **A command line** for the core: `init`, `catalog`, `analyze`, `resolve`,
  `paths`, `confirm`, `alias`, `aliases`, `list` and `export`, with `--home`,
  `--project` and `--json`.
- **An export** to `index.html`, `graph.json` and `paths.md`. The sidebar
  writes it into `<project>/.business-graph`; the CLI writes it wherever
  `--out` points.
- **A storage layout** that works without a harness: the database lives in the
  core's own directory (`~/.business-graph/business-graph.db`), overridable
  with `BUSINESS_GRAPH_HOME`, the CLI's `--home` or the plugin config's `home`
  / `databasePath`. One profile per (project, method, path), an evidence row
  per rule, and an FTS index over the stored knowledge.
- **A plugin config** with `defaultProjectRoot` and `enabled`; with
  `enabled: false` the plugin registers nothing at all.

### Known limits

- The dynamic layer — running a payload and watching which branch the code
  takes — is not implemented. The analysis is static: it says where the code
  decides, not which branch ran.
- Decision candidates are extracted by heuristics over `if` / `case` /
  ternary, so they carry noise. They are returned as candidates; a human (or
  an agent that has read the line) confirms the ones that carry product
  meaning.
- Everything depends on a CodeGraph index. Without one the tools report the
  missing index instead of guessing.
- The effort level is arithmetic — files, symbols, uncovered decisions,
  known rules — and not a judgement of how hard the change is.

[0.1.0]: https://github.com/crazy3water/dsh-business-graph/releases/tag/v0.1.0

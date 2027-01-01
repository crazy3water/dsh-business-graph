# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.6.2] - 2027-01-01

The plugin now says what it is *for*, not only what it does.

### Changed
- README.md / README.zh-CN.md: lead with the purpose — a tool for the agent, which explains a product's
  business interaction chain in minutes and binds that chain to the code chain behind it — and state the
  three uses it serves: handover, understanding a process, and systematic assessment while iterating.
- The handover scenario stays the wedge, but it is now one of three uses rather than the whole story.
- assets/skills/business-graph/SKILL.md: the description the agent reads first now states the purpose and
  the three uses; the body explains how the business chain and the code chain are bound to each other.

## [0.6.1] - 2027-01-01

The repository now says what it is, in the places people look for it.

### Added

- **A picture of the graph** (`docs/images/`) — what the agent works from,
  drawn: the entries, the rules someone confirmed with the file and the line
  they were read from, and the decisions that carry them.

### Fixed

- **The CodeGraph package name in the install instructions** — it pointed at
  `@colbycode/codegraph`, which is not on npm; the package is
  `@colbymchenry/codegraph`. The runtime already tried both; the docs now
  name the one that exists.

### Changed

- **The package says what it does** — the description on npm now names the
  thing, and the keywords name the fields it is found in.

## [0.6.0] - 2026-12-31

A chain can be read three ways, and a person can join the chains by hand.

An agent that has to answer "how does this work" now gets the **lane** of
every step — who is answerable for it — the **places the code forks**, and
the **way two chains talk to each other**: over what, and what happens when
nothing comes back. The last two are business facts that no static analyser
can find, so the agent is asked for them and a person decides.

### Added

- **`business_describe` takes a lane** — who is answerable for a step. It
  comes back on the entry, and the swimlane draws the step in that row.
- **`business_chain` says the lane of every step** — and whether the lane was
  written down or read from the code.
- **`business_chain` says where the code forks** — the decisions of a step,
  with the file, the line and the condition, so the agent knows where the
  step is not one thing.
- **`business_propose_link` takes `channel` and `retry`** — how the two talk
  to each other (rpc, mq, http) and what happens when the answer does not
  arrive. Both come back on the proposal and on the chain.
- **The wiring desk** — `business-graph serve` opens it at `/wiring`: two
  chains are joined by hand, a chain is renamed and reordered, a step is
  given its lane, and the requests that wait for a decision are answered.

### Changed

- **The core it embeds is 0.8.0** — the plugin carries the core that draws
  the swimlane, the sequence and the steps and rules, that folds a chain
  away, and that reads the lane of a step off the file the code lives in.

## [0.5.0] - 2026-12-31

A rule may name an interface, and a big repository is read within limits that
can be raised.

### Added

- **A rule may name an interface** — `business_boundary` with the action
  `rule` takes `implements`, and the classes that implement it are found in
  Java, C#, Kotlin, TypeScript and Python. The name is matched as the code
  writes it, so `OrderPort` finds `com.example.spi.OrderPort` too.
- **The scan takes limits** — `business_boundary` with the action `scan` takes
  `max_files` (20000 by default) and `max_per_rule` (1000 by default), and
  says out loud which limit was reached.

### Changed

- **The core it embeds is 0.7.0** — the plugin carries the core that reads the
  doors of a class that implements an interface, that reads a directory named
  `out`, and that writes a confirmed rule onto a door a person locked.

## [0.4.0] - 2026-12-31

The plugin now ships its working method as a skill, so an agent that has the
tools also has the way to use them.

### Added

- **A skill inside the package** — `assets/skills/business-graph/SKILL.md` is
  registered with the harness skill catalogue when the plugin loads. It tells
  the agent what to do with the eighteen tools, in what order, and what it
  must not do: guess from a name, write a rule without a `file:line`, approve
  its own request, or ask about a pair that was rejected.
- **The catalogue sees it without configuration** — the skill is published
  with the same shape the bundled skills use, so the agent loads it the way it
  loads any other. A skill of the same name in a project or user directory
  replaces this one.

### Changed

- **The tools are released together** — unloading the plugin now takes the
  tools and the skill off the host in one step, synchronously, so a host that
  asks what the plugin offers right after the unload gets the truth.

## [0.3.1] - 2026-12-31

### Added

- **A candidate carries its own request** — `business_seams` returns the
  `proposal` of every candidate: the two chains and the two entries, ready to
  be sent to `business_propose_link`.

### Changed

- **`business_seams` says what the agent does next** — read the code of both
  entries, decide whether they are one thing, and answer it with
  `business_propose_link`. A reason that is only said in the answer is lost.

## [0.3.0] - 2026-12-31

The agent can now read what one step of a chain hands to the next, and ask
for it when nobody wrote it down.

### Added

- **`business_seams` reports the new kind** — two steps of a chain whose order
  was written down but whose handover was not. The candidate carries the
  command that answers it.

### Changed

- **The chain shows the written handover** — the `seam_in` of a step is the
  reason a person wrote down, with the `via` when it is known. The seam of
  the code is what is left when nobody wrote anything down.
- **`business_propose_link` says it joins two steps of one chain too** — with
  both steps named.

## [0.2.1] - 2026-12-31

### Fixed

- **The README said seventeen tools** — there are eighteen. The Chinese readme
  said it too. Both now count right, and both list `business_chain_write`.

## [0.2.0] - 2026-12-31

The order of the doors in a chain is somebody's decision, not the tool's guess.
The agent can now write that order down.

### Added

- **`business_chain_write`** — write a chain down. The action `create` opens a
  chain, `add` puts a door into it, `move` moves a door, `remove` takes one
  out, `set` names and describes the chain, `delete` drops the chain and lets
  the doors leave it. The doors themselves stay in the graph.
- **`title` and `composed` on the chain tools** — `business_chain` and
  `business_chains` now say what a chain is called and whether its order was
  written down or worked out.

### Changed

- **The core is at 0.5.0** — the dependency moved from `^0.4.0` to
  `^0.5.0`. The plugin gives the agent seventeen tools now.

### Fixed

- **Two type errors in the tool layer** — the link request renderer and the
  chain writer had types that did not match the core. The plugin builds clean.

## [0.1.9] - 2026-12-31

A rule and a door are two different things, so they no longer share a verb.
A link now says what the two stand on.

### Added

- **`business_propose_link` takes a `via`** — the table, the file or the
  queue topic the two doors stand on the way to each other. The agent that
  read the code is the only one who knows it, so it writes it down.
- **`business_boundary` with the action `remove`** — takes a door out again,
  with the rules that hang on it.

### Changed

- **The actions are named for what they do** — `rule` writes a rule,
  `rule_remove` takes one away, `list` reads them, `scan` runs them, `add`
  puts a door in by hand and `remove` takes it out.

## [0.1.8] - 2026-12-31

A boundary is the start of a chain. The agent can now find the doors the
index does not know, and put one in by hand.

### Added

- **`business_boundary` with the action `scan`** — reads the boundary rules
  of the repository, finds the doors they point at and puts them into the
  graph. The rule that names the kind of a door now decides the kind of the
  door, and the identity of the rule decides the identity of the door.
- **`business_boundary` with the action `new`** — puts one door in by hand:
  the kind, the identity, the place in the code, the chain it starts. Adding
  a door by hand is how a chain begins.
- **The flags of a door are read as values** — `--file`, `--line` and
  `--symbol` were switches, so the words behind them were thrown away and
  the door came out with no code behind it.

### Changed

- **The rule's own fields are named for what they are** — `identity` became
  `identity_template` and `symbol` became `symbol_pattern`, so the identity
  of a door and the identity of a rule no longer share a name.
- **The core is `^0.4.0`** — the version the tool reports is the version that
  was published.

### Fixed

- **The glob of a rule really matches** — `**/rpc/**` became a pattern no
  file could satisfy.
- **A rule with `scope: method` and no class names the door** — the
  identity was empty and the door was dropped.
- **The definition behind a door is found** — a module-level function no
  longer inherits the class that stood further up the file.
- **Two doors that share a helper are not neighbours** — the chain behind an
  RPC tool ends in the same `_call` as every other one.

## [0.1.7] - 2026-12-31

The seams said "use `business link`" — a command that never existed. The
command is `business-graph propose link`.

### Changed

- **`business_propose_link` joins two steps of the same chain** — the core
  refused to link a chain to itself, yet that is what a person means when
  they say "this one happens before that one". Both steps have to be named,
  and then the chain is ordered by the link.
- **`business_propose_link` names the command that exists** — the tool
  description and the seam advice point at `business-graph propose link`.
- **The core is `^0.3.2`** — the version the tool reports is the version that
  was published.

## [0.1.6] - 2026-12-31

The tool stops guessing and starts asking.

### Removed

- **`business_bind` is gone** — the runtime binding asked for a fact about the
  data and then paired the entries that share it. What CodeGraph already
  links (the call chain inside one process) is a fact; what crosses a process
  is not, and two entries that are one business usually sit in two
  repositories. The agent states that relation with a reason
  (`business_propose_link`) and it waits for a decision, like every other
  request.

### Added

- **`business_describe`** — name a boundary: the business chain it belongs
  to, the name the product gives it, one line of summary. The analysis said
  what the code does; this says what the business calls it, and the chain
  view reads both.
- **`business_boundary`** — the doors the code index does not know: an RPC
  service, a queue consumer, a scheduled job. The rules live in the
  repository, in `.business-graph/boundaries.yaml`, next to the code they
  talk about.

### Changed

- **The core is `business-graph@^0.3.0`** — the model changed: a boundary is
  the start of a chain, and the runtime bindings are gone.
- **The coverage map counts the chain, not the sources** — the fifth
  dimension is now the relations between boundaries that are confirmed facts,
  and the gap code is `candidate_links` instead of `candidate_sources`.
- **The seams say `code` or `missing`** — a `data` seam, which meant "these
  two touch the same file", is gone with the bindings.

## [0.1.3] - 2026-12-30

The plugin now carries the chains. The nine tools answered "what does this
product expose"; these seven answer "what does this product do, step by
step, and where was it cut in two".

### Added

- **`business_analyze_project`** — reads a whole project into the graph in one
  call, instead of one call per entry. A repository nobody knows yet gets
  into the graph in a single step; the page routes of a front end stay out
  unless they are asked for.
- **`business_chains`** — the business lines of the project: the entries of
  one product, in the order the seams give, and the entries that belong to no
  line yet.
- **`business_chain`** — one line in full: its steps in order, the code behind
  every step, the rules that were written down and the parts nobody knows yet.
- **`business_seams`** — the pairs of entries that look like one thing and are
  not joined yet: two that touch the same data, two that reach each other in
  code, two that share a file, two steps of one line with nothing between
  them. The tool points; it does not judge.
- **`business_propose_link`** — asks for two lines to be joined. The request
  waits for a person: a wrong join is worse than a missing one.
- **`business_proposals`** — the requests that are waiting for a decision, and
  the ones that were decided.
- **`business_decide_proposals`** — approves or rejects them. A rejected pair
  is not asked about again.

### Changed

- **The core is `business-graph@^0.2.5`** — it reads a whole project in one
  pass and keeps everything an entry already had.

## [0.1.1] - 2026-12-30

Two settings that decide how the plugin talks to CodeGraph.

### Added

- **`codegraphBin`** — the path of the CodeGraph CLI, when it is not on the
  `PATH`. On Windows the CLI is installed as `codegraph.cmd`, which Node cannot
  run directly; the core resolves the JavaScript entry of the installed package
  by itself, and this setting is the way out for an unusual installation.
- **`codegraphTimeoutMs`** — how long one CodeGraph call may take. A very
  large project makes the CLI slow, and the default of the core is now a
  minute.

### Changed

- **The core is `business-graph@^0.2.1`** — the business chain, the seam
  candidates and the connection requests came with it.

## [0.1.0] - 2026-12-28

The first release. It ships the whole idea in two packages: the `business-graph`
core engine, and this plugin, which binds that engine to a DeepSeek Harness
profile.

### Added

- **The core engine** (`business-graph`): the graph model (capabilities,
  entries, rules, code decisions, symbols, resources), the SQLite knowledge
  store, the CodeGraph adapter, the query layer and the HTML renderer. The
  core is a standalone library and CLI and needs no harness.
- **Nine agent tools**, registered by the plugin:
  - `business_catalog` — list the product entries of an indexed repository,
    ordered by the signals that show which ones matter.
  - `business_analyze` — resolve one entry to its real call chain and list
    every decision point on it with file and line.
  - `business_review` — judge a whole round of decision points at once: every
    point is either a business rule (written with its evidence) or plumbing
    that somebody looked at and found empty.
  - `business_resolve` — resolve a business term into the entries, rules and
    code places it refers to.
  - `business_paths` — trace what a change on a business term would touch:
    known rules, uncovered decision points, knowledge gaps and a rough effort
    level. This is the requirement-assessment tool.
  - `business_confirm` — store one business rule. The decision must be a
    `file:line` the analysis reported; a rule without evidence is refused.
  - `business_bind` — record one relation the code alone cannot show: the
    place where the product is assembled by data instead of by code.
  - `business_coverage` — the knowledge coverage map: five dimensions, one row
    per entry, the worst-known first.
  - `business_graph` — return the whole graph as nodes and edges.
- **The graph draws the data-driven path.** A binding becomes a `resource`
  node with the entry that writes the data, the entry that reads it and the
  implementations it dispatches to. Two doors that no code connects are
  connected through the data they share.
- **An analysis is remembered.** `business_analyze` stores what it found: the
  call chain and the decision points go into the entry's profile, so the graph
  shows the branches of an entry instead of only the rules that were confirmed
  by hand. An analysis never overwrites a rule — it only says what the code
  looks like.
- **The graph draws the branches.** Decision points become `decision` nodes;
  the ones a rule points at turn `confirmed`, the rest stay `candidate`. A
  decision point that no symbol owns hangs under its entry
  (`entry_contains_decision`).
- **The knowledge coverage map.** `business_coverage` measures five
  dimensions — entry, capability, rules, decisions and sources — and gives one
  row per entry, the worst-known first. A route that was never analysed is a
  *blank* row, not an empty one: a blank row is an instruction to go and look.
  This is the honest answer to "the graph cannot know what nobody recorded".
- **A sidebar tab** ("业务图谱") in the right pane and a title-bar button
  ("打开业务图谱"): a project picker, an entry search, a "只显示已确认"
  toggle, the graph canvas, an entry detail drawer (effort, knowledge gaps,
  confirmed rules, decision points, call chain), a **覆盖率** tab that draws
  the coverage map next to the graph, and a bottom bar that takes a business
  phrase and reports the impact of changing it.
- **The sidebar judges too.** The entry drawer lists the decision points that
  have no rule yet, each with a *keep* / *dismiss* choice, and the choices go
  out as one round. A dismissed point is remembered as looked-at-and-empty, so
  the next round does not raise the same line again.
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
- **The plugin says which core it carries.** The core is embedded at build
  time, so a bug report has to name the engine that produced it. The build
  reads the core's `package.json` and writes the version into the artifact;
  the plugin reports `core_version` and `plugin_version` in the `state`
  route, `core_version` in the `business_graph` tool output, and the panel
  shows both in its toolbar. The core's own plan for what each version is
  for — and the compatibility policy between the core, its database and the
  plugins that embed it — is
  [`business-graph/ROADMAP.md`](https://github.com/crazy3water/business-graph/blob/main/ROADMAP.md).

### Changed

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
- The bindings of a project are drawn in the graph and listed in the panel,
  but an agent cannot list them on its own yet. Reading them back is a 0.2.0
  item of the core's roadmap.

[0.1.0]: https://github.com/crazy3water/dsh-business-graph/releases/tag/v0.1.0

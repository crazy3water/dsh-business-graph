# Business Graph

> **A tool for the agent.** It lets an AI explain a product's business interaction chain in minutes,
> and binds that business chain to the chain of code it lives in — every rule carrying the file and
> the line it was read from.

![The graph the agent works from: the entries of a product, the rules someone confirmed with the file and the line they were read from, and the decisions that carry them](docs/images/graph-view.png)

The core is [`business-graph`](https://github.com/crazy3water/business-graph) — a library and a CLI
that know nothing about any harness. This repository is the DeepSeek Harness plugin around it.

## What it is for

The agent is the reader. Three things it can do with the graph that it cannot do without it:

- **Business knowledge handover** — a new engineer, or a fresh session, asks "how does this actually
  work?" and gets the chain, its steps, and the rules someone already confirmed, each with
  `file:line`.
- **Understanding a process** — "what does the order flow do, step by step?" and the agent answers
  with the swimlane: who owns each step, in what order, where the code forks, and what each step
  hands to the next.
- **Systematic assessment while iterating** — "if we change this business point, what else moves?"
  and the agent reads the answer off the recorded rules and the recorded handovers instead of out of
  memory.

Two things make that possible:

- **The business chain is a chain of doors.** A step is an entry — a route, an RPC service, a queue
  consumer, a scheduled job — and it carries a lane (who is answerable for it), the places the code
  forks, and what it hands to the next step. A chain reads three ways: swimlane, sequence, and steps
  and rules.
- **Every step is bound to the code chain behind it.** The call chain is real — it comes from the
  CodeGraph index, with file, line and role — and every rule is stored together with the line it was
  read from. The business chain and the code chain are two views of one thing, not two documents
  that drift apart.

## What it solves

A requirement says "the quota cap is 10,000". That rule lives in a branch of a service file, next to
three technical checks. Another requirement says "alerts are shown by strategy convention", and
that one lives in a different repository.

The binding between **business meaning and code implementation** usually lives in the heads of a
few people, or in comments without context.

Business Graph makes that binding explicit, and every rule carries `file:line` evidence:

- **The product entry is the anchor.** An entry is an HTTP route the product exposes
  (`GET /api/alerts`); you do not have to know which function is "the business logic" before you
  start.
- **The call chain is real.** It comes from the CodeGraph index, not from the model's guess, and it
  carries file, line and role (handler / service / repository / util).
- **Decision points are candidates, not verdicts.** Every branch that could carry business meaning
  (`if`, `switch case`, ternaries) is listed with its file and line, ranked by importance. Deciding
  which one is a rule is the work of a human, or of an agent that has read the line — the tool does
  not decide.
- **What gets stored is evidence.** A confirmed rule is stored together with the code location it
  was read from, so the next assessment reads it instead of re-reading the code and guessing again.
- **Two entries that are one business are usually in two repositories.** No static analyser can see
  that one hands its result to the other across a queue, a table or a service call. The tool does
  not guess: the agent (or a person) states the relation with a reason, it waits for a decision,
  and the graph draws the path through it.
- **The doors the index does not know are written down in the repository.** An RPC service, a queue
  consumer, a scheduled job: a small file, `.business-graph/boundaries.yaml`, says how to recognise
  them, next to the code they talk about.

## The wedge today: handover first

Of the three uses above, this tool chases one for now: **product knowledge handover** — when a
product changes hands, or is handed to an AI to keep building, the team needs to know, in bounded
time, "what the business rules of this product are, which line of code each one sits on, and which
ones nobody knows yet".

Understanding a process and assessing a change are branches that grow out of this scenario. They
are not the main battleground.

### How to tell whether it is working: three metrics

The tool cannot tell you whether it is worth anything, so these three numbers have to be written
down by hand:

| Metric | How it is measured | What counts as working |
| --- | --- | --- |
| **A. Repeat-question rate** | How many times a month the team asks "what business rules does this change touch / where does this convention live" | ≥ 10 times a month: the tax of repeated archaeology is heavy enough for the tool to save time |
| **B. Time to first change** | The hours a newcomer (or a fresh AI session) spends on their first pull request | From "a few weeks" to "a few days" |
| **C. Assessment rework rate** | The assessment says "this touches N places"; the work actually lands in M | M is clearly below N: the assessment can be trusted |

How to use them: **measure the baseline first** (two weeks, write down A, B and C) → **run three
real handover tasks** (hand a real piece of the business to a fresh session or a newcomer, and watch
where it gets stuck) → **measure again**. If none of the three moved, the tool is not earning its
keep on this project: stop adding features and change the question.

## Why this is not another wheel

| Existing tool | What it does | What is missing |
| --- | --- | --- |
| CodeGraph | Static symbol graph: functions, calls, impact, routes | No notion of a business rule; forgets what a human confirmed |
| Coverage (JaCoCo and friends) | Which lines ran | Does not say which line *is* a convention, and does not persist across repos and releases |
| Plain RAG / document search | Retrieves text fragments | Retrieved fragments have no hard binding to the code they describe |
| AI code-analysis plugins | One-off answers | Answers are not kept, so the next assessment starts from zero |

Business Graph does not reimplement CodeGraph. It uses CodeGraph as the foundation and adds a
layer of persistent **business semantics ↔ code location** on top. CodeGraph answers "how is the
code wired together"; Business Graph answers "which of those wires is a business rule, and has
someone confirmed it".

## The core and the plugin

There are two packages, and the split matters.

| | `business-graph` (core) | `dsh-business-graph` (plugin) |
| --- | --- | --- |
| What it is | A standalone Node/TypeScript library and CLI. It owns the graph model, the SQLite store, the CodeGraph adapter and the query layer. | The DSH integration: it opens the core's database, registers nine agent tools and fifteen IPC routes, and ships a sidebar panel that draws the graph. |
| How you use it | `business-graph` in a shell, or a plain `index.html` export you open from disk. No harness needed. | Inside a DSH profile: ask the agent in the conversation, or open the "业务图谱" tab in the sidebar. |
| Where it lives | The `business-graph` npm package, installed on its own. | This repository. |

The plugin is thin on purpose: it bundles the core into `lib/index.js` at build time, so the installed
plugin pulls in no npm dependency of its own. The core is what makes an AI able to read a business
path; the plugin is one of three surfaces onto it — the other two being the command line and the
exported HTML. If all you need is the graph, install the core and leave the plugin alone.

Because the core is embedded, the plugin has to say **which core it carries**: a bug report that
does not name the engine cannot be reproduced. The build reads the core's `package.json` and writes
the version into the artifact; the plugin reports it in the `state` route (`core_version`,
`plugin_version`), in the `business_graph` tool output (`core_version`) and in the panel's toolbar.
The core's own plan for what each version is for lives in
[`business-graph/ROADMAP.md`](../business-graph/ROADMAP.md).

## Install

```bash
# 1. the plugin
dsh plugin --profile web add dsh-business-graph

# 2. the foundation: CodeGraph CLI
npm i -g @colbymchenry/codegraph

# 3. index the repository you want to analyse (run inside it)
cd /path/to/your-repo && codegraph init

# optional: the core CLI on its own (the plugin already bundles it)
npm i -g business-graph
```

Both packages are on npm (`dsh-business-graph`, `business-graph`) and both are on
[GitHub](https://github.com/crazy3water/dsh-business-graph). In China the npm mirror is the
default; it picks a new release up within minutes — ask it to catch up with
`curl -X PUT https://registry.npmmirror.com/dsh-business-graph/sync`.

It is also in the [DSH plugin market](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin), and
if it saved you an afternoon, a star helps the next person find it.

A release published in the last 24 hours is not installed by the plain `add` (the package manager
only takes versions that have been out for a day). To try the newest one straight away, name it:
`dsh plugin --profile web add dsh-business-graph@0.1.0`.

For local development, link the plugin into your profile:

```json
// ~/.dsh/profiles/web/package.json
{
  "dependencies": {
    "dsh-business-graph": "link:/path/to/dsh-business-graph"
  },
  "dsh": { "profile": { "bundles": ["dsh-business-graph"] } }
}
```

After installation the shell shows a "业务图谱" tab in the right sidebar and a "打开业务图谱"
button in the title bar.

## Use

### In the conversation (recommended)

The plugin gives the agent eighteen tools. The first nine answer *what this
product exposes*; the nine after them answer *what this product does, in
what order, and where was it cut in two*.

| Tool | Purpose |
| --- | --- |
| `business_catalog` | Which entries this project exposes, ordered by the signals that show which ones matter (test files that depend on it, sibling routes in the same file, dependent symbols, commits in the last 90 days) |
| `business_analyze` | Analyse one entry: the real call chain, and every decision point on it with `file:line`; **the analysis is remembered in the knowledge base** (chain and branches are stored, existing rules are left alone) |
| `business_resolve` | Resolve a business term ("额度上限") into the entries, rules and code places it refers to |
| `business_paths` | **The requirement-assessment tool**: what a change on that term would touch — known rules, uncovered decision points, knowledge gaps and a rough effort level |
| `business_confirm` | Write one business rule into the graph, anchored at a `file:line` the analysis reported; **a rule without evidence is refused** |
| `business_describe` | **Name a boundary**: the business chain it belongs to, the name the product gives it and a one-line summary. The analysis said what the code does; this says what the business calls it |
| `business_boundary` | **The doors the index does not know**: an RPC service, a queue consumer, a scheduled job. The rules live in the repository (`.business-graph/boundaries.yaml`), next to the code they talk about. A rule may name the annotation the door carries, the path it lives in, the shape of its name, or the interface its class implements. The action `rule` writes a rule, `list` reads them, `rule_remove` takes one away; the action `scan` runs the rules and puts the doors it finds into the graph — with `max_files` and `max_per_rule` to bound a big repository; the action `add` puts one door in by hand — adding a door by hand is how a chain begins — and `remove` takes a door out again |
| `business_review` | **Judge a whole round at once**: which decision points carry a rule and which are plumbing, written down in one call. A confirmed point becomes a rule; a dismissed point is remembered as *looked at and not product knowledge*, so it is not raised again |
| `business_coverage` | **The knowledge coverage map**: five dimensions (entry, capability, rules, decisions, chain) and one row per entry, worst-known first — what the team knows and what is still dark |
| `business_graph` | The whole graph as nodes and edges: capabilities, entries, rules, the code decisions that carry them, and the symbols in between |
| `business_analyze_project` | **Read a whole project in one call**: every entry's call chain and decision points go into the graph, so a repository nobody knows yet becomes visible in one step; the page routes of a front end stay out unless they are asked for |
| `business_chains` | **The business lines of the project**: the entries of one product, in the order the seams give, and the entries that belong to no line yet |
| `business_chain` | **One line in full**: its steps in order, the code behind every step, the rules that were written down, and the parts nobody knows yet |
| `business_seams` | **Where it was cut in two**: the pairs of entries that look like one thing and are not joined yet — reaching each other in code, sharing a file, two steps of one line with nothing between them, and two steps of a line whose order was written down but whose handover was not. The tool points; the judgement is still a person's |
| `business_propose_link` | Ask for two lines to be joined; the request waits for a person, because a wrong join is worse than a missing one. Give the reason, and the `via` — the table, the file or the topic the two stand on — when it is known. Two steps of the *same* line are joined the same way, when both of them are named: that is how one says what the first step hands to the second |
| `business_proposals` | The requests waiting for a decision, and the ones already decided |
| `business_decide_proposals` | Approve or reject them; a rejected pair is not asked about again |
| `business_chain_write` | **Write a chain down**: the order of the doors in it is somebody's decision, not the tool's guess. Create the chain, put a door in, move a door, take one out, name it, describe it, or drop the chain |

A typical exchange:

> User: we are changing the alert display convention. What does that touch?
>
> Agent: (calls `business_paths('预警口径')`) The term resolves to one entry, `GET /api/alerts`
> (`backend/app/api/alerts.py:19`), whose chain runs through `alert_store.list_recent` — 6 files,
> 4 symbols. Two decision points on that chain have no rule yet: `alerts.py:112` checks whether the
> source is a strategy and `alert_store.py:81` picks the display tier. The rule "strategy alerts
> carry no change percentage" is already confirmed at `alerts.py:113`.
>
> User: remember that a strategy alert never shows the change percentage.
>
> Agent: (calls `business_confirm` with the rule and its `alerts.py:113` evidence)

Later, when someone asks why a strategy alert has no change percentage, the agent calls
`business_paths` first and answers from the confirmed rule instead of re-reading the file.

The graph is not filled in by hand, it grows out of the analysis: every `business_analyze` puts
that entry's call chain and branches into the knowledge base. The agent then recognises which
branch is the business convention and pins it with `business_confirm`. What nobody has recognised
yet stays a candidate, waiting in the graph.

### The working method, as a skill

The tools say what every call does; the **skill** says what to do with them, in
what order, and what the agent must not do. It ships inside the plugin
(`assets/skills/business-graph/SKILL.md`), so a profile that installs the
plugin gets the method with it — there is no second file to copy and no
setting to turn on.

| | |
| --- | --- |
| What it is | A short instruction set: how a business term is resolved, how a requirement is checked against what the code actually does, how a chain is read, and when to stop and ask a person |
| Where it comes from | `assets/skills/business-graph/SKILL.md` in this package |
| Who it is for | The model. It is loaded when a task needs product meaning, not when a task is a plain code change |
| What it forbids | Guessing from names, writing a rule without a `file:line`, approving its own request, asking about a rejected pair again |

The agent loads it the way it loads any other skill; the catalogue picks it up
from the plugin. A person who wants a different method writes their own
`business-graph` skill in a project or user directory — theirs wins over this
one.

### When two entries are one business

There is one shape of product the static analyser cannot follow on its own:
```python
# backend/app/strategy/monitor.py
for rule in rules:                       # the rules come from the database…
    rtype = rule.get("type", "signal")   # …and the type picks the implementation
    if rtype == "strategy":
        result = self._match_strategy(rule)
    elif rtype == "ladder":
        result = self._evaluate_ladder(rule)
    ...
```

Two entries are often one business, and the code cannot show it: "the rules live in a table; the
main flow reads the configuration and loops over the rules it names" spans two repositories, and a
static analyser never sees it. So the agent states the relation and it waits for a decision:

> Agent: the rule `POST /api/monitor-rules` writes is the rule `GET /api/monitor-rules` reads, and
> a hit on it places the order through `POST /api/simulations`. Those are three steps of one
> business, and no code connects them.
>
> Agent: (calls `business_propose_link` with the two chains and the reason)

A request becomes a proposal — a row with the two chains, the reason, the evidence and a status.
Nothing is joined until the request is approved; a refused pair is remembered, so it is not offered
again as a candidate. The first decision stands.

The same goes for a door the index does not know. When the agent reads the code and finds an RPC
service, it writes down how to recognise it:

> Agent: (calls `business_boundary` with the action `rule`, the name `rpc-classes`, the kind `rpc`,
> the annotation `@RPC` and the path `**/rpc/**`)

Many doors wear no annotation at all: they are the methods of a class that implements a known
interface. The rule may name that interface instead:

> Agent: (calls `business_boundary` with the action `rule`, the name `order-port`, the kind `rpc`,
> the interface `OrderPort` and the scope `method`)

The rules live in `.business-graph/boundaries.yaml` in the repository, so they are reviewed,
versioned and shipped with the code they describe.

Then the doors are found and put into the graph. A big repository is read within limits, and the
agent may raise them:

> Agent: (calls `business_boundary` with the action `scan`, and `max_files` 50000 when the
> repository is big)

And a door no rule can point at — a job the code registers by calling a scheduler — is put in by
hand, which is how a chain begins:

> Agent: (calls `business_boundary` with the action `add`, the kind `job`, the identity
> `nightly.pipeline`, the file `backend/app/jobs/nightly.py` and the chain `盘后管道`)

### Reading a chain three ways

A chain is read in three ways, and the plugin hands the agent all three:

| View | The question it answers |
| --- | --- |
| **泳道流程图** — the swimlane | Who is answerable for each step, in which order, and where the code forks |
| **交互时序图** — the sequence | How the steps talk to each other, over what, and what happens when nothing comes back |
| **步骤与规则** — the steps and the rules | What is written down, next to the code it came from, and what is still unknown |

The **lane** is who is answerable for a step. It is a business fact, so the agent is asked for it
and a person confirms it:

> Agent: (calls `business_describe` with the method, the path and the lane `监控服务`)

When nobody wrote a lane down, the name of the file the code lives in is the closest thing the
code can say, and the chain says so: `lane_source` is `written` or `module`.

The **sequence** shows what the code cannot: which call goes over the wire, and what happens when
the answer does not come back. Both are written down with the handover, and the agent is the one
who reads the code and knows:

> Agent: (calls `business_propose_link` with the two chains, the reason, the channel `mq` and the
> retry `重试 3 次，每次隔 10 秒`)

Every chain is a card that can be folded away on the page, and there is a button that opens or
closes all of them — a repository with thirty chains is readable again.

### The wiring desk

The page a person uses to join the chains by hand lives at `/wiring` of
`business-graph serve`, and the export writes it as `wiring.html`. On the desk the chains are
joined (with the two steps that hand over, why they are one, and what they hand over through), a
chain is renamed and reordered, a step is given its lane, and the requests that wait for a
decision are answered. Nothing is written behind your back: every button posts to the local
server, and the static page falls back to printing the command line to run.

### In the sidebar

- **Left rail**: the entries of the project, with a tick on the ones that carry confirmed rules.
- **Centre canvas**: the graph itself, drawn by `renderGraphHtml` from the core — the same renderer
  the command line uses.
- **Right drawer**: the selected entry's detail — effort, knowledge gaps, confirmed rules with their
  `file:line`, decision points (covered and uncovered), and the call chain.
- **Bottom bar**: type the change in the product's language and read its impact.
- **覆盖率**: the knowledge coverage map, worst-known entry first.
- **导出**: writes the graph into `<project>/.business-graph`.

### Judging a round of decision points

`business_review` is the handover loop: an agent (or a person) reads the decision points of an
entry and says, for each one, *this line is a business rule* or *this line is plumbing*. One call
carries the whole round:

```
business_review({
  method: 'POST',
  path: '/api/credit/apply',
  items: [
    { decision: 'app/api/credit.py:34', action: 'confirm',
      title: '评分低于阈值直接拒绝',
      statement: '评分低于 600 分的申请不予授信。',
      kind: 'caliber' },
    { decision: 'app/api/credit.py:62', action: 'dismiss', reason: '只是重试分支' }
  ]
})
```

A confirmed point becomes a rule with its evidence. A dismissed point is remembered as *looked at,
and there is no product knowledge in it* — so the next round does not raise the same line again.
The point that carries a rule cannot be dismissed: the two facts would contradict each other, and
the tool refuses instead of picking one.

The sidebar does the same thing through a form: the right drawer lists the decision points of the
selected entry, and each uncovered point gets a **keep** / **dismiss** choice. The chosen judgments
are sent as one round when **提交评审** is pressed.

## Where the data lives

`~/.business-graph/business-graph.db` — SQLite, in the core's own storage directory rather than a
DSH state domain, so the tool works without a harness. Overrides: the `BUSINESS_GRAPH_HOME`
environment variable, the CLI's `--home` flag, and the plugin config's `home` / `databasePath`
fields.

The plugin config also has `defaultProjectRoot` (the repository the tools use when the caller does
not name one) and `enabled` — with `enabled: false` the plugin registers nothing at all: no routes,
no tools, no database.

Two more settings decide how the plugin talks to CodeGraph: `codegraphBin` points at the CLI when
it is not on the `PATH` (on Windows the CLI is installed as `codegraph.cmd`, which Node cannot run
directly, and there is no `codegraph.exe` — the core starts the JavaScript entry of the installed
package with its own Node instead), and `codegraphTimeoutMs` says how long one call may take. A
very large project makes the CLI slow, and the default is now a minute.

Inside the database: one profile per (project, method, path), so storing the same entry again
**updates** it instead of piling up duplicates; every rule has an evidence row; an FTS index backs
full-text search over the stored knowledge.

## The exported files

The 导出 button in the sidebar writes `index.html` and `graph.json` into `<project>/.business-graph`.
The command line writes the same two files wherever `--out` points; with `--term <term>` it adds
the impact report as well.

| File | What it is |
| --- | --- |
| `index.html` | A standalone page with the graph in it. Open it from disk; no server, no assets. |
| `graph.json` | The graph document: version, project, nodes, edges, stats. Read it with your own tooling. |
| `paths.md` | The change-impact report for one business term, in Markdown (`paths.ndjson` sits beside it). |

## Honest limits

- **This is static analysis.** It tells you "the code decides here", not "this request took that
  branch". Covering branches needs one payload per branch and a real run — that is the dynamic
  layer, which this plugin **does not implement**.
- **Some relations cannot be found by the tool.** When two entries are one business because they
  share a table, or because one feeds the other across a queue, the two halves are usually in two
  repositories. The tool does not guess — it asks, and the answer waits for a decision.
- **Decision candidates are noisy.** They are picked by heuristics (`if` / `case` / ternary) with the
  obvious technical conditions filtered out, but "is this line a business rule" is still a human
  (or agent) confirmation. That is exactly why the store keeps a confirmed state.
- **It depends on a CodeGraph index.** The plugin does not build one: the core shells out to the
  `codegraph` CLI and reads its SQLite index. When the index lags behind the working tree the
  analysis carries a warning telling you to run `codegraph sync`.
- **It does not assess a requirement for you.** It grounds the assessment: the agent no longer
  says "this is probably hard" from memory, it says "this touches `alerts.py:112` and
  `alert_store.py:81`, and one of them is a convention".
- **The effort level is arithmetic, not judgement.** `low` / `medium` / `high` is computed from the
  number of files, symbols, uncovered decisions and known rules.
- **It cannot know what it does not know.** A rule nobody recorded is simply absent. The **knowledge
  coverage map** (`business_coverage`) is the answer to that: it counts, per entry, what has been
  explained and what is still dark — and a row that was never analysed is *blank*, not *empty*,
  because a blank row is an instruction to go and look. Do not confuse it with code coverage: code
  coverage asks "which line ran", knowledge coverage asks "which part of the business a person has
  explained". The first needs the dynamic layer; the second needs a person.

## Development

```bash
npm install
npm run build        # esbuild: lib/index.js + client/client.js
npm run typecheck
npm test             # build, then node --test
npm run watch        # rebuild on change
npm run icon         # redraw assets/icon-180.png
```

The core is a separate package ([`business-graph`](https://github.com/crazy3water/business-graph))
that this plugin bundles, so the plugin has no runtime dependency of its own. A fresh clone installs
the published core from npm and builds against it; to work on the core itself, clone its repository
next to this one and point the dependency at your checkout (`npm install
business-graph@file:../business-graph`), then build the core first. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the full setup and the release checklist.

The design — the graph model, the layers, the storage layout — is in [docs/DETAIL.md](docs/DETAIL.md).

## License

MIT

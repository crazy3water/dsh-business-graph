# Business Graph · 设计说明

本文说明这套东西的整体设计：图模型、分层、存储、证据规则，以及一次需求评估是怎么从一句业务话走到代码位置的。想快速上手请看 [README.zh-CN.md](../README.zh-CN.md)。

![Business graph of a product: capabilities, entries, rules and the code decisions that carry them](preview.svg)

## 1. 边界

整套系统只做一件事：**把「产品的业务含义」和「实现它的代码位置」用证据绑在一起，并且可检索、可沉淀。**

它明确不做的事：

- 不做运行时插桩，不替用户跑报文。「某条分支这次被走到没有」是动态层的问题，本系统只做静态侧。
- 不替人判断「这行代码是不是业务规则」。它给候选、给上下文、给排序，判断留给人（或读懂了那行代码的 AI）。
- 不替代 CodeGraph。CodeGraph 是底座，这套东西是建立在它上面的一层知识。
- 不替人做需求评估。它让评估有据可依。

## 2. 分层

代码分成三层，各管各的事：

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 核心引擎 | `business-graph` 包（独立仓库/目录） | 图模型、SQLite 存储、CodeGraph 适配器、查询层、HTML 渲染器、命令行。不依赖 harness。 |
| 插件宿主侧 | `dsh-business-graph/src/host/` | 打开核心的数据库、组装 `GraphService`、注册九个 AI 工具、注册十五条 IPC 路由。 |
| 浏览器侧 | `dsh-business-graph/src/client/` | 右侧栏标签页、标题栏按钮、图谱画布、入口详情抽屉、底部影响输入条、覆盖率视图、评审表单。 |

宿主侧与浏览器侧之间只走 IPC 路由，不共享内存对象：

```text
POST /api/dsh-business-graph/{state,projects,catalog,analyze,resolve,paths,graph,graph-html,confirm,review,coverage,export,client-log}
```

宿主侧的运行时依赖只有 Node 内建模块：插件装进 profile 之后解析不到 `@deepseek-ai/*`，所以这些包一律 `import type`，由打包器擦掉。核心引擎在构建期被打进 `lib/index.js`，所以装好的插件**没有任何运行时 npm 依赖**。

因为核心是打进去的，插件必须能说出**它带的是哪个核心**：构建脚本读 `business-graph/package.json` 与插件自己的 `package.json`，用 esbuild 的 `define` 把两个版本写进产物。版本出现在三处：`state` 路由（`core_version`、`plugin_version`）、`business_graph` 工具输出（`core_version`）、面板工具栏右下角的小字。核心自己的版本计划在 `business-graph/ROADMAP.md`。

浏览器侧的图谱画布用的是核心的 `renderGraphHtml`，和命令行是同一个渲染器——一处布局，两处使用。

## 3. 图模型

六种节点：

| kind | 是什么 |
| --- | --- |
| `entry` | 产品入口，今天就是一条 HTTP 路由 |
| `capability` | 一项业务能力，也就是用户想做的事 |
| `rule` | 一条已确认的业务规则，产品对那段代码自己的说法 |
| `decision` | 代码里做决定的地方，可能承载规则，也可能只是技术分支 |
| `symbol` | 代码里的函数或方法 |
| `resource` | 代码触碰的表、文件、服务等外部物 |

节点状态：`confirmed`（人确认过的产品知识）、`candidate`（从代码里抽出来、还没被接受）、`draft`（还在写的草稿）。

边的种类：

```text
entry_invokes_symbol        symbol_calls_symbol        symbol_contains_decision
entry_contains_decision     entry_contains_rule         rule_evidenced_at_decision
rule_evidenced_at_symbol    rule_expresses_capability   capability_served_by_entry
rule_depends_on_rule        symbol_reads_resource       symbol_writes_resource
entry_reads_resource        entry_writes_resource       decision_dispatches_to
```

一条典型的链路：

```text
capability ◀──expresses── rule
capability ──served_by──▶ entry ──invokes──▶ symbol ──calls──▶ symbol
rule ──evidenced_at──▶ decision ◀──contains── symbol
```

节点 id 是**可推导的**：`entry:<METHOD> <path>`、`capability:<slug>`、`rule:<projectId>/<METHOD> <path>#<ruleId>`、`decision:<file>:<line>`、`symbol:<file>:<symbol>`、`resource:<kind>:<name>`；边 id 是 `<from> -> <to> #<kind>`。同一个人分析同一个仓库会得到同一批 id，两份图谱文档因此可以 diff、可以合并、可以进版本库。业务词做 slug 时**保留中文**——产品自己的语言是这套图的主键。

文档格式版本：`GRAPH_FORMAT_VERSION = 2`（v2 新增 `entry_contains_decision` 边：代码里没有链到的判断点，直接挂在入口下面）。

### 3.1 边界规则：索引看不到的那些门

代码索引认得 HTTP 路由，认不得 RPC 服务、队列消费者和定时任务。后者由**边界规则**描述，写在仓库里的 `.business-graph/boundaries.yaml`——跟它描述的代码放在一起，跟着代码一起评审和进版本库：

```yaml
version: 1
rules:
  - name: rpc-classes
    kind: rpc            # http | rpc | mq | job | other
    scope: class         # class | method
    match:
      annotations: ['@RPC', '@DubboService']
      path: '**/rpc/**'
    identity: '{package}.{class}#{method}'
    chain: '订单'
```

规则说「在这些文件里，带这个注解的符号是这类门」。核心的命令行 `business-graph boundary list|add|rm` 读写它，插件的 `business_boundary` 工具读写它。

### 3.2 跨边界的连接：link

两个入口常常是一件事，而它们多半不在同一个仓库里：一个写进去、另一个读出来；一个命中了、另一个去下单。中间隔着队列、隔着表、隔着一次服务调用——静态分析看不见，也不该猜。

所以这类关系由人（或 AI）说出来，并等一个人来批：

```text
{ fromChain, toChain, reason, evidence[], status }
```

申请先落在 `chain_link_proposals` 表里（`candidate`），批过才是 `confirmed`，驳回过的组合被记住、以后不再提出来。`business_propose_link` 提出申请，`business_proposals` 看有哪些在等，`business_decide_proposals` 批或驳。

图谱里画成 `link` 边；`business_seams` 列出的断点里，`code` 是代码上本来就挨着的，`missing` 是同一条链上相邻两步之间还什么都没有。

### 3.3 链的两种形态

一条业务链里的门，顺序从哪儿来？两种：

| 形态 | 顺序从哪来 |
| --- | --- |
| **推出来的** | 断点和业务常见的先后（写、读、删）；没人写过，所以随时会被重算 |
| **写定的** | 一个人（或读懂了代码的 AI）说哪扇门在前，链就照这个记 |

「写定」的链落在 `api_chains`（名字、标题、说明）和 `api_chain_steps`（门和位置）两张表里。核心的命令行 `business-graph chain create|add|rm|move|set|delete` 写它，插件的 `business_chain_write` 工具写它。

**手工加一扇门，就是在开一条链**——门是链的起点，所以 `boundary new --chain 夜班管道` 同时做两件事：把门放进图里，并且开出一条链。

链被删掉的时候，门不会跟着消失：门离开这条链，还留在图里。

## 4. 存储布局

数据库在核心自己的目录里，不在 DSH 的 state 域——这样脱离 harness 也能用：

```text
~/.business-graph/business-graph.db
```

覆盖顺序：命令行 `--home` 或插件配置的 `home` → 环境变量 `BUSINESS_GRAPH_HOME` → `~/.business-graph`。插件配置还可以直接给 `databasePath`。

用 `node:sqlite` 的 `DatabaseSync` 打开，WAL 模式，`foreign_keys` 打开，`SCHEMA_VERSION = 10`。表：

| 表 | 作用 |
| --- | --- |
| `projects` | 一个被索引过的代码仓库，id 由根路径推导（稳定） |
| `api_profiles` | 一个产品入口的档案，**唯一键 (project_id, method, path)**；规则、调用链、依赖、契约、候选分支等形状存成 JSON 列 |
| `api_evidence` | 一行「规则 → 代码位置」，让「这条规则住在哪个文件」可以直接查 |
| `api_profiles_fts` | FTS5 全文索引（trigram 分词），供需求评估检索 |
| `chain_link_proposals` | 一行跨边界连接申请：两条链、理由、证据、状态；按 (project, from_chain, to_chain) 建索引 |
| `api_chains` | 一条**被人写定**的业务链：名字、标题、说明、创建时间；没有被写定的链不占行，它是边界按名字分组出来的视图 |
| `api_chain_steps` | 链上的一扇门和它的位置：`chain_id`、`entry_id`、`position`；位置是人写的，不是工具排的 |
| `aliases` | 业务词 → 节点的别名，**唯一键 (project_id, normalized, target_id)** |
| `audit` | 写入审计 |

表名里的 `api_` 前缀是第一版留下来的，核心里有一句注释专门说明这一点，改名属于破坏性变更。

存储层保证：同一个入口再次沉淀是**更新**，不会堆重复；每条规则都有证据行；全文检索走 FTS 索引。

## 5. 证据规则

规则的身份是 `{ id, title, statement, kind, evidence[] }`：

- `kind` 是业务分类：校验 / 权限 / 口径 / 降级 / 数据 / 业务 / 其他。
- `evidence[]` 是 `file + line (+ quote)`。

**没有证据的规则不是知识，是猜测。** 所以：

- `business_confirm` 要求 `decision` 必须是 `file:line`，而且必须是分析报告过的决策点之一；不满足直接拒绝。
- 存储层再兜一道底：没有文件和行号的证据点会被丢掉，因为无法核对。
- 写入路径只有一条，规则在那一处一次性校验，而不是让每个调用方分别踩一遍。

这条规则是整套系统的地基：图谱的价值全在「每条知识都能被追回代码」上。

跨边界的连接申请也带着证据，只是证据的形态不同：规则的证据是**代码行**，申请的证据是**事实**——一次查询的结果、一份配置文档、或者一个人的回答：

| evidence kind | 是什么 | 例子 |
| --- | --- | --- |
| `query` | 查库/查配置的实际结果 | 「`SELECT * FROM monitor_rules` 返回 12 行，其中 4 条 `type=ladder`」 |
| `doc` | 文档或设计说明 | 「PRD 第 3 节写明监控规则按类型分派」 |
| `human` | 人给的答案 | 「张工确认这条配置由运营在后台维护」 |
| `inference` | 从上面几项推出来的结论 | 「所以 `_evaluate_rule` 会走到 `_evaluate_ladder`」 |

`inference` 是最弱的一种证据，它必须和别的证据一起出现——单独一条 `inference` 的申请不会被人轻易当成事实。

## 6. 需求评估闭环

一次完整的评估是这五步：

```text
catalog ──▶ analyze ──▶ confirm ──▶ resolve ──▶ paths
  找入口      找决策点     沉淀规则     解析业务词    评估影响
```

1. **`business_catalog`**：列出仓库里的入口，按「值得看」的信号排序——依赖它的测试文件数、索引里被依赖的符号数、同文件的兄弟路由数、最近 90 天的提交数。目录是候选清单，不是整棵源码树。
2. **`business_analyze`**：解析一个入口（method + path），拿到真实调用链和链上的候选决策点，每个决策点带 `文件:行号` 和它为什么被选中。**分析的结果会当场沉淀进知识库**：调用链进 `chain`，分支进 `candidates`，规则原样保留——分析只补充「代码长什么样」，不覆盖「产品怎么说」。返回值里的 `remembered` 告诉你这次沉淀了什么。
3. **`business_confirm`**：人（或读懂了那行代码的 AI）确认其中一条是业务规则，连同 `文件:行号` 写进图谱。写完的规则状态是 `confirmed`。
4. **`business_resolve`**：把产品经理嘴里的话（「额度上限」）解析成图里的节点——入口、规则、代码位置。解析不到就说明图谱还没学到这个词，先 `alias` 给它起个业务名。
5. **`business_paths`**：评估影响。按词找到受影响的入口，对每个入口返回：已经写下来的规则（带证据）、**还没有规则覆盖的决策点**（每个带 `文件:行号`）、知识缺口，以及一个粗略的工作量等级。

上面这条链覆盖的是「代码能看见的关系」。当两个入口其实是一件事、而它们不在同一个仓库里（一个写进去、另一个读出来；一个命中了、另一个去下单），代码里没有一根线连着它们，这时走另一条支线：

```text
reading ──▶ business_propose_link ──▶ proposal ──▶ 人来批 ──▶ 两个入口连在一起
 读懂了关系      说出理由并请求         等决定
```

这条支线不问工具要数据，它问人（或 AI）：「这两个是一件事吗，为什么」。回答带理由、带证据，先存成候选项，批过才连上。驳回过的组合被记住，不再提第二次。

索引里看不到的那扇门（RPC、队列、定时任务）由 `business_boundary` 写进仓库里的 `.business-graph/boundaries.yaml`。

工作量等级是算出来的，不是判断出来的：`low` / `medium` / `high` 由文件数、符号数、未覆盖决策点数和已知规则数换算。

核心的命令行是同一套能力的无头版本：

```text
business-graph init|catalog|analyze|describe|resolve|paths|confirm|review|coverage|boundary|chains|chain|seams|propose|proposals|approve|reject|alias|aliases|list|export|uninit
```

## 6.1 评审一轮：把候选项变成知识

`business_confirm` 一次写一条规则，交接的时候这是最慢的姿势：一个入口有十几个决策点，人（或 AI）要一个一个看、一个一个写。所以核心提供了 `reviewCandidates`，插件把它暴露成 `business_review`——**一轮一次写完**：

```text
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

两种判定，两种结果：

| action | 写进知识库的是什么 | 以后会怎样 |
| --- | --- | --- |
| `confirm` | 一条带证据的规则（`文件:行号` 就是证据），规则的分类用 `kind` | 下次评估直接引用，不用再读那一行 |
| `dismiss` | 一条评审记录：这个人看过这一行，它**不是**业务知识 | 下轮不再端出这一行；覆盖率地图里它算「看过」 |

两条硬规则：

- **承载着规则的点不能被否决。** 规则和「这里没有规则」是互相打架的两个事实，工具拒绝执行，而不是替人挑一个。
- **一轮里错一个不会作废整轮。** 每一项各自成败，返回值里逐项给结论（`ok` / `error`），其余照常落库。

评审记录按 `(项目, 方法, 路径, 文件, 行号)` 唯一：同一个点判两次是**改写**同一行记录，不是堆两行；改主意时直接再判一次就行，理由会覆盖旧的。

侧边栏的入口抽屉做的是同一件事，只是走表单：每个还没规则的决策点给「保留 / 否决」两个选择，选完按「提交评审」，整轮一次提交。

## 6.2 知识覆盖率地图：图谱不知道自己不知道什么

图谱最大的盲点是：**没人录入的规则，图谱里就是没有，而且不会报错**。所以核心提供了 `buildCoverageMap`，插件把它暴露成 `business_coverage`——它量五个维度，每个入口一行：

| 维度 | 量的是什么 | 怎么算 |
| --- | --- | --- |
| `entry` | 有没有人看过这个入口 | 入口维度：有多少入口被分析过 |
| `capability` | 这个入口在产品语言里有没有名字 | 档案有 `title` 就算有 |
| `rules` | 这个入口有没有写下来的业务规则 | 规则条数 |
| `decisions` | 做决定的地方有多少被看过 | 决策点全集里被确认 / 被否决 / 没看过 |
| `chain` | 跨边界的关系有多少被确认 | 连接申请里已批的比例 |

决策点全集 = 候选点 ∪ 规则证据点 ∪ **已评审点**。最后一项是后加的：有人判定过、但分析没提到的点也算数——这正是「先有知识、后有分析」的情况。

三种行状态，含义完全不同：

| 状态 | 含义 |
| --- | --- |
| `blank` | 这个路由**没人分析过**：空白是在叫你去看看 |
| `draft` | 分析过，但还没人确认任何规则 |
| `confirmed` | 有人确认过规则 |

`blank` 和「有档案但没规则」必须分开：前者是「去看」，后者是「这里没有业务规则」。混在一起，这张表就会变成一句谎话。

行按「最黑」排序（空白 > 没能力名 > 没规则 > 没看过的决策点 > 没确认的数据源），所以最上面一行永远是下一件该做的事。

地图的警告是**结构化**的：`{ code, text, values }`。`text` 是核心写的英文句子（给命令行和 agent 看），`code` 和 `values`（比如 `{ count: 146, limit: 200 }`）让侧边栏能用读者的话把同一句话说一遍。五个维度的说明文字也一样：核心给英文，字典给中文，英文兜底。

## 7. 导出

侧边栏的「导出」按钮写 `<项目>/.business-graph/`，命令行的 `business-graph export --out <dir>` 写指定目录，产出这些文件：

| 文件 | 内容 | 谁写 |
| --- | --- | --- |
| `index.html` | 自带全部内容的单页，直接从本地打开，不需要服务器、不依赖外部资源 | 侧边栏导出、CLI 导出 |
| `graph.json` | 图谱文档：version、generatedAt、project、nodes、edges、stats | 侧边栏导出、CLI 导出 |
| `paths.md` | 某个业务词的变更影响报告（另有 `paths.ndjson` 供机器读） | CLI `business-graph export --term <词>` |

单个文件写不出来时不会中断整次导出，而是记一条 warning。

## 8. 有意留下的限制

| 情况 | 表现 | 原因 |
| --- | --- | --- |
| 分支是否真的走到 | 工具只说「代码在这里做决定」，不说「这次请求走了哪条」 | 动态层（准备报文、真跑、观察）没有实现；先让静态侧可靠 |
| 跨边界的关系 | 两个入口其实是一件事（共用一张表、一个的结果喂给另一个），代码里没有一根线连着；要用 `business_propose_link` 说出理由，再等一个人来批 | 工具不猜跨仓库的事实；知道的是 AI（读过两边代码）或人 |
| 决策候选有噪音 | `if` / `case` / 三元按启发式挑，明显的技术条件被过滤掉，但仍然有噪音 | 「这行是不是业务规则」需要人确认，所以图谱里保留 `candidate` 和 `confirmed` 两种状态 |
| 没有 CodeGraph 索引 | 工具返回 `codegraph_initialized: false` 并提示先 `codegraph init` | 插件不自己建索引；索引是 CodeGraph 的职责 |
| 索引落后于工作区 | 分析结果带 warning，提醒先 `codegraph sync` | 索引和源码是两个时钟，必须说清楚 |
| 工作量等级 | `low` / `medium` / `high` | 它是文件数、符号数和未覆盖决策点数的换算，不是对难度的判断 |

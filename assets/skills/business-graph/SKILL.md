---
name: business-graph
description: 用代码索引理解一个产品的业务，再把理解记进图里。适用于：查一个业务词落在哪些接口和规则上；评估一个需求与产品现有行为是否一致；弄清一条业务链由哪些步骤组成、每步之间交接什么；找出业务被切断的地方并补上。当任务问的是「这个功能到底怎么做的」「这属于哪条业务线」「改这里会影响什么」「产品现在的行为是不是这样」，而不是单纯的代码改动时，加载本技能。
whenToUse: 任务需要产品语义时使用；只做纯代码改动、不需要知道业务含义时不必加载。
---

# 业务图谱 · agent 工作法

## 这个工具是什么

`business-graph` 把两样东西记在同一张图上：

- **事实**（工具给的）：有哪些入口、每个入口后面调用哪些代码、代码在哪里做判断、哪些入口在代码上挨着。
- **含义**（你写的）：这个入口是什么业务、属于哪条链、这一步把什么交给下一步。

**工具不判断业务，判断是你做的。** 图上每条记录都指着 `file:line`，所以你写下的每句话都要能指回代码；指不回去的，就别写。

## 前提

工具读的是 CodeGraph 的索引。项目没有索引时，它只能看见入口列表，读不出调用链和决策点：

```bash
codegraph init <仓库路径>
```

## 任务 → 工具

| 你要做的事 | 走的路 |
| --- | --- |
| 搞懂一个业务词 | `business_resolve(term)` → 它可能指哪些入口、哪些规则；`business_paths(term)` → 改它会牵动什么 |
| 评估一个需求 | `business_catalog()` 找入口 → `business_analyze(method, path)` 拿调用链和**决策点** → 读决策点的源码 → 对比现状 → `business_confirm(...)` 把确认过的业务含义记下来 |
| 弄清一条业务链 | `business_chains()` → `business_chain(name)` 看步骤、每步的调用链、步与步之间已写下的关系 |
| 找出断掉的地方 | `business_seams()` → 候选只是「值得看的位置」，读代码判断，再 `business_propose_link(...)` 回答 |
| 给入口起业务名 | `business_describe(method, path, chain, title, summary)` |
| 找出索引不知道的门 | `business_boundary(action='rule', name, kind, ...)` 写一条规则：门戴的注解、门在的路径、门名字的形状、或者门所在类**实现的接口** → `business_boundary(action='scan')` 按规则找门并写进图里。仓库大时给 `max_files` / `max_per_rule` 放宽上限 |
| 写定链的顺序 | `business_chain_write(action='create'/'add'/'move'/'remove', name, method, path, to)` |
| 批量过一遍决策点 | `business_review(method, path, items)` —— 每条答「有业务含义」或「没有，就是普通代码」 |
| 看还差多少 | `business_coverage()` —— 哪些入口没人看过、哪些规则还空着 |

## 关键概念

- **入口（boundary）**：一个解耦点——一个 HTTP 路由、一次 RPC、一个 MQ 消费者。它是业务链的起点。
- **决策点**：代码里真正做判断的地方（条件、校验、阈值、分支）。业务规则藏在这些行里，不在函数名里。
- **链（chain）**：一条业务线。链的**成员**是入口（靠入口身上的业务链名归组）；链的**顺序**要么是写定的（`business_chain_write`），要么是工具按常识推的（可推翻）。
- **缝（seam）**：两步之间已知的一段关系。
  - `code`：工具从 CodeGraph 的调用链算出来的代码事实。
  - `link`：人写下的业务关系（`business_propose_link` 提交，人批准后生效）。
  - 写定的链里，相邻两步若还没有 link，`business_seams` 会报「还没写为什么」——那是让你补的空位。
- **位置和顺序是写出来的，关系是读代码读出来的。** 工具永远只给空位和事实，含义由你填。

## 铁律

1. **不要凭名字猜。** 先读决策点那一段的源码，再下判断。没读过就说不确定。
2. **结论要带 `file:line`。** 没有证据的判断不要写进图里。
3. **候选不是答案。** `business_seams` 说的是「这两处挨着，值得看」，不是「它们是一件事」。
4. **你不批准自己的申请。** `business_propose_link` 提交后由人批；`business_decide_proposals` 是给人的工具，不要自己调用。
5. **被拒过的组合不会再出现。** 那是人的判断，不要换个说法再提一次。
6. **不要替人决定链的顺序。** 顺序用 `business_chain_write` 写定，而不是靠 link 暗示。
7. **改代码前先查图。** 需求和现状的差异，往往已经写在某条规则里；先查，再动手。

## 完整走一遍

需求：「下单时应该校验额度」。

1. `business_catalog(contains='order')` → 找到 `POST /api/orders`。
2. `business_analyze('POST', '/api/orders')` → 调用链里有一处决策点 `if (used + amount > limit)`（`src/services/credit.py:88`）。
3. **读那一段源码** → 发现校验只覆盖老客户，新客户走另一个分支（`src/services/credit.py:120`）。
4. 结论：现状是「老客户校验、新客户不校验」。需求若要统一，改的是 120 行那处。每句话都指到了行号。
5. `business_confirm('POST', '/api/orders', decision='keep', title='额度校验只覆盖老客户', statement='…', kind='business')` → 把这条业务含义记下来，下次不用重新读代码。
6. `business_seams()` → 「校验额度」和「扣减额度」挨着，但没写交接 → 读代码确认前者把可用额度传给后者 → `business_propose_link(from='下单链', to='扣减链', reason='…', via='credit.available', evidence='src/services/credit.py:88')` → 等人批准。

## 该停手的时候

- 工具报「读不出这个接口后面的代码」→ 先确认 `codegraph init` 跑过、路由名和代码对得上，别硬猜。
- `business_seams` 反复报同一对 → 先问人是不是同一件事，别自己连。
- 要写的业务含义在代码里找不到依据 → 那是新的产品决策，问人，别记成「事实」。

/**
 * The agent-facing tools of the business-graph plugin.
 *
 * The tools are the only door the model has into the plugin, so three things
 * are checked here: that they register and release cleanly, that their JSON
 * schemas are something the harness accepts, and that they keep their promise
 * about evidence — a rule may only be written down when it names the place in
 * the code that carries it.
 *
 * The tests never need a CodeGraph index, the network or the `codegraph`
 * binary: the CodeGraph adapter is replaced by a fake that answers from a
 * fixed table, and the only test that would need a real index says so and is
 * skipped.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, describe, it } from 'node:test'

import { assertSupportedJsonSchema, validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'

import {
  CodeGraph,
  GraphService,
  KnowledgeStore,
  openDatabase,
  registerGraphTools,
} from '../lib/index.js'

const temporary = mkdtempSync(join(tmpdir(), 'business-graph-tools-'))
after(() => rmSync(temporary, { recursive: true, force: true }))

/** The tools the plugin puts in front of the model, in registration order. */
const TOOL_NAMES = [
  'business_catalog',
  'business_analyze',
  'business_analyze_project',
  'business_chains',
  'business_chain',
  'business_chain_write',
  'business_seams',
  'business_propose_link',
  'business_proposals',
  'business_decide_proposals',
  'business_resolve',
  'business_paths',
  'business_confirm',
  'business_describe',
  'business_boundary',
  'business_review',
  'business_coverage',
  'business_graph',
]

/** What every tool needs to do its work. */
const REQUIRED_ARGUMENTS = {
  business_catalog: [],
  business_analyze: ['path'],
  business_analyze_project: [],
  business_chains: [],
  business_chain: ['name'],
  business_chain_write: ['action', 'name'],
  business_seams: [],
  business_propose_link: ['from', 'to'],
  business_proposals: [],
  business_decide_proposals: ['decision'],
  business_resolve: ['term'],
  business_paths: ['term'],
  business_confirm: ['method', 'path', 'decision', 'title', 'statement', 'kind'],
  business_describe: ['method', 'path'],
  business_boundary: ['action'],
  business_graph: [],
  business_review: ['method', 'path', 'items'],
  business_coverage: [],
}

/**
 * A CodeGraph that answers from a fixed table.
 *
 * The real adapter shells out to the `codegraph` binary; the services only
 * need these answers, and the binary is not available everywhere the tests
 * run. `initialized: false` is the state of a repository without an index.
 */
function fakeCodeGraph({ initialized = false, routes = [], tests = [] } = {}) {
  return {
    async status(root) {
      return {
        initialized,
        fileCount: initialized ? routes.length : 0,
        nodeCount: routes.length,
        edgeCount: 0,
        routeCount: routes.length,
        languages: initialized ? ['python'] : [],
        lastIndexed: initialized ? '2026-01-01T00:00:00.000Z' : null,
        pendingChanges: { added: 0, modified: 0, removed: 0 },
        root,
      }
    },
    async routes() {
      return routes
    },
    async callees() {
      return { targets: [], edges: [], ambiguous: [] }
    },
    async affectedTests() {
      return tests
    },
  }
}

/**
 * A knowledge base on a temporary SQLite file.
 */
function freshGraph(options = {}) {
  const database = openDatabase({ path: join(temporary, `${Math.random()}.db`) })
  const store = new KnowledgeStore(database.db)
  const codeGraph = fakeCodeGraph(options)
  const service = new GraphService({
    store,
    codeGraph,
    logger: { warn: () => {}, info: () => {} },
  })
  return { store, codeGraph, service, close: () => database.close() }
}

/**
 * A context that only knows how to register a tool.
 */
function fakeContext() {
  const registered = []
  return {
    registered,
    tools: {
      register(definition) {
        registered.push(definition)
        return () => {
          const index = registered.indexOf(definition)
          if (index >= 0) registered.splice(index, 1)
        }
      },
    },
  }
}

/**
 * Check one schema with the harness's own validator.
 *
 * The harness enforces a small subset of JSON Schema and rejects anything
 * outside it at registration time, so the test uses the same code the host
 * uses rather than a second, kinder implementation.
 */
function schemaProblems(schema, path) {
  try {
    assertSupportedJsonSchema(schema)
  } catch (error) {
    return [`${path}: ${error.message}`]
  }
  return []
}

/**
 * A repository on disk with one file that the rules can point at.
 */
function makeRepository(name) {
  const root = resolve(join(temporary, name))
  const file = 'backend/app/api/alerts.py'
  const source = Array.from({ length: 40 }, (_, index) => `# line ${index + 1}`).join('\n')
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), `${source}\n`)
  return { root, file }
}

/**
 * The one tool that writes, used by the tests that need a stored rule.
 */
function confirmTool(ctx) {
  return ctx.registered.find((tool) => tool.name === 'business_confirm')
}

describe('the tools', () => {
  it('registers every tool and releases them again', () => {
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      const dispose = registerGraphTools(ctx, graph)
      assert.deepEqual(
        ctx.registered.map((tool) => tool.name),
        TOOL_NAMES,
      )
      dispose()
      assert.equal(ctx.registered.length, 0)
    } finally {
      graph.close()
    }
  })

  it('describes every tool with a schema the harness accepts', () => {
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      for (const tool of ctx.registered) {
        assert.ok(
          tool.description && tool.description.length > 40,
          `${tool.name} needs a description`,
        )
        const problems = [
          ...schemaProblems(tool.parameters, `${tool.name}.parameters`),
          ...schemaProblems(tool.output?.schema, `${tool.name}.output`),
        ]
        assert.deepEqual(problems, [], `${tool.name}: ${problems.join('; ')}`)
        assert.equal(typeof tool.output?.render, 'function', `${tool.name} needs a renderer`)
      }
    } finally {
      graph.close()
    }
  })

  it('gives every tool a card and the arguments it needs', () => {
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      for (const tool of ctx.registered) {
        const card = tool.presentCall({})
        assert.ok(card && typeof card === 'object', `${tool.name} needs a card`)
        assert.equal(typeof card.card, 'string')
        assert.ok(card.card.length > 0, `${tool.name} needs a card kind`)
        assert.ok(
          typeof card.title === 'string' && card.title.length > 0,
          `${tool.name} needs a card title`,
        )
        assert.deepEqual(
          tool.parameters.required ?? [],
          REQUIRED_ARGUMENTS[tool.name],
          `${tool.name} asks for the wrong arguments`,
        )
      }
    } finally {
      graph.close()
    }
  })

  it('refuses to work without the argument it needs', async () => {
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      await assert.rejects(
        () => tool('business_analyze').execute({ path: '   ' }),
        /business_analyze/,
      )
      await assert.rejects(
        () => tool('business_analyze').execute({}),
        /business_analyze/,
      )
      await assert.rejects(
        () => tool('business_resolve').execute({ term: '' }),
        /business_resolve/,
      )
      await assert.rejects(
        () => tool('business_paths').execute({ term: '' }),
        /business_paths/,
      )
    } finally {
      graph.close()
    }
  })

  it('refuses to confirm a rule without every field it needs', async () => {
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const confirm = confirmTool(ctx)
      const complete = {
        method: 'GET',
        path: '/api/alerts',
        decision: 'backend/app/api/alerts.py:38',
        title: '额度上限',
        statement: '单笔不超过 100 元',
        kind: 'caliber',
      }

      await assert.rejects(
        () => confirm.execute({ ...complete, method: '' }),
        /business_confirm/,
      )
      await assert.rejects(
        () => confirm.execute({ ...complete, path: '' }),
        /business_confirm/,
      )
      await assert.rejects(
        () => confirm.execute({ ...complete, decision: '' }),
        /business_confirm/,
      )
      await assert.rejects(
        () => confirm.execute({ ...complete, title: '' }),
        /business_confirm/,
      )
      await assert.rejects(
        () => confirm.execute({ ...complete, statement: '' }),
        /business_confirm/,
      )

      // `kind` is required by the schema but not checked by the tool itself,
      // so the harness is the one that stops the call before it is executed.
      const { kind: _kind, ...withoutKind } = complete
      assert.deepEqual(
        validateJsonSchemaValue(confirm.parameters, withoutKind, ''),
        ['missing required property "kind"'],
      )
    } finally {
      graph.close()
    }
  })

  it('refuses a decision that is not a file:line reference', async () => {
    const { root } = makeRepository('decision-ref')
    const graph = freshGraph()
    try {
      graph.store.upsertProject({ rootPath: root })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const confirm = confirmTool(ctx)
      const base = {
        method: 'GET',
        path: '/api/alerts',
        title: '额度上限',
        statement: '单笔不超过 100 元',
        kind: 'caliber',
        project_root: root,
      }

      for (const decision of ['not-a-decision-point', 'alerts.py', 'alerts.py:0', 'alerts.py:-3']) {
        await assert.rejects(
          () => confirm.execute({ ...base, decision }),
          /is not a decision point/,
          `decision "${decision}" should be refused`,
        )
      }
    } finally {
      graph.close()
    }
  })

  it('stores evidence whose file is not on disk — the core checks the shape, not the disk', async () => {
    // The core validates the `file:line` shape (business-graph/src/query.ts,
    // `parseDecisionRef`) but never opens the repository, so a rule may point
    // at a file that does not exist. The tool hands the decision straight
    // through, and the store keeps it. This test pins that behaviour so the
    // gap is visible instead of silent.
    const { root } = makeRepository('missing-evidence')
    const graph = freshGraph()
    try {
      graph.store.upsertProject({ rootPath: root })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const confirm = confirmTool(ctx)

      const confirmed = await confirm.execute({
        method: 'GET',
        path: '/api/alerts',
        decision: 'backend/app/api/does_not_exist.py:42',
        title: '额度上限',
        statement: '单笔不超过 100 元',
        kind: 'caliber',
        project_root: root,
      })

      assert.equal(confirmed.status, 'confirmed')
      assert.deepEqual(confirmed.evidence, [
        { file: 'backend/app/api/does_not_exist.py', line: 42 },
      ])
      const stored = graph.store.getProfile(confirmed.profile_id)
      assert.equal(stored.rules[0].evidence[0].file, 'backend/app/api/does_not_exist.py')
      assert.equal(stored.rules[0].evidence[0].line, 42)
    } finally {
      graph.close()
    }
  })

  it('keeps a confirmed rule with its evidence in the store', async () => {
    const { root, file } = makeRepository('round-trip')
    const graph = freshGraph()
    try {
      graph.store.upsertProject({ rootPath: root })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const confirm = confirmTool(ctx)

      const confirmed = await confirm.execute({
        method: 'GET',
        path: '/api/alerts',
        decision: `${file}:38`,
        title: '额度上限',
        statement: '单笔不超过 100 元',
        kind: 'caliber',
        project_root: root,
      })

      assert.equal(confirmed.method, 'GET')
      assert.equal(confirmed.path, '/api/alerts')
      assert.equal(confirmed.status, 'confirmed')
      assert.equal(confirmed.rule_title, '额度上限')
      assert.deepEqual(confirmed.evidence, [{ file, line: 38 }])
      assert.ok(confirmed.profile_id)

      // The rule is still there after the call, with the place it came from.
      const stored = graph.store.getProfile(confirmed.profile_id)
      assert.ok(stored, 'the profile of the confirmed rule must be stored')
      assert.equal(stored.status, 'confirmed')
      assert.equal(stored.rules.length, 1)
      assert.equal(stored.rules[0].title, '额度上限')
      assert.equal(stored.rules[0].statement, '单笔不超过 100 元')
      assert.equal(stored.rules[0].kind, 'caliber')
      assert.deepEqual(
        stored.rules[0].evidence.map((point) => ({ file: point.file, line: point.line })),
        [{ file, line: 38 }],
      )
      assert.ok(typeof stored.confirmedAt === 'number')
    } finally {
      graph.close()
    }
  })

  it('finds the confirmed rule again through the other tools', async () => {
    const { root, file } = makeRepository('resolve-round-trip')
    const graph = freshGraph()
    try {
      graph.store.upsertProject({ rootPath: root })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      await tool('business_confirm').execute({
        method: 'GET',
        path: '/api/alerts',
        decision: `${file}:38`,
        title: '额度上限',
        statement: '单笔不超过 100 元',
        kind: 'caliber',
        project_root: root,
      })

      const resolved = await tool('business_resolve').execute({
        term: '额度上限',
        project_root: root,
      })
      assert.equal(resolved.term, '额度上限')
      assert.equal(resolved.matches.length, 1)
      assert.equal(resolved.matches[0].kind, 'rule')
      assert.equal(resolved.matches[0].label, '额度上限')
      assert.deepEqual(
        resolved.entries.map((entry) => `${entry.method} ${entry.path}`),
        ['GET /api/alerts'],
      )

      const graphOfTheProduct = await tool('business_graph').execute({
        project_root: root,
      })
      assert.equal(graphOfTheProduct.project.root_path, root)
      assert.ok(graphOfTheProduct.stats.confirmed > 0)
      const rule = graphOfTheProduct.nodes.find((node) => node.kind === 'rule')
      assert.equal(rule?.label, '额度上限')
      assert.equal(rule?.status, 'confirmed')
      assert.equal(rule?.detail, '单笔不超过 100 元')
    } finally {
      graph.close()
    }
  })

  it('names an entry and puts it into a chain', async () => {
    const { root } = makeRepository('describe-round-trip')
    const graph = freshGraph()
    try {
      graph.store.upsertProject({ rootPath: root })
      graph.store.saveProfile({
        projectId: graph.store.listProjects()[0].id,
        method: 'GET',
        path: '/api/alerts',
        title: '',
        rules: [],
      })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const described = await tool('business_describe').execute({
        method: 'GET',
        path: '/api/alerts',
        chain: '预警中心',
        title: '读取预警列表',
        summary: '把落盘的预警按时间倒序读出来',
        project_root: root,
      })

      assert.equal(described.chain, '预警中心')
      assert.equal(described.title, '读取预警列表')
      assert.deepEqual(described.changed.sort(), ['chain', 'summary', 'title'])

      const again = await tool('business_describe').execute({
        method: 'GET',
        path: '/api/alerts',
        chain: '预警中心',
        project_root: root,
      })
      assert.deepEqual(again.changed, [], 'nothing changed the second time')
    } finally {
      graph.close()
    }
  })

  it('writes down the doors the index does not know', async () => {
    const { root } = makeRepository('boundary-round-trip')
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const empty = await tool('business_boundary').execute({
        action: 'list',
        project_root: root,
      })
      assert.deepEqual(empty.rules, [], 'the repository says nothing yet')

      const added = await tool('business_boundary').execute({
        action: 'rule',
        name: 'rpc-classes',
        kind: 'rpc',
        annotation: ['@RPC'],
        glob: '**/rpc/**',
        scope: 'class',
        chain: '订单',
        project_root: root,
      })
      assert.equal(added.rules.length, 1)
      assert.ok(added.file.endsWith(join('.business-graph', 'boundaries.yaml')))

      const listed = await tool('business_boundary').execute({
        action: 'list',
        project_root: root,
      })
      assert.equal(listed.rules[0].name, 'rpc-classes')
      assert.equal(listed.rules[0].kind, 'rpc')
      assert.deepEqual(listed.rules[0].annotations, ['@RPC'])
      assert.equal(listed.rules[0].chain, '订单')

      const removed = await tool('business_boundary').execute({
        action: 'rule_remove',
        name: 'rpc-classes',
        project_root: root,
      })
      assert.deepEqual(removed.rules, [], 'the rule is gone again')
    } finally {
      graph.close()
    }
  })

  it('takes a door out again', async () => {
    const { root } = makeRepository('boundary-remove')
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const added = await tool('business_boundary').execute({
        action: 'add',
        kind: 'job',
        identity: 'nightly.pipeline',
        project_root: root,
      })
      assert.equal(added.written, 1)

      const removed = await tool('business_boundary').execute({
        action: 'remove',
        method: 'JOB',
        path: 'nightly.pipeline',
        project_root: root,
      })
      assert.equal(removed.removed.method, 'JOB')
      assert.equal(removed.removed.path, 'nightly.pipeline')
    } finally {
      graph.close()
    }
  })

  it('finds the doors the rules point at and puts them in the graph', async () => {
    const { root } = makeRepository('boundary-scan')
    const file = 'backend/app/rpc/order_service.py'
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(
      join(root, file),
      ['@RPC', 'class OrderService:', '    def create(self):', '        return 1', ''].join('\n'),
    )
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      await tool('business_boundary').execute({
        action: 'rule',
        name: 'rpc-classes',
        kind: 'rpc',
        annotation: ['@RPC'],
        glob: '**/rpc/**',
        scope: 'class',
        identity_template: '{class}',
        chain: '订单',
        project_root: root,
      })

      const scanned = await tool('business_boundary').execute({
        action: 'scan',
        project_root: root,
      })
      assert.equal(scanned.doors.length, 1, 'the rpc class was found')
      assert.equal(scanned.doors[0].identity, 'OrderService')
      assert.equal(scanned.doors[0].kind, 'rpc')
      assert.equal(scanned.written, 1)
    } finally {
      graph.close()
    }
  })

  it('finds the doors of the classes that implement an interface', async () => {
    const { root } = makeRepository('boundary-implements')
    const file = 'backend/app/rpc/OrderService.java'
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(
      join(root, file),
      [
        'package com.example.order;',
        '',
        'public class OrderService implements OrderPort {',
        '    public void createOrder(String item) {',
        '        System.out.println(item);',
        '    }',
        '',
        '    private void helper() {',
        '    }',
        '}',
        '',
      ].join('\n'),
    )
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      await tool('business_boundary').execute({
        action: 'rule',
        name: 'order-port',
        kind: 'rpc',
        implements: 'OrderPort',
        scope: 'method',
        identity_template: '{package}.{class}#{method}',
        project_root: root,
      })

      const listed = await tool('business_boundary').execute({
        action: 'list',
        project_root: root,
      })
      assert.equal(listed.rules[0].implements, 'OrderPort')

      const scanned = await tool('business_boundary').execute({
        action: 'scan',
        project_root: root,
      })
      assert.equal(scanned.doors.length, 1, 'the method of the class was found')
      assert.equal(scanned.doors[0].symbol, 'createOrder')
      assert.equal(scanned.doors[0].identity, 'com.example.order.OrderService#createOrder')
    } finally {
      graph.close()
    }
  })

  it('stops the scan at the limits it is given', async () => {
    const { root } = makeRepository('boundary-limits')
    const source = [
      'package com.example.order;',
      '',
      'public class OrderService implements OrderPort {',
      '    public void createOrder(String item) {',
      '        System.out.println(item);',
      '    }',
      '}',
      '',
    ].join('\n')
    for (const name of ['One', 'Two', 'Three']) {
      const file = `backend/app/rpc/${name}.java`
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), source)
    }
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      await tool('business_boundary').execute({
        action: 'rule',
        name: 'order-port',
        kind: 'rpc',
        implements: 'OrderPort',
        project_root: root,
      })

      const scanned = await tool('business_boundary').execute({
        action: 'scan',
        max_files: 1,
        project_root: root,
      })
      assert.equal(scanned.doors.length, 1, 'only one file was read')
      assert.ok(
        scanned.warnings.some((warning) => warning.includes('--max-files')),
        `the limit is said out loud: ${JSON.stringify(scanned.warnings)}`,
      )
    } finally {
      graph.close()
    }
  })

  it('puts a door in by hand — that is how a chain begins', async () => {
    const { root } = makeRepository('boundary-new')
    const graph = freshGraph()
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const added = await tool('business_boundary').execute({
        action: 'add',
        kind: 'job',
        identity: 'nightly.pipeline',
        chain: '盘后管道',
        title: '盘后同步',
        project_root: root,
      })
      assert.equal(added.written, 1)
      assert.equal(added.doors[0].identity, 'nightly.pipeline')
      assert.equal(added.doors[0].chain, '盘后管道')
    } finally {
      graph.close()
    }
  })

  it('lists the routes of an indexed project in the catalogue', async () => {
    const { root } = makeRepository('catalogue')
    const graph = freshGraph({
      initialized: true,
      routes: [
        {
          method: 'GET',
          path: '/api/alerts',
          file: 'backend/app/api/alerts.py',
          line: 19,
          symbol: 'GET /api/alerts',
        },
        {
          method: 'POST',
          path: '/api/strategies',
          file: 'backend/app/api/strategies.py',
          line: 12,
          symbol: 'POST /api/strategies',
        },
      ],
      tests: ['tests/test_alerts.py'],
    })
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const catalog = ctx.registered.find((tool) => tool.name === 'business_catalog')

      const listed = await catalog.execute({ project_root: root })
      assert.equal(listed.codegraph_initialized, true)
      assert.equal(listed.total, 2)
      assert.deepEqual(
        listed.routes.map((route) => `${route.method} ${route.path}`),
        ['GET /api/alerts', 'POST /api/strategies'],
      )
      assert.equal(listed.routes[0].file, 'backend/app/api/alerts.py')
      assert.equal(listed.routes[0].line, 19)
      assert.equal(listed.routes[0].test_count, 1)
      assert.deepEqual(listed.warnings, [])
    } finally {
      graph.close()
    }
  })

  it('says what is missing when the repository has no CodeGraph index', async () => {
    const { root, file } = makeRepository('no-index')
    const graph = freshGraph({ initialized: false })
    try {
      graph.store.upsertProject({ rootPath: root })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      // The catalogue is empty, and it says why.
      const listed = await tool('business_catalog').execute({ project_root: root })
      assert.equal(listed.codegraph_initialized, false)
      assert.equal(listed.total, 0)
      assert.deepEqual(listed.routes, [])
      assert.match(listed.warnings.join('\n'), /has no CodeGraph index/)

      // The analysis refuses, and it says which command would fix it.
      await assert.rejects(
        () => tool('business_analyze').execute({ project_root: root, path: '/api/alerts' }),
        /has no CodeGraph index/,
      )

      // The trace still reports what the store knows, and marks the gap.
      await tool('business_confirm').execute({
        method: 'GET',
        path: '/api/alerts',
        decision: `${file}:38`,
        title: '额度上限',
        statement: '单笔不超过 100 元',
        kind: 'caliber',
        project_root: root,
      })
      const traced = await tool('business_paths').execute({
        term: '额度上限',
        project_root: root,
      })
      assert.equal(traced.entries.length, 1)
      assert.equal(traced.entries[0].status, 'confirmed')
      assert.equal(traced.entries[0].affected_rules[0].title, '额度上限')
      assert.ok(
        traced.entries[0].gaps.some((gap) => gap.kind === 'no_index'),
        'the missing index must show up as a gap',
      )
    } finally {
      graph.close()
    }
  })

  it('reviews a round of decision points in one call', async () => {
    const { root, file } = makeRepository('review-round')
    const graph = freshGraph()
    try {
      graph.store.upsertProject({ rootPath: root })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const reviewed = await tool('business_review').execute({
        method: 'GET',
        path: '/api/alerts',
        items: [
          {
            decision: `${file}:38`,
            action: 'confirm',
            title: '额度上限',
            statement: '单笔不超过 100 元',
            kind: 'caliber',
          },
          {
            decision: `${file}:39`,
            action: 'dismiss',
            reason: '只是空值检查',
          },
        ],
        project_root: root,
      })

      assert.equal(reviewed.confirmed, 1)
      assert.equal(reviewed.dismissed, 1)
      assert.equal(reviewed.failed, 0)
      assert.equal(reviewed.items.length, 2)
      assert.ok(reviewed.items[0].rule_id, 'the confirmed point names its rule')
      assert.equal(reviewed.items[1].ok, true)

      // The rule is in the store, with the line it was read from.
      const stored = await tool('business_resolve').execute({
        term: '额度上限',
        project_root: root,
      })
      assert.equal(stored.matches.length, 1)
      assert.equal(stored.matches[0].label, '额度上限')

      // The dismissal is remembered too — nobody has to judge that line again.
      const reviews = graph.store.listReviews({ projectId: graph.store.getProjectByPath(root).id })
      assert.equal(reviews.length, 2)
      assert.equal(reviews.find((review) => review.verdict === 'dismissed')?.reason, '只是空值检查')
    } finally {
      graph.close()
    }
  })

  it('keeps the round alive when one point is wrong', async () => {
    const { root, file } = makeRepository('review-partial')
    const graph = freshGraph()
    try {
      graph.store.upsertProject({ rootPath: root })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const reviewed = await tool('business_review').execute({
        method: 'GET',
        path: '/api/alerts',
        items: [
          { decision: `${file}:38`, action: 'confirm' },
          { decision: 'not a reference', action: 'dismiss', reason: '看不懂' },
          { decision: `${file}:39`, action: 'dismiss', reason: '只是日志' },
        ],
        project_root: root,
      })

      assert.equal(reviewed.failed, 2, 'the two broken points failed')
      assert.equal(reviewed.dismissed, 1, 'the good point was still written')
      assert.match(reviewed.items[0].error, /title, a statement and a kind/)
      assert.match(reviewed.items[1].error, /not a decision point/)
    } finally {
      graph.close()
    }
  })

  it('shows the knowledge coverage of a project', async () => {
    const { root, file } = makeRepository('coverage-map')
    const graph = freshGraph({
      initialized: true,
      routes: [
        { method: 'GET', path: '/api/alerts', file: 'backend/app/api/alerts.py', line: 19, symbol: 'GET /api/alerts' },
        { method: 'POST', path: '/api/strategies', file: 'backend/app/api/strategies.py', line: 12, symbol: 'POST /api/strategies' },
      ],
    })
    try {
      graph.store.upsertProject({ rootPath: root })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      await tool('business_review').execute({
        method: 'GET',
        path: '/api/alerts',
        items: [
          {
            decision: `${file}:38`,
            action: 'confirm',
            title: '额度上限',
            statement: '单笔不超过 100 元',
            kind: 'caliber',
          },
        ],
        project_root: root,
      })

      const map = await tool('business_coverage').execute({ project_root: root })

      assert.equal(map.project.root_path, root)
      assert.equal(map.dimensions.length, 5, 'the map has five dimensions')
      assert.deepEqual(
        map.dimensions.map((dimension) => dimension.key),
        ['entry', 'capability', 'rules', 'decisions', 'chain'],
      )

      // The route nobody analysed is on the map — that is the work list.
      const rows = map.rows.map((row) => `${row.method} ${row.path}`)
      assert.ok(rows.includes('GET /api/alerts'))
      assert.ok(rows.includes('POST /api/strategies'))
      const blank = map.rows.find((row) => row.path === '/api/strategies')
      assert.equal(blank.state, 'blank')
      assert.ok(blank.gaps.includes('not_analysed'))
      const reviewed = map.rows.find((row) => row.path === '/api/alerts')
      assert.equal(reviewed.rules, 1)
      assert.equal(reviewed.decisions.confirmed, 1)
    } finally {
      graph.close()
    }
  })

  it('walks a real call chain of an indexed project', async (t) => {
    const root = process.env.BUSINESS_GRAPH_TEST_REPO
    if (!root) {
      t.skip(
        'set BUSINESS_GRAPH_TEST_REPO to a repository with a CodeGraph index to walk a real chain',
      )
      return
    }

    const database = openDatabase({ path: join(temporary, `${Math.random()}.db`) })
    const store = new KnowledgeStore(database.db)
    const codeGraph = new CodeGraph({ logger: { warn: () => {}, info: () => {} } })
    const service = new GraphService({
      store,
      codeGraph,
      logger: { warn: () => {}, info: () => {} },
    })
    const ctx = fakeContext()
    const dispose = registerGraphTools(ctx, { store, codeGraph, service })
    try {
      const catalogue = await ctx.registered
        .find((tool) => tool.name === 'business_catalog')
        .execute({ project_root: root })
      const first = catalogue.routes[0]
      assert.ok(first, 'the repository exposes at least one route')

      const analysed = await ctx.registered
        .find((tool) => tool.name === 'business_analyze')
        .execute({ path: first.path, method: first.method, project_root: root })

      assert.ok(analysed.chain.length > 0, 'the entry reaches real code')
      assert.ok(analysed.candidates.length > 0, 'the chain carries branches')
      assert.ok(analysed.remembered.branches > 0, 'the branches were remembered')
      assert.equal(analysed.remembered.rules, 0, 'no rule was invented')

      // The graph shows the branches of that entry now.
      const graph = await ctx.registered
        .find((tool) => tool.name === 'business_graph')
        .execute({ project_root: root })
      const decisions = graph.nodes.filter((node) => node.kind === 'decision')
      assert.ok(decisions.length > 0, 'the graph draws the branches')
    } finally {
      dispose()
      database.close()
    }
  })
})

describe('the chain tools', () => {
  /** A project with two entries of one product and one relation between them. */
  function makeProduct(root) {
    const graph = freshGraph()
    graph.store.upsertProject({ rootPath: root })
    const projectId = graph.store.getProjectByPath(root).id
    graph.store.saveProfile({
      projectId,
      method: 'GET',
      path: '/api/alerts',
      title: '读取告警规则',
      product: '告警',
      chain: [{ symbol: 'list_alerts', file: 'backend/app/api/alerts.py', line: 12, role: 'handler' }],
    })
    graph.store.saveProfile({
      projectId,
      method: 'POST',
      path: '/api/alerts',
      title: '写入告警规则',
      product: '告警',
      chain: [{ symbol: 'create_alert', file: 'backend/app/api/alerts.py', line: 30, role: 'handler' }],
    })
    graph.store.saveProfile({
      projectId,
      method: 'POST',
      path: '/api/orders',
      title: '下单',
      product: '下单',
      chain: [{ symbol: 'place_order', file: 'backend/app/api/alerts.py', line: 60, role: 'handler' }],
    })
    return graph
  }

  it('reads the chains of a project', async () => {
    const { root } = makeRepository('chains')
    const graph = makeProduct(root)
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const result = await tool('business_chains').execute({ project_root: root })
      assert.equal(result.chains.length, 2)
      const alerts = result.chains.find((chain) => chain.name === '告警')
      assert.ok(alerts, 'the chain of the product is there')
      assert.equal(alerts.steps.length, 2)
      assert.equal(result.unchained.length, 0)

      const only = await tool('business_chains').execute({
        project_root: root,
        product: '告警',
      })
      assert.equal(only.chains.length, 1)
      assert.equal(only.chains[0].name, '告警')
    } finally {
      graph.close()
    }
  })

  it('reads one chain with its steps and its code', async () => {
    const { root } = makeRepository('one-chain')
    const graph = makeProduct(root)
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const result = await tool('business_chain').execute({ name: '告警', project_root: root })
      assert.ok(result.chain, 'the chain is there')
      assert.equal(result.chain.steps.length, 2)
      // Nothing joins the two steps yet, so the order is the one a business
      // happens in: it writes first, then it reads.
      assert.equal(result.chain.steps[0].method, 'POST')
      assert.equal(result.chain.steps[0].chain.length, 1)
      assert.equal(result.chain.steps[0].chain[0].symbol, 'create_alert')
      assert.equal(result.chain.steps[1].method, 'GET')
      assert.equal(result.chain.steps[1].chain[0].symbol, 'list_alerts')
    } finally {
      graph.close()
    }
  })

  it('writes a chain down and keeps the order it was given', async () => {
    const { root } = makeRepository('chain-write')
    const graph = makeProduct(root)
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const written = await tool('business_chain_write').execute({
        action: 'create',
        name: '告警链',
        title: '告警这一条线',
        summary: '从写入到展示',
        project_root: root,
      })
      assert.equal(written.chain.name, '告警链')
      assert.equal(written.chain.title, '告警这一条线')

      await tool('business_chain_write').execute({
        action: 'add',
        name: '告警链',
        method: 'POST',
        path: '/api/alerts',
        at: 1,
        project_root: root,
      })

      const read = await tool('business_chain').execute({
        name: '告警链',
        project_root: root,
      })
      assert.equal(read.chain.steps.length, 1)
      assert.equal(read.chain.steps[0].method, 'POST')
      assert.equal(read.chain.composed, true, 'the order was written down')
    } finally {
      graph.close()
    }
  })

  it('shows what one step of a written chain hands to the next', async () => {
    const { root } = makeRepository('chain-handover')
    const graph = makeProduct(root)
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      await tool('business_chain_write').execute({
        action: 'create',
        name: '告警链',
        project_root: root,
      })
      await tool('business_chain_write').execute({
        action: 'add',
        name: '告警链',
        method: 'POST',
        path: '/api/alerts',
        at: 1,
        project_root: root,
      })
      await tool('business_chain_write').execute({
        action: 'add',
        name: '告警链',
        method: 'GET',
        path: '/api/alerts',
        at: 2,
        project_root: root,
      })

      // The two steps stand next to each other, but nobody has said why.
      const asked = await tool('business_seams').execute({ project_root: root })
      const unanswered = asked.candidates.filter((candidate) => candidate.kind === 'no_reason')
      assert.equal(unanswered.length, 1)
      assert.equal(unanswered[0].from_method, 'POST')
      assert.equal(unanswered[0].to_method, 'GET')
      assert.match(unanswered[0].action, /propose link "告警链"/)
      // The candidate carries the request that would answer it.
      assert.equal(unanswered[0].proposal.from, '告警链')
      assert.equal(unanswered[0].proposal.to, '告警链')
      assert.deepEqual(unanswered[0].proposal.from_entry, {
        method: 'POST',
        path: '/api/alerts',
      })
      assert.deepEqual(unanswered[0].proposal.to_entry, {
        method: 'GET',
        path: '/api/alerts',
      })

      const proposed = await tool('business_propose_link').execute({
        from: '告警链',
        to: '告警链',
        from_entry: { method: 'POST', path: '/api/alerts' },
        to_entry: { method: 'GET', path: '/api/alerts' },
        reason: '写进去的告警，被读出来给人看',
        via: 'user_data/alerts',
        project_root: root,
      })
      assert.equal(proposed.proposal.status, 'pending')

      await tool('business_decide_proposals').execute({
        ids: [proposed.proposal.id],
        decision: 'approved',
        project_root: root,
      })

      const read = await tool('business_chain').execute({
        name: '告警链',
        project_root: root,
      })
      const second = read.chain.steps.find((step) => step.method === 'GET')
      assert.equal(second.seam_in.kind, 'link')
      assert.equal(second.seam_in.detail, '写进去的告警，被读出来给人看')
      assert.equal(second.seam_in.via, 'user_data/alerts')

      // The question is not asked a second time.
      const askedAgain = await tool('business_seams').execute({ project_root: root })
      assert.equal(
        askedAgain.candidates.filter((candidate) => candidate.kind === 'no_reason').length,
        0,
      )
    } finally {
      graph.close()
    }
  })

  it('asks for two chains to be joined and decides the request', async () => {
    const { root } = makeRepository('link-round-trip')
    const graph = makeProduct(root)
    try {
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      const proposed = await tool('business_propose_link').execute({
        from: '告警',
        to: '下单',
        reason: '规则命中之后下单',
        via: 'user_data/monitor_rules',
        evidence: ['backend/app/api/alerts.py:44'],
        project_root: root,
      })
      assert.equal(proposed.proposal.status, 'pending')
      assert.equal(proposed.proposal.via, 'user_data/monitor_rules')

      const waiting = await tool('business_proposals').execute({
        project_root: root,
        status: 'pending',
      })
      assert.equal(waiting.proposals.length, 1)
      assert.equal(waiting.proposals[0].reason, '规则命中之后下单')
      assert.equal(waiting.proposals[0].via, 'user_data/monitor_rules')

      const decided = await tool('business_decide_proposals').execute({
        ids: [proposed.proposal.id],
        decision: 'approved',
        project_root: root,
      })
      assert.equal(decided.decided.length, 1)
      assert.equal(decided.decided[0].status, 'approved')

      const after = await tool('business_proposals').execute({ project_root: root })
      assert.equal(after.proposals.length, 1)
      assert.equal(after.proposals[0].status, 'approved')
    } finally {
      graph.close()
    }
  })

  it('keeps the lane, the way two chains talk, and what happens when nothing comes back', async () => {
    const { root } = makeRepository('lane-and-channel')
    const graph = freshGraph()
    try {
      graph.store.upsertProject({ rootPath: root })
      graph.store.saveProfile({
        projectId: graph.store.listProjects()[0].id,
        method: 'GET',
        path: '/api/alerts',
        title: '',
        rules: [],
        product: '预警中心',
      })
      graph.store.saveProfile({
        projectId: graph.store.listProjects()[0].id,
        method: 'POST',
        path: '/api/orders',
        title: '',
        rules: [],
        product: '下单中心',
      })
      const ctx = fakeContext()
      registerGraphTools(ctx, graph)
      const tool = (name) => ctx.registered.find((entry) => entry.name === name)

      // The lane is the row the step is drawn in: who is answerable for it.
      const described = await tool('business_describe').execute({
        method: 'GET',
        path: '/api/alerts',
        chain: '预警中心',
        lane: '交易台',
        project_root: root,
      })
      assert.equal(described.lane, '交易台')

      // The channel and the retry are what the code cannot say out loud.
      const proposed = await tool('business_propose_link').execute({
        from: '预警中心',
        to: '下单中心',
        reason: '预警触发之后下单',
        via: 'queue:alerts',
        channel: 'mq',
        retry: '重试 3 次，每次隔 10 秒',
        project_root: root,
      })
      assert.equal(proposed.proposal.channel, 'mq')
      assert.equal(proposed.proposal.retry, '重试 3 次，每次隔 10 秒')

      // The chain says which lane every step belongs to.
      const read = await tool('business_chain').execute({
        name: '预警中心',
        project_root: root,
      })
      assert.ok(read.chain.steps.length >= 1)
      assert.equal(read.chain.steps[0].lane, '交易台')
      assert.ok(Array.isArray(read.chain.steps[0].branches))
    } finally {
      graph.close()
    }
  })
})

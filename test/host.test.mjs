/**
 * The host half of the plugin.
 *
 * The plugin is the thin part: it opens the core's database, registers the
 * tools the model reads and the routes the sidebar calls. These tests hold
 * that contract in place — the tools exist, they answer, and an analysis
 * leaves the knowledge base richer than it found it.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import { apply } from '../lib/index.js'
import { KnowledgeStore, openDatabase } from 'business-graph'

const coreVersion = JSON.parse(
  readFileSync(new URL('../../business-graph/package.json', import.meta.url), 'utf8'),
).version
const pluginVersion = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version

const temporary = mkdtempSync(join(tmpdir(), 'dsh-business-graph-'))
after(() => rmSync(temporary, { recursive: true, force: true }))

/**
 * A stand-in for the host context.
 *
 * It keeps what the plugin registers, so the test can look at it, and lets
 * the plugin be unloaded the way the host would unload it.
 */
function hostContext() {
  const registered = []
  const routes = []
  const disposers = []
  const skillProviders = []
  const context = {
    /** What the plugin registered on the host. */
    registered,
    routes,
    /** The skill providers the plugin registered on. */
    skillProviders,
    /** The tool registry the plugin registers on. */
    tools: {
      register(definition) {
        registered.push(definition)
        return function unregisterTool() {
          const index = registered.indexOf(definition)
          if (index >= 0) registered.splice(index, 1)
        }
      },
    },
    connection: {
      fetch: {
        register(definition) {
          routes.push(definition)
          return function unregisterRoute() {
            const index = routes.indexOf(definition)
            if (index >= 0) routes.splice(index, 1)
          }
        },
      },
    },
    /** The skill catalogue the plugin publishes its working method to. */
    skills: {
      registerProvider(create) {
        const provider = create({ invalidate() {} })
        skillProviders.push(provider)
        return function unregisterProvider() {
          const index = skillProviders.indexOf(provider)
          if (index >= 0) skillProviders.splice(index, 1)
        }
      },
    },
    logger: { info() {}, warn() {}, error() {} },
    effect(callback) {
      const disposer = callback()
      disposers.push(disposer)
      return disposer
    },
    unload() {
      for (const dispose of disposers.splice(0).reverse()) {
        if (typeof dispose === 'function') dispose()
      }
    },
  }
  return context
}

/**
 * Start the plugin on a database of its own.
 */
async function startPlugin() {
  const context = hostContext()
  await apply(context, { databasePath: join(temporary, `${Math.random()}.db`) })
  return context
}

/**
 * Find a tool by name.
 */
function tool(context, name) {
  const found = context.registered.find((definition) => definition.name === name)
  assert.ok(found, `the tool ${name} is registered`)
  return found
}

/**
 * Call one IPC route the way the sidebar calls it.
 */
async function call(context, route, body) {
  const found = context.routes.find((entry) => entry.path.endsWith(`/${route}`))
  assert.ok(found, `the route ${route} is registered`)
  const response = await found.fetch(
    new Request(`http://localhost${found.path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
  return { status: response.status, envelope: await response.json() }
}

/**
 * Put an entry with three decision points into the plugin's own database.
 */
function seedEntry(databasePath) {
  const database = openDatabase({ path: databasePath })
  const store = new KnowledgeStore(database.db)
  const project = store.upsertProject({ rootPath: '/tmp/repo-ipc', name: 'repo-ipc' })
  store.saveProfile({
    projectId: project.id,
    method: 'POST',
    path: '/api/credit/apply',
    title: '提交授信申请',
    status: 'draft',
    candidates: [
      { id: 'app/api/credit.py:34', file: 'app/api/credit.py', line: 34, kind: 'if', text: 'if score < threshold:', condition: 'score < threshold', importance: 0.9, reasons: [] },
      { id: 'app/api/credit.py:48', file: 'app/api/credit.py', line: 48, kind: 'if', text: 'if is_vip:', condition: 'is_vip', importance: 0.6, reasons: [] },
      { id: 'app/api/credit.py:62', file: 'app/api/credit.py', line: 62, kind: 'if', text: 'if retry:', condition: 'retry', importance: 0.2, reasons: [] },
    ],
  })
  database.close()
  return project
}

describe('the plugin on the host', () => {
  it('registers the tools the model reads', async () => {
    const context = await startPlugin()
    try {
      const names = context.registered.map((definition) => definition.name).sort()
      assert.deepEqual(names, [
        'business_analyze',
        'business_analyze_project',
        'business_boundary',
        'business_catalog',
        'business_chain',
        'business_chain_write',
        'business_chains',
        'business_confirm',
        'business_coverage',
        'business_decide_proposals',
        'business_describe',
        'business_graph',
        'business_paths',
        'business_proposals',
        'business_propose_link',
        'business_resolve',
        'business_review',
        'business_seams',
      ])
    } finally {
      context.unload()
    }
  })

  it('registers the routes the sidebar calls', async () => {
    const context = await startPlugin()
    try {
      const paths = context.routes.map((entry) => entry.path).sort()
      for (const expected of [
        'state',
        'projects',
        'catalog',
        'analyze',
        'graph',
        'review',
        'coverage',
        'export',
      ]) {
        assert.ok(
          paths.includes(`/api/dsh-business-graph/${expected}`),
          `the route ${expected} is registered`,
        )
      }
    } finally {
      context.unload()
    }
  })

  it('takes the tools off the host when it is unloaded', async () => {
    const context = await startPlugin()
    assert.equal(context.registered.length, 18)
    context.unload()
    assert.equal(context.registered.length, 0)
    assert.equal(context.routes.length, 0)
  })

  it('publishes its working method as a skill', async () => {
    const context = await startPlugin()
    try {
      assert.equal(context.skillProviders.length, 1)
      const { candidates } = await context.skillProviders[0].list({})
      assert.equal(candidates.length, 1)
      assert.equal(candidates[0].name, 'business-graph')
      assert.ok(candidates[0].description.length > 0)
    } finally {
      context.unload()
    }
    assert.equal(context.skillProviders.length, 0)
  })

  it('answers the graph with a warning when nothing is known yet', async () => {
    const context = await startPlugin()
    try {
      const result = await tool(context, 'business_graph').execute({})
      assert.ok(Array.isArray(result.warnings))
      assert.ok(result.warnings.length > 0, 'an empty knowledge base is reported')
      assert.equal(result.nodes.length, 0)
    } finally {
      context.unload()
    }
  })

  it('says that an analysis is remembered in the knowledge base', async () => {
    const context = await startPlugin()
    try {
      const schema = tool(context, 'business_analyze').output.schema
      const properties = schema.properties ?? {}
      assert.ok(properties.remembered, 'the tool promises what it remembers')
      assert.deepEqual(
        Object.keys(properties.remembered.properties).sort(),
        ['branches', 'created', 'profile_id', 'rules'],
      )
    } finally {
      context.unload()
    }
  })
})

describe('the routes the sidebar calls', () => {
  it('writes a whole round of decisions through the review route', async () => {
    const databasePath = join(temporary, `round-${Math.random()}.db`)
    seedEntry(databasePath)
    const context = hostContext()
    await apply(context, { databasePath })
    try {
      const { status, envelope } = await call(context, 'review', {
        method: 'POST',
        path: '/api/credit/apply',
        projectRoot: '/tmp/repo-ipc',
        items: [
          {
            decision: 'app/api/credit.py:34',
            action: 'confirm',
            title: '评分低于阈值直接拒绝',
            statement: '评分低于 600 分的申请不予授信。',
            kind: 'caliber',
          },
          { decision: 'app/api/credit.py:62', action: 'dismiss', reason: '只是重试分支' },
        ],
      })

      assert.equal(status, 200)
      assert.equal(envelope.ok, true)
      assert.equal(envelope.value.confirmed, 1)
      assert.equal(envelope.value.dismissed, 1)
      assert.equal(envelope.value.failed, 0)
      assert.equal(envelope.value.items.length, 2)
      assert.equal(envelope.value.items[0].ok, true)
    } finally {
      context.unload()
    }
  })

  it('shows the knowledge coverage through the coverage route', async () => {
    const databasePath = join(temporary, `map-${Math.random()}.db`)
    seedEntry(databasePath)
    const context = hostContext()
    await apply(context, { databasePath })
    try {
      const { status, envelope } = await call(context, 'coverage', {
        projectRoot: '/tmp/repo-ipc',
      })

      assert.equal(status, 200)
      assert.equal(envelope.ok, true)
      const row = envelope.value.rows.find((entry) => entry.path === '/api/credit/apply')
      assert.ok(row, 'the entry is on the map')
      assert.equal(row.state, 'draft')
      assert.equal(row.decisions.total, 3)
      assert.equal(row.decisions.unreviewed, 3)
      assert.deepEqual(
        envelope.value.dimensions.map((dimension) => dimension.key),
        ['entry', 'capability', 'rules', 'decisions', 'chain'],
      )

      // The warnings travel as codes, so the panel can say them in the
      // reader's language.
      for (const warning of envelope.value.warnings) {
        assert.equal(typeof warning.code, 'string')
        assert.equal(typeof warning.text, 'string')
      }
    } finally {
      context.unload()
    }
  })

  it('says which core it carries', async () => {
    const context = await startPlugin()
    try {
      const { status, envelope } = await call(context, 'state', {})
      assert.equal(status, 200)
      assert.equal(envelope.value.core_version, coreVersion)
      assert.equal(envelope.value.plugin_version, pluginVersion)

      const graph = await tool(context, 'business_graph').execute({})
      assert.equal(graph.core_version, coreVersion)
    } finally {
      context.unload()
    }
  })

  it('refuses a review without items', async () => {
    const context = await startPlugin()
    try {
      const { status, envelope } = await call(context, 'review', {
        method: 'POST',
        path: '/api/credit/apply',
        projectRoot: '/tmp/repo-ipc',
        items: [],
      })

      assert.equal(status, 400)
      assert.equal(envelope.ok, false)
      assert.equal(envelope.error.code, 'business-graph/bad-request')
    } finally {
      context.unload()
    }
  })
})

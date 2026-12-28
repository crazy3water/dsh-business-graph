/**
 * Host IPC bridge.
 *
 * The browser half never touches the SQLite file: it talks to these exact
 * Fetch routes under `/api/dsh-business-graph/*`, which the Connection
 * service mounts on the shared `/api` channel.
 *
 * The panel draws the graph with the *same* renderer the command line uses:
 * `graph-html` returns the standalone HTML document, and the panel puts it in
 * an iframe. One renderer, two surfaces, no second implementation of the
 * layout.
 */
import type { Context } from '@deepseek-ai/cordis'
// Loads the `ctx.connection` declaration of the host connection service.
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'

import {
  buildGraph,
  confirmTerm,
  exportGraph,
  renderGraphHtml,
  resolveTerm,
  tracePaths,
} from 'business-graph'
import type { BindingEvidenceKind, RuleKind } from 'business-graph'

import type { GraphContext } from './context'
import { resolveRoot } from './context'
import { CORE_VERSION, PLUGIN_VERSION } from '../shared/version'

/** Prefix of every IPC route this plugin owns. */
export const API_BASE = '/api/dsh-business-graph'

/** A route handler that receives the decoded JSON body. */
type RouteHandler<TBody = unknown> = (
  body: TBody,
  request: Request,
) => Promise<unknown> | unknown

/** Error carrying an HTTP status and a stable machine code. */
class RouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'RouteError'
  }
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function okEnvelope(value: unknown): Response {
  return jsonResponse({ ok: true, value })
}

function errorEnvelope(error: unknown): Response {
  if (error instanceof RouteError) {
    return jsonResponse(
      { ok: false, error: { code: error.code, message: error.message } },
      error.status,
    )
  }
  const message = error instanceof Error ? error.message : String(error)
  return jsonResponse({ ok: false, error: { code: 'business-graph/internal', message } }, 500)
}

/** Read and validate the JSON body of a request. */
async function readBody<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T
  } catch {
    throw new RouteError(400, 'business-graph/bad-json', 'request body is not valid JSON')
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new RouteError(400, 'business-graph/bad-request', `${field} must be a non-empty string`)
  }
  return value
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Register one exact Fetch route under the plugin's API prefix. */
function registerRoute(
  ctx: Context,
  name: string,
  route: string,
  handler: RouteHandler,
): void {
  ctx.effect(() => {
    const connection = ctx.connection as HostConnectionHandle
    const dispose = connection.fetch.register({
      path: `${API_BASE}/${route}`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        try {
          const body = await readBody<unknown>(request)
          const value = await handler(body, request)
          return okEnvelope(value)
        } catch (error) {
          return errorEnvelope(error)
        }
      },
    })
    return () => dispose()
  }, `business-graph: ${name}`)
}

/**
 * Install every IPC route for the business graph.
 */
export function registerGraphRoutes(ctx: Context, context: GraphContext): void {
  registerRoute(ctx, 'state', 'state', async () => {
    const stats = context.service.stats()
    const projects = context.service.listProjects()
    return {
      enabled: true,
      projects: stats.projects,
      profiles: stats.profiles,
      confirmed: stats.confirmed,
      rules: stats.rules,
      known_projects: projects.map((project) => ({
        id: project.id,
        name: project.name,
        rootPath: project.rootPath,
        framework: project.framework,
        routeCount: project.routeCount,
      })),
      // Which engine is answering: the plugin bundles the core, so a bug
      // report has to name the core it came from.
      core_version: CORE_VERSION,
      plugin_version: PLUGIN_VERSION,
    }
  })

  registerRoute(ctx, 'projects', 'projects', () => ({
    projects: context.service.listProjects(),
  }))

  registerRoute(ctx, 'catalog', 'catalog', async (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const root = requireString(input.projectRoot ?? input.project_root, 'projectRoot')
    const result = await context.service.catalog(root, {
      method: optionalString(input.method),
      contains: optionalString(input.contains),
      limit: optionalNumber(input.limit),
    })
    return result
  })

  registerRoute(ctx, 'analyze', 'analyze', async (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const root = requireString(input.projectRoot ?? input.project_root, 'projectRoot')
    const path = requireString(input.path, 'path')
    const result = await context.service.analyze(root, optionalString(input.method) ?? '', path, {
      depth: optionalNumber(input.depth),
      maxCandidates: optionalNumber(input.maxCandidates),
    })
    // What the analysis found is kept: the chain and the branches of this
    // entry become part of the product knowledge instead of a message that
    // scrolls away.
    const remembered = context.service.rememberAnalysis(root, result)
    return { ...result, remembered }
  })

  registerRoute(ctx, 'resolve', 'resolve', (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const term = requireString(input.term ?? input.query, 'term')
    const root = optionalString(input.projectRoot ?? input.project_root)
    return resolveTerm(context.store, term, {
      projectRoot: root,
      limit: optionalNumber(input.limit) ?? 20,
    })
  })

  registerRoute(ctx, 'paths', 'paths', async (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const term = requireString(input.term ?? input.query, 'term')
    const root = optionalString(input.projectRoot ?? input.project_root)
    return tracePaths(context.store, context.codeGraph, term, {
      projectRoot: root,
      includeCode: input.includeCode !== false,
      depth: optionalNumber(input.depth) ?? 3,
    })
  })

  registerRoute(ctx, 'graph', 'graph', (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const root = optionalString(input.projectRoot ?? input.project_root)
    const result = buildGraph(context.store, {
      projectRoot: root,
      limit: optionalNumber(input.limit) ?? 200,
      includeChain: input.includeChain === true,
    })
    return result
  })

  registerRoute(ctx, 'graph-html', 'graph-html', (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const root = optionalString(input.projectRoot ?? input.project_root)
    const title = optionalString(input.title)
    const result = buildGraph(context.store, {
      projectRoot: root,
      limit: optionalNumber(input.limit) ?? 200,
      includeChain: input.includeChain !== false,
    })
    const html = renderGraphHtml(result.graph, {
      title: title ?? '业务图谱 · Business Graph',
      subtitle: `${result.graph.project.name} · ${result.graph.generatedAt}`,
      projectLabel: result.graph.project.name,
    })
    return { html, warnings: result.warnings, stats: result.graph.stats }
  })

  registerRoute(ctx, 'confirm', 'confirm', (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const method = requireString(input.method, 'method').toUpperCase()
    const path = requireString(input.path, 'path')
    const decision = requireString(input.decision, 'decision')
    const title = requireString(input.title, 'title')
    const statement = optionalString(input.statement) ?? ''
    const kind = (optionalString(input.kind) ?? 'other') as RuleKind
    const root = optionalString(input.projectRoot ?? input.project_root)
    return confirmTerm(context.store, {
      method,
      path,
      decision,
      title,
      statement,
      kind,
      projectRoot: root,
    })
  })

  registerRoute(ctx, 'bind', 'bind', (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const root = optionalString(input.projectRoot ?? input.project_root)
    const siteFile = requireString(input.siteFile ?? input.site_file, 'siteFile')
    const sourceName = requireString(input.sourceName ?? input.source_name, 'sourceName')
    const source = (input.source ?? {}) as Record<string, unknown>
    const site = (input.site ?? {}) as Record<string, unknown>
    const targets = Array.isArray(input.targets)
      ? (input.targets as Array<Record<string, unknown>>).map((target) => ({
          file: String(target.file ?? ''),
          line: Number(target.line ?? 0),
          ...(target.symbol ? { symbol: String(target.symbol) } : {}),
          ...(target.label ? { label: String(target.label) } : {}),
        }))
      : []
    const evidence = Array.isArray(input.evidence)
      ? (input.evidence as Array<Record<string, unknown>>).map((item) => ({
          kind: (String(item.kind ?? 'query') as BindingEvidenceKind),
          detail: String(item.detail ?? ''),
          at: new Date().toISOString(),
        }))
      : []
    const { root: resolved } = resolveRoot(context, root)
    return context.service.bind(resolved, {
      method: optionalString(input.method),
      path: optionalString(input.path),
      mode: (optionalString(input.mode) ?? 'dispatch') as never,
      site: {
        file: siteFile,
        line: Number(site.line ?? input.site_line ?? 0),
        ...(site.symbol ? { symbol: String(site.symbol) } : {}),
      },
      source: {
        kind: String(source.kind ?? input.source_kind ?? 'table') as never,
        name: sourceName,
        ...(source.detail ?? input.source_detail
          ? { detail: String(source.detail ?? input.source_detail) }
          : {}),
      },
      targets,
      evidence,
      status: (optionalString(input.status) ?? 'candidate') as 'candidate' | 'confirmed',
    })
  })

  registerRoute(ctx, 'bindings', 'bindings', (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const root = optionalString(input.projectRoot ?? input.project_root)
    const { root: resolved } = resolveRoot(context, root)
    return {
      bindings: context.service.listBindings(resolved, {
        method: optionalString(input.method),
        path: optionalString(input.path),
        sourceName: optionalString(input.sourceName ?? input.source_name),
      }),
    }
  })

  registerRoute(ctx, 'review', 'review', (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const method = requireString(input.method, 'method').toUpperCase()
    const path = requireString(input.path, 'path')
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new RouteError(400, 'business-graph/bad-request', 'items must be a non-empty array')
    }
    const root = optionalString(input.projectRoot ?? input.project_root)
    const { root: resolved } = resolveRoot(context, root)
    const items = (input.items as Array<Record<string, unknown>>).map((item) => ({
      decision: String(item.decision ?? ''),
      action: String(item.action ?? '') as 'confirm' | 'dismiss',
      ...(optionalString(item.title) ? { title: optionalString(item.title) } : {}),
      ...(optionalString(item.statement) ? { statement: optionalString(item.statement) } : {}),
      ...(optionalString(item.kind) ? { kind: optionalString(item.kind) as RuleKind } : {}),
      ...(optionalString(item.rule_id ?? item.ruleId)
        ? { ruleId: optionalString(item.rule_id ?? item.ruleId) }
        : {}),
      ...(optionalString(item.reason) ? { reason: optionalString(item.reason) } : {}),
    }))
    const result = context.service.review(resolved, {
      method,
      path,
      items,
      projectRoot: resolved,
      ...(optionalString(input.actor) ? { actor: optionalString(input.actor) } : {}),
    })
    return {
      profile_id: result.profileId,
      method: result.method,
      path: result.path,
      confirmed: result.confirmed,
      dismissed: result.dismissed,
      failed: result.failed,
      items: result.items.map((item) => ({
        decision: item.decision,
        action: item.action,
        ok: item.ok,
        ...(item.ruleId === undefined ? {} : { rule_id: item.ruleId }),
        ...(item.ruleTitle === undefined ? {} : { rule_title: item.ruleTitle }),
        ...(item.reason === undefined ? {} : { reason: item.reason }),
        ...(item.error === undefined ? {} : { error: item.error }),
      })),
      warnings: result.warnings,
    }
  })

  registerRoute(ctx, 'coverage', 'coverage', async (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const root = optionalString(input.projectRoot ?? input.project_root)
    const { root: resolved } = resolveRoot(context, root)
    const map = await context.service.coverage(resolved, {
      limit: optionalNumber(input.limit) ?? 200,
      includeBlank: input.includeBlank !== false,
    })
    return {
      project: {
        id: map.project.id,
        name: map.project.name,
        rootPath: map.project.rootPath,
      },
      dimensions: map.dimensions.map((dimension) => ({
        key: dimension.key,
        label: dimension.label,
        hint: dimension.hint,
        covered: dimension.covered,
        total: dimension.total,
        ratio: dimension.ratio,
      })),
      rows: map.rows.map((row) => ({
        method: row.method,
        path: row.path,
        title: row.title,
        state: row.state,
        rules: row.rules,
        decisions: {
          total: row.decisions.total,
          confirmed: row.decisions.confirmed,
          dismissed: row.decisions.dismissed,
          unreviewed: row.decisions.unreviewed,
        },
        sources: {
          total: row.sources.total,
          confirmed: row.sources.confirmed,
        },
        has_capability: row.hasCapability,
        gaps: row.gaps,
      })),
      totals: {
        entries: map.totals.entries,
        confirmed_entries: map.totals.confirmedEntries,
        rules: map.totals.rules,
        decisions: map.totals.decisions,
        reviewed_decisions: map.totals.reviewedDecisions,
        dismissed_decisions: map.totals.dismissedDecisions,
        bindings: map.totals.bindings,
        confirmed_bindings: map.totals.confirmedBindings,
      },
      warnings: map.warnings.map((warning) => ({
        code: warning.code,
        text: warning.text,
        ...(warning.values === undefined ? {} : { values: warning.values }),
      })),
    }
  })

  registerRoute(ctx, 'export', 'export', (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const outDir = requireString(input.outDir ?? input.out_dir, 'outDir')
    const root = optionalString(input.projectRoot ?? input.project_root)
    const title = optionalString(input.title)
    const result = buildGraph(context.store, { projectRoot: root })
    return exportGraph(result.graph, { outDir, title })
  })

  // A client-side event the user cannot see in the server console.
  registerRoute(ctx, 'client-log', 'client-log', (body) => {
    const input = (body ?? {}) as Record<string, unknown>
    const where = optionalString(input.where) ?? 'client'
    const detail = optionalString(input.detail) ?? ''
    const level = optionalString(input.level) ?? 'warn'
    if (level === 'info') {
      ctx.logger?.info?.(`business-graph: ${where}: %s`, detail)
    } else {
      ctx.logger?.warn?.(`business-graph: ${where}: %s`, detail)
    }
    return { logged: true }
  })
}

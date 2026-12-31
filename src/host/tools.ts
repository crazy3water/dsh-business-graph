/**
 * Model-facing tools.
 *
 * The tools form one loop:
 *
 *   `business_catalog`         — what does this product expose?
 *   `business_analyze`         — what does one entry reach, and where does it decide?
 *   `business_analyze_project` — read a whole project into the graph in one call.
 *   `business_chains`          — which business lines does this product have?
 *   `business_chain`           — one line, step by step, with its code and its rules.
 *   `business_seams`           — where was one thing cut in two?
 *   `business_propose_link`    — ask for two lines to be joined.
 *   `business_proposals`       — which requests are waiting for a decision?
 *   `business_decide_proposals`— approve or reject them.
 *   `business_resolve`         — what does this business word mean in the code?
 *   `business_paths`           — what would a change on this word touch?
 *   `business_confirm`         — what did we learn, and where does it live in code?
 *   `business_review`          — which of these places carry a rule, and which do not?
 *   `business_coverage`        — what does the team know, and what is still dark?
 *   `business_graph`           — what is the whole picture?
 *
 * The chain tools are the ones the product is made of. `business_catalog`
 * says which entrances exist; the chain tools say what the product *does*,
 * in the order it does it, and where the flow was cut in two. An agent that
 * has to answer "how does this feature work" reads the chains, not the
 * catalogue.
 *
 * `business_paths` is the one that answers the question the tool exists for:
 * "this requirement talks about *that*, what does the product already do
 * there?" It answers with the rules that are already written down, the
 * decision points that have no rule yet, and the size of the change.
 *
 * `business_propose_link` is the one that reaches past the code: two entries
 * that are one business — one hands its result to the other across a queue, a
 * table, another repository — are invisible to a static analyser, and only
 * somebody who knows the product can say so.
 *
 * `business_review` and `business_coverage` close the loop. Reviewing is the
 * handover: somebody reads the code and judges every place where it decides,
 * keeping the ones that carry a rule and putting the rest aside. The coverage
 * map is what that handover leaves behind — not code coverage, but the map of
 * what the next person still does not know.
 *
 * Every tool returns lossless JSON: a key that would hold `undefined` does
 * not exist at all, because a value of `undefined` is not JSON.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'

import {
  BOUNDARY_KINDS,
  boundaryRulesPath,
  buildGraph,
  confirmTerm,
  describeBoundaryRule,
  loadBoundaryRules,
  readCandidateSource,
  resolveTerm,
  saveBoundaryRules,
  tracePaths,
} from 'business-graph'

import type { EntryKind } from 'business-graph'

import type { BoundaryRule } from 'business-graph'

import type { GraphContext } from './context'
import { resolveRoot } from './context'
import { CORE_VERSION } from '../shared/version'

/**
 * The agent that called the tool, when the harness tells us.
 *
 * A tool may also be run outside the harness — by the CLI, or by a test —
 * and then nobody signed the call. The review still has to work; it is
 * simply attributed to nobody.
 */
function callerAgent(exec: ToolRunContext | undefined): string {
  const agent = (exec as { agent?: { id?: unknown } } | undefined)?.agent
  return agent?.id === undefined ? 'unknown' : String(agent.id)
}

/** Read a string field. */
function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

/** Read a trimmed string field. */
function trimmed(value: unknown): string | undefined {
  const text = str(value).trim()
  return text ? text : undefined
}

/** Read a number field. */
function num(value: unknown): number | undefined {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** Read a boolean field. */
function bool(value: unknown): boolean {
  return value === true
}

/**
 * Install the business graph tools on the host context.
 *
 * @returns a disposer that unregisters every tool this call registered.
 */
export function registerGraphTools(ctx: Context, context: GraphContext): () => void {
  const catalog: ToolDefinition = {
    name: 'business_catalog',
    description:
      'List the product entries of a project that CodeGraph has indexed, with ' +
      'the signals that show which ones matter (test coverage, number of ' +
      'sibling routes in the same file). Use it first to find the entrances ' +
      'of a product; the catalogue is the shortlist, not the whole source tree.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description:
            'Absolute path of the repository to inspect. Optional: when it is ' +
            'missing the plugin falls back to the configured default and then ' +
            'to the project it used last.',
        },
        method: {
          type: 'string',
          description: 'Optional HTTP method filter, e.g. GET or POST.',
        },
        contains: {
          type: 'string',
          description: 'Optional substring filter over the route path or the file.',
        },
        limit: {
          type: 'number',
          description: 'How many routes to return (default 60, max 500).',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project_root: { type: 'string' },
          total: { type: 'number' },
          codegraph_initialized: { type: 'boolean' },
          routes: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                method: { type: 'string' },
                path: { type: 'string' },
                file: { type: 'string' },
                line: { type: 'number' },
                score: { type: 'number' },
                test_count: { type: 'number' },
                reasons: { type: 'array', items: { type: 'string' } },
              },
              required: ['method', 'path', 'file', 'line', 'score', 'test_count', 'reasons'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['project_root', 'total', 'codegraph_initialized', 'routes', 'warnings'],
      },
      render: (_args, value) => {
        const row = value as {
          total: number
          routes: Array<{ method: string; path: string; file: string; line: number; score: number }>
          warnings: string[]
        }
        const lines = row.routes.map(
          (route) =>
            `${String(route.score).padStart(4, ' ')}  ${route.method || 'ANY'} ${route.path}  ` +
            `(${route.file}:${route.line})`,
        )
        const head = `${row.total} entry/entries in the catalogue.`
        const warnings = row.warnings.length
          ? `\nWarnings:\n- ${row.warnings.join('\n- ')}`
          : ''
        return [{ type: 'text', text: [head, ...lines].join('\n') + warnings }]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const result = await context.service.catalog(root, {
        method: trimmed(input.method),
        contains: trimmed(input.contains),
        limit: num(input.limit),
      })
      return {
        project_root: root,
        total: result.total,
        codegraph_initialized: result.codegraph.initialized,
        routes: result.routes.map((route) => ({
          method: route.method,
          path: route.path,
          file: route.file,
          line: route.line,
          score: route.score,
          test_count: route.testCount,
          reasons: route.reasons,
        })),
        warnings: [
          ...(guessed ? [`the repository was guessed: ${root}`] : []),
          ...result.warnings,
        ],
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'List product entries',
      kind: 'other',
      rawInput: str((args as { project_root?: string })?.project_root),
    }),
  }

  const analyze: ToolDefinition = {
    name: 'business_analyze',
    description:
      'Analyse one product entry: resolve the route, walk the call chain ' +
      'behind it with CodeGraph and list the places where the code decides ' +
      'something (each with file and line). This is the raw material for ' +
      'writing business rules — read the cited lines before stating a rule, ' +
      'and keep the file and line of every rule you state.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description:
            'Absolute path of the repository to inspect. Optional: when it is ' +
            'missing the plugin falls back to the configured default and then ' +
            'to the project it used last.',
        },
        method: {
          type: 'string',
          description: 'HTTP method of the entry, e.g. GET or POST. Optional but recommended.',
        },
        path: {
          type: 'string',
          description: 'Route path of the entry, e.g. /api/alerts. Required.',
        },
        depth: {
          type: 'number',
          description: 'How deep to walk the call chain (default 3, max 6).',
        },
        max_candidates: {
          type: 'number',
          description: 'How many decision points to return (default 80, max 300).',
        },
        include_source: {
          type: 'boolean',
          description:
            'Include the source of every decision point. Off by default: read the ' +
            'file with your own tools unless the caller asks for the excerpt.',
        },
      },
      required: ['path'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project_root: { type: 'string' },
          method: { type: 'string' },
          path: { type: 'string' },
          match: { type: 'string' },
          route: {
            type: 'object',
            additionalProperties: false,
            properties: {
              method: { type: 'string' },
              path: { type: 'string' },
              file: { type: 'string' },
              line: { type: 'number' },
            },
            required: ['method', 'path', 'file', 'line'],
          },
          entry: {
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  file: { type: 'string' },
                  line: { type: 'number' },
                  signature: { type: 'string' },
                  parameters: { type: 'array', items: { type: 'string' } },
                },
                required: ['file', 'line', 'signature', 'parameters'],
              },
              { type: 'null' },
            ],
          },
          chain: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                symbol: { type: 'string' },
                file: { type: 'string' },
                line: { type: 'number' },
                role: { type: 'string' },
              },
              required: ['symbol', 'file', 'line', 'role'],
            },
          },
          candidates: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                file: { type: 'string' },
                line: { type: 'number' },
                kind: { type: 'string' },
                text: { type: 'string' },
                condition: { type: 'string' },
                importance: { type: 'number' },
                source: { type: 'string' },
              },
              required: ['id', 'file', 'line', 'kind', 'text', 'condition', 'importance'],
            },
          },
          files: { type: 'array', items: { type: 'string' } },
          remembered: {
            type: 'object',
            additionalProperties: false,
            properties: {
              profile_id: { type: 'string' },
              created: { type: 'boolean' },
              rules: { type: 'number' },
              branches: { type: 'number' },
            },
            required: ['profile_id', 'created', 'rules', 'branches'],
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'project_root',
          'method',
          'path',
          'match',
          'route',
          'entry',
          'chain',
          'candidates',
          'files',
          'warnings',
        ],
      },
      render: (_args, value) => {
        const row = value as {
          method: string
          path: string
          match: string
          route: { file: string; line: number }
          chain: Array<{ symbol: string; file: string; line: number; role: string }>
          candidates: Array<{ file: string; line: number; condition: string; importance: number }>
          remembered: { created: boolean; rules: number; branches: number }
          warnings: string[]
        }
        const chain = row.chain.map(
          (step) => `  ${step.role.padEnd(10, ' ')} ${step.symbol} (${step.file}:${step.line})`,
        )
        const candidates = row.candidates
          .slice(0, 40)
          .map(
            (candidate) =>
              `  ${candidate.importance.toFixed(2)}  ${candidate.file}:${candidate.line}  ${candidate.condition}`,
          )
        const warnings = row.warnings.length ? `\nWarnings:\n- ${row.warnings.join('\n- ')}` : ''
        const remembered = row.remembered
          ? `\nRemembered: ${row.remembered.created ? 'a new entry' : 'an existing entry'} — ` +
            `${row.remembered.branches} branch(es) and ${row.remembered.rules} rule(s) in the knowledge base.`
          : ''
        return [
          {
            type: 'text',
            text:
              `${row.method || 'ANY'} ${row.path} (match: ${row.match}) at ${row.route.file}:${row.route.line}\n` +
              `Call chain:\n${chain.join('\n') || '  (empty)'}\n` +
              `Decision points (${row.candidates.length}):\n${candidates.join('\n') || '  (none)'}` +
              remembered +
              warnings,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const path = str(input.path).trim()
      if (!path) throw new Error('business_analyze requires path')
      const includeSource = bool(input.include_source)
      const root = resolveRoot(context, str(input.project_root)).root
      const result = await context.service.analyze(root, str(input.method), path, {
        depth: num(input.depth),
        maxCandidates: num(input.max_candidates),
        includeSource,
      })
      if (!result.route) {
        throw new Error(`business_analyze: no entry matches ${path}`)
      }
      // An analysis is only worth keeping if it is remembered: the chain and
      // the branches of this entry are written into the knowledge base, so
      // the graph can show them and the next requirement can be weighed
      // against them.
      const remembered = context.service.rememberAnalysis(root, result)
      return {
        project_root: result.project.rootPath,
        method: result.route.method,
        path: result.route.path,
        match: result.match,
        route: {
          method: result.route.method,
          path: result.route.path,
          file: result.route.file,
          line: result.route.line,
        },
        entry: result.entry,
        chain: result.chain.map((step) => ({
          symbol: step.symbol,
          file: step.file,
          line: step.line,
          role: step.role,
        })),
        candidates: result.candidates.map((candidate) => {
          const source = includeSource
            ? readCandidateSource(result.project.rootPath, candidate)
            : undefined
          return {
            id: candidate.id,
            file: candidate.file,
            line: candidate.line,
            kind: candidate.kind,
            text: candidate.text,
            condition: candidate.condition,
            importance: candidate.importance,
            ...(source === undefined ? {} : { source }),
          }
        }),
        files: result.files,
        remembered: {
          profile_id: remembered.profileId,
          created: remembered.created,
          rules: remembered.rules,
          branches: remembered.candidates,
        },
        warnings: result.warnings,
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Analyse product entry',
      kind: 'other',
      rawInput: str((args as { path?: string })?.path),
    }),
  }

  const resolve: ToolDefinition = {
    name: 'business_resolve',
    description:
      'Resolve a business term — the words a product manager uses — into the ' +
      'entries, rules and code places it refers to. Give it the term in the ' +
      'product’s own language; it returns what the term could mean, how sure ' +
      'it is, and which entries it leads to. Use it before business_paths: a ' +
      'term that resolves to nothing is a term the graph has not learned yet.',
    parameters: {
      type: 'object',
      properties: {
        term: {
          type: 'string',
          description: 'The business term, in the product’s own language.',
        },
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        limit: {
          type: 'number',
          description: 'How many matches to return (default 20).',
        },
      },
      required: ['term'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          term: { type: 'string' },
          matches: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                node_id: { type: 'string' },
                kind: { type: 'string' },
                label: { type: 'string' },
                via: { type: 'string' },
                matched: { type: 'string' },
                score: { type: 'number' },
                file: { type: 'string' },
                line: { type: 'number' },
              },
              required: ['node_id', 'kind', 'label', 'via', 'matched', 'score'],
            },
          },
          entries: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                method: { type: 'string' },
                path: { type: 'string' },
                title: { type: 'string' },
                profile_id: { type: 'string' },
              },
              required: ['method', 'path', 'title', 'profile_id'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['term', 'matches', 'entries', 'warnings'],
      },
      render: (_args, value) => {
        const row = value as {
          term: string
          matches: Array<{ score: number; kind: string; label: string; via: string }>
          entries: Array<{ method: string; path: string; title: string }>
          warnings: string[]
        }
        const matches = row.matches.map(
          (match) =>
            `${String(match.score).padStart(3, ' ')}  [${match.kind}] ${match.label}  (via ${match.via})`,
        )
        const entries = row.entries.map(
          (entry) => `  ${entry.method} ${entry.path} — ${entry.title}`,
        )
        const warnings = row.warnings.length ? `\nWarnings:\n- ${row.warnings.join('\n- ')}` : ''
        return [
          {
            type: 'text',
            text:
              `"${row.term}" → ${row.matches.length} match(es)\n` +
              `${matches.join('\n') || '  (nothing)'}\n` +
              (entries.length ? `Entries:\n${entries.join('\n')}\n` : '') +
              warnings,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const term = str(input.term).trim()
      if (!term) throw new Error('business_resolve requires term')
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const result = resolveTerm(context.store, term, {
        projectRoot: root,
        limit: num(input.limit) ?? 20,
      })
      return {
        term: result.term,
        matches: result.matches.map((match) => ({
          node_id: match.nodeId,
          kind: match.kind,
          label: match.label,
          via: match.via,
          matched: match.matched,
          score: match.score,
          ...(match.file === undefined ? {} : { file: match.file }),
          ...(match.line === undefined ? {} : { line: match.line }),
        })),
        entries: result.entries.map((entry) => ({
          method: entry.method,
          path: entry.path,
          title: entry.title,
          profile_id: entry.profileId,
        })),
        warnings: [...(guessed ? [`the repository was guessed: ${root}`] : []), ...result.warnings],
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Resolve business term',
      kind: 'other',
      rawInput: str((args as { term?: string })?.term),
    }),
  }

  const paths: ToolDefinition = {
    name: 'business_paths',
    description:
      'Trace what a change on a business term would touch. This is the tool ' +
      'for assessing a requirement: it returns, per affected entry, the rules ' +
      'that are already written down, the decision points that have no rule ' +
      'yet (each with file and line), the gaps in the knowledge and a rough ' +
      'size of the change. Read the cited lines before promising a design.',
    parameters: {
      type: 'object',
      properties: {
        term: {
          type: 'string',
          description: 'The business term or requirement text to trace.',
        },
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        include_code: {
          type: 'boolean',
          description:
            'Read the live code for the decision points (default true). When it ' +
            'is off the stored call chain is used instead.',
        },
        depth: {
          type: 'number',
          description: 'How deep to walk the call chain (default 3, max 6).',
        },
      },
      required: ['term'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          term: { type: 'string' },
          entries: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                method: { type: 'string' },
                path: { type: 'string' },
                title: { type: 'string' },
                status: { type: 'string' },
                effort: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    level: { type: 'string' },
                    files: { type: 'number' },
                    symbols: { type: 'number' },
                    uncovered_decisions: { type: 'number' },
                    known_rules: { type: 'number' },
                  },
                  required: ['level', 'files', 'symbols', 'uncovered_decisions', 'known_rules'],
                },
                affected_rules: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      title: { type: 'string' },
                      statement: { type: 'string' },
                      kind: { type: 'string' },
                      evidence: {
                        type: 'array',
                        items: {
                          type: 'object',
                          additionalProperties: false,
                          properties: {
                            file: { type: 'string' },
                            line: { type: 'number' },
                          },
                          required: ['file', 'line'],
                        },
                      },
                      in_path: { type: 'boolean' },
                    },
                    required: ['title', 'statement', 'kind', 'evidence', 'in_path'],
                  },
                },
                decision_points: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      id: { type: 'string' },
                      file: { type: 'string' },
                      line: { type: 'number' },
                      kind: { type: 'string' },
                      condition: { type: 'string' },
                      importance: { type: 'number' },
                      covered_by: { type: 'string' },
                    },
                    required: ['id', 'file', 'line', 'kind', 'condition', 'importance'],
                  },
                },
                chain: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      symbol: { type: 'string' },
                      file: { type: 'string' },
                      line: { type: 'number' },
                      role: { type: 'string' },
                    },
                    required: ['symbol', 'file', 'line', 'role'],
                  },
                },
                gaps: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      kind: { type: 'string' },
                      message: { type: 'string' },
                      action: { type: 'string' },
                    },
                    required: ['kind', 'message', 'action'],
                  },
                },
              },
              required: [
                'method',
                'path',
                'title',
                'status',
                'effort',
                'affected_rules',
                'decision_points',
                'chain',
                'gaps',
              ],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['term', 'entries', 'warnings'],
      },
      render: (_args, value) => {
        const row = value as {
          term: string
          entries: Array<{
            method: string
            path: string
            title: string
            effort: { level: string; files: number; uncovered_decisions: number; known_rules: number }
            affected_rules: Array<{ title: string; statement: string; kind: string; evidence: Array<{ file: string; line: number }> }>
            decision_points: Array<{ file: string; line: number; condition: string; covered_by?: string }>
            gaps: Array<{ message: string; action: string }>
          }>
          warnings: string[]
        }
        const blocks = row.entries.map((entry) => {
          const rules = entry.affected_rules.map(
            (rule) =>
              `    · [${rule.kind}] ${rule.title}: ${rule.statement}  [${rule.evidence
                .map((point) => `${point.file}:${point.line}`)
                .join(', ')}]`,
          )
          const points = entry.decision_points
            .slice(0, 25)
            .map(
              (point) =>
                `    · ${point.file}:${point.line}  ${point.condition}  ${
                  point.covered_by ? `· 已有规则: ${point.covered_by}` : '· 未沉淀'
                }`,
            )
          const gaps = entry.gaps.map((gap) => `    · ${gap.message} → ${gap.action}`)
          return [
            `${entry.method} ${entry.path} — ${entry.title}`,
            `  工作量 ${entry.effort.level}（文件 ${entry.effort.files} · 未沉淀决策 ${entry.effort.uncovered_decisions} · 已知规则 ${entry.effort.known_rules}）`,
            `  已沉淀规则 (${entry.affected_rules.length})`,
            ...(rules.length ? rules : ['    (none)']),
            `  决策点 (${entry.decision_points.length})`,
            ...(points.length ? points : ['    (none)']),
            ...(gaps.length ? ['  知识缺口', ...gaps] : []),
          ].join('\n')
        })
        const warnings = row.warnings.length ? `\nWarnings:\n- ${row.warnings.join('\n- ')}` : ''
        return [
          {
            type: 'text',
            text:
              `变更影响：${row.term}\n\n` +
              (blocks.join('\n\n') || '  (no entry matched the term)') +
              warnings,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const term = str(input.term).trim()
      if (!term) throw new Error('business_paths requires term')
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const result = await tracePaths(context.store, context.codeGraph, term, {
        projectRoot: root,
        includeCode: input.include_code !== false,
        depth: num(input.depth) ?? 3,
      })
      return {
        term: result.term,
        entries: result.entries.map((entry) => ({
          method: entry.method,
          path: entry.path,
          title: entry.title,
          status: entry.status,
          effort: {
            level: entry.effort.level,
            files: entry.effort.files,
            symbols: entry.effort.symbols,
            uncovered_decisions: entry.effort.uncoveredDecisions,
            known_rules: entry.effort.knownRules,
          },
          affected_rules: entry.affectedRules.map((rule) => ({
            title: rule.title,
            statement: rule.statement,
            kind: rule.kind,
            evidence: rule.evidence.map((point) => ({
              file: point.file,
              line: point.line,
            })),
            in_path: rule.inPath,
          })),
          decision_points: entry.decisionPoints.map((point) => ({
            id: point.id,
            file: point.file,
            line: point.line,
            kind: point.kind,
            condition: point.condition,
            importance: point.importance,
            ...(point.coveredBy === null
              ? {}
              : { covered_by: point.coveredBy.title }),
          })),
          chain: entry.chain.map((step) => ({
            symbol: step.symbol,
            file: step.file,
            line: step.line,
            role: step.role,
          })),
          gaps: entry.gaps.map((gap) => ({
            kind: gap.kind,
            message: gap.message,
            action: gap.action,
          })),
        })),
        warnings: [...(guessed ? [`the repository was guessed: ${root}`] : []), ...result.warnings],
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Trace business paths',
      kind: 'other',
      rawInput: str((args as { term?: string })?.term),
    }),
  }

  const confirm: ToolDefinition = {
    name: 'business_confirm',
    description:
      'Write one business rule into the graph, anchored at the code that ' +
      'carries it. The rule must name the file and line it was read from: a ' +
      'rule without evidence is a guess, and a guess is worse than nothing ' +
      'because it will be trusted later. Confirming a rule marks the entry as ' +
      'confirmed, so it becomes part of what the product is known to do.',
    parameters: {
      type: 'object',
      properties: {
        method: { type: 'string', description: 'HTTP method of the entry.' },
        path: { type: 'string', description: 'Route path of the entry.' },
        decision: {
          type: 'string',
          description:
            'Where the rule lives in code, as `file:line`. The line must be one ' +
            'of the decision points the analysis reported.',
        },
        title: { type: 'string', description: 'Short label, e.g. "额度上限".' },
        statement: {
          type: 'string',
          description: 'The rule itself, written in the product’s language.',
        },
        kind: {
          type: 'string',
          enum: ['validation', 'permission', 'caliber', 'degrade', 'data', 'business', 'other'],
          description: 'What kind of rule this is.',
        },
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
      },
      required: ['method', 'path', 'decision', 'title', 'statement', 'kind'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          profile_id: { type: 'string' },
          method: { type: 'string' },
          path: { type: 'string' },
          status: { type: 'string' },
          rule_id: { type: 'string' },
          rule_title: { type: 'string' },
          evidence: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                file: { type: 'string' },
                line: { type: 'number' },
              },
              required: ['file', 'line'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'profile_id',
          'method',
          'path',
          'status',
          'rule_id',
          'rule_title',
          'evidence',
          'warnings',
        ],
      },
      render: (_args, value) => {
        const row = value as {
          method: string
          path: string
          status: string
          rule_id: string
          rule_title: string
          evidence: Array<{ file: string; line: number }>
          warnings: string[]
        }
        const warnings = row.warnings.length ? `\nWarnings:\n- ${row.warnings.join('\n- ')}` : ''
        return [
          {
            type: 'text',
            text:
              `已沉淀规则 ${row.rule_title} (${row.rule_id})\n` +
              `  ${row.method} ${row.path} — ${row.status}\n` +
              `  ${row.evidence.map((point) => `${point.file}:${point.line}`).join(', ')}` +
              warnings,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const method = str(input.method).trim().toUpperCase()
      const path = str(input.path).trim()
      const decision = str(input.decision).trim()
      const title = str(input.title).trim()
      const statement = str(input.statement).trim()
      const kind = str(input.kind).trim()
      if (!method) throw new Error('business_confirm requires method')
      if (!path) throw new Error('business_confirm requires path')
      if (!decision) throw new Error('business_confirm requires decision (file:line)')
      if (!title) throw new Error('business_confirm requires title')
      if (!statement) {
        throw new Error('business_confirm requires a statement: a rule must say what it means')
      }

      const { root } = resolveRoot(context, str(input.project_root))
      const result = confirmTerm(context.store, {
        method,
        path,
        decision,
        title,
        statement,
        kind: kind as never,
        projectRoot: root,
      })
      return {
        profile_id: result.profileId,
        method,
        path,
        status: 'confirmed',
        rule_id: result.rule.id,
        rule_title: result.rule.title,
        evidence: result.rule.evidence.map((point) => ({
          file: point.file,
          line: point.line,
        })),
        warnings: result.warnings,
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Confirm business rule',
      kind: 'other',
      rawInput: str((args as { title?: string })?.title),
    }),
  }

  const describe: ToolDefinition = {
    name: 'business_describe',
    description:
      'Write down what a boundary is: the business chain it belongs to, the ' +
      'name the product gives it and a one-line summary. The analysis says ' +
      'what the code does; this says what the business calls it. The chain ' +
      'view reads both, so a step shows the code behind it and the name in ' +
      'front of it. Use it when you have read the code and know what the ' +
      'entry is called in the product’s language — a name in the product ' +
      'language is what puts the entry into a chain.',
    parameters: {
      type: 'object',
      properties: {
        method: { type: 'string', description: 'HTTP method of the entry.' },
        path: { type: 'string', description: 'Route path of the entry.' },
        chain: {
          type: 'string',
          description:
            'The business chain the entry belongs to, e.g. "监控规则". Entries ' +
            'that carry the same chain name are one business line.',
        },
        title: {
          type: 'string',
          description: 'The name the product gives the entry, e.g. "读取监控规则".',
        },
        summary: {
          type: 'string',
          description: 'One sentence: what the entry does for the caller.',
        },
        lane: {
          type: 'string',
          description:
            'The lane the entry works in — who is answerable for it, e.g. ' +
            '"交易台" or "监控服务". The swimlane puts every step of a chain in ' +
            'the row of its lane, so this is the row the step is drawn in. ' +
            'Leave it out and the row is worked out from the module the code ' +
            'lives in.',
        },
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
      },
      required: ['method', 'path'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          profile_id: { type: 'string' },
          method: { type: 'string' },
          path: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          chain: { type: 'string' },
          lane: { type: 'string' },
          status: { type: 'string' },
          changed: {
            type: 'array',
            items: { type: 'string' },
            description: 'Which parts of the description actually changed.',
          },
        },
        required: ['profile_id', 'method', 'path', 'title', 'summary', 'chain', 'lane', 'status', 'changed'],
      },
      render: (_args, value) => {
        const row = value as {
          method: string
          path: string
          title: string
          chain: string
          lane: string
          changed: string[]
        }
        return [
          {
            type: 'text',
            text:
              `已描述 ${row.method} ${row.path}\n` +
              `  名称: ${row.title || '—'}\n` +
              `  业务链: ${row.chain || '—'}\n` +
              `  泳道: ${row.lane || '—（按代码里的模块）'}\n` +
              (row.changed.length > 0 ? `  改动: ${row.changed.join(', ')}` : '  改动: 无'),
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const method = str(input.method).trim().toUpperCase()
      const path = str(input.path).trim()
      if (!method) throw new Error('business_describe requires method')
      if (!path) throw new Error('business_describe requires path')

      const { root } = resolveRoot(context, str(input.project_root))
      const result = context.service.describe(root, {
        method,
        path,
        chain: trimmed(input.chain),
        title: trimmed(input.title),
        summary: trimmed(input.summary),
        lane: trimmed(input.lane),
      })
      const profile = result.profile

      return {
        profile_id: profile.id,
        method: profile.method,
        path: profile.path,
        title: profile.title,
        summary: profile.summary,
        chain: profile.product,
        lane: profile.lane ?? '',
        status: profile.status,
        changed: Object.entries(result.changed)
          .filter(([, value]) => value)
          .map(([key]) => key),
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Describe the business boundary',
      kind: 'other',
      rawInput: str((args as { path?: string })?.path),
    }),
  }

  const boundary: ToolDefinition = {
    name: 'business_boundary',
    description:
      'The doors of this repository that the code index does not know: an RPC ' +
      'service, a queue consumer, a scheduled job. A rule says how to ' +
      'recognise them — the annotation they carry, the path they live in, the ' +
      'shape of their name — and the rules live in the repository, in ' +
      '.business-graph/boundaries.yaml, next to the code they talk about. ' +
      'Use it after reading the code and recognising a door the index missed. ' +
      'The "scan" action runs the rules and puts the doors it finds into the ' +
      'graph; the "add" action puts one door in by hand — adding a door by ' +
      'hand is how a chain begins — and "remove" takes a door out again.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'rule', 'rule_remove', 'add', 'remove', 'scan'],
          description:
            'What to do. "list" reads the rules, "rule" writes one, ' +
            '"rule_remove" takes one away, "scan" runs the rules and records ' +
            'the doors it finds, "add" puts one door in by hand — adding a ' +
            'door by hand is how a chain begins — and "remove" takes a door ' +
            'out again.',
        },
        name: {
          type: 'string',
          description: 'The name of the rule, e.g. "rpc-classes".',
        },
        identity: {
          type: 'string',
          description:
            'How the door is addressed, e.g. "OrderService#createOrder". ' +
            'Required by the "new" action.',
        },
        file: {
          type: 'string',
          description: 'Where the door lives, e.g. "app/rpc/order.py".',
        },
        line: {
          type: 'number',
          description: 'The line the door starts at.',
        },
        symbol: {
          type: 'string',
          description:
            'The name of the definition behind the door, when it is not ' +
            'written down.',
        },
        dry_run: {
          type: 'boolean',
          description: 'Only look, do not write. For the "scan" action.',
        },
        kind: {
          type: 'string',
          enum: [...BOUNDARY_KINDS],
          description: 'What kind of door this is.',
        },
        annotation: {
          type: 'array',
          items: { type: 'string' },
          description: 'Annotations the symbol carries, e.g. ["@RPC"].',
        },
        glob: {
          type: 'string',
          description: 'The path the symbol lives in, e.g. "**/rpc/**".',
        },
        symbol_pattern: {
          type: 'string',
          description: 'The shape of the name of the symbol, e.g. "run_*".',
        },
        implements: {
          type: 'string',
          description:
            'The interface the class implements, e.g. "OrderPort". The doors ' +
            'are the methods of the classes that implement it — for code that ' +
            'carries no annotation at all.',
        },
        max_files: {
          type: 'number',
          description:
            'How many files the scan may read. For the "scan" action; the ' +
            'default is 20000.',
        },
        max_per_rule: {
          type: 'number',
          description:
            'How many doors one rule may find. For the "scan" action; the ' +
            'default is 1000.',
        },
        scope: {
          type: 'string',
          enum: ['class', 'method'],
          description: 'Whether the rule names a class or a method.',
        },
        identity_template: {
          type: 'string',
          description:
            'How a rule names the boundary it finds, e.g. ' +
            '"{package}.{class}#{method}".',
        },
        chain: {
          type: 'string',
          description: 'The business chain the boundary starts, e.g. "订单".',
        },
        title: {
          type: 'string',
          description: 'The name the product gives the boundary.',
        },
        summary: {
          type: 'string',
          description: 'One sentence about what the boundary does.',
        },
        method: {
          type: 'string',
          description: 'HTTP method of the door to take out. For "remove".',
        },
        path: {
          type: 'string',
          description: 'Route path of the door to take out. For "remove".',
        },
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string' },
          file: { type: 'string', description: 'Where the rules live.' },
          rules: { type: 'array', items: { type: 'object' } },
          written: { type: 'number', description: 'How many doors were recorded.' },
          kept: { type: 'number', description: 'How many keep the name a person gave them.' },
          removed: {
            type: 'object',
            additionalProperties: false,
            properties: {
              method: { type: 'string' },
              path: { type: 'string' },
              rules: { type: 'number' },
            },
            required: ['method', 'path'],
          },
          doors: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                kind: { type: 'string' },
                identity: { type: 'string' },
                symbol: { type: 'string' },
                file: { type: 'string' },
                line: { type: 'number' },
                chain: { type: 'string' },
              },
              required: ['kind', 'identity'],
            },
          },
        },
        required: ['action', 'file'],
      },
      render: (_args, value) => {
        const row = value as {
          action: string
          file: string
          rules?: Array<{ name: string }>
          written?: number
          doors?: Array<{ identity: string; kind: string; file: string; line: number }>
        }
        const rules = (row.rules ?? []).map((rule) => `  - ${rule.name}`)
        const doors = (row.doors ?? []).map(
          (door) => `  - ${door.identity}  [${door.kind}]  ${door.file}:${door.line}`,
        )
        const head = `${row.action} → ${row.file}`
        if (row.doors) {
          return [
            {
              type: 'text',
              text:
                `${head}\n` +
                (doors.length > 0
                  ? doors.join('\n')
                  : '  （没有找到门）') +
                (row.written === undefined ? '' : `\n  记下 ${row.written} 个门`),
            },
          ]
        }
        return [
          {
            type: 'text',
            text: `${head}\n` + (rules.length > 0 ? rules.join('\n') : '  （没有边界规则）'),
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const action = str(input.action).trim() || 'list'
      const { root } = resolveRoot(context, str(input.project_root))
      const file = boundaryRulesPath(root)

      if (action === 'list') {
        const rules = loadBoundaryRules(root)
        return {
          action,
          file,
          rules: rules.map((rule) => ({
            name: rule.name,
            kind: rule.kind,
            ...(rule.scope ? { scope: rule.scope } : {}),
            ...(rule.match?.annotations ? { annotations: rule.match.annotations } : {}),
            ...(rule.match?.path ? { path: rule.match.path } : {}),
            ...(rule.match?.symbol ? { symbol: rule.match.symbol } : {}),
            ...(rule.match?.implements ? { implements: rule.match.implements } : {}),
            ...(rule.identity ? { identity: rule.identity } : {}),
            ...(rule.chain ? { chain: rule.chain } : {}),
            ...(rule.title ? { title: rule.title } : {}),
          })),
        }
      }

      if (action === 'scan') {
        const result = await context.service.scanBoundaries(root, {
          write: !bool(input.dry_run),
          maxFiles: num(input.max_files),
          maxPerRule: num(input.max_per_rule),
        })
        return {
          action,
          file,
          rules: result.rules,
          written: result.written,
          kept: result.kept,
          warnings: result.warnings,
          doors: result.candidates.map((candidate) => ({
            kind: candidate.kind,
            identity: candidate.identity,
            symbol: candidate.symbol,
            file: candidate.file,
            line: candidate.line,
            chain: candidate.chain,
          })),
        }
      }

      if (action === 'add') {
        const kind = trimmed(input.kind)
        if (!kind) throw new Error('business_boundary add requires kind')
        if (!(BOUNDARY_KINDS as readonly string[]).includes(kind)) {
          throw new Error(`business_boundary add: kind must be one of ${BOUNDARY_KINDS.join(', ')}`)
        }
        const identity = trimmed(input.identity)
        if (!identity) throw new Error('business_boundary add requires identity')
        const entry = await context.service.addBoundary(root, {
          kind: kind as EntryKind,
          identity,
          file: trimmed(input.file),
          line: num(input.line),
          symbol: trimmed(input.symbol),
          chain: trimmed(input.chain),
          title: trimmed(input.title),
          summary: trimmed(input.summary),
        })
        return {
          action,
          file,
          rules: loadBoundaryRules(root).length,
          written: 1,
          kept: 0,
          doors: [
            {
              kind: entry.entryKind,
              identity: entry.path,
              symbol: entry.entrySymbol ?? '',
              file: entry.entryFile ?? '',
              line: entry.entryLine ?? 0,
              chain: entry.product,
            },
          ],
        }
      }

      if (action === 'remove') {
        const method = str(input.method).trim()
        const path = str(input.path).trim()
        if (!method || !path) {
          throw new Error('business_boundary remove requires method and path')
        }
        const removed = context.service.removeBoundary(root, method, path)
        return {
          action,
          file,
          rules: loadBoundaryRules(root).length,
          written: 0,
          kept: 0,
          doors: [],
          removed: { method: removed.method, path: removed.path, rules: removed.rules },
        }
      }

      const name = str(input.name).trim()

      if (action === 'rule_remove') {
        if (!name) throw new Error('business_boundary rule_remove requires name')
        const rules = loadBoundaryRules(root)
        const kept = rules.filter((rule) => rule.name !== name)
        if (kept.length === rules.length) {
          throw new Error(`no rule named "${name}" in ${file}`)
        }
        saveBoundaryRules(root, kept)
        return { action, file, rules: kept.map((rule) => ({ name: rule.name, kind: rule.kind })) }
      }

      if (action === 'rule') {
        if (!name) throw new Error('business_boundary rule requires name')
        const kind = str(input.kind).trim()
        if (!kind) throw new Error('business_boundary rule requires kind')
        if (!(BOUNDARY_KINDS as readonly string[]).includes(kind)) {
          throw new Error(`business_boundary rule: kind must be one of ${BOUNDARY_KINDS.join(', ')}`)
        }
        const rule: BoundaryRule = { name, kind: kind as BoundaryRule['kind'] }
        const annotations = Array.isArray(input.annotation)
          ? (input.annotation as unknown[]).map((item) => String(item)).filter(Boolean)
          : []
        const glob = trimmed(input.glob)
        const symbol = trimmed(input.symbol_pattern)
        const implementsInterface = trimmed(input.implements)
        if (annotations.length > 0 || glob || symbol || implementsInterface) {
          rule.match = {}
          if (annotations.length > 0) rule.match.annotations = annotations
          if (glob) rule.match.path = glob
          if (symbol) rule.match.symbol = symbol
          if (implementsInterface) rule.match.implements = implementsInterface
        }
        const scope = trimmed(input.scope)
        if (scope === 'class' || scope === 'method') rule.scope = scope
        const identity = trimmed(input.identity_template)
        if (identity) rule.identity = identity
        const chain = trimmed(input.chain)
        if (chain) rule.chain = chain
        const title = trimmed(input.title)
        if (title) rule.title = title

        const rules = loadBoundaryRules(root)
        const index = rules.findIndex((item) => item.name === name)
        if (index >= 0) rules[index] = rule
        else rules.push(rule)
        saveBoundaryRules(root, rules)
        return {
          action,
          file,
          rules: rules.map((item) => ({ name: item.name, kind: item.kind })),
        }
      }

      throw new Error(
        'business_boundary: action must be list, rule, rule_remove, add, remove or scan',
      )
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'The doors the index does not know',
      kind: 'other',
      rawInput: str((args as { name?: string })?.name),
    }),
  }

  const review: ToolDefinition = {
    name: 'business_review',
    description:
      'Review a whole round of decision points in one call. Every point is ' +
      'either confirmed (it carries a business rule — give the rule a title, ' +
      'a statement and a kind) or dismissed (somebody looked at that line ' +
      'and found no product knowledge in it — say why). Confirming writes a ' +
      'rule anchored at the code; dismissing remembers the line, so the next ' +
      'round does not raise it again as if it were new. A wrong point does ' +
      'not stop the round: it comes back with the reason.',
    parameters: {
      type: 'object',
      properties: {
        method: { type: 'string', description: 'HTTP method of the entry.' },
        path: { type: 'string', description: 'Route path of the entry.' },
        items: {
          type: 'array',
          description: 'The points to review.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              decision: {
                type: 'string',
                description: 'The decision point, as `file:line`.',
              },
              action: {
                type: 'string',
                enum: ['confirm', 'dismiss'],
                description:
                  '`confirm` writes a rule; `dismiss` says the line holds no ' +
                  'product knowledge.',
              },
              title: { type: 'string', description: 'Short name of the rule. Needed for confirm.' },
              statement: {
                type: 'string',
                description: 'The rule itself, in the product’s language. Needed for confirm.',
              },
              kind: {
                type: 'string',
                enum: ['validation', 'permission', 'caliber', 'degrade', 'data', 'business', 'other'],
                description: 'What kind of rule this is. Needed for confirm.',
              },
              rule_id: {
                type: 'string',
                description: 'Replace this rule when it already exists.',
              },
              reason: {
                type: 'string',
                description: 'Why the point is dismissed.',
              },
            },
            required: ['decision', 'action'],
          },
        },
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
      },
      required: ['method', 'path', 'items'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          profile_id: { type: 'string' },
          method: { type: 'string' },
          path: { type: 'string' },
          confirmed: { type: 'number' },
          dismissed: { type: 'number' },
          failed: { type: 'number' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                decision: { type: 'string' },
                action: { type: 'string' },
                ok: { type: 'boolean' },
                rule_id: { type: 'string' },
                rule_title: { type: 'string' },
                reason: { type: 'string' },
                error: { type: 'string' },
              },
              required: ['decision', 'action', 'ok'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'profile_id',
          'method',
          'path',
          'confirmed',
          'dismissed',
          'failed',
          'items',
          'warnings',
        ],
      },
      render: (_args, value) => {
        const row = value as {
          method: string
          path: string
          confirmed: number
          dismissed: number
          failed: number
          items: Array<{ decision: string; ok: boolean; error?: string }>
          warnings: string[]
        }
        const lines = row.items
          .map((item) =>
            item.ok
              ? `  ✓ ${item.decision}`
              : `  ✗ ${item.decision} — ${item.error ?? 'failed'}`,
          )
          .join('\n')
        const warnings = row.warnings.length ? `\nWarnings:\n- ${row.warnings.join('\n- ')}` : ''
        return [
          {
            type: 'text',
            text:
              `已评审 ${row.method} ${row.path}\n` +
              `  ${row.confirmed} 条规则，${row.dismissed} 条已否决，${row.failed} 条失败` +
              (lines ? `\n${lines}` : '') +
              warnings,
          },
        ]
      },
    },
    async execute(args, exec) {
      const input = (args ?? {}) as Record<string, unknown>
      const method = str(input.method).trim().toUpperCase()
      const path = str(input.path).trim()
      if (!method) throw new Error('business_review requires method')
      if (!path) throw new Error('business_review requires path')
      if (!Array.isArray(input.items) || input.items.length === 0) {
        throw new Error('business_review requires items: the points to review')
      }

      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const items = (input.items as Array<Record<string, unknown>>).map((item) => ({
        decision: str(item.decision).trim(),
        action: str(item.action).trim() as 'confirm' | 'dismiss',
        ...(trimmed(item.title) ? { title: trimmed(item.title) } : {}),
        ...(trimmed(item.statement) ? { statement: trimmed(item.statement) } : {}),
        ...(trimmed(item.kind) ? { kind: trimmed(item.kind) as never } : {}),
        ...(trimmed(item.rule_id ?? item.ruleId)
          ? { ruleId: trimmed(item.rule_id ?? item.ruleId) }
          : {}),
        ...(trimmed(item.reason) ? { reason: trimmed(item.reason) } : {}),
      }))

      const result = context.service.review(root, {
        method,
        path,
        items,
        projectRoot: root,
        actor: callerAgent(exec),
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
        warnings: [
          ...(guessed ? [`the repository was guessed: ${root}`] : []),
          ...result.warnings,
        ],
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Review decision points',
      kind: 'other',
      rawInput: str((args as { path?: string })?.path),
    }),
  }

  const coverage: ToolDefinition = {
    name: 'business_coverage',
    description:
      'Map what the team knows about the product, and what it does not. ' +
      'This is not code coverage: it is the map of a handover — which routes ' +
      'nobody has looked at, which ones carry no business rule, and which ' +
      'places where the code decides something have not been judged yet. Use ' +
      'it to decide where to go next, and to see what a finished round of ' +
      'reviewing left behind.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        limit: {
          type: 'number',
          description: 'How many rows to return (default 200).',
        },
        include_blank: {
          type: 'boolean',
          description:
            'Include routes nobody analysed (default true). A blank row is an ' +
            'instruction to go and look.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          dimensions: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                key: { type: 'string' },
                label: { type: 'string' },
                hint: { type: 'string' },
                covered: { type: 'number' },
                total: { type: 'number' },
                ratio: { type: 'number' },
              },
              required: ['key', 'label', 'hint', 'covered', 'total', 'ratio'],
            },
          },
          rows: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                method: { type: 'string' },
                path: { type: 'string' },
                title: { type: 'string' },
                state: { type: 'string' },
                rules: { type: 'number' },
                decisions: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    total: { type: 'number' },
                    confirmed: { type: 'number' },
                    dismissed: { type: 'number' },
                    unreviewed: { type: 'number' },
                  },
                  required: ['total', 'confirmed', 'dismissed', 'unreviewed'],
                },
                links: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    total: { type: 'number' },
                    confirmed: { type: 'number' },
                  },
                  required: ['total', 'confirmed'],
                },
                has_capability: { type: 'boolean' },
                gaps: { type: 'array', items: { type: 'string' } },
              },
              required: [
                'method',
                'path',
                'title',
                'state',
                'rules',
                'decisions',
                'links',
                'has_capability',
                'gaps',
              ],
            },
          },
          totals: {
            type: 'object',
            additionalProperties: false,
            properties: {
              entries: { type: 'number' },
              confirmed_entries: { type: 'number' },
              rules: { type: 'number' },
              decisions: { type: 'number' },
              reviewed_decisions: { type: 'number' },
              dismissed_decisions: { type: 'number' },
              links: { type: 'number' },
              confirmed_links: { type: 'number' },
            },
            required: [
              'entries',
              'confirmed_entries',
              'rules',
              'decisions',
              'reviewed_decisions',
              'dismissed_decisions',
              'links',
              'confirmed_links',
            ],
          },
          warnings: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                code: { type: 'string' },
                text: { type: 'string' },
                values: { type: 'object', additionalProperties: true },
              },
              required: ['code', 'text'],
            },
          },
        },
        required: ['project', 'dimensions', 'rows', 'totals', 'warnings'],
      },
      render: (_args, value) => {
        const row = value as {
          project: { name: string }
          dimensions: Array<{ label: string; covered: number; total: number; ratio: number }>
          totals: { entries: number; rules: number; reviewed_decisions: number }
          warnings: Array<{ text: string }>
        }
        const dimensions = row.dimensions
          .map(
            (dimension) =>
              `  ${dimension.label} ${dimension.covered}/${dimension.total} (${Math.round(
                dimension.ratio * 100,
              )}%)`,
          )
          .join('\n')
        const warnings = row.warnings.length
          ? `\nWarnings:\n- ${row.warnings.map((warning) => warning.text).join('\n- ')}`
          : ''
        return [
          {
            type: 'text',
            text:
              `${row.project.name} — 知识覆盖率\n${dimensions}\n` +
              `  入口 ${row.totals.entries}，规则 ${row.totals.rules}，` +
              `已评审决策 ${row.totals.reviewed_decisions}` +
              warnings,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const map = await context.service.coverage(root, {
        limit: num(input.limit) ?? 200,
        includeBlank: input.include_blank !== false,
      })

      return {
        project: {
          id: map.project.id,
          name: map.project.name,
          root_path: map.project.rootPath,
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
          links: {
            total: row.links.total,
            confirmed: row.links.confirmed,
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
          links: map.totals.links,
          confirmed_links: map.totals.confirmedLinks,
        },
        warnings: [
          ...(guessed
            ? [
                {
                  code: 'repository-guessed',
                  text: `the repository was guessed: ${root}`,
                  values: { root },
                },
              ]
            : []),
          ...map.warnings.map((warning) => ({
            code: warning.code,
            text: warning.text,
            ...(warning.values === undefined ? {} : { values: warning.values }),
          })),
        ],
      }
    },
    presentCall: () => ({
      card: 'generic',
      title: 'Read knowledge coverage',
      kind: 'other',
      rawInput: '',
    }),
  }

  const graph: ToolDefinition = {
    name: 'business_graph',
    description:
      'Return the business graph of a project as nodes and edges: ' +
      'capabilities, entries, rules, the code decisions that carry them and ' +
      'the symbols in between. Use it to see the shape of a product before ' +
      'diving into one entry.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        limit: {
          type: 'number',
          description: 'How many entries to include (default 200).',
        },
        include_chain: {
          type: 'boolean',
          description: 'Include the call chain of every entry (default false).',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          stats: {
            type: 'object',
            additionalProperties: false,
            properties: {
              nodes: { type: 'number' },
              edges: { type: 'number' },
              confirmed: { type: 'number' },
              candidate: { type: 'number' },
              capabilities: { type: 'number' },
            },
            required: ['nodes', 'edges', 'confirmed', 'candidate', 'capabilities'],
          },
          nodes: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                kind: { type: 'string' },
                label: { type: 'string' },
                file: { type: 'string' },
                line: { type: 'number' },
                status: { type: 'string' },
                detail: { type: 'string' },
                attrs: {
                  type: 'object',
                  description:
                    'Extra facts about the node: the evidence behind a rule, ' +
                    'the relation it takes part in, how many routes share a file.',
                  additionalProperties: true,
                },
              },
              required: ['id', 'kind', 'label'],
            },
          },
          edges: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                from: { type: 'string' },
                to: { type: 'string' },
                kind: { type: 'string' },
              },
              required: ['id', 'from', 'to', 'kind'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
          core_version: {
            type: 'string',
            description: 'The version of the business-graph core that drew this.',
          },
        },
        required: ['project', 'stats', 'nodes', 'edges', 'warnings', 'core_version'],
      },
      render: (_args, value) => {
        const row = value as {
          project: { name: string; root_path: string }
          stats: { nodes: number; edges: number; confirmed: number; capabilities: number }
          warnings: string[]
          core_version: string
        }
        const warnings = row.warnings.length ? `\nWarnings:\n- ${row.warnings.join('\n- ')}` : ''
        return [
          {
            type: 'text',
            text:
              `${row.project.name} — ${row.stats.nodes} node(s), ${row.stats.edges} edge(s), ` +
              `${row.stats.confirmed} confirmed, ${row.stats.capabilities} capability/ies ` +
              `(core ${row.core_version})\n` +
              row.project.root_path +
              warnings,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const result = buildGraph(context.store, {
        projectRoot: root,
        limit: num(input.limit) ?? 200,
        includeChain: bool(input.include_chain),
      })
      return {
        project: {
          id: result.graph.project.id,
          name: result.graph.project.name,
          root_path: result.graph.project.rootPath,
        },
        stats: result.graph.stats,
        nodes: result.graph.nodes.map((node) => ({
          id: node.id,
          kind: node.kind,
          label: node.label,
          ...(node.file === undefined ? {} : { file: node.file }),
          ...(node.line === undefined ? {} : { line: node.line }),
          ...(node.status === undefined ? {} : { status: node.status }),
          ...(node.detail === undefined ? {} : { detail: node.detail }),
          ...(node.attrs === undefined
            ? {}
            : {
                attrs: Object.fromEntries(
                  Object.entries(node.attrs).map(([key, value]) => [key, String(value)]),
                ),
              }),
        })),
        edges: result.graph.edges.map((edge) => ({
          id: edge.id,
          from: edge.from,
          to: edge.to,
          kind: edge.kind,
        })),
        warnings: [...(guessed ? [`the repository was guessed: ${root}`] : []), ...result.warnings],
        // Which engine drew this picture: the plugin embeds the core, and a
        // bug report that does not name it cannot be reproduced.
        core_version: CORE_VERSION,
      }
    },
    presentCall: () => ({
      card: 'generic',
      title: 'Read business graph',
      kind: 'other',
      rawInput: '',
    }),
  }

  const analyzeProject: ToolDefinition = {
    name: 'business_analyze_project',
    description:
      'Read every entry of a project into the graph in one call: the call ' +
      'chain behind each entry and the places where it decides something. ' +
      'This is how a repository nobody knows yet gets into the graph — one ' +
      'call instead of one call per entry. A large project takes minutes. ' +
      'The rules are never touched: an analysis only says where to look.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository to read. Optional.',
        },
        method: {
          type: 'string',
          description: 'Only the entries with this HTTP method.',
        },
        contains: {
          type: 'string',
          description: 'Only the entries whose path holds this text.',
        },
        depth: {
          type: 'number',
          description: 'How deep the call chain of an entry is walked (default 3).',
        },
        max_candidates: {
          type: 'number',
          description: 'How many decision points one entry may record (default 60).',
        },
        limit: {
          type: 'number',
          description: 'How many entries at most.',
        },
        with_pages: {
          type: 'boolean',
          description:
            'Read the page routes of a front end as well. They have no HTTP ' +
            'method, so they stay out by default.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          analysed: { type: 'number' },
          failed: { type: 'number' },
          skipped: { type: 'number' },
          entries: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                method: { type: 'string' },
                path: { type: 'string' },
                steps: { type: 'number' },
                decisions: { type: 'number' },
              },
              required: ['method', 'path', 'steps', 'decisions'],
            },
          },
          failures: { type: 'array', items: { type: 'string' } },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['project', 'analysed', 'failed', 'skipped', 'entries', 'failures', 'warnings'],
      },
      render: (_args, value) => {
        const result = value as {
          project: { name: string }
          analysed: number
          failed: number
          skipped: number
          failures: string[]
        }
        return [
          {
            type: 'text',
            text:
              `${result.project.name} — 读了 ${result.analysed} 个入口` +
              (result.failed > 0 ? `，失败 ${result.failed} 个` : '') +
              (result.skipped > 0 ? `，跳过 ${result.skipped} 个页面路由` : '') +
              (result.failures.length ? `\n${result.failures.slice(0, 5).join('\n')}` : ''),
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const result = await context.service.analyzeAll(root, {
        method: trimmed(input.method),
        contains: trimmed(input.contains),
        depth: num(input.depth),
        maxCandidates: num(input.max_candidates),
        limit: num(input.limit),
        withPages: bool(input.with_pages),
      })
      return {
        project: {
          id: result.project.id,
          name: result.project.name,
          root_path: result.project.rootPath,
        },
        analysed: result.analysed,
        failed: result.failed,
        skipped: result.skipped,
        entries: result.entries.map((entry) => ({
          method: entry.method,
          path: entry.path,
          steps: entry.steps,
          decisions: entry.decisions,
        })),
        failures: result.failures,
        warnings: [
          ...(guessed ? [`the repository was guessed: ${root}`] : []),
          ...result.warnings,
        ],
      }
    },
    presentCall: () => ({
      card: 'generic',
      title: 'Read the whole project into the graph',
      kind: 'other',
      rawInput: '',
    }),
  }

  const chains: ToolDefinition = {
    name: 'business_chains',
    description:
      'Read the business chains of a project: the entries that belong to one ' +
      'product, in the order the seams give, and the entries that belong to ' +
      'no chain yet. A chain that was never written down is read from the ' +
      'entries and the rules every time, so it is never older than what it ' +
      'is made of; a chain somebody wrote down keeps the order that person ' +
      'gave it. Use it to see what the product does, step by ' +
      'step, rather than as a list of endpoints.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        product: {
          type: 'string',
          description: 'Only the chains of this product.',
        },
        depth: {
          type: 'number',
          description: 'How deep the call chain of a step is walked (default 3).',
        },
        live: {
          type: 'boolean',
          description:
            'Read the code again instead of using the chain that was recorded. ' +
            'Slower, but it sees the code as it is now.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          chains: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                title: { type: 'string' },
                summary: { type: 'string' },
                composed: { type: 'boolean' },
                steps: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      order: { type: 'number' },
                      method: { type: 'string' },
                      path: { type: 'string' },
                      title: { type: 'string' },
                      summary: { type: 'string' },
                      product: { type: 'string' },
                      status: { type: 'string' },
                      rules: { type: 'number' },
                      gaps: { type: 'number' },
                    },
                    required: ['order', 'method', 'path', 'title', 'rules', 'gaps'],
                  },
                },
                seams: { type: 'number' },
                links: { type: 'number' },
                files: { type: 'array', items: { type: 'string' } },
                gaps: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      kind: { type: 'string' },
                      message: { type: 'string' },
                      action: { type: 'string' },
                    },
                    required: ['kind', 'message', 'action'],
                  },
                },
              },
              required: ['id', 'name', 'title', 'summary', 'composed', 'steps', 'seams', 'links', 'files', 'gaps'],
            },
          },
          unchained: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                method: { type: 'string' },
                path: { type: 'string' },
                title: { type: 'string' },
                product: { type: 'string' },
              },
              required: ['method', 'path', 'title', 'product'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['project', 'chains', 'unchained', 'warnings'],
      },
      render: (_args, value) => {
        const result = value as {
          project: { name: string }
          chains: Array<{
            name: string
            steps: Array<{ order: number; method: string; path: string; rules: number }>
            gaps: Array<{ message: string }>
          }>
          unchained: Array<{ method: string; path: string }>
          warnings: string[]
        }
        const lines = result.chains.map((chain) => {
          const steps = chain.steps
            .map((step) => `      ${step.order}. ${step.method} ${step.path}`)
            .join('\n')
          const gaps = chain.gaps.length
            ? `\n    未知的部分:\n${chain.gaps.map((gap) => `      - ${gap.message}`).join('\n')}`
            : ''
          return `  ${chain.name}（${chain.steps.length} 步）\n${steps}${gaps}`
        })
        const loose = result.unchained.length
          ? `\n  不属于任何链的入口: ${result.unchained.length} 个\n${result.unchained
              .slice(0, 10)
              .map((entry) => `      ${entry.method} ${entry.path}`)
              .join('\n')}`
          : ''
        const warnings = result.warnings.length
          ? `\nWarnings:\n- ${result.warnings.join('\n- ')}`
          : ''
        return [
          {
            type: 'text',
            text: `${result.project.name} — ${result.chains.length} 条业务链\n${lines.join('\n')}${loose}${warnings}`,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const result = await context.service.chains(root, {
        depth: num(input.depth),
        live: bool(input.live),
      })
      const wanted = trimmed(input.product)
      const chains = wanted
        ? result.chains.filter((chain) => chain.name.includes(wanted))
        : result.chains
      return {
        project: {
          id: result.project.id,
          name: result.project.name,
          root_path: result.project.rootPath,
        },
        chains: chains.map((chain) => ({
          id: chain.id,
          name: chain.name,
          title: chain.title,
          summary: chain.summary,
          composed: chain.composed,
          steps: chain.steps.map((step) => ({
            order: step.order,
            method: step.method,
            path: step.path,
            title: step.title,
            summary: step.summary,
            product: step.product,
            status: step.status,
            rules: step.rules.length,
            gaps: step.gaps.length,
          })),
          seams: chain.seams.length,
          links: chain.links.length,
          files: chain.files,
          gaps: chain.gaps.map((gap) => ({
            kind: gap.kind,
            message: gap.message,
            action: gap.action,
          })),
        })),
        unchained: result.unchained.map((entry) => ({
          method: entry.method,
          path: entry.path,
          title: entry.title,
          product: entry.product,
        })),
        warnings: [
          ...(guessed ? [`the repository was guessed: ${root}`] : []),
          ...result.warnings,
        ],
      }
    },
    presentCall: () => ({
      card: 'generic',
      title: 'Read the business chains',
      kind: 'other',
      rawInput: '',
    }),
  }

  const chain: ToolDefinition = {
    name: 'business_chain',
    description:
      'Read one business chain in full: its steps in order, what joins them, ' +
      'the code behind every step, the rules that were written down and the ' +
      'parts nobody knows yet. This is the picture of one piece of the ' +
      'product — use it when a requirement talks about that piece.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        name: {
          type: 'string',
          description: 'The name of the chain, as `business_chains` reported it.',
        },
        depth: {
          type: 'number',
          description: 'How deep the call chain of a step is walked (default 3).',
        },
        live: {
          type: 'boolean',
          description: 'Read the code again instead of using the chain that was recorded.',
        },
      },
      required: ['name'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          chain: {
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              title: { type: 'string' },
              summary: { type: 'string' },
              composed: { type: 'boolean' },
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    order: { type: 'number' },
                    method: { type: 'string' },
                    path: { type: 'string' },
                    title: { type: 'string' },
                    summary: { type: 'string' },
                    product: { type: 'string' },
                    status: { type: 'string' },
                    lane: { type: 'string' },
                    lane_source: { type: 'string' },
                    branches: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                          id: { type: 'string' },
                          file: { type: 'string' },
                          line: { type: 'number' },
                          kind: { type: 'string' },
                          text: { type: 'string' },
                          condition: { type: 'string' },
                        },
                        required: ['id', 'file', 'line', 'kind'],
                      },
                    },
                    seam_in: {
                      oneOf: [
                        {
                          type: 'object',
                          additionalProperties: false,
                          properties: {
                            kind: { type: 'string' },
                            detail: { type: 'string' },
                            status: { type: 'string' },
                            via: { type: 'string' },
                            channel: { type: 'string' },
                            retry: { type: 'string' },
                            source_name: { type: 'string' },
                            site_file: { type: 'string' },
                            site_line: { type: 'number' },
                          },
                          required: ['kind', 'detail', 'status'],
                        },
                        { type: 'null' },
                      ],
                    },
                    chain: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                          symbol: { type: 'string' },
                          file: { type: 'string' },
                          line: { type: 'number' },
                          role: { type: 'string' },
                        },
                        required: ['symbol', 'file', 'line', 'role'],
                      },
                    },
                    rules: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                          id: { type: 'string' },
                          title: { type: 'string' },
                          statement: { type: 'string' },
                          kind: { type: 'string' },
                          evidence: {
                            type: 'array',
                            items: {
                              type: 'object',
                              additionalProperties: false,
                              properties: {
                                file: { type: 'string' },
                                line: { type: 'number' },
                                quote: { type: 'string' },
                              },
                              required: ['file', 'line'],
                            },
                          },
                        },
                        required: ['id', 'title', 'statement', 'kind', 'evidence'],
                      },
                    },
                    gaps: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                          kind: { type: 'string' },
                          message: { type: 'string' },
                          action: { type: 'string' },
                        },
                        required: ['kind', 'message', 'action'],
                      },
                    },
                  },
                  required: ['order', 'method', 'path', 'title', 'chain', 'rules', 'gaps'],
                },
              },
              links: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    chain: { type: 'string' },
                    direction: { type: 'string' },
                    detail: { type: 'string' },
                    status: { type: 'string' },
                    entry_method: { type: 'string' },
                    entry_path: { type: 'string' },
                    other_method: { type: 'string' },
                    other_path: { type: 'string' },
                  },
                  required: ['chain', 'direction', 'detail', 'status'],
                },
              },
              gaps: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    kind: { type: 'string' },
                    message: { type: 'string' },
                    action: { type: 'string' },
                  },
                  required: ['kind', 'message', 'action'],
                },
              },
              files: { type: 'array', items: { type: 'string' } },
            },
                required: ['id', 'name', 'title', 'summary', 'composed', 'steps', 'links', 'gaps', 'files'],
              },
              { type: 'null' },
            ],
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['project', 'chain', 'warnings'],
      },
      render: (_args, value) => {
        const result = value as {
          project: { name: string }
          chain: {
            name: string
            summary: string
            steps: Array<{
              order: number
              method: string
              path: string
              rules: unknown[]
              chain: unknown[]
              lane?: string
              branches?: unknown[]
              seam_in: {
                detail: string
                kind?: string
                channel?: string
                retry?: string
                via?: string
              } | null
              gaps: Array<{ message: string }>
            }>
            gaps: Array<{ message: string }>
          } | null
          warnings: string[]
        }
        if (!result.chain) {
          return [{ type: 'text', text: 'no chain with that name' }]
        }
        const steps = result.chain.steps
          .map(
            (step) =>
              `  ${step.order}. ${step.method} ${step.path}${step.lane ? ` [${step.lane}]` : ''} — ${step.rules.length} 条规则, ` +
              `${step.chain.length} 个代码点${step.branches && step.branches.length ? `, ${step.branches.length} 处分叉` : ''}` +
              `${step.seam_in ? `\n     ${step.seam_in.kind === 'link' ? '写下的关系' : '接缝'}: ${step.seam_in.detail}` : ''}` +
              `${step.seam_in && step.seam_in.channel ? `\n     怎么过去的: ${step.seam_in.channel}` : ''}` +
              `${step.seam_in && step.seam_in.retry ? `\n     不回来看怎么办: ${step.seam_in.retry}` : ''}` +
              `${step.gaps.length ? `\n     未知: ${step.gaps.map((gap) => gap.message).join('; ')}` : ''}`,
          )
          .join('\n')
        const gaps = result.chain.gaps.length
          ? `\n  整条链还差:\n${result.chain.gaps.map((gap) => `    - ${gap.message}`).join('\n')}`
          : ''
        return [
          {
            type: 'text',
            text: `${result.project.name} — ${result.chain.name}\n${result.chain.summary}\n${steps}${gaps}`,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const name = str(input.name).trim()
      const result = await context.service.chain(root, name, {
        depth: num(input.depth),
        live: bool(input.live),
      })
      return {
        project: {
          id: result.project.id,
          name: result.project.name,
          root_path: result.project.rootPath,
        },
        chain: result.chain
          ? {
              id: result.chain.id,
              name: result.chain.name,
              title: result.chain.title,
              summary: result.chain.summary,
              composed: result.chain.composed,
              steps: result.chain.steps.map((step) => ({
                order: step.order,
                method: step.method,
                path: step.path,
                title: step.title,
                summary: step.summary,
                product: step.product,
                status: step.status,
                lane: step.lane ?? '',
                lane_source: step.laneSource ?? 'module',
                branches: (step.branches ?? []).map((branch) => ({
                  id: branch.id,
                  file: branch.file,
                  line: branch.line,
                  kind: branch.kind,
                  text: branch.text,
                  condition: branch.condition,
                })),
                seam_in: (() => {
                  // What a person wrote down comes first: it says why one step
                  // hands its result to the next. The seam of the code is what
                  // is left when nobody wrote anything down.
                  const seam = step.linkIn ?? step.seamIn
                  if (!seam) return null
                  return {
                    kind: seam.kind,
                    detail: seam.detail,
                    status: seam.status,
                    ...(seam.via === undefined ? {} : { via: seam.via }),
                    ...(seam.channel === undefined ? {} : { channel: seam.channel }),
                    ...(seam.retry === undefined ? {} : { retry: seam.retry }),
                    ...(seam.site === undefined
                      ? {}
                      : { site_file: seam.site.file, site_line: seam.site.line }),
                  }
                })(),
                chain: step.chain.map((node) => ({
                  symbol: node.symbol,
                  file: node.file,
                  line: node.line,
                  role: node.role,
                })),
                rules: step.rules.map((rule) => ({
                  id: rule.id,
                  title: rule.title,
                  statement: rule.statement,
                  kind: rule.kind,
                  evidence: rule.evidence.map((evidence) => ({
                    file: evidence.file,
                    line: evidence.line,
                    ...(evidence.quote === undefined ? {} : { quote: evidence.quote }),
                  })),
                })),
                gaps: step.gaps.map((gap) => ({
                  kind: gap.kind,
                  message: gap.message,
                  action: gap.action,
                })),
              })),
              links: result.chain.links.map((link) => ({
                chain: link.chain,
                direction: link.direction,
                detail: link.detail,
                status: link.status,
                entry_method: link.entry.method,
                entry_path: link.entry.path,
                other_method: link.other.method,
                other_path: link.other.path,
              })),
              gaps: result.chain.gaps.map((gap) => ({
                kind: gap.kind,
                message: gap.message,
                action: gap.action,
              })),
              files: result.chain.files,
            }
          : null,
        warnings: [
          ...(guessed ? [`the repository was guessed: ${root}`] : []),
          ...result.warnings,
        ],
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Read one business chain',
      kind: 'other',
      rawInput: str((args as { name?: string })?.name),
    }),
  }

  const chainWrite: ToolDefinition = {
    name: 'business_chain_write',
    description:
      'Write a chain down, so that its order is a decision instead of a guess. ' +
      'A chain is a name and an order of doors; a chain that was never written ' +
      'down has an order worked out from the code. Use "create" to start a ' +
      'chain (the doors it already has are kept), "add" to put a door into ' +
      'it, "move" to change where a door sits, "remove" to take a door out, ' +
      '"set" to name the chain or say what it is about, and "delete" to drop ' +
      'the chain — the doors themselves stay. Read a chain with ' +
      '`business_chain` first, and use `business_chains` to see which chains ' +
      'exist.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        action: {
          type: 'string',
          enum: ['create', 'add', 'remove', 'move', 'set', 'delete'],
          description: 'What to do to the chain.',
        },
        name: {
          type: 'string',
          description: 'The name of the chain.',
        },
        method: {
          type: 'string',
          description: 'The door to work on: its method, e.g. GET.',
        },
        path: {
          type: 'string',
          description: 'The door to work on: its path, e.g. /api/orders.',
        },
        at: {
          type: 'number',
          description: 'Where to put the door when adding it (1 is first).',
        },
        to: {
          type: 'number',
          description: 'Where to move the door (1 is first).',
        },
        title: {
          type: 'string',
          description: 'A short name for the chain.',
        },
        summary: {
          type: 'string',
          description: 'What the chain is about, in one or two sentences.',
        },
      },
      required: ['action', 'name'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          action: { type: 'string' },
          chain: {
            type: 'object',
            additionalProperties: false,
            properties: {
              name: { type: 'string' },
              title: { type: 'string' },
              summary: { type: 'string' },
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    order: { type: 'number' },
                    method: { type: 'string' },
                    path: { type: 'string' },
                    title: { type: 'string' },
                  },
                  required: ['order', 'method', 'path'],
                },
              },
              unplaced: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    method: { type: 'string' },
                    path: { type: 'string' },
                    title: { type: 'string' },
                  },
                  required: ['method', 'path'],
                },
              },
            },
            required: ['name', 'steps'],
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['project', 'action', 'chain', 'warnings'],
      },
      render: (_args, value) => {
        const result = value as {
          action: string
          chain: {
            name: string
            title?: string
            steps: Array<{ order: number; method: string; path: string }>
            unplaced?: Array<{ method: string; path: string }>
          }
        }
        const steps = result.chain.steps
          .map((step) => `  ${step.order}. ${step.method} ${step.path}`)
          .join('\n')
        const unplaced = result.chain.unplaced?.length
          ? `\n  还没编排进去的门：${result.chain.unplaced.map((entry) => `${entry.method} ${entry.path}`).join(', ')}`
          : ''
        return [
          {
            type: 'text',
            text: `${result.action}: ${result.chain.name}${result.chain.title ? `  ${result.chain.title}` : ''}\n${steps}${unplaced}`,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const action = str(input.action).trim().toLowerCase()
      const name = str(input.name).trim()
      if (!name) throw new Error('name is required')
      const method = str(input.method).trim().toUpperCase()
      const path = str(input.path).trim()
      let result
      switch (action) {
        case 'create':
          result = await context.service.chainCreate(root, {
            name,
            title: trimmed(input.title),
            summary: trimmed(input.summary),
          })
          break
        case 'add':
          result = await context.service.chainAdd(root, { name, method, path, at: num(input.at) })
          break
        case 'remove':
          result = await context.service.chainRemove(root, { name, method, path })
          break
        case 'move': {
          const to = num(input.to)
          if (to === undefined) throw new Error('to is required when moving a door')
          result = await context.service.chainMove(root, { name, method, path, to })
          break
        }
        case 'set':
          result = await context.service.chainSet(root, {
            name,
            title: trimmed(input.title),
            summary: trimmed(input.summary),
          })
          break
        case 'delete':
          result = await context.service.chainDelete(root, name)
          break
        default:
          throw new Error('action must be create, add, remove, move, set or delete')
      }
      return {
        project: {
          id: result.project.id,
          name: result.project.name,
          root_path: result.project.rootPath,
        },
        action,
        chain: {
          name: result.name,
          ...(result.title === undefined ? {} : { title: result.title }),
          ...(result.summary === undefined ? {} : { summary: result.summary }),
          steps: result.steps.map((step) => ({
            order: step.order,
            method: step.method,
            path: step.path,
            ...(step.title === undefined ? {} : { title: step.title }),
          })),
          unplaced: result.unplaced.map((entry) => ({
            method: entry.method,
            path: entry.path,
            ...(entry.title === undefined ? {} : { title: entry.title }),
          })),
        },
        warnings: guessed ? [`the repository was guessed: ${root}`] : [],
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Write a business chain down',
      kind: 'other',
      rawInput: str((args as { action?: string })?.action),
    }),
  }

  const seams: ToolDefinition = {
    name: 'business_seams',
    description:
      'Find the pairs of entries that look like one thing but are not joined ' +
      'yet: two entries that reach each other in code, two that share a ' +
      'file, two steps of one chain with nothing between them, and two steps ' +
      'of a chain whose order was written down but whose handover was not. ' +
      'The tool does not judge — it points at the places where the business ' +
      'was cut in two, and every candidate carries the request that would ' +
      'answer it in `proposal`. What the agent does with a candidate: read ' +
      'the code of both entries — the chain of each is in ' +
      '`business_chain` — and decide whether they are one thing. When they ' +
      'are, answer it: call `business_propose_link` with the `proposal` of ' +
      'the candidate, one sentence of reason, the `via` (the table, the file ' +
      'or the topic the two stand on) when it is known, and the `evidence` ' +
      '(`file:line`) where the handover happens. A reason that is only said ' +
      'in the answer is lost: it belongs in the graph, where a person can ' +
      'approve it.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        product: {
          type: 'string',
          description: 'Only the candidates inside this product.',
        },
        limit: {
          type: 'number',
          description: 'How many candidates to return (default 40).',
        },
        live: {
          type: 'boolean',
          description: 'Read the code again instead of using the chain that was recorded.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          candidates: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                kind: { type: 'string' },
                reason: { type: 'string' },
                action: { type: 'string' },
                status: { type: 'string' },
                from_method: { type: 'string' },
                from_path: { type: 'string' },
                from_product: { type: 'string' },
                to_method: { type: 'string' },
                to_path: { type: 'string' },
                to_product: { type: 'string' },
                source_name: { type: 'string' },
                site_file: { type: 'string' },
                site_line: { type: 'number' },
                proposal: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    from: { type: 'string' },
                    to: { type: 'string' },
                    from_entry: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        method: { type: 'string' },
                        path: { type: 'string' },
                      },
                      required: ['method', 'path'],
                    },
                    to_entry: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        method: { type: 'string' },
                        path: { type: 'string' },
                      },
                      required: ['method', 'path'],
                    },
                  },
                  required: ['from', 'to', 'from_entry', 'to_entry'],
                },
              },
              required: ['id', 'kind', 'reason', 'action', 'status', 'from_method', 'from_path', 'to_method', 'to_path'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['project', 'candidates', 'warnings'],
      },
      render: (_args, value) => {
        const result = value as {
          project: { name: string }
          candidates: Array<{
            kind: string
            reason: string
            action: string
            from_method: string
            from_path: string
            to_method: string
            to_path: string
          }>
          warnings: string[]
        }
        const lines = result.candidates
          .map(
            (candidate) =>
              `  [${candidate.kind}] ${candidate.from_method} ${candidate.from_path} ↔ ` +
              `${candidate.to_method} ${candidate.to_path}\n    ${candidate.reason}\n    → ${candidate.action}`,
          )
          .join('\n')
        return [
          {
            type: 'text',
            text: `${result.project.name} — ${result.candidates.length} 处可能的断点\n${lines}`,
          },
        ]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const result = await context.service.seams(root, {
        depth: num(input.depth),
        live: bool(input.live),
      })
      const wanted = trimmed(input.product)
      const limit = num(input.limit) ?? 40
      const candidates = result.candidates
        .filter(
          (candidate) =>
            !wanted ||
            candidate.from.product.includes(wanted) ||
            candidate.to.product.includes(wanted),
        )
        .slice(0, Math.max(1, limit))
      return {
        project: {
          id: result.project.id,
          name: result.project.name,
          root_path: result.project.rootPath,
        },
        candidates: candidates.map((candidate) => ({
          id: candidate.id,
          kind: candidate.kind,
          reason: candidate.reason,
          action: candidate.action,
          status: candidate.status,
          from_method: candidate.from.method,
          from_path: candidate.from.path,
          from_product: candidate.from.product,
          to_method: candidate.to.method,
          to_path: candidate.to.path,
          to_product: candidate.to.product,
          ...(candidate.site === undefined
            ? {}
            : { site_file: candidate.site.file, site_line: candidate.site.line }),
          ...(candidate.proposal === undefined
            ? {}
            : {
                proposal: {
                  from: candidate.proposal.from,
                  to: candidate.proposal.to,
                  from_entry: candidate.proposal.from_entry,
                  to_entry: candidate.proposal.to_entry,
                },
              }),
        })),
        warnings: [
          ...(guessed ? [`the repository was guessed: ${root}`] : []),
          ...result.warnings,
        ],
      }
    },
    presentCall: () => ({
      card: 'generic',
      title: 'Find the broken parts of the business',
      kind: 'other',
      rawInput: '',
    }),
  }

  const proposeLink: ToolDefinition = {
    name: 'business_propose_link',
    description:
      'Ask for two chains to be joined: one hands its result over to the ' +
      'other. The request waits for a person to approve it — the tool does ' +
      'not join two chains on its own, because a wrong join is worse than a ' +
      'missing one. Give the reason and, when it is known, the file and line ' +
      'where the handover happens. Two steps of the *same* chain can be ' +
      'joined as well, when both of them are named: that is how one says ' +
      'what the first step hands to the second. The `proposal` of a ' +
      'candidate of `business_seams` is exactly this request, ready to be ' +
      'sent.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        from: {
          type: 'string',
          description:
            'The chain that comes first, by name. The same chain as `to` ' +
            'works too, when both steps are named.',
        },
        to: {
          type: 'string',
          description:
            'The chain that comes after, by name. The same chain as `from` ' +
            'works too, when both steps are named.',
        },
        from_entry: {
          type: 'object',
          additionalProperties: false,
          properties: {
            method: { type: 'string' },
            path: { type: 'string' },
          },
          required: ['method', 'path'],
          description: 'The entry of the first chain that hands the result over.',
        },
        to_entry: {
          type: 'object',
          additionalProperties: false,
          properties: {
            method: { type: 'string' },
            path: { type: 'string' },
          },
          required: ['method', 'path'],
          description: 'The entry of the second chain that picks the result up.',
        },
        reason: {
          type: 'string',
          description: 'One sentence: why the two chains should be joined.',
        },
        via: {
          type: 'string',
          description:
            'What the two stand on the way to each other: a table, a file, a ' +
            'queue topic. The tool never works it out — only somebody who ' +
            'read the code knows it, so write it down here.',
        },
        channel: {
          type: 'string',
          description:
            'How the two talk to each other: rpc, mq, http. The code says ' +
            'which function calls which; it never says the call goes over the ' +
            'wire. Write it down here and the sequence diagram shows it.',
        },
        retry: {
          type: 'string',
          description:
            'What happens when the call does not come back: the number of ' +
            'tries, the back-off, the queue that swallows it. Write it down ' +
            'here and the sequence diagram shows it.',
        },
        evidence: {
          type: 'array',
          items: { type: 'string' },
          description: 'Where the relation was seen, as `file:line`.',
        },
      },
      required: ['from', 'to'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          proposal: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              kind: { type: 'string' },
              from_method: { type: 'string' },
              from_path: { type: 'string' },
              to_method: { type: 'string' },
              to_path: { type: 'string' },
              reason: { type: 'string' },
              via: { type: 'string' },
              channel: { type: 'string' },
              retry: { type: 'string' },
              evidence: { type: 'array', items: { type: 'string' } },
              status: { type: 'string' },
              actor: { type: 'string' },
              created_at: { type: 'string' },
            },
            required: ['id', 'kind', 'from_method', 'from_path', 'to_method', 'to_path', 'reason', 'status'],
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['project', 'proposal', 'warnings'],
      },
      render: (_args, value) => {
        const result = value as {
          proposal: {
            id: string
            from_method: string
            from_path: string
            to_method: string
            to_path: string
            reason: string
            status: string
            via?: string
            channel?: string
            retry?: string
          }
        }
        return [
          {
            type: 'text',
            text:
              `已提出连接申请 ${result.proposal.id}（${result.proposal.status}）\n` +
              `  ${result.proposal.from_method} ${result.proposal.from_path} → ` +
              `${result.proposal.to_method} ${result.proposal.to_path}\n` +
              `  ${result.proposal.reason}\n` +
              (result.proposal.via ? `  via ${result.proposal.via}\n` : '') +
              (result.proposal.channel ? `  怎么过去的: ${result.proposal.channel}\n` : '') +
              (result.proposal.retry ? `  不回来看怎么办: ${result.proposal.retry}\n` : '') +
              `  等一个人来批准。`,
          },
        ]
      },
    },
    async execute(args, exec) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root } = resolveRoot(context, str(input.project_root))
      const fromEntry = input.from_entry as { method?: string; path?: string } | undefined
      const toEntry = input.to_entry as { method?: string; path?: string } | undefined
      const result = await context.service.proposeLink(root, {
        from: str(input.from).trim(),
        to: str(input.to).trim(),
        ...(fromEntry?.method && fromEntry?.path
          ? { fromEntry: { method: fromEntry.method, path: fromEntry.path } }
          : {}),
        ...(toEntry?.method && toEntry?.path
          ? { toEntry: { method: toEntry.method, path: toEntry.path } }
          : {}),
        reason: trimmed(input.reason),
        via: trimmed(input.via),
        channel: trimmed(input.channel),
        retry: trimmed(input.retry),
        evidence: Array.isArray(input.evidence)
          ? input.evidence.map((item) => String(item))
          : undefined,
        actor: callerAgent(exec),
      })
      const proposal = result.proposal
      return {
        project: {
          id: result.project.id,
          name: result.project.name,
          root_path: result.project.rootPath,
        },
        proposal: {
          id: proposal.id,
          kind: proposal.kind,
          from_method: proposal.from.method,
          from_path: proposal.from.path,
          to_method: proposal.to.method,
          to_path: proposal.to.path,
          reason: proposal.reason,
          via: proposal.via,
          channel: proposal.channel,
          retry: proposal.retry,
          evidence: proposal.evidence,
          status: proposal.status,
          actor: proposal.actor,
          created_at: proposal.createdAt,
        },
        warnings: result.warnings,
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Ask for two chains to be joined',
      kind: 'other',
      rawInput: `${str((args as { from?: string })?.from)} → ${str((args as { to?: string })?.to)}`,
    }),
  }

  const proposals: ToolDefinition = {
    name: 'business_proposals',
    description:
      'Read the requests to join two chains that are waiting for a decision, ' +
      'and the ones that were already decided. A request is written by a ' +
      'person or by an agent that saw the two halves of one thing; it becomes ' +
      'a link when somebody approves it.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        status: {
          type: 'string',
          description: 'Only the requests in this state: pending, approved or rejected.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          proposals: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                kind: { type: 'string' },
                from_method: { type: 'string' },
                from_path: { type: 'string' },
                to_method: { type: 'string' },
                to_path: { type: 'string' },
                reason: { type: 'string' },
                via: { type: 'string' },
                evidence: { type: 'array', items: { type: 'string' } },
                status: { type: 'string' },
                actor: { type: 'string' },
                created_at: { type: 'string' },
                decided_at: { oneOf: [{ type: 'string' }, { type: 'null' }] },
              },
              required: ['id', 'kind', 'from_method', 'from_path', 'to_method', 'to_path', 'reason', 'status'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['project', 'proposals', 'warnings'],
      },
      render: (_args, value) => {
        const result = value as {
          proposals: Array<{
            id: string
            status: string
            from_method: string
            from_path: string
            to_method: string
            to_path: string
            reason: string
            via?: string
          }>
        }
        const lines = result.proposals
          .map(
            (proposal) =>
              `  ${proposal.id} [${proposal.status}] ${proposal.from_method} ${proposal.from_path} → ` +
              `${proposal.to_method} ${proposal.to_path}\n    ${proposal.reason}` +
              (proposal.via ? `\n    via ${proposal.via}` : ''),
          )
          .join('\n')
        return [{ type: 'text', text: `${result.proposals.length} 个连接申请\n${lines}` }]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const status = trimmed(input.status)
      const result = await context.service.proposals(root, {
        status: status === 'pending' || status === 'approved' || status === 'rejected' ? status : 'all',
      })
      return {
        project: {
          id: result.project.id,
          name: result.project.name,
          root_path: result.project.rootPath,
        },
        proposals: result.proposals.map((proposal) => ({
          id: proposal.id,
          kind: proposal.kind,
          from_method: proposal.from.method,
          from_path: proposal.from.path,
          to_method: proposal.to.method,
          to_path: proposal.to.path,
          reason: proposal.reason,
          via: proposal.via,
          evidence: proposal.evidence,
          status: proposal.status,
          actor: proposal.actor,
          created_at: proposal.createdAt,
          decided_at: proposal.decidedAt,
        })),
        warnings: [
          ...(guessed ? [`the repository was guessed: ${root}`] : []),
          ...result.warnings,
        ],
      }
    },
    presentCall: () => ({
      card: 'generic',
      title: 'Read the chain link requests',
      kind: 'other',
      rawInput: '',
    }),
  }

  const decideProposals: ToolDefinition = {
    name: 'business_decide_proposals',
    description:
      'Decide the requests to join two chains: approve them, so the chains ' +
      'become one flow, or reject them, so they stay apart. A rejected pair ' +
      'is not asked about again — the answer is remembered.',
    parameters: {
      type: 'object',
      properties: {
        project_root: {
          type: 'string',
          description: 'Absolute path of the repository. Optional.',
        },
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'The requests to decide.',
        },
        decision: {
          type: 'string',
          description: 'approved or rejected.',
        },
        all: {
          type: 'boolean',
          description: 'Decide every request that is still waiting.',
        },
        product: {
          type: 'string',
          description: 'Only the requests inside this product.',
        },
      },
      required: ['decision'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              root_path: { type: 'string' },
            },
            required: ['id', 'name', 'root_path'],
          },
          decided: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                status: { type: 'string' },
                from_method: { type: 'string' },
                from_path: { type: 'string' },
                to_method: { type: 'string' },
                to_path: { type: 'string' },
              },
              required: ['id', 'status'],
            },
          },
          skipped: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['id', 'reason'],
            },
          },
          warnings: { type: 'array', items: { type: 'string' } },
        },
        required: ['project', 'decided', 'skipped', 'warnings'],
      },
      render: (_args, value) => {
        const result = value as {
          decided: Array<{ id: string; status: string }>
          skipped: Array<{ id: string; reason: string }>
        }
        const decided = result.decided
          .map((proposal) => `  ${proposal.id} → ${proposal.status}`)
          .join('\n')
        const skipped = result.skipped.length
          ? `\n  跳过:\n${result.skipped.map((proposal) => `  ${proposal.id}: ${proposal.reason}`).join('\n')}`
          : ''
        return [{ type: 'text', text: `决定了 ${result.decided.length} 个连接申请\n${decided}${skipped}` }]
      },
    },
    async execute(args) {
      const input = (args ?? {}) as Record<string, unknown>
      const { root, guessed } = resolveRoot(context, str(input.project_root))
      const decision = str(input.decision).trim().toLowerCase()
      if (decision !== 'approved' && decision !== 'rejected') {
        throw new Error('decision must be approved or rejected')
      }
      const ids = Array.isArray(input.ids) ? input.ids.map((id) => String(id)) : []
      const result = await context.service.decideProposals(root, ids, decision, {
        all: bool(input.all),
        product: trimmed(input.product),
      })
      return {
        project: {
          id: result.project.id,
          name: result.project.name,
          root_path: result.project.rootPath,
        },
        decided: result.decided.map((proposal) => ({
          id: proposal.id,
          status: proposal.status,
          from_method: proposal.from.method,
          from_path: proposal.from.path,
          to_method: proposal.to.method,
          to_path: proposal.to.path,
        })),
        skipped: result.skipped.map((proposal) => ({
          id: proposal.id,
          reason: proposal.reason,
        })),
        warnings: [
          ...(guessed ? [`the repository was guessed: ${root}`] : []),
          ...result.warnings,
        ],
      }
    },
    presentCall: (args) => ({
      card: 'generic',
      title: 'Decide the chain link requests',
      kind: 'other',
      rawInput: str((args as { decision?: string })?.decision),
    }),
  }

  const disposers: (() => void)[] = []
  try {
    disposers.push(ctx.tools.register(catalog))
    disposers.push(ctx.tools.register(analyze))
    disposers.push(ctx.tools.register(analyzeProject))
    disposers.push(ctx.tools.register(chains))
    disposers.push(ctx.tools.register(chain))
    disposers.push(ctx.tools.register(chainWrite))
    disposers.push(ctx.tools.register(seams))
    disposers.push(ctx.tools.register(proposeLink))
    disposers.push(ctx.tools.register(proposals))
    disposers.push(ctx.tools.register(decideProposals))
    disposers.push(ctx.tools.register(resolve))
    disposers.push(ctx.tools.register(paths))
    disposers.push(ctx.tools.register(confirm))
    disposers.push(ctx.tools.register(describe))
    disposers.push(ctx.tools.register(boundary))
    disposers.push(ctx.tools.register(review))
    disposers.push(ctx.tools.register(coverage))
    disposers.push(ctx.tools.register(graph))
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        // Nothing else can be done about a failing disposer.
      }
    }
    throw error
  }

  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        // A tool that cannot be unregistered must not stop the others.
      }
    }
    disposers.length = 0
  }
}

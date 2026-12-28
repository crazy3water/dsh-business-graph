/**
 * The wire contract between the host half and the browser half.
 *
 * The core package (`business-graph`) owns the real types; this module
 * mirrors them, types only, so the browser bundle never pulls in the core's
 * Node code. A change to the core's model breaks the build here instead of
 * breaking at runtime in a browser tab nobody is watching.
 */

/** Prefix of every IPC route the host owns. */
export const API_BASE = '/api/dsh-business-graph'

/** The envelope every route answers with. */
export interface WireEnvelope<T> {
  ok: boolean
  value?: T
  error?: { code?: string; message?: string }
}

/** The kinds of node the graph holds. */
export type NodeKind =
  | 'entry'
  | 'capability'
  | 'rule'
  | 'decision'
  | 'symbol'
  | 'resource'

/** How much is known about a node. */
export type NodeStatus = 'confirmed' | 'candidate' | 'draft'

/** One node of the business graph. */
export interface GraphNode {
  id: string
  kind: NodeKind
  label: string
  file?: string
  line?: number
  status?: NodeStatus
  detail?: string
  attrs?: Record<string, string | number | boolean>
}

/** One edge of the business graph. */
export interface GraphEdge {
  id: string
  from: string
  to: string
  kind: string
  label?: string
}

/** The project a graph document belongs to. */
export interface GraphProject {
  id: string
  name: string
  rootPath: string
}

/** A whole graph document. */
export interface GraphDocument {
  version: number
  generatedAt: string
  project: GraphProject
  nodes: GraphNode[]
  edges: GraphEdge[]
  stats: {
    nodes: number
    edges: number
    confirmed: number
    candidate: number
    capabilities: number
  }
}

/** The answer of the `graph` route. */
export interface GraphResult {
  graph: GraphDocument
  warnings: string[]
}

/** The answer of the `graph-html` route. */
export interface GraphHtmlResult {
  html: string
  warnings: string[]
  stats: GraphDocument['stats']
}

/** A repository the graph knows about. */
export interface ProjectInfo {
  id: string
  name: string
  rootPath: string
  framework: string
  routeCount: number
}

/** The host's state. */
export interface HostState {
  enabled: boolean
  projects: number
  profiles: number
  confirmed: number
  rules: number
  known_projects: ProjectInfo[]
  /** The version of the core this plugin embeds. */
  core_version: string
  /** The version of this plugin. */
  plugin_version: string
}

/** How a term was found. */
export type ResolveVia = 'id' | 'alias' | 'metadata' | 'route' | 'code' | 'text'

/** One thing the term could mean. */
export interface ResolveMatch {
  nodeId: string
  kind: NodeKind
  label: string
  via: ResolveVia
  matched: string
  score: number
  file?: string
  line?: number
  entry?: EntryRef
}

/** A product entry, called by its route. */
export interface EntryRef {
  method: string
  path: string
  title: string
  profileId: string
  projectId: string
}

/** The answer of the `resolve` route. */
export interface ResolveResult {
  term: string
  normalized: string
  matches: ResolveMatch[]
  entries: EntryRef[]
  warnings: string[]
}

/** A rule that lives in the code of a path. */
export interface AffectedRule {
  ruleId: string
  title: string
  statement: string
  kind: string
  evidence: Array<{ file: string; line: number }>
  inPath: boolean
  entry: { method: string; path: string }
}

/** A place where the code decides something. */
export interface DecisionPoint {
  id: string
  file: string
  line: number
  kind: string
  text: string
  condition: string
  importance: number
  coveredBy: { ruleId: string; title: string } | null
}

/** One step of the call chain. */
export interface ChainStep {
  symbol: string
  file: string
  line: number
  role: string
  language?: string
}

/** Something the graph does not know yet. */
export interface KnowledgeGap {
  kind:
    | 'no_entry'
    | 'no_chain'
    | 'no_index'
    | 'no_rule'
    | 'unconfirmed'
    | 'stale_index'
  message: string
  action: string
}

/** How much work a change looks like. */
export interface Effort {
  files: number
  symbols: number
  uncoveredDecisions: number
  knownRules: number
  level: 'low' | 'medium' | 'high'
}

/** What one entry means for a change. */
export interface EntryImpact {
  method: string
  path: string
  title: string
  profileId: string
  status: string
  affectedRules: AffectedRule[]
  decisionPoints: DecisionPoint[]
  chain: ChainStep[]
  gaps: KnowledgeGap[]
  effort: Effort
}

/** The answer of the `paths` route. */
export interface PathsResult {
  term: string
  matches: ResolveMatch[]
  entries: EntryImpact[]
  warnings: string[]
}

/** One file an export produced. */
export interface ExportFile {
  path: string
  kind: 'graph' | 'html' | 'markdown' | 'ndjson'
  bytes: number
}

/** The answer of the `export` route. */
export interface ExportResult {
  outDir: string
  files: ExportFile[]
  warnings: string[]
}

/* ------------------------------------------------------------------ */
/* reviewing a round of decision points                                */
/* ------------------------------------------------------------------ */

/** What the reviewer wants to do with one point. */
export interface ReviewItemWire {
  decision: string
  action: 'confirm' | 'dismiss'
  title?: string
  statement?: string
  kind?: string
  rule_id?: string
  reason?: string
}

/** What happened to one reviewed point. */
export interface ReviewItemResultWire {
  decision: string
  action: 'confirm' | 'dismiss'
  ok: boolean
  rule_id?: string
  rule_title?: string
  reason?: string
  error?: string
}

/** The answer of the `review` route. */
export interface ReviewResultWire {
  profile_id: string
  method: string
  path: string
  confirmed: number
  dismissed: number
  failed: number
  items: ReviewItemResultWire[]
  warnings: string[]
}

/* ------------------------------------------------------------------ */
/* the knowledge coverage map                                          */
/* ------------------------------------------------------------------ */

/** One of the five things the map measures. */
export interface CoverageDimensionWire {
  key: string
  label: string
  hint: string
  covered: number
  total: number
  ratio: number
}

/** How many of the places where the code decides have been judged. */
export interface CoverageDecisionsWire {
  total: number
  confirmed: number
  dismissed: number
  unreviewed: number
}

/** How many of the data-driven relations are confirmed facts. */
export interface CoverageSourcesWire {
  total: number
  confirmed: number
}

/** One route of the map. */
export interface CoverageRowWire {
  method: string
  path: string
  title: string
  state: 'confirmed' | 'draft' | 'blank'
  rules: number
  decisions: CoverageDecisionsWire
  sources: CoverageSourcesWire
  has_capability: boolean
  gaps: string[]
}

/** The totals of the map. */
export interface CoverageTotalsWire {
  entries: number
  confirmed_entries: number
  rules: number
  decisions: number
  reviewed_decisions: number
  dismissed_decisions: number
  bindings: number
  confirmed_bindings: number
}

/**
 * One warning of the map.
 *
 * The core writes the sentence in English; `code` and `values` let the panel
 * say the same thing in the reader's language.
 */
export interface CoverageWarningWire {
  code: string
  text: string
  values?: Record<string, string | number>
}

/** The answer of the `coverage` route. */
export interface CoverageResultWire {
  project: GraphProject
  dimensions: CoverageDimensionWire[]
  rows: CoverageRowWire[]
  totals: CoverageTotalsWire
  warnings: CoverageWarningWire[]
}

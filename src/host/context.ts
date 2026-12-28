/**
 * The shared context of the host half.
 *
 * The core package owns the store, the CodeGraph adapter and the query layer.
 * The host half keeps them in one object so that the tools and the IPC routes
 * always look at the same knowledge base.
 */
import { CodeGraph, GraphService, KnowledgeStore } from 'business-graph'

/** Everything the host half needs to answer a question. */
export interface GraphContext {
  /** The confirmed product knowledge. */
  store: KnowledgeStore
  /** The CodeGraph adapter that reads the repository index. */
  codeGraph: CodeGraph
  /** The service that wraps the two of them. */
  service: GraphService
}

/**
 * Which repository a call is about.
 *
 * The fallback chain is: the argument, the configured default, the project
 * that was used last, and finally the working directory of the host.
 *
 * @returns the path and whether it had to be guessed.
 */
export function resolveRoot(context: GraphContext, explicit?: string): {
  root: string
  guessed: boolean
} {
  return context.service.resolveProjectRoot(explicit)
}

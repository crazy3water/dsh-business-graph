/**
 * Host half of the business graph binding.
 *
 * The plugin itself is thin on purpose. Everything that knows about product
 * semantics lives in the `business-graph` core package — the graph model, the
 * knowledge store, the CodeGraph adapter and the query layer. This half only
 * does three things:
 *
 * 1. opens the core's database and wires the core's services;
 * 2. registers the agent-facing tools that let a model read a business path;
 * 3. registers the IPC routes the sidebar panel and the HTML exporter use.
 *
 * The host half imports nothing but Node builtins at runtime: a plugin that is
 * installed in a profile cannot resolve `@deepseek-ai/*` packages, so every
 * such import is a type-only import that the bundler erases.
 */
import type { Context } from '@deepseek-ai/cordis'

import {
  GraphService,
  CodeGraph,
  KnowledgeStore,
  openDatabase,
} from 'business-graph'
import { databasePath } from 'business-graph'

import { registerGraphRoutes } from './ipc'
import type { GraphContext } from './context'
import { registerBusinessSkill } from './skill'
import { registerGraphTools } from './tools'

/** Plugin identity inside the harness. */
export const name = 'dsh-business-graph'

/**
 * Host services this plugin needs.
 *
 * `connection` carries the Fetch routes the sidebar panel calls, `tools` is
 * the registry the agent-facing tools are registered with, `skills` is the
 * catalogue the agent's working method is published to.
 */
export const inject = ['connection', 'tools', 'skills']

/**
 * Configuration of the plugin.
 *
 * Every field is optional so the plugin works with an empty configuration.
 */
export interface Config {
  /**
   * Override for the tool's home directory.
   *
   * The database lives in the core's own storage directory, not in a harness
   * storage domain: the tool has to work without a harness at all.
   */
  home?: string
  /** Override for the SQLite file path. */
  databasePath?: string
  /**
   * Repository the tools use when the caller does not name one.
   *
   * The fallback chain is: the argument, this value, the project that was
   * used last, and finally the working directory of the host.
   */
  defaultProjectRoot?: string
  /**
   * Path of the CodeGraph CLI.
   *
   * On Windows the CLI is installed as `codegraph.cmd`, which Node cannot run
   * directly; the core resolves the JavaScript entry of the installed package
   * by itself. This option is the escape hatch for an unusual installation.
   */
  codegraphBin?: string
  /**
   * How long one CodeGraph call may take, in milliseconds.
   *
   * A very large project makes the CLI slow — reading its index can take tens
   * of seconds. The default is a minute; raise this when the project needs
   * more.
   */
  codegraphTimeoutMs?: number
  /**
   * Turn the plugin off without removing it.
   *
   * With `enabled: false` the plugin registers nothing at all: no routes, no
   * tools, no database.
   */
  enabled?: boolean
}

/**
 * Log a warning without ever letting the logger take the plugin down.
 */
function warn(ctx: Context, message: string, detail?: string): void {
  try {
    if (detail === undefined) ctx.logger?.warn?.(`business-graph: ${message}`)
    else ctx.logger?.warn?.(`business-graph: ${message}`, detail)
  } catch {
    // A logger that throws is not worth a second failure.
  }
}

/**
 * Resolve the database path from the configuration.
 */
export function resolveDatabasePath(config: Config | undefined): string {
  const source = config ?? {}
  if (typeof source.databasePath === 'string' && source.databasePath.trim()) {
    return source.databasePath
  }
  return databasePath(source.home)
}

/**
 * Install the plugin.
 *
 * The database is opened once, inside the plugin effect, so that unloading the
 * plugin closes the handle and leaves the file consistent.
 */
export async function apply(ctx: Context, config?: Config): Promise<void> {
  if (config?.enabled === false) {
    ctx.logger?.info?.('business-graph: disabled by configuration')
    return
  }

  const path = resolveDatabasePath(config)
  const database = openDatabase({
    path,
    logger: {
      warn: (message: string) => {
        ctx.logger?.warn?.(`business-graph: ${message}`)
      },
    },
  })
  const store = new KnowledgeStore(database.db)
  const codeGraph = new CodeGraph({
    binary: config?.codegraphBin,
    timeoutMs: config?.codegraphTimeoutMs,
    logger: { warn: (message: string) => ctx.logger?.warn?.(`business-graph: ${message}`) },
  })
  const service = new GraphService({
    store,
    codeGraph,
    defaultProjectRoot: config?.defaultProjectRoot,
    logger: {
      warn: (message: string) => {
        ctx.logger?.warn?.(`business-graph: ${message}`)
      },
      info: (message: string) => {
        ctx.logger?.info?.(`business-graph: ${message}`)
      },
    },
  })
  const context: GraphContext = { store, codeGraph, service }

  // Registrations that the plugin does not own.
  //
  // The IPC routes belong to this plugin's own context, so cordis disposes
  // them when the plugin unloads. The tool registry and the skill catalogue
  // do not: they are services of their own, and a registration made through
  // them is an effect of *their* context. The disposer is collected here and
  // called by hand, otherwise the tools would survive the plugin and stay in
  // every request's schema.
  const disposers: (() => void | Promise<void>)[] = []
  let unloaded = false

  ctx.effect(() => {
    try {
      registerGraphRoutes(ctx, context)
      disposers.push(registerGraphTools(ctx, context))
      disposers.push(registerBusinessSkill(ctx))
    } catch (error) {
      // A registration that failed must not leave the database open: the
      // effect never finishes, so its disposer is never installed.
      database.close()
      throw error
    }
    ctx.logger?.info?.(
      `business-graph: library ready at ${path} (schema v${database.version})`,
    )
    return async () => {
      unloaded = true
      // Every disposer is called before the first one is awaited: a host that
      // asks "what does this plugin offer?" right after the unload must not
      // find the tools still registered.
      const pending = disposers.splice(0).reverse().map((dispose) => {
        try {
          return dispose()
        } catch (error) {
          warn(
            ctx,
            'a registration could not be released (%s)',
            (error as Error)?.message ?? String(error),
          )
          return undefined
        }
      })
      for (const result of pending) {
        try {
          await result
        } catch (error) {
          warn(
            ctx,
            'a registration could not be released (%s)',
            (error as Error)?.message ?? String(error),
          )
        }
      }
      database.close()
    }
  }, 'business-graph: lifetime')

  // Nothing below this point may keep the plugin alive. The flag exists for
  // the case where the plugin is unloaded while the effect is being set up.
  if (unloaded) database.close()
}

export {
  GraphService,
  CodeGraph,
  KnowledgeStore,
  openDatabase,
  databasePath,
} from 'business-graph'
export { registerGraphRoutes } from './ipc'
export { registerGraphTools } from './tools'
export { registerBusinessSkill, SKILL_NAME } from './skill'

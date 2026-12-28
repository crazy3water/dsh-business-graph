/**
 * The versions this plugin carries.
 *
 * The plugin embeds the core: it bundles `business-graph` into its own
 * artifact, so the installed plugin has no runtime dependency. That means the
 * plugin must be able to say **which core it carries** — otherwise a bug
 * report says "the graph is wrong" and nobody can tell which engine drew it.
 *
 * The build script reads the two `package.json` files and replaces the two
 * constants below with their values. Running from the sources (a test, an
 * editor) leaves them unknown, which is honest: nothing was built, so
 * nothing was embedded.
 */

/** The core version, replaced at build time. */
declare const __CORE_VERSION__: string
/** The plugin version, replaced at build time. */
declare const __PLUGIN_VERSION__: string

/** The version of the `business-graph` core this build embeds. */
export const CORE_VERSION =
  typeof __CORE_VERSION__ === 'string' ? __CORE_VERSION__ : 'unknown'

/** The version of this plugin. */
export const PLUGIN_VERSION =
  typeof __PLUGIN_VERSION__ === 'string' ? __PLUGIN_VERSION__ : 'unknown'

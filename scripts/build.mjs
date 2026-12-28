#!/usr/bin/env node
// Build script for the dsh-business-graph plugin.
//
// Two artifacts are produced:
//   lib/index.js      — the host half, a plain ESM module the DSH loader imports.
//   client/client.js  — the browser half, wrapped in the `window.__ModuleLoader__`
//                       shell the Web GUI's client-module loader expects.
//
// The browser half is bundled as CommonJS on purpose: inside the loader factory
// a local `module`/`exports` pair is provided, and every `require("react")` call
// stays a runtime call into the GUI's own React instance.
//
// The `business-graph` core package is *not* external: it is bundled into the
// host half, so the installed plugin has no runtime dependency at all.
import { build, context } from 'esbuild'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const watch = process.argv.includes('--watch')
const dev = watch || process.argv.includes('--dev')

/**
 * The versions the artifact carries.
 *
 * The plugin bundles the core, so the artifact must say which core it holds:
 * a bug report that does not name the engine cannot be reproduced. The core's
 * version is read from the core package itself — the plugin never guesses it.
 *
 * The core package that is bundled is the one in `node_modules`, so that is
 * where the version is read from first: a fresh clone of this repository has
 * no sibling core checkout, and the copy in `node_modules` is the truth. The
 * sibling path is the fallback for a checkout that links the core from
 * somewhere else.
 */
async function readVersions() {
  const read = async (path) => {
    try {
      const raw = await readFile(path, 'utf8')
      return JSON.parse(raw).version ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }
  const coreCandidates = [
    resolve(root, 'node_modules/business-graph/package.json'),
    resolve(root, '../business-graph/package.json'),
  ]
  let core = 'unknown'
  for (const candidate of coreCandidates) {
    core = await read(candidate)
    if (core !== 'unknown') break
  }
  return {
    core,
    plugin: await read(resolve(root, 'package.json')),
  }
}

const versions = await readVersions()

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  logLevel: 'info',
  minify: !dev,
  // The versions are replaced in the source, so the artifact carries them
  // without reading a file at runtime.
  define: {
    __CORE_VERSION__: JSON.stringify(versions.core),
    __PLUGIN_VERSION__: JSON.stringify(versions.plugin),
  },
}

const hostOptions = {
  ...shared,
  entryPoints: [resolve(root, 'src/host/index.ts')],
  outfile: resolve(root, 'lib/index.js'),
  // The published plugin must have no runtime dependency at all, so it can be
  // installed on an air-gapped machine. `node:sqlite` and `node:child_process`
  // are Node builtins and need no bundling.
  external: ['@deepseek-ai/*'],
}

const clientOptions = {
  ...shared,
  platform: 'browser',
  format: 'cjs',
  target: ['es2022'],
  entryPoints: [resolve(root, 'src/client/index.tsx')],
  outfile: resolve(root, 'client/client.js'),
  external: ['react', 'react-dom', 'react-dom/client'],
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  // The project tsconfig asks for the automatic JSX runtime; the browser half
  // must not depend on `react/jsx-runtime`, because the GUI's module loader
  // only resolves `react` itself. `tsconfigRaw` replaces the file esbuild
  // would otherwise discover, so the classic transform wins.
  tsconfigRaw: {
    compilerOptions: {
      jsx: 'transform',
      jsxFactory: 'React.createElement',
      jsxFragment: 'React.Fragment',
      target: 'es2022',
      useDefineForClassFields: false,
    },
  },
  banner: {
    js: 'var React = require("react");',
  },
}

async function wrapClient() {
  const { readFile } = await import('node:fs/promises')
  const raw = await readFile(resolve(root, 'client/client.js'), 'utf8')
  const body = raw.replace(/^\/\/# sourceMappingURL=.*$/m, '').trimEnd()
  const wrapped = `window.__ModuleLoader__.load({
  id: "dsh-business-graph",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
${body}

    return module.exports;
  }
});
`
  await writeFile(resolve(root, 'client/client.js'), wrapped, 'utf8')
}

async function main() {
  await rm(resolve(root, 'lib'), { recursive: true, force: true })
  await rm(resolve(root, 'client'), { recursive: true, force: true })
  await mkdir(resolve(root, 'lib'), { recursive: true })
  await mkdir(resolve(root, 'client'), { recursive: true })

  if (watch) {
    const hostCtx = await context(hostOptions)
    const clientCtx = await context(clientOptions)
    await hostCtx.watch()
    await clientCtx.watch()
    console.log('[dsh-business-graph] watching…')
    return
  }

  await build(hostOptions)
  await build(clientOptions)
  await wrapClient()
  console.log(
    `[dsh-business-graph] build complete (plugin ${versions.plugin}, core ${versions.core})`,
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

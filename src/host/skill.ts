/**
 * The skill this plugin ships for the agent.
 *
 * The tools tell the agent what every call does; the skill tells it what to
 * do with them, in what order, and what it must not do. Both live in the
 * plugin, so a profile that installs the plugin gets the workflow with it.
 *
 * The body is a file, not a string in the code: it is read when the catalogue
 * is built, so a person can read it in the repository and change a sentence
 * without touching the build.
 */
import { readFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'

/** The name of the skill this plugin offers. */
export const SKILL_NAME = 'business-graph'

/**
 * Precedence of this skill.
 *
 * Lower ranks win a duplicate name inside one layer. This mirrors
 * `BUNDLED_SKILL_RANK` of `@deepseek-ai/dsh-skill`, which a plugin cannot
 * import at runtime: a plugin installed in a profile has no `@deepseek-ai/*`
 * package next to it, so the value is written down here. A skill of the same
 * name in a project or user layer replaces this one outright — only a
 * duplicate inside the same layer is settled by rank.
 */
const SKILL_RANK = 600

/** The provider that owns the skill body. */
const PROVIDER = 'dsh-business-graph'

/**
 * Where the skill files live.
 *
 * The path is read from the built host half, so the plugin finds its own files
 * wherever the profile installed it.
 */
const SKILL_ROOT = fileURLToPath(new URL('../assets/skills/', import.meta.url))

/** The metadata a skill file declares in its frontmatter. */
interface SkillMetadata {
  name: string
  description: string
  whenToUse?: string
}

/**
 * The parts of the skill registry this plugin uses.
 *
 * The registry lives in `@deepseek-ai/dsh-skill`, which a plugin cannot
 * resolve at runtime. The shape is declared here instead, and the host's own
 * service satisfies it.
 */
interface SkillProviderControl {
  invalidate(): void
}

interface SkillCandidate {
  name: string
  description: string
  whenToUse?: string
  invocation: { modelInvocable: boolean; userInvocable: boolean }
  source: string
  provider: string
  rank: number
  resourceBase?: { kind: 'directory'; path: string }
  locator: unknown
}

interface SkillDefinition {
  name: string
  description: string
  whenToUse?: string
  invocation: { modelInvocable: boolean; userInvocable: boolean }
  source: string
  provider: string
  resourceBase?: { kind: 'directory'; path: string }
  content: string
}

interface SkillProvider {
  name: string
  list(options: { signal?: AbortSignal }): Promise<{
    candidates: SkillCandidate[]
    complete: boolean
  }>
  get(
    candidate: SkillCandidate,
    options: { signal?: AbortSignal },
  ): Promise<SkillDefinition | undefined>
}

interface SkillRegistry {
  registerProvider(
    create: (control: SkillProviderControl) => SkillProvider,
  ): () => void
}

/** The outcome of reading one skill file. */
type ReadResult =
  | { kind: 'loaded'; metadata: SkillMetadata; body: string }
  | { kind: 'failed'; error: unknown; persistent: boolean }

/**
 * Strip the quotes a frontmatter value may carry.
 */
function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1)
    }
  }
  return value
}

/**
 * Read the frontmatter and the body of a skill file.
 *
 * The plugin owns this file, so a small line-based reader is enough: one
 * `key: value` per line, values optionally quoted. A file that cannot be read
 * is reported once and then left out of the catalogue — a broken skill must
 * not take the whole catalogue down.
 */
function parseSkill(raw: string): { metadata: SkillMetadata; body: string } {
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (!front) throw new Error('the skill file has no frontmatter')
  const fields = new Map<string, string>()
  for (const line of front[1].split(/\r?\n/)) {
    const entry = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (!entry) continue
    fields.set(entry[1], unquote(entry[2].trim()))
  }
  const name = fields.get('name')
  const description = fields.get('description')
  if (!name) throw new Error('the skill file has no name')
  if (!description) throw new Error('the skill file has no description')
  const whenToUse = fields.get('whenToUse')
  return {
    metadata: whenToUse
      ? { name, description, whenToUse }
      : { name, description },
    body: raw.slice(front[0].length).trim(),
  }
}

/**
 * Whether a read error will stay until the file appears.
 *
 * A missing file is a permanent fact about this installation; a locked file
 * is not, and the registry is told to come back for it.
 */
function isPersistent(error: unknown): boolean {
  const code =
    error instanceof Error && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/**
 * Install the skill on a host that has the skill registry.
 *
 * @param ctx - a context whose `skills` service is available.
 * @returns a disposer that takes the skill out of the catalogue.
 */
export function registerBusinessSkill(ctx: Context): () => void {
  const registry = (ctx as unknown as { skills?: SkillRegistry }).skills
  if (!registry || typeof registry.registerProvider !== 'function') {
    // The harness normally has the skill registry; a host that does not is
    // still a host the tools can work on, so the skill is simply not offered.
    try {
      ctx.logger?.warn?.(
        'business-graph: the host has no skill registry, so the skill is not offered',
      )
    } catch {
      // A logger that throws is not worth a second failure.
    }
    return () => {}
  }
  const directory = join(SKILL_ROOT, SKILL_NAME)
  const locator = join(directory, 'SKILL.md')
  const failures = new Map<string, string>()

  const read = async (signal?: AbortSignal): Promise<ReadResult> => {
    let raw: string
    try {
      raw = await readFile(locator, { encoding: 'utf8', signal })
    } catch (error) {
      if (signal?.aborted === true) throw error
      return { kind: 'failed', error, persistent: isPersistent(error) }
    }
    try {
      const parsed = parseSkill(raw)
      failures.delete(locator)
      return { kind: 'loaded', ...parsed }
    } catch (error) {
      return { kind: 'failed', error, persistent: true }
    }
  }

  const report = (result: Extract<ReadResult, { kind: 'failed' }>): void => {
    const message = String(result.error)
    if (failures.get(locator) === message) return
    failures.set(locator, message)
    try {
      ctx.logger?.warn?.(
        `business-graph: the skill "${SKILL_NAME}" is unavailable: ${message}`,
      )
    } catch {
      // A logger that throws is not worth a second failure.
    }
  }

  const summaryOf = (metadata: SkillMetadata) => ({
    name: metadata.name,
    description: metadata.description,
    ...(metadata.whenToUse ? { whenToUse: metadata.whenToUse } : {}),
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'bundled',
    provider: PROVIDER,
    resourceBase: { kind: 'directory' as const, path: directory.split(sep).join('/') },
  })

  return registry.registerProvider((control) => ({
    name: PROVIDER,
    async list(options) {
      const result = await read(options.signal)
      if (result.kind === 'failed') {
        report(result)
        // A file that is not there will not appear on the next scan either;
        // a file that is merely locked should be retried.
        return { candidates: [], complete: result.persistent }
      }
      return {
        candidates: [
          {
            ...summaryOf(result.metadata),
            rank: SKILL_RANK,
            locator,
          },
        ],
        complete: true,
      }
    },
    async get(candidate, options) {
      const result = await read(options.signal)
      if (result.kind === 'failed') {
        report(result)
        if (!result.persistent) throw result.error
        control.invalidate()
        return undefined
      }
      const { rank: _rank, locator: _locator, ...summary } = candidate
      return { ...summary, content: result.body }
    },
  }))
}

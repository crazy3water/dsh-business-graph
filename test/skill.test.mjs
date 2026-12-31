/**
 * The skill the plugin ships for the agent.
 *
 * The skill is the part of the plugin that tells the model *how* to work with
 * the tools, so it is checked the way a document is checked: does it exist in
 * the package, does it declare what the catalogue needs, does it name the
 * tools the plugin actually offers, and does the registration release itself
 * when the plugin unloads.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

import { registerBusinessSkill, SKILL_NAME } from '../lib/index.js'

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, '..')
const skillFile = join(packageRoot, 'assets', 'skills', SKILL_NAME, 'SKILL.md')

/**
 * A stand-in for the host's skill registry.
 *
 * It records the provider the plugin registers and whether the registration
 * was released, which is all the plugin needs from the real service.
 */
function fakeRegistry() {
  const state = { provider: undefined, released: false }
  const skills = {
    registerProvider(create) {
      state.provider = create({ invalidate() {} })
      return () => {
        state.released = true
        state.provider = undefined
      }
    },
  }
  return { state, skills }
}

/**
 * A context that carries only what the registration touches.
 */
function fakeContext(skills) {
  const warnings = []
  return {
    ctx: { skills, logger: { warn: (message) => warnings.push(message) } },
    warnings,
  }
}

describe('the agent skill', () => {
  it('ships a skill file inside the package', async () => {
    const raw = await readFile(skillFile, 'utf8')
    assert.match(raw, /^---\r?\n/)
    assert.match(raw, /\ndescription:\s*\S/)
  })

  it('names the tools the plugin offers', async () => {
    const raw = await readFile(skillFile, 'utf8')
    const tools = [
      'business_catalog',
      'business_analyze',
      'business_resolve',
      'business_paths',
      'business_confirm',
      'business_describe',
      'business_chain',
      'business_chain_write',
      'business_seams',
      'business_propose_link',
      'business_review',
      'business_coverage',
    ]
    for (const tool of tools) {
      assert.ok(
        raw.includes(tool),
        `the skill should tell the agent about ${tool}`,
      )
    }
  })

  it('offers itself to the catalogue and hands out its body', async () => {
    const { state, skills } = fakeRegistry()
    const { ctx } = fakeContext(skills)
    const dispose = registerBusinessSkill(ctx)

    const { candidates, complete } = await state.provider.list({})
    assert.equal(complete, true)
    assert.equal(candidates.length, 1)
    assert.equal(candidates[0].name, SKILL_NAME)
    assert.ok(candidates[0].description.length > 0)
    assert.equal(candidates[0].provider, 'dsh-business-graph')
    assert.equal(candidates[0].source, 'bundled')
    assert.equal(candidates[0].invocation.modelInvocable, true)

    const definition = await state.provider.get(candidates[0], {})
    assert.ok(definition.content.includes('# 业务图谱'))
    assert.ok(!definition.content.includes('---\nname:'))

    dispose()
    assert.equal(state.released, true)
  })

  it('stays quiet when the catalogue asks twice', async () => {
    const { state, skills } = fakeRegistry()
    const { ctx, warnings } = fakeContext(skills)
    registerBusinessSkill(ctx)

    await state.provider.list({})
    await state.provider.list({})
    assert.deepEqual(warnings, [])
  })
})

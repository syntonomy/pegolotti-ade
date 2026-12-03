import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { withoutRejectedClaudeApiKey } from './claude-rejected-api-key'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function configDirectory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-claude-rejected-key-'))
  roots.push(root)
  const directory = join(root, 'account')
  await mkdir(directory)
  return directory
}

it('honours the rejected key in the legacy account config before the newer config', async () => {
  const directory = await configDirectory()
  await writeFile(
    join(directory, '.config.json'),
    JSON.stringify({ customApiKeyResponses: { rejected: ['rejected-demo-key'] } })
  )
  await writeFile(
    join(directory, '.claude.json'),
    JSON.stringify({ customApiKeyResponses: { approved: ['rejected-demo-key'] } })
  )

  await expect(
    withoutRejectedClaudeApiKey({
      CLAUDE_CONFIG_DIR: directory,
      ANTHROPIC_API_KEY: 'rejected-demo-key'
    })
  ).resolves.toEqual({ CLAUDE_CONFIG_DIR: directory })
})

it('uses the current account config when legacy is absent and preserves an approved key', async () => {
  const directory = await configDirectory()
  await writeFile(
    join(directory, '.claude.json'),
    JSON.stringify({
      customApiKeyResponses: {
        approved: ['approved-demo-key'],
        rejected: ['approved-demo-key', 'rejected-demo-key']
      }
    })
  )

  await expect(
    withoutRejectedClaudeApiKey({
      CLAUDE_CONFIG_DIR: directory,
      ANTHROPIC_API_KEY: 'rejected-demo-key'
    })
  ).resolves.toEqual({ CLAUDE_CONFIG_DIR: directory })
  await expect(
    withoutRejectedClaudeApiKey({
      CLAUDE_CONFIG_DIR: directory,
      ANTHROPIC_API_KEY: 'approved-demo-key'
    })
  ).resolves.toEqual({
    CLAUDE_CONFIG_DIR: directory,
    ANTHROPIC_API_KEY: 'approved-demo-key'
  })
})

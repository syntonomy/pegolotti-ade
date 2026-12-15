import { describe, expect, it } from 'vitest'
import { acquired, fakeCodex } from './codex-structured-session-adapter-fixture'

async function startedConfig(
  userAgent: string | undefined,
  threadConfig: Record<string, unknown>
): Promise<unknown> {
  const codex = fakeCodex({ initialize: () => (userAgent ? { userAgent } : {}) })
  await acquired(codex, { threadConfig })
  return codex.connections[0].calls.find((call) => call.method === 'thread/start')?.params?.config
}

describe('Codex structured session subagents', () => {
  it('fits withheld subagents to the release the app-server reports', async () => {
    await expect(
      startedConfig('orca_desktop/0.177.4 (Mac OS 26.2.0; arm64) xterm (orca_desktop; 0.0.0)', {
        'features.multi_agent': false
      })
    ).resolves.toEqual({ 'features.multi_agent': false, 'agents.enabled': false })
    await expect(
      startedConfig('orca_desktop/0.144.4 (Linux 6.8; x86_64)', {
        'features.multi_agent': false,
        'agents.enabled': false
      })
    ).resolves.toEqual({ 'features.multi_agent': false })
    await expect(startedConfig(undefined, { 'features.multi_agent': false })).resolves.toEqual({
      'features.multi_agent': false
    })
  })
})

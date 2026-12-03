import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function launchModes(mas: boolean) {
  vi.stubGlobal('process', { ...process, mas })
  vi.resetModules()
  return import('./agent-launch-mode')
}

it('starts local MAS Codex natively despite terminal preferences and refuses terminal requests', async () => {
  const { decideAgentLaunchMode } = await launchModes(true)
  const settings = {
    agentDefaultSurface: 'terminal' as const,
    nativeChatProviders: { codex: false }
  }
  expect(decideAgentLaunchMode({ placement: { agent: 'codex' }, settings })).toMatchObject({
    mode: 'structured'
  })
  expect(() =>
    decideAgentLaunchMode({ placement: { agent: 'codex' }, settings, surface: 'terminal' })
  ).toThrowError(expect.objectContaining({ code: 'terminal_unavailable' }))
  expect(() =>
    decideAgentLaunchMode({ placement: { agent: 'codex' }, settings, terminalOnly: true })
  ).toThrowError(expect.objectContaining({ code: 'terminal_unavailable' }))
  expect(() =>
    decideAgentLaunchMode({ placement: { agent: 'codex', terminal: 'term_existing' }, settings })
  ).toThrowError(expect.objectContaining({ code: 'terminal_unavailable' }))
})

it('refuses MAS terminal fallbacks before and after workspace creation', async () => {
  const modes = await launchModes(true)
  const receipt = modes.decideAgentLaunchMode({ placement: { agent: 'codex' }, settings: {} })
  for (const phase of ['before-effects', 'created-workspace'] as const) {
    const context = { phase, agent: 'codex' as const }
    expect(() =>
      modes.downgradeAgentLaunchModeForHost(
        receipt,
        { supported: false, reason: 'agent' },
        undefined,
        context
      )
    ).toThrowError(expect.objectContaining({ code: 'terminal_unavailable' }))
    expect(() =>
      modes.downgradeAgentLaunchModeForStructuredRefusal(
        receipt,
        modes.DEFAULT_LAUNCH_VOCABULARY,
        context
      )
    ).toThrowError(expect.objectContaining({ code: 'terminal_unavailable' }))
  }
})

it('preserves federated terminal placement from a MAS host', async () => {
  const { decideAgentLaunchMode } = await launchModes(true)
  const placement = { agent: 'codex', on: 'remote-server' }
  expect(
    decideAgentLaunchMode({ placement, settings: { agentDefaultSurface: 'chat' } })
  ).toMatchObject({ mode: 'terminal', reason: 'remote_execution_host' })
  expect(decideAgentLaunchMode({ placement, settings: {}, surface: 'terminal' })).toMatchObject({
    mode: 'terminal',
    reason: 'requested'
  })
})

it('preserves terminal preferences and native fallback in direct builds', async () => {
  const modes = await launchModes(false)
  const placement = { agent: 'codex' }
  expect(modes.decideAgentLaunchMode({ placement, settings: {} })).toMatchObject({
    mode: 'terminal'
  })
  const receipt = modes.decideAgentLaunchMode({
    placement,
    settings: { agentDefaultSurface: 'chat' }
  })
  expect(receipt).toMatchObject({ mode: 'structured' })
  expect(
    modes.downgradeAgentLaunchModeForHost(receipt, { supported: false, reason: 'agent' })
  ).toMatchObject({ mode: 'terminal', preferred: 'structured' })
})

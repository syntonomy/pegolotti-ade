import { afterEach, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { sealStructuredSessionChild } from './structured-session-child-env'

vi.mock('../../../cli/launchers/orca-cli-child-path', () => ({
  prependOrcaCliDirToChildPath: () => '/app/bin/orca'
}))

function sealedCommandEnv(isPackaged: boolean, pegolottiAppAgent: boolean): Record<string, string> {
  setAppEnvironment({
    getPath: () => '/profile',
    getAppPath: () => '/app',
    getVersion: () => '1.0.0',
    isPackaged: () => isPackaged,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  return sealStructuredSessionChild({
    sessionId: 'session-1',
    spawnToken: 'token',
    env: {},
    inheritedEnvToDelete: [],
    pegolottiAppAgent
  }).commandEnv
}

afterEach(() => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the slot only accepts an environment or null.
  ;(globalThis as Record<symbol, unknown>)[Symbol.for('orca.host.appEnvironment')] = null
})

it('marks only the installed app own Pegolotti agents so they cannot repackage Pegolotti', () => {
  expect(sealedCommandEnv(true, true).PEGOLOTTI_INSTALLED_APP_AGENT).toBe('1')
  expect(sealedCommandEnv(true, false).PEGOLOTTI_INSTALLED_APP_AGENT).toBeUndefined()
  expect(sealedCommandEnv(false, true).PEGOLOTTI_INSTALLED_APP_AGENT).toBeUndefined()
})

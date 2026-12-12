import { afterEach, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { sealStructuredSessionChild } from './structured-session-child-env'

vi.mock('../../../cli/launchers/orca-cli-child-path', () => ({
  prependOrcaCliDirToChildPath: () => '/app/bin/orca'
}))

function sealedCommandEnv(isPackaged: boolean): Record<string, string> {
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
    inheritedEnvToDelete: []
  }).commandEnv
}

afterEach(() => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the slot only accepts an environment or null.
  ;(globalThis as Record<symbol, unknown>)[Symbol.for('orca.host.appEnvironment')] = null
})

it('marks only the installed app agents commands so they cannot repackage Pegolotti', () => {
  expect(sealedCommandEnv(true).PEGOLOTTI_INSTALLED_APP_AGENT).toBe('1')
  expect(sealedCommandEnv(false).PEGOLOTTI_INSTALLED_APP_AGENT).toBeUndefined()
})

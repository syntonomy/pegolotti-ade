// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { PegolottiLogTaskActions, type PegolottiLogMaintenanceApi } from './PegolottiLogMaintenance'
import type { PegolottiLog } from '../../../../shared/pegolotti-logs'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()
afterEach(cleanup)

it('offers a business connector diagnostic in normal mode without developer coordination', async () => {
  const incident: PegolottiLog = {
    id: '01234567-89ab-4def-8123-456789abcdef',
    category: 'incident',
    code: 'incompatible-response',
    operation: 'collection',
    supplierId: 'connector-0123456789abcdef',
    build: 'fixture',
    firstAt: '',
    lastAt: '',
    occurrences: 1,
    runId: null,
    httpStatus: null,
    retryAt: null,
    connectorRepairAvailable: true
  }
  let requested: string | undefined
  const unused = async (): Promise<never> => {
    throw new Error('Developer maintenance is unavailable in this scenario.')
  }
  const api: PegolottiLogMaintenanceApi = {
    maintenanceSettings: unused,
    maintenanceConversations: unused,
    setupMaintenance: unused,
    openMaintenanceTask: async (id) => {
      requested = id
      return { runId: 'run_native', taskId: 'task_123456abcdef', status: 'dispatched' }
    },
    startMaintenanceWorker: unused,
    inspectMaintenanceCandidate: unused,
    importSignedRelease: unused,
    installSignedRelease: unused
  }
  const view = render(
    <PegolottiLogTaskActions api={api} log={incident} configured={false} expertMode={false} />
  )
  fireEvent.click(screen.getByRole('button'))
  await waitFor(() => expect(requested).toBe('01234567-89ab-4def-8123-456789abcdef'))
  view.rerender(
    <PegolottiLogTaskActions
      api={api}
      log={{ ...incident, connectorRepairAvailable: undefined }}
      configured={false}
      expertMode={false}
    />
  )
  expect(screen.queryByRole('button')).toBeNull()
})

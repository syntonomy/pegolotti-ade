import { afterEach, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  prepareConnectorPortal,
  readPreparedConnectorPortalState
} from '../pegolotti/connector-portal-registry'
import { releaseConnectorPortalsForProfile } from '../pegolotti/connector-portal-onboarding'
import { invokeConnectorObservationAction } from './pegolotti-codex-connector-observation-actions'

vi.mock('electron', () => ({ net: {} }))
vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getOrcaProfileDirectory: () => '/tmp/fictional-observation-profile'
}))
vi.mock('../pegolotti/supplier-portal-session', async () => ({
  ...(await import('../pegolotti/supplier-portal-origin')),
  SupplierPortalSession: class {
    isBusy() {
      return false
    }
    close() {}
  }
}))
vi.mock('../pegolotti/connector-onboarding', () => ({
  readPegolottiConnectorTaskRequest: () => undefined
}))

const profileId = 'observation-recovery-fixture'
const taskId = 'task_111111111111'
const origin = 'https://supplier.example.com'
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this test never uses the runtime; native portal lifecycle is exercised through its preparation boundary.
const runtime = {} as OrcaRuntimeService

afterEach(() => releaseConnectorPortalsForProfile(profileId))

it('prepares an absent portal, refreshes the same verified session, and refuses cancelled preparation', async () => {
  let authority = true
  const request = {
    profileId,
    taskId,
    name: 'Fournisseur fictif',
    origin,
    portal: `${origin}/mon-compte`,
    isCurrent: () => authority,
    onConnected() {}
  }
  const scope = {
    runtime,
    profileId,
    taskId,
    dispatchId: 'ctx_111111111111',
    signal: new AbortController().signal,
    isCurrent: () => authority,
    preparePortal: async () => {
      prepareConnectorPortal(request)
    }
  }
  const absent = await invokeConnectorObservationAction({}, scope)
  expect(absent?.success).toBe(true)
  expect(JSON.parse(absent!.text)).toMatchObject({
    state: 'ready',
    code: 'portal-session-unverified',
    next: { tool: 'observer_portail_fournisseur', arguments: { connexion: true } }
  })

  let oldSnapshotCurrent = true
  const retained = prepareConnectorPortal({ ...request, isCurrent: () => oldSnapshotCurrent })!
  retained.state = 'connected'
  const session = retained.session
  oldSnapshotCurrent = false
  expect(readPreparedConnectorPortalState(profileId, taskId)).toBeUndefined()
  const refreshed = await invokeConnectorObservationAction({ connexion: true }, scope)
  expect(refreshed?.success).toBe(true)
  expect(JSON.parse(refreshed!.text)).toMatchObject({
    state: 'connected',
    authenticationRequired: false
  })
  expect(prepareConnectorPortal(request)?.session).toBe(session)

  releaseConnectorPortalsForProfile(profileId)
  const preparing = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const pending = invokeConnectorObservationAction(
    {},
    {
      ...scope,
      preparePortal: async () => {
        entered.resolve()
        await preparing.promise
        prepareConnectorPortal(request)
      }
    }
  )
  await entered.promise
  authority = false
  preparing.resolve()
  expect((await pending)?.success).toBe(false)
  expect(readPreparedConnectorPortalState(profileId, taskId)).toBeUndefined()
  expect(
    (
      await invokeConnectorObservationAction(
        {},
        {
          ...scope,
          preparePortal: async () => {
            throw new Error('An obsolete actor must not prepare a portal.')
          }
        }
      )
    )?.success
  ).toBe(false)
})

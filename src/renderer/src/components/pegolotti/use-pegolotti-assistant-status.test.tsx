// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import type { PegolottiAiSharingStatus } from '../../../../shared/pegolotti-ai-sharing'
import { usePegolottiAssistantStatus } from './use-pegolotti-assistant-status'

const previousState = useAppStore.getState()
const previousApi = Object.getOwnPropertyDescriptor(window, 'api')
afterEach(() => {
  cleanup()
  useAppStore.setState(previousState, true)
  if (previousApi) {
    Object.defineProperty(window, 'api', previousApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
})

it('withdraws the previous account permission during a check and ignores its late replacement', async () => {
  const allowed: PegolottiAiSharingStatus = {
    profileId: 'restaurant',
    agent: 'codex',
    destinationKey: 'first-account',
    providerName: 'OpenAI',
    endpoint: 'https://chatgpt.com',
    canAuthorize: true,
    allowed: true
  }
  let releasePrevious: (status: PegolottiAiSharingStatus) => void = () => {}
  const previousAccount = new Promise<PegolottiAiSharingStatus>((resolve) => {
    releasePrevious = resolve
  })
  let read = async () => allowed
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      pegolotti: {
        aiSharing: { read: () => read() },
        codexReadiness: async () => ({
          profileId: 'restaurant',
          runtime: {
            source: 'managed',
            version: '0.173.0',
            minimumVersion: '0.173.0',
            state: 'ready'
          },
          account: 'signed_in'
        })
      }
    }
  })
  const settings = createGlobalSettingsFixture({ activeCodexManagedAccountId: 'account-a' })
  useAppStore.setState({ activeOrcaProfileId: 'restaurant', orcaProfileSwitching: false, settings })
  const { result } = renderHook(() =>
    usePegolottiAssistantStatus({
      profileId: 'restaurant',
      agent: 'codex',
      hostId: 'local',
      sessionId: 'chat',
      workspaceId: 'folder:restaurant'
    })
  )
  await waitFor(() => expect(result.current.checking).toBe(false))

  read = () => previousAccount
  act(() =>
    useAppStore.setState({ settings: { ...settings, activeCodexManagedAccountId: 'account-b' } })
  )
  expect(result.current.checking).toBe(true)
  expect(result.current.status).toBeNull()

  read = async () => ({ ...allowed, destinationKey: 'current-account', allowed: false })
  act(() =>
    useAppStore.setState({ settings: { ...settings, activeCodexManagedAccountId: 'account-c' } })
  )
  await waitFor(() => expect(result.current.checking).toBe(false))
  await act(async () => releasePrevious(allowed))
  expect(result.current.status?.allowed).toBe(false)
})

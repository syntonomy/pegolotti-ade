// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import type {
  DeveloperPermissionId,
  DeveloperPermissionState,
  DeveloperPermissionRequestResult
} from '../../../../shared/app-lifecycle/permissions/developer-permissions-types'
import { PegolottiAccessSetup } from './PegolottiAccessSetup'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()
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

function setup(
  states: DeveloperPermissionState[],
  request: (id: DeveloperPermissionId) => Promise<DeveloperPermissionRequestResult>
) {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      developerPermissions: {
        getStatus: async () => states,
        request: ({ id }: { id: DeveloperPermissionId }) => request(id)
      },
      pegolotti: {
        aiSharing: {
          read: async () => ({
            profileId: 'restaurant',
            agent: 'codex',
            destinationKey: 'openai-reviewed',
            providerName: 'OpenAI',
            endpoint: 'https://chatgpt.com',
            canAuthorize: true,
            allowed: true
          })
        },
        codexReadiness: async () => ({
          profileId: 'restaurant',
          runtime: { state: 'ready' },
          account: 'signed_in'
        })
      }
    }
  })
  useAppStore.setState({
    activeOrcaProfileId: 'restaurant',
    orcaProfileSwitching: false,
    settings: createGlobalSettingsFixture()
  })
}

function alreadyGranted(): DeveloperPermissionState[] {
  return [
    { id: 'microphone', status: 'granted' },
    { id: 'camera', status: 'granted' },
    { id: 'screen', status: 'granted' },
    { id: 'accessibility', status: 'granted' },
    { id: 'local-network', status: 'granted' },
    { id: 'automation', status: 'granted' },
    { id: 'full-disk-access', status: 'granted' }
  ]
}

it('waits for the native response and the manual step before finishing with limited access', async () => {
  const states = alreadyGranted()
  states[0].status = 'not-determined'
  states[1].status = 'denied'
  let acceptMicrophone: (result: DeveloperPermissionRequestResult) => void = () => {}
  const microphone = new Promise<DeveloperPermissionRequestResult>((resolve) => {
    acceptMicrophone = resolve
  })
  let cameraOpened = false
  let finished = false
  setup(states, async (id) => {
    if (id === 'microphone') {
      const result = await microphone
      states[0].status = 'granted'
      return result
    }
    if (id === 'camera') {
      cameraOpened = true
      return { id, status: 'denied', openedSystemSettings: true }
    }
    throw new Error('Already granted access must not prompt again')
  })
  render(
    <PegolottiAccessSetup
      scope={{ profileId: 'restaurant', agent: 'codex', workspaceId: 'folder:connectors' }}
      onFinish={async () => {
        finished = true
      }}
    />
  )
  const start = await screen.findByRole('button', { name: 'Autoriser les accès macOS' })
  expect(screen.getByRole('button', { name: /Commencer/ })).toHaveProperty('disabled', true)
  fireEvent.click(start)
  expect(cameraOpened).toBe(false)
  expect(screen.getByRole('button', { name: /Commencer/ })).toHaveProperty('disabled', true)
  acceptMicrophone({ id: 'microphone', status: 'granted', openedSystemSettings: false })
  const next = await screen.findByRole('button', { name: 'J’ai répondu, continuer' })
  expect(cameraOpened).toBe(true)
  expect(finished).toBe(false)
  expect(screen.getByRole('button', { name: /Commencer/ })).toHaveProperty('disabled', true)
  fireEvent.click(next)
  const finish = await screen.findByRole('button', {
    name: 'Commencer avec un accès limité à l’ordinateur'
  })
  await waitFor(() => expect(finish).toHaveProperty('disabled', false))
  fireEvent.click(finish)
  await waitFor(() => expect(finished).toBe(true))
  expect(states[1].status).toBe('denied')
})

it('does not open the next native request after the person stops an in-flight sequence', async () => {
  const states = alreadyGranted()
  states[0].status = 'not-determined'
  states[1].status = 'not-determined'
  let answer: (result: DeveloperPermissionRequestResult) => void = () => {}
  const microphone = new Promise<DeveloperPermissionRequestResult>((resolve) => {
    answer = resolve
  })
  let cameraOpened = false
  let finished = false
  setup(states, async (id) => {
    if (id === 'microphone') {
      return microphone
    }
    cameraOpened = true
    return { id, status: 'granted', openedSystemSettings: false }
  })
  render(
    <PegolottiAccessSetup
      scope={{ profileId: 'restaurant', agent: 'codex', workspaceId: 'folder:connectors' }}
      onFinish={async () => {
        finished = true
      }}
    />
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Autoriser les accès macOS' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Arrêter les demandes' }))
  answer({ id: 'microphone', status: 'denied', openedSystemSettings: false })
  const limited = await screen.findByRole('button', { name: 'Continuer avec un accès limité' })
  expect(cameraOpened).toBe(false)
  expect(screen.getByRole('button', { name: /Commencer/ })).toHaveProperty('disabled', true)
  fireEvent.click(limited)
  const finish = screen.getByRole('button', {
    name: 'Commencer avec un accès limité à l’ordinateur'
  })
  await waitFor(() => expect(finish).toHaveProperty('disabled', false))
  fireEvent.click(finish)
  await waitFor(() => expect(finished).toBe(true))
})

it('allows normal completion after responses to access macOS cannot verify automatically', async () => {
  const states = alreadyGranted()
  states[4].status = 'unknown'
  states[5].status = 'unknown'
  let finished = false
  setup(states, async (id) => {
    if (id !== 'local-network' && id !== 'automation') {
      throw new Error('Access is already granted')
    }
    return { id, status: 'unknown', openedSystemSettings: false }
  })
  render(
    <PegolottiAccessSetup
      scope={{ profileId: 'restaurant', agent: 'codex', workspaceId: 'folder:connectors' }}
      onFinish={async () => {
        finished = true
      }}
    />
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Autoriser les accès macOS' }))
  fireEvent.click(await screen.findByRole('button', { name: 'J’ai répondu, continuer' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'J’ai répondu, continuer' })).toHaveProperty(
      'disabled',
      false
    )
  )
  fireEvent.click(screen.getByRole('button', { name: 'J’ai répondu, continuer' }))
  const finish = await screen.findByRole('button', { name: 'Commencer à utiliser Pegolotti' })
  await waitFor(() => expect(finish).toHaveProperty('disabled', false))
  fireEvent.click(finish)
  await waitFor(() => expect(finished).toBe(true))
  expect(states[4].status).toBe('unknown')
  expect(states[5].status).toBe('unknown')
})

it.each(['granted', 'unsupported'] as const)(
  'allows finishing when computer access is already %s',
  async (status) => {
    const states = alreadyGranted().map((state) => ({ ...state, status }))
    let finished = false
    setup(states, async () => {
      throw new Error('No native request is needed')
    })
    render(
      <PegolottiAccessSetup
        scope={{ profileId: 'restaurant', agent: 'codex', workspaceId: 'folder:connectors' }}
        onFinish={async () => {
          finished = true
        }}
      />
    )
    const finish = await screen.findByRole('button', { name: 'Commencer à utiliser Pegolotti' })
    await waitFor(() => expect(finish).toHaveProperty('disabled', false))
    fireEvent.click(finish)
    await waitFor(() => expect(finished).toBe(true))
  }
)

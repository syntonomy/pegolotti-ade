// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import type { PegolottiAiSharingStatus } from '../../../../shared/pegolotti-ai-sharing'
import type { PegolottiConnectorRequestResult } from '../../../../shared/pegolotti-connector-checklist'
import { PegolottiConnectorRequest } from './PegolottiConnectorRequest'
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

it('keeps the original request pending until the person permits the provider and continues', async () => {
  let allowed = false
  let started: { name: string; portal: string } | null = null
  const status = (): PegolottiAiSharingStatus => ({
    profileId: 'restaurant',
    agent: 'codex',
    destinationKey: 'openai-reviewed',
    providerName: 'OpenAI',
    endpoint: 'https://chatgpt.com',
    canAuthorize: true,
    allowed
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      pegolotti: {
        aiSharing: {
          read: async () => status(),
          set: async (decision: { allowed: boolean; destinationKey: string }) => {
            if (decision.destinationKey !== 'openai-reviewed') {
              throw new Error('Unreviewed provider')
            }
            allowed = decision.allowed
            return status()
          }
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
  render(
    <PegolottiConnectorRequest
      request={async (input): Promise<PegolottiConnectorRequestResult> => {
        if (!allowed) {
          return {
            agent: 'sharing-required',
            scope: { profileId: 'restaurant', agent: 'codex', workspaceId: 'folder:connectors' }
          }
        }
        started = input
        return {
          task: { runId: 'run_connector', taskId: 'task_123456789abc', status: 'ready' },
          agent: 'waiting'
        }
      }}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Demander un fournisseur' }))
  fireEvent.change(screen.getByLabelText('Nom du fournisseur'), {
    target: { value: 'Marché de test' }
  })
  fireEvent.change(screen.getByLabelText('Adresse du portail officiel'), {
    target: { value: 'https://supplier.example/account' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Créer la tâche' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Garder désactivé' }))
  const continueButton = await screen.findByRole('button', { name: 'Continuer la demande' })
  expect(continueButton).toHaveProperty('disabled', true)
  fireEvent.click(continueButton)
  expect(started).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Examiner l’autorisation' }))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Autoriser le partage avec ce fournisseur' })
  )
  await waitFor(() => expect(continueButton).toHaveProperty('disabled', false))
  expect(started).toBeNull()
  fireEvent.click(continueButton)
  await waitFor(() =>
    expect(started).toEqual({ name: 'Marché de test', portal: 'https://supplier.example/account' })
  )
})

it('closes a newly created request and opens an empty form for the next supplier', async () => {
  useAppStore.setState({
    activeOrcaProfileId: 'restaurant',
    orcaProfileSwitching: false,
    settings: createGlobalSettingsFixture()
  })
  render(
    <PegolottiConnectorRequest
      onCreated={() => {}}
      request={async () => ({
        task: { runId: 'run_connector', taskId: 'task_123456789abc', status: 'ready' },
        agent: 'waiting'
      })}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Demander un fournisseur' }))
  fireEvent.change(screen.getByLabelText('Nom du fournisseur'), {
    target: { value: 'Marché de test' }
  })
  fireEvent.change(screen.getByLabelText('Adresse du portail officiel'), {
    target: { value: 'https://supplier.example/account' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Créer la tâche' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: 'Demander un fournisseur' }))
  expect(screen.getByLabelText('Nom du fournisseur')).toHaveProperty('value', '')
  expect(screen.getByLabelText('Adresse du portail officiel')).toHaveProperty('value', '')
  expect(screen.getByRole('button', { name: 'Créer la tâche' })).not.toBeNull()
})

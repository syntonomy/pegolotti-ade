// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { PegolottiConnectorLifecycleChatCard } from '../../../../../shared/pegolotti-connector-lifecycle-chat'
import { NativeChatPegolottiConnectorLifecycleCard } from './NativeChatPegolottiConnectorLifecycleCard'

vi.mock('@/app-shell/use-pegolotti-expert-mode', () => ({
  usePegolottiExpertMode: () => ({ expertMode: true })
}))

const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
const expected = {
  status: 'active',
  version: { dispatchId: 'ctx-active', commit: '735a'.repeat(10), revision: 1 },
  previous: { dispatchId: 'ctx-previous', commit: '3acc'.repeat(10) }
} as const
const proposal = {
  kind: 'connector-lifecycle',
  profileId: 'restaurant',
  supplierId: 'connector-a01b02c03d04e05f',
  supplierName: 'Marché d’Essai',
  action: 'archiver',
  expected
} satisfies PegolottiConnectorLifecycleChatCard

type Api = Parameters<typeof NativeChatPegolottiConnectorLifecycleCard>[0]['api']

function fixture() {
  const connectorLifecycle = vi
    .fn<NonNullable<Api['connectorLifecycle']>>()
    .mockResolvedValue(expected)
  const archiveConnector = vi
    .fn<NonNullable<Api['archiveConnector']>>()
    .mockResolvedValue('archived')
  const restoreConnector = vi
    .fn<NonNullable<Api['restoreConnector']>>()
    .mockResolvedValue('restored')
  const requestConnector = vi.fn<Api['requestConnector']>()
  return {
    connectorLifecycle,
    archiveConnector,
    restoreConnector,
    requestConnector,
    inspectConnectorCandidate: vi.fn<Api['inspectConnectorCandidate']>()
  }
}

function renderCard(api: Api, result: PegolottiConnectorLifecycleChatCard = proposal) {
  useAppStore.setState({ activeOrcaProfileId: result.profileId, orcaProfileSwitching: false })
  render(<NativeChatPegolottiConnectorLifecycleCard api={api} result={result} />)
}

afterEach(() => {
  cleanup()
  useAppStore.setState({ activeOrcaProfileId, orcaProfileSwitching })
})

it('runs the exact archive only from the native Retirer confirmation', async () => {
  const api = fixture()
  renderCard(api)
  expect(api.archiveConnector).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Retirer le connecteur' }))
  const dialog = await screen.findByRole('dialog')
  const confirm = within(dialog).getByRole('button', { name: 'Retirer', exact: true })
  expect(api.archiveConnector).not.toHaveBeenCalled()
  await waitFor(() => expect(confirm).toHaveProperty('disabled', false))
  fireEvent.click(confirm)
  await waitFor(() =>
    expect(api.archiveConnector).toHaveBeenCalledExactlyOnceWith({
      profileId: 'restaurant',
      supplierId: 'connector-a01b02c03d04e05f',
      dispatchId: 'ctx-active',
      commit: '735a'.repeat(10),
      revision: 1
    })
  )
  expect(await screen.findByText('Connecteur archivé.')).toBeTruthy()
})

it('disables the previous-version confirmation if the connecteur changed before the dialog opened', async () => {
  const api = fixture()
  api.connectorLifecycle.mockResolvedValue({
    ...expected,
    version: { ...expected.version, revision: 2 }
  })
  renderCard(api, { ...proposal, action: 'restaurer' })
  fireEvent.click(screen.getByRole('button', { name: 'Version précédente' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('alert')
  expect(within(dialog).getByRole('button', { name: 'Rétablir', exact: true })).toHaveProperty(
    'disabled',
    true
  )
  expect(api.restoreConnector).not.toHaveBeenCalled()
})

it('reinstalls the archived supplier via the native connector request after confirmation', async () => {
  const api = fixture()
  api.connectorLifecycle.mockResolvedValue({
    status: 'archived',
    origin: 'https://portail.example.com'
  })
  api.requestConnector.mockResolvedValue({ agent: 'not-configured' })
  renderCard(api, {
    ...proposal,
    action: 'restaurer',
    expected: { status: 'archived', origin: 'https://portail.example.com' }
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Réinstaller le connecteur' }))
  const dialog = await screen.findByRole('dialog')
  expect(api.requestConnector).not.toHaveBeenCalled()
  const submit = within(dialog).getByRole('button', { name: 'Créer la tâche' })
  fireEvent.click(submit)
  await waitFor(() =>
    expect(api.requestConnector).toHaveBeenCalledExactlyOnceWith({
      name: 'Marché d’Essai',
      portal: 'https://portail.example.com'
    })
  )
})

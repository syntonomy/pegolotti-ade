// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { ExplainPriceVariation } from './PegolottiRecordActions'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

const mocks = vi.hoisted(() => ({ install: vi.fn(async () => {}), open: vi.fn(async () => true) }))
vi.mock('@/runtime/hosts/installation/managed-runtime-install-status', () => ({
  installManagedRuntime: mocks.install
}))
vi.mock('@/lib/bot-catalog', () => ({ openBotHomeTab: mocks.open }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState({ activeOrcaProfileId: null })
})

it('opens native chat with the selected variation on the first click', async () => {
  useAppStore.setState({ activeOrcaProfileId: 'local-cafe' })
  const bot = { id: 'purchaser', agent: 'codex', hostId: LOCAL_EXECUTION_HOST_ID }
  const draft = 'Explique la variation de B-13.'
  const prepareVariationAssistant = vi.fn(async () => ({ bot, draft }))
  const api = {
    prepareVariationAssistant,
    codexReadiness: async () => ({
      profileId: 'local-cafe',
      account: 'not_signed_in',
      runtime: { state: 'missing' }
    })
  } as unknown as NonNullable<Window['api']['pegolotti']>
  vi.stubGlobal('api', { pegolotti: api })
  const opened = vi.fn()
  render(
    <TooltipProvider>
      <ExplainPriceVariation
        priceAssistant={{ prepare: api.prepareVariationAssistant, onOpened: opened }}
        price={{
          supplierId: 'bullays',
          reference: 'B-13',
          name: 'Farine',
          unit: '1 kg',
          currency: 'EUR',
          amountCents: 295,
          previousAmountCents: 280,
          observedAt: '2026-11-01T09:00:00.000Z'
        }}
      />
    </TooltipProvider>
  )
  expect(prepareVariationAssistant).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button'))

  await waitFor(() => expect(opened).toHaveBeenCalledOnce())
  expect(prepareVariationAssistant).toHaveBeenCalledWith({
    profileId: 'local-cafe',
    supplierId: 'bullays',
    reference: 'B-13',
    observedAt: '2026-11-01T09:00:00.000Z'
  })
  expect(mocks.install).toHaveBeenCalledWith({
    agent: 'codex',
    runtimeId: null,
    target: { kind: 'local' }
  })
  expect(mocks.open).toHaveBeenCalledWith(
    bot,
    expect.objectContaining({ draft, requireChat: true, separateDraft: true }),
    undefined
  )
})

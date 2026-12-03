// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiTreasuryBudgetView } from '../../../../shared/pegolotti-treasury-budget'
import { PegolottiTreasury } from './PegolottiTreasury'
import { installFrenchPegolottiUi } from './pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

afterEach(cleanup)

const view = {
  status: 'recorded',
  profileId: 'local-test',
  version: 'b'.repeat(64),
  budget: {
    revision: 4,
    updatedAt: null,
    origin: 'gpt-archive',
    currency: 'EUR',
    settings: { availableAmount: 20, reserveAmount: 6, taxBasis: 'TTC' }
  }
} satisfies PegolottiTreasuryBudgetView

it.each([
  ['', null],
  ['0', 0],
  ['-3,25', -3.25]
])('transmits the declared amount %j as %j', async (input, expected) => {
  const save = vi.fn().mockResolvedValue(undefined)
  render(<PegolottiTreasury view={view} save={save} />)

  fireEvent.change(screen.getByRole('textbox', { name: 'Disponible déclaré (€ TTC)' }), {
    target: { value: input }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les montants' }))

  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      expectedRevision: 4,
      expectedView: 'b'.repeat(64),
      availableAmount: expected,
      reserveAmount: 6,
      commandId: expect.any(String)
    })
  )
})

it.each([
  [0, '0'],
  [null, '']
] as const)(
  'prefills a current proposed value %j and waits for the restaurant to record it',
  async (amount, text) => {
    const save = vi.fn().mockResolvedValue(undefined)
    render(
      <PegolottiTreasury
        view={view}
        save={save}
        proposal={{
          kind: 'treasury-budget-proposal',
          profileId: 'local-test',
          expectedView: 'b'.repeat(64),
          patch: { availableAmount: amount }
        }}
      />
    )
    expect(
      (screen.getByRole('textbox', { name: 'Disponible déclaré (€ TTC)' }) as HTMLInputElement)
        .value
    ).toBe(text)
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les montants' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        expectedRevision: 4,
        expectedView: 'b'.repeat(64),
        availableAmount: amount,
        reserveAmount: 6,
        commandId: expect.any(String)
      })
    )
  }
)

it('reopens with current amounts if the proposal was prepared for a different treasury version', () => {
  const save = vi.fn().mockResolvedValue(undefined)
  render(
    <PegolottiTreasury
      view={view}
      save={save}
      proposal={{
        kind: 'treasury-budget-proposal',
        profileId: 'local-test',
        expectedView: 'a'.repeat(64),
        patch: { availableAmount: 0, reserveAmount: 200 }
      }}
    />
  )
  expect(
    (screen.getByRole('textbox', { name: 'Disponible déclaré (€ TTC)' }) as HTMLInputElement).value
  ).toBe('20')
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les montants' }))
  expect(save).not.toHaveBeenCalled()
})

it('lets the restaurant confirm an explicit zero reserve while the available amount stays unknown', async () => {
  const save = vi.fn().mockResolvedValue(undefined)
  render(
    <PegolottiTreasury
      view={{ status: 'unconfigured', profileId: 'local-test', version: 'c'.repeat(64) }}
      save={save}
      proposal={{
        kind: 'treasury-budget-proposal',
        profileId: 'local-test',
        expectedView: 'c'.repeat(64),
        patch: { reserveAmount: 0 }
      }}
    />
  )
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les montants' }))
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      expectedRevision: 0,
      expectedView: 'c'.repeat(64),
      availableAmount: null,
      reserveAmount: 0,
      commandId: expect.any(String)
    })
  )
})

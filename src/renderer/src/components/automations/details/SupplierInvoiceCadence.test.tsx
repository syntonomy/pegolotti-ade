// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PegolottiInvoiceCadence } from '../../../../../shared/pegolotti'
import { SupplierInvoiceCadence } from './SupplierInvoiceCadence'

afterEach(cleanup)

it('keeps editing in Expert mode and submits only cadence changes within the connector limits', async () => {
  let cadence: PegolottiInvoiceCadence = {
    intervalSeconds: 120,
    maxPerHour: 4,
    minimumIntervalSeconds: 60,
    maximumPerHour: 4,
    nextDownloadAt: null
  }
  const invoiceCadence = vi.fn(async () => cadence)
  const setInvoiceCadence = vi.fn(
    async (_id: string, settings: { intervalSeconds: number; maxPerHour: number }) => {
      cadence = { ...cadence, ...settings }
      return cadence
    }
  )
  const api = { invoiceCadence, setInvoiceCadence, onSupplierChange: () => () => {} }
  const panel = render(<SupplierInvoiceCadence api={api} supplierId="bullays" expertMode={false} />)

  await screen.findByRole('heading')
  expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
  panel.rerender(<SupplierInvoiceCadence api={api} supplierId="bullays" expertMode />)
  const [interval, limit] = screen.getAllByRole('spinbutton')
  const save = screen.getByRole('button')
  fireEvent.change(interval!, { target: { value: '30' } })
  expect(save).toHaveProperty('disabled', true)
  fireEvent.change(interval!, { target: { value: '180' } })
  fireEvent.change(limit!, { target: { value: '5' } })
  expect(save).toHaveProperty('disabled', true)
  expect(setInvoiceCadence).not.toHaveBeenCalled()

  fireEvent.change(limit!, { target: { value: '3' } })
  fireEvent.click(save)
  await waitFor(() =>
    expect(setInvoiceCadence).toHaveBeenCalledExactlyOnceWith('bullays', {
      intervalSeconds: 180,
      maxPerHour: 3
    })
  )
})

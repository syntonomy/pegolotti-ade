// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import type { WebRuntimeSubscriptionCallbacks } from '../runtime/client/web-runtime-subscription-contract'
import { PegolottiWebActivityButton } from './PegolottiWebActivity'

const mock = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('./pegolotti-web-rpc', () => ({ callPegolottiWeb: mock.read }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  mock.read.mockReset()
})

it('receives live activity when the desktop comes back while the panel stays open', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  mock.read
    .mockRejectedValueOnce(new Error('Bureau hors ligne'))
    .mockResolvedValueOnce({ activityStreaming: true })
    .mockResolvedValueOnce({ activityStreaming: true })
  const streams: WebRuntimeSubscriptionCallbacks[] = []
  const subscribe = vi.fn<WebRuntimeClient['subscribe']>(async (_method, _params, callbacks) => {
    streams.push(callbacks)
    callbacks.onResponse({
      id: 'activity',
      ok: true,
      _meta: { runtimeId: 'restaurant' },
      result: {
        type: 'snapshot',
        activity: {
          metro: { status: 'running', expected: 332, saved: streams.length === 1 ? 9 : 12 },
          invoiceAnalysis: null,
          productReview: null
        }
      }
    })
    return { unsubscribe: vi.fn(), sendBinary: vi.fn() }
  })
  render(<PegolottiWebActivityButton client={{ subscribe } as unknown as WebRuntimeClient} />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Activité' }))
  })
  expect(screen.getByText('Le bureau ne répond plus.')).toBeTruthy()

  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  expect(screen.getByText('9 sur 332 factures enregistrées')).toBeTruthy()
  expect(screen.queryByText('Le bureau ne répond plus.')).toBeNull()

  act(() => streams[0]!.onClose?.())
  expect(screen.getByText('9 sur 332 factures enregistrées')).toBeTruthy()
  expect(screen.getByRole('dialog').querySelector('[data-activity-live="true"]')).toBeNull()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  expect(screen.getByText('12 sur 332 factures enregistrées')).toBeTruthy()
  act(() => streams[1]!.onError?.({ code: 'unauthorized', message: 'pairing revoked' }))
  expect(screen.queryByText('12 sur 332 factures enregistrées')).toBeNull()
})

it('shows the paired desktop counters and clears them when the connection changes', async () => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  mock.read.mockResolvedValueOnce({
    activity: {
      metro: { status: 'running', expected: 332, saved: 8 },
      supplierWork: [
        {
          supplierId: 'halal-food-service',
          supplierName: 'Halal Food Service',
          kind: 'catalogue',
          phase: 'running',
          progress: { count: 22, total: null, unit: 'reference' }
        }
      ],
      promotionResults: [
        {
          supplierId: 'bullays',
          supplierName: 'Bullay’s',
          check: {
            status: 'done',
            checkedAt: '2026-11-22T08:00:00.000Z',
            lastSuccessAt: '2026-11-22T08:00:00.000Z',
            coverage: 'partial',
            count: 0
          }
        },
        {
          supplierId: 'metro',
          supplierName: 'METRO',
          check: {
            status: 'failed',
            checkedAt: '2026-11-22T08:00:00.000Z',
            lastSuccessAt: '2026-11-21T08:00:00.000Z',
            coverage: 'listed',
            count: 8
          }
        }
      ],
      invoiceAnalysis: { supplierName: 'METRO', completed: 3, total: 8 },
      productReview: {
        ordersExamined: 13,
        discovered: 5,
        concluded: 2,
        incomplete: 1,
        ordersToCheck: 4,
        ordersWaitingForCatalogue: 6
      }
    }
  })
  const firstClient = {} as WebRuntimeClient
  const replacement = {} as WebRuntimeClient
  const view = render(<PegolottiWebActivityButton client={firstClient} />)
  expect(mock.read).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Activité' }))
  await screen.findByText('8 sur 332 factures enregistrées')
  expect(screen.getByText('Halal Food Service · Collecte du catalogue')).toBeTruthy()
  expect(screen.getByText('22 références parcourues')).toBeTruthy()
  expect(screen.getByText('3 sur 8 PDF analysés')).toBeTruthy()
  expect(screen.getByText('2 sur 5 dossiers conclus')).toBeTruthy()
  expect(screen.getByText('Commandes examinées · 13 sur 23')).toBeTruthy()
  expect(screen.getByText('6 commandes attendent leur catalogue')).toBeTruthy()
  expect(screen.getByText(/0 offres relevées · couverture partielle/)).toBeTruthy()
  expect(screen.getByText(/Dernier relevé interrompu · dernier résultat enregistré/)).toBeTruthy()
  expect(screen.queryByText(/8 offres relevées/)).toBeNull()

  mock.read.mockResolvedValueOnce({})
  view.rerender(<PegolottiWebActivityButton client={replacement} />)
  expect(screen.queryByText('8 sur 332 factures enregistrées')).toBeNull()
  expect(screen.queryByText('22 références parcourues')).toBeNull()
  expect(screen.queryByText(/0 offres relevées/)).toBeNull()
  expect(mock.read.mock.calls[0]![3].aborted).toBe(true)
  await screen.findByText('Le suivi d’activité est indisponible sur ce bureau.')
})

it('opens the records for the exact supplier reported by the desktop', async () => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  mock.read.mockResolvedValueOnce({
    activity: {
      metro: null,
      invoiceAnalysis: null,
      productReview: null,
      supplierWork: [
        {
          supplierId: 'halal-food-service',
          supplierName: 'Halal Food Service',
          kind: 'catalogue',
          phase: 'running'
        }
      ]
    }
  })
  const openRecord = vi.fn()
  render(<PegolottiWebActivityButton client={{} as WebRuntimeClient} onOpenRecord={openRecord} />)
  fireEvent.click(screen.getByRole('button', { name: 'Activité' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Ouvrir le catalogue' }))
  expect(openRecord).toHaveBeenCalledWith('catalogue', 'halal-food-service')
  expect(screen.queryByRole('dialog')).toBeNull()
})

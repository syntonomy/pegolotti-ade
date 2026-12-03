// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import type { WebRuntimeSubscriptionCallbacks } from '../runtime/client/web-runtime-subscription-contract'
import { PegolottiWebActivityButton } from './PegolottiWebActivity'
import { installFrenchPegolottiUi } from '../../components/pegolotti/pegolotti-ui-locale-test-fixture'

installFrenchPegolottiUi()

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

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PegolottiService } from './index'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierStorage } from './supplier-storage'

const account = 'restaurant-bound'
const pdf = new Uint8Array(Buffer.from('%PDF-1.7\n%%EOF'))

function metro(response: () => Response, remaining = 0): SupplierAdapter {
  return {
    id: 'metro',
    name: 'METRO',
    description: '',
    invoiceImport: 'portal',
    orderSource: 'invoice',
    async collect() {
      throw new Error('Unexpected catalogue collection')
    },
    async collectDocuments(_, context) {
      if (context.accountKey !== account || !context.invoiceBackfill) {
        throw new Error('The backfill must use the stored account')
      }
      const result = await context.downloadInvoice(async () => response(), 'metro-new-pdf')
      if (result?.status === 429) {
        return {
          invoices: [],
          invoiceBackfill: {
            expected: 1,
            saved: 0,
            remaining: 1,
            unavailable: 0,
            status: 'restricted',
            httpStatus: 429
          }
        }
      }
      if (result?.status === 503) {
        return {
          invoices: [],
          invoiceBackfill: {
            expected: 1,
            saved: 0,
            remaining: 1,
            unavailable: 0,
            status: 'temporary',
            httpStatus: 503
          }
        }
      }
      if (!result?.ok) {
        throw new Error('The fixture PDF was not read')
      }
      return {
        invoices: [
          {
            id: 'metro-new-pdf',
            number: 'METRO-1',
            issuedOn: '2026-11-18',
            totalCents: 395,
            currency: 'EUR',
            pdf: new Uint8Array(await result.arrayBuffer())
          }
        ],
        invoiceBackfill: {
          expected: 1 + remaining,
          saved: 1,
          remaining,
          unavailable: 0,
          status: remaining ? 'ready' : 'complete'
        }
      }
    }
  }
}

it('resumes an explicitly saved METRO backfill on startup and saves its PDF in supplier history', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-metro-backfill-restart-'))
  const supplier = metro(() => new Response(pdf))
  let service = new PegolottiService(root, [supplier])
  try {
    expect(service.metroInvoiceBackfill.read()).toBeNull()
    await expect(service.metroInvoiceBackfill.start()).rejects.toThrow('connexion METRO')
    const storage = new SupplierStorage(root, [supplier])
    storage.bindAccount('metro', account)
    const job = await service.metroInvoiceBackfill.start()
    expect(await service.metroInvoiceBackfill.start()).toEqual(job)
    service.stop()

    const reopened = new PegolottiService(root, [supplier])
    try {
      expect(await reopened.runSupplierCollection('metro', 'ordinary', 'scheduled')).toBeNull()
      await reopened.start()
      await vi.waitFor(() => {
        const resumed = reopened.metroInvoiceBackfill.read()
        expect(resumed).toMatchObject({
          jobId: job.jobId,
          status: 'complete',
          downloaded: 1,
          remaining: 0
        })
        expect(resumed?.updatedAt).toBe(resumed?.finishedAt)
      })
      expect(await reopened.supplierInvoiceDocument('metro', 'metro-new-pdf')).toEqual(pdf)
      expect(await reopened.readSupplierRunHistory('metro')).toMatchObject([
        { trigger: 'scheduled', invoiceCount: 1, priceCount: 0 }
      ])
      expect(await reopened.invoiceDownloads.read('metro')).toBeNull()
    } finally {
      reopened.stop()
    }
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

it('migrates an active METRO job and increases pace only as fresh PDFs are saved', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-metro-backfill-adaptive-'))
  const supplier = metro(() => new Response(pdf), 1)
  let service = new PegolottiService(root, [supplier])
  try {
    const storage = new SupplierStorage(root, [supplier])
    storage.bindAccount('metro', account)
    const job = await service.metroInvoiceBackfill.start()
    service.stop()
    storage.metroInvoiceBackfill.update({
      ...job,
      downloaded: 51,
      consecutiveSuccesses: undefined,
      intervalSeconds: undefined
    })
    service = new PegolottiService(root, [supplier])
    const migrated = await service.metroInvoiceBackfill.start()
    expect(migrated).toMatchObject({
      jobId: job.jobId,
      startedAt: job.startedAt,
      downloaded: 51,
      consecutiveSuccesses: 8,
      intervalSeconds: 12
    })

    service.stop()
    storage.metroInvoiceBackfill.update({ ...migrated, consecutiveSuccesses: 19 })
    service = new PegolottiService(root, [supplier])
    await service.start()
    await vi.waitFor(() => {
      expect(service.metroInvoiceBackfill.read()).toMatchObject({
        status: 'running',
        downloaded: 52,
        consecutiveSuccesses: 20,
        intervalSeconds: 8
      })
    })
    expect(await service.supplierInvoiceDocument('metro', 'metro-new-pdf')).toEqual(pdf)
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

it('drops the accelerated METRO pace after a temporary portal interruption', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-metro-backfill-temporary-'))
  const supplier = metro(
    () => new Response(null, { status: 503, headers: { 'Retry-After': '360' } })
  )
  let service = new PegolottiService(root, [supplier])
  try {
    const storage = new SupplierStorage(root, [supplier])
    storage.bindAccount('metro', account)
    const job = await service.metroInvoiceBackfill.start()
    service.stop()
    storage.metroInvoiceBackfill.update({
      ...job,
      downloaded: 51,
      consecutiveSuccesses: 40,
      intervalSeconds: 6
    })
    service = new PegolottiService(root, [supplier])
    await service.start()
    await vi.waitFor(() => {
      expect(service.metroInvoiceBackfill.read()).toMatchObject({
        status: 'running',
        reason: 'temporary-unavailable',
        httpStatus: 503,
        downloaded: 51,
        consecutiveSuccesses: 0,
        intervalSeconds: 18
      })
    })
    expect(service.metroInvoiceBackfill.read()?.nextRunAt).toEqual(
      (await service.invoiceDownloads.readMetroBackfill()).portalPauseUntil
    )
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

it('records a METRO restriction durably and leaves the work stopped on restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-metro-backfill-restricted-'))
  const supplier = metro(
    () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
  )
  let service = new PegolottiService(root, [supplier])
  try {
    new SupplierStorage(root, [supplier]).bindAccount('metro', account)
    await service.start()
    const job = await service.metroInvoiceBackfill.start()
    await vi.waitFor(() => {
      expect(service.metroInvoiceBackfill.read()).toMatchObject({
        jobId: job.jobId,
        status: 'blocked',
        reason: 'portal-restricted',
        httpStatus: 429,
        remaining: 1,
        downloaded: 0,
        nextRunAt: null
      })
    })
    expect((await service.invoiceDownloads.readMetroBackfill()).portalPauseUntil).not.toBeNull()
    service.stop()

    const reopened = new PegolottiService(root, [supplier])
    try {
      await reopened.start()
      expect(reopened.metroInvoiceBackfill.read()).toMatchObject({
        jobId: job.jobId,
        status: 'blocked'
      })
      expect(await reopened.readSupplierRunHistory('metro')).toMatchObject([{ invoiceCount: 0 }])
    } finally {
      reopened.stop()
    }
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

it('persists cancellation requested while the backfill is still starting', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-metro-start-cancel-'))
  const supplier = metro(() => new Response(pdf))
  const storage = new SupplierStorage(root, [supplier])
  storage.bindAccount('metro', account)
  const service = new PegolottiService(root, [supplier])
  try {
    const starting = service.metroInvoiceBackfill.start()
    const cancelling = service.metroInvoiceBackfill.cancel()
    await expect(starting).resolves.toMatchObject({ status: 'running' })
    await expect(cancelling).resolves.toMatchObject({ status: 'cancelled' })
    service.stop()
    const reopened = new PegolottiService(root, [supplier])
    try {
      await reopened.ready
      expect(reopened.metroInvoiceBackfill.read()).toMatchObject({ status: 'cancelled' })
    } finally {
      reopened.stop()
    }
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

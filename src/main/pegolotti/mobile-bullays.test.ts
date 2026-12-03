import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { PegolottiService } from './index'
import type { RpcContext } from '../runtime/rpc/core'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { MOBILE_RPC_METHOD_ROUTES } from '../runtime/rpc/server/runtime-rpc-mobile-method-routing'
import {
  bindPegolottiMobileSuppliers,
  PEGOLOTTI_MOBILE_METHODS
} from '../runtime/rpc/methods/pegolotti-mobile'

it('allows a paired browser to read only the documents of its profile and requested supplier', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-mobile-test-'))
  const pdf = Buffer.alloc(196_608 + 5, 0x42)
  pdf.write('%PDF-')
  const firstId = 'connector-1000000000000000'
  const secondId = 'connector-2000000000000000'
  const service = new PegolottiService(root, [
    {
      id: firstId,
      name: 'Fournisseur A',
      description: '',
      collect: async () => ({
        prices: [
          {
            reference: 'A1',
            name: 'Farine',
            unit: 'kg',
            amountCents: 200,
            sourceUrl: 'https://example.test/private'
          }
        ],
        invoices: [
          { id: 'facture-9', number: 'F-9', issuedOn: null, totalCents: null, currency: 'EUR', pdf }
        ]
      })
    },
    {
      id: secondId,
      name: 'Fournisseur B',
      description: '',
      invoiceImport: 'manual',
      collect: async () => ({
        prices: [{ reference: 'B1', name: 'Haricots', unit: 'kg', amountCents: 400 }],
        invoices: []
      })
    }
  ])
  try {
    await service.sync(firstId)
    await service.sync(secondId)
    const manualPdf = Buffer.from('%PDF-1.4\n%%EOF\n')
    expect(
      await (
        await service.importManualInvoices(secondId, [
          { fileName: 'facture-10.pdf', pdf: manualPdf }
        ])
      ).imported
    ).toBe(1)
    const manualInvoice = (await service.snapshot()).invoices.find(
      ({ supplierId }) => supplierId === secondId
    )
    if (!manualInvoice) {
      throw new Error('La facture PDF de test est introuvable.')
    }
    const runtime = { getRuntimeId: () => 'desktop' } as RpcContext['runtime']
    bindPegolottiMobileSuppliers(runtime, () => service, 'restaurant')
    const rpc = new RpcDispatcher({ runtime, methods: PEGOLOTTI_MOBILE_METHODS })
    const phone = { callerScope: { kind: 'mobile' as const }, pairedDeviceId: 'phone' }
    const web = {
      ...phone,
      callerScope: { kind: 'mobile', pegolottiWeb: true, pegolottiWebProfileId: 'restaurant' }
    } as const
    const wrongProfile = {
      ...web,
      callerScope: { ...web.callerScope, pegolottiWebProfileId: 'other' }
    } as const
    const overview = (supplierId: string) => ({
      id: 'overview',
      authToken: '',
      method: 'pegolotti.web.supplier.overview',
      params: { supplierId }
    })
    const download = (supplierId: string, invoiceId: string, offset = 0) => ({
      id: 'download',
      authToken: '',
      method: 'pegolotti.web.supplier.invoicePdf',
      params: { supplierId, invoiceId, offset }
    })
    for (const request of [overview(firstId), download(firstId, 'facture-9')]) {
      expect(MOBILE_RPC_METHOD_ROUTES.get(request.method)).toBe('paired-desktop')
      for (const scope of [undefined, phone, wrongProfile]) {
        expect(await rpc.dispatch(request, scope)).toMatchObject({
          ok: false,
          error: { code: 'forbidden' }
        })
      }
    }
    const response = await rpc.dispatch(overview(firstId), web)
    expect(response).toMatchObject({
      ok: true,
      result: { prices: [{ reference: 'A1' }], invoices: [{ id: 'facture-9' }] }
    })
    expect(JSON.stringify(response)).not.toMatch(/example\.test/)
    expect(await rpc.dispatch(overview(secondId), web)).toMatchObject({
      ok: true,
      result: { prices: [{ reference: 'B1' }], invoices: [{ number: 'facture-10.pdf' }] }
    })
    expect(await rpc.dispatch(download(secondId, 'facture-9'), web)).toMatchObject({ ok: false })
    expect(await rpc.dispatch(download(firstId, manualInvoice.id), web)).toMatchObject({
      ok: false
    })
    expect(await rpc.dispatch(download(firstId, 'facture-9', pdf.length), web)).toMatchObject({
      ok: false
    })
    const first = await rpc.dispatch(download(firstId, 'facture-9'), web)
    const last = await rpc.dispatch(download(firstId, 'facture-9', 196_608), web)
    if (!first.ok || !last.ok) {
      throw new Error('La facture de test n’a pas été téléchargée intégralement.')
    }
    expect(first.result).toMatchObject({ byteLength: 196_613, offset: 0, nextOffset: 196_608 })
    expect(last.result).toMatchObject({ offset: 196_608, nextOffset: null, data: 'QkJCQkI=' })
    expect(
      Buffer.concat(
        [first, last].map(({ result }) => Buffer.from((result as { data: string }).data, 'base64'))
      )
    ).toEqual(pdf)
    expect(await rpc.dispatch(download(secondId, manualInvoice.id), web)).toMatchObject({
      ok: true,
      result: { nextOffset: null, data: 'JVBERi0xLjQKJSVFT0YK' }
    })
  } finally {
    service.stop()
    await rm(root, { recursive: true, force: true })
  }
})

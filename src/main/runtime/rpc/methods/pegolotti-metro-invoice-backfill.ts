import type { PegolottiService } from '../../../pegolotti'
import { defineMethod, type RpcContext } from '../core'

type Backfill = PegolottiService['metroInvoiceBackfill']
const desktopBackfills = new WeakMap<RpcContext['runtime'], () => Backfill>()

export function bindPegolottiMetroInvoiceBackfill(
  runtime: RpcContext['runtime'],
  readBackfill: () => Backfill
): void {
  desktopBackfills.set(runtime, readBackfill)
}

function backfill(context: RpcContext): Backfill {
  if (context.caller?.kind !== 'desktop' || context.plugin) {
    throw Object.assign(new Error('Ouvrez Pegolotti pour gérer le rattrapage METRO.'), {
      code: 'forbidden'
    })
  }
  const read = desktopBackfills.get(context.runtime)
  if (!read) {
    throw new Error('Les factures METRO sont indisponibles sur ce bureau.')
  }
  return read()
}

export const PEGOLOTTI_METRO_INVOICE_BACKFILL_METHODS = [
  defineMethod({
    name: 'pegolotti.metroInvoiceBackfill.start',
    permission: 'workspace',
    params: null,
    handler: (_params, context) => backfill(context).start()
  }),
  defineMethod({
    name: 'pegolotti.metroInvoiceBackfill.status',
    permission: 'workspace',
    params: null,
    handler: (_params, context) => backfill(context).read()
  }),
  defineMethod({
    name: 'pegolotti.metroInvoiceBackfill.cancel',
    permission: 'workspace',
    params: null,
    handler: (_params, context) => backfill(context).cancel()
  })
] as const

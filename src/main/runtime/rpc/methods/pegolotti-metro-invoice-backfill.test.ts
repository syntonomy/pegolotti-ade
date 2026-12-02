import { expect, it } from 'vitest'
import { DESKTOP_RPC_CALLER, LOCAL_CLI_RPC_CALLER } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import {
  bindPegolottiMetroInvoiceBackfill,
  PEGOLOTTI_METRO_INVOICE_BACKFILL_METHODS
} from './pegolotti-metro-invoice-backfill'

it('requires the local desktop before accessing the METRO backfill', () => {
  const runtime = {} as RpcContext['runtime']
  bindPegolottiMetroInvoiceBackfill(runtime, () => {
    throw new Error('active profile reached')
  })
  for (const method of PEGOLOTTI_METRO_INVOICE_BACKFILL_METHODS) {
    const localAgent = { runtime, caller: LOCAL_CLI_RPC_CALLER } as RpcContext
    const pairedDevice = {
      runtime,
      caller: { kind: 'paired-device', deviceId: 'phone' }
    } as RpcContext
    const desktop = { runtime, caller: DESKTOP_RPC_CALLER } as RpcContext
    expect(() => method.handler(undefined, localAgent)).toThrow('Ouvrez Pegolotti')
    expect(() => method.handler(undefined, pairedDevice)).toThrow('Ouvrez Pegolotti')
    expect(() => method.handler(undefined, desktop)).toThrow('active profile reached')
  }
})

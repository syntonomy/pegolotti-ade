import { unwrapRuntimeRpcResult } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'

export async function callPegolottiWeb(
  client: WebRuntimeClient,
  method: string,
  params: unknown,
  signal?: AbortSignal
): Promise<unknown> {
  return unwrapRuntimeRpcResult(await client.call(method, params, { signal, timeoutMs: 15_000 }))
}

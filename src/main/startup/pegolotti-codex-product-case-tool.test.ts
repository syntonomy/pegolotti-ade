import { expect, it, vi } from 'vitest'
import { pegolottiCodexProductCaseTool } from './pegolotti-codex-product-case-tool'

it('accepts one well-formed conclusion from the declared conversation and lease', async () => {
  const origin = { sessionId: 'products-review', workspaceId: 'products', fence: 4 }
  const record = vi.fn(async () => ({ success: true, text: 'receipt-1' }))
  const recordValidationVeto = vi.fn(async () => true)
  const resolve = pegolottiCodexProductCaseTool((session) =>
    session.sessionId === origin.sessionId ? { conclude: record, recordValidationVeto } : undefined
  )
  expect(resolve({ ...origin, sessionId: 'products-home' })).toBeUndefined()
  const tool = resolve(origin)!
  const abort = new AbortController()
  const call = {
    ...origin,
    acquisitionGeneration: 'writer-4',
    threadId: 'products-thread',
    turnId: 'actual-turn',
    callId: 'review-conclusion',
    signal: abort.signal,
    arguments: {
      supplierId: 'metro',
      caseId: 'a'.repeat(64),
      evidenceRevision: 'b'.repeat(64),
      outcome: { kind: 'insufficient-evidence', reason: 'Deux variantes ont le même identifiant.' }
    }
  }
  await expect(tool.invoke({ ...call, fence: 3 })).resolves.toMatchObject({ success: false })
  await expect(tool.invoke({ ...call, workspaceId: 'other' })).resolves.toMatchObject({
    success: false
  })
  await expect(
    tool.invoke({ ...call, arguments: { ...call.arguments, evidenceRevision: 'latest' } })
  ).resolves.toMatchObject({ success: false })
  const oversized = {
    ...call,
    callId: 'invalid-note',
    arguments: {
      ...call.arguments,
      outcome: { kind: 'insufficient-evidence', reason: ` ${'A'.repeat(2001)} ` }
    }
  }
  await expect(tool.invoke({ ...oversized, fence: 3 })).resolves.toMatchObject({ success: false })
  expect(recordValidationVeto).not.toHaveBeenCalled()
  await expect(tool.invoke(oversized)).resolves.toEqual({
    success: false,
    text: 'Arguments refusés, corrige-les puis rappelle cet outil :\n- outcome.reason : 2001 caractères, maximum 2000'
  })
  expect(recordValidationVeto).toHaveBeenCalledExactlyOnceWith(
    { supplierId: 'metro', caseId: 'a'.repeat(64), evidenceRevision: 'b'.repeat(64) },
    oversized,
    [
      expect.objectContaining({
        path: 'outcome.reason',
        code: 'too_big',
        maximum: 2000,
        length: 2001
      })
    ]
  )
  expect(record).not.toHaveBeenCalled()
  await expect(tool.invoke(call)).resolves.toEqual({ success: true, text: 'receipt-1' })
  expect(record).toHaveBeenCalledWith(call.arguments, call)
  abort.abort()
  await expect(tool.invoke(call)).resolves.toMatchObject({ success: false })
  expect(record).toHaveBeenCalledTimes(1)
})

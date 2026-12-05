import * as z from 'zod'
import { pegolottiAiReportSchema } from '../../../src/shared/pegolotti-ai-report'
import { pegolottiAiReportEndpoint } from './ai-report-endpoint'

const receiptSchema = z.strictObject({ receiptId: z.uuid() })

export type AiContentReportInput = {
  description: string
  includeExcerpt: boolean
  excerpt: string
}

export type AiContentReportResult =
  | { ok: true; receiptId: string }
  | { ok: false; reason: 'invalid' | 'rate_limited' | 'unavailable' | 'unconfirmed' }

export async function submitAiContentReport(
  input: AiContentReportInput,
  signal: AbortSignal,
  fetchImpl: (url: string, init: RequestInit) => Promise<Response> = fetch
): Promise<AiContentReportResult> {
  const report = pegolottiAiReportSchema.safeParse({
    description: input.description,
    ...(input.includeExcerpt ? { excerpt: input.excerpt } : {})
  })
  if (!report.success) {
    return { ok: false, reason: 'invalid' }
  }
  if (!pegolottiAiReportEndpoint) {
    return { ok: false, reason: 'unavailable' }
  }
  if (signal.aborted) {
    return { ok: false, reason: 'unconfirmed' }
  }
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(abort, 10000)
  try {
    const response = await fetchImpl(pegolottiAiReportEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      body: JSON.stringify(report.data),
      signal: controller.signal
    })
    if (response.status === 400 || response.status === 413) {
      return { ok: false, reason: 'invalid' }
    }
    if (response.status === 429) {
      return { ok: false, reason: 'rate_limited' }
    }
    if (response.status === 503) {
      return { ok: false, reason: 'unavailable' }
    }
    if (response.status !== 201) {
      return { ok: false, reason: 'unconfirmed' }
    }
    const receipt = receiptSchema.safeParse(await response.json())
    return receipt.success
      ? { ok: true, receiptId: receipt.data.receiptId }
      : { ok: false, reason: 'unconfirmed' }
  } catch {
    return { ok: false, reason: 'unconfirmed' }
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

import { afterEach, expect, it, vi } from 'vitest'

const configuration = vi.hoisted((): { endpoint: string | null } => ({
  endpoint: 'https://support.syntonomy.example/api/ai-reports'
}))
vi.mock('./ai-report-endpoint', () => ({
  get pegolottiAiReportEndpoint() {
    return configuration.endpoint
  }
}))

import { submitAiContentReport } from './submit-ai-content-report'

afterEach(() => {
  configuration.endpoint = 'https://support.syntonomy.example/api/ai-reports'
})

it('sends only manually chosen fields and omits the excerpt until it is explicitly included', async () => {
  const fetchImpl = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockImplementation(
      async () =>
        new Response('{"receiptId":"43801fcf-2f57-4ed8-bdcb-47808a6ef80c"}', { status: 201 })
    )
  const input = {
    description: '  Fictitious incorrect answer  ',
    excerpt: '  Chosen fictional excerpt  ',
    includeExcerpt: false,
    conversation: 'Private content that must stay local',
    file: '/private/invoice.pdf',
    hostId: 'private-computer'
  }
  expect(await submitAiContentReport(input, new AbortController().signal, fetchImpl)).toEqual({
    ok: true,
    receiptId: '43801fcf-2f57-4ed8-bdcb-47808a6ef80c'
  })
  expect(JSON.parse(String(fetchImpl.mock.calls[0]![1].body))).toEqual({
    description: 'Fictitious incorrect answer'
  })
  expect(fetchImpl.mock.calls[0]![1]).toMatchObject({
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error'
  })
  await submitAiContentReport(
    { ...input, includeExcerpt: true },
    new AbortController().signal,
    fetchImpl
  )
  expect(JSON.parse(String(fetchImpl.mock.calls[1]![1].body))).toEqual({
    description: 'Fictitious incorrect answer',
    excerpt: 'Chosen fictional excerpt'
  })
})

it('does not contact an unconfigured endpoint or send a cancelled report', async () => {
  const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
  const input = { description: 'Fictitious report', excerpt: '', includeExcerpt: false }
  configuration.endpoint = null
  expect(await submitAiContentReport(input, new AbortController().signal, fetchImpl)).toEqual({
    ok: false,
    reason: 'unavailable'
  })
  configuration.endpoint = 'https://support.syntonomy.example/api/ai-reports'
  const controller = new AbortController()
  controller.abort()
  expect(await submitAiContentReport(input, controller.signal, fetchImpl)).toEqual({
    ok: false,
    reason: 'unconfirmed'
  })
  expect(fetchImpl).not.toHaveBeenCalled()
})

it('confirms delivery only for a valid created receipt and retains server refusal semantics', async () => {
  const input = { description: 'Fictitious report', excerpt: '', includeExcerpt: false }
  const refused = [
    { status: 400, reason: 'invalid' },
    { status: 413, reason: 'invalid' },
    { status: 429, reason: 'rate_limited' },
    { status: 503, reason: 'unavailable' },
    { status: 500, reason: 'unconfirmed' },
    { status: 200, reason: 'unconfirmed' },
    { status: 201, reason: 'unconfirmed' }
  ]
  for (const response of refused) {
    expect(
      await submitAiContentReport(
        input,
        new AbortController().signal,
        async () => new Response('{}', { status: response.status })
      )
    ).toEqual({ ok: false, reason: response.reason })
  }
  expect(
    await submitAiContentReport(input, new AbortController().signal, async () => {
      throw new Error('offline')
    })
  ).toEqual({ ok: false, reason: 'unconfirmed' })
})

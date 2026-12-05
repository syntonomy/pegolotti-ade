import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { RpcClientProvider } from '../../transport/connection/client-context.web'
import {
  createFakeBridgePortPair,
  disposeBridgePortPair
} from '../../mobile-web-shell/bridge/test-support/bridge-port-pair-test-harness'
import { createNativeAiContentReportServer } from './native-ai-content-report'
import { useAiContentReport } from './use-ai-content-report.web'

const configuration = vi.hoisted(() => ({
  endpoint: 'https://support.syntonomy.example/api/ai-reports'
}))
vi.mock('../../ai-report/ai-report-endpoint', () => ({
  get pegolottiAiReportEndpoint() {
    return configuration.endpoint
  }
}))

afterEach(() => vi.unstubAllGlobals())

async function reportPage(granted = true) {
  const server = createNativeAiContentReportServer()
  const pair = createFakeBridgePortPair({
    routeGrants: granted ? ['native.aireport.submit'] : [],
    serveNativeVerb: (_verb, params) => server.serve(params)
  })
  await pair.flush()
  let submit: ReturnType<typeof useAiContentReport> | undefined
  function Screen() {
    submit = useAiContentReport()
    return null
  }
  let tree: ReactTestRenderer | undefined
  await act(async () => {
    tree = create(
      <RpcClientProvider client={pair.client}>
        <Screen />
      </RpcClientProvider>
    )
  })
  if (!submit) {
    throw new Error('The report page did not mount')
  }
  return {
    submit,
    pair,
    server,
    close: async () => {
      await act(async () => tree?.unmount())
      server.dispose()
      await disposeBridgePortPair(pair)
    }
  }
}

it('sends the chosen report through the native bridge and returns its created receipt', async () => {
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response('{"receiptId":"43801fcf-2f57-4ed8-bdcb-47808a6ef80c"}', { status: 201 })
    )
  vi.stubGlobal('fetch', fetchImpl)
  const page = await reportPage()
  try {
    const result = await page.submit(
      {
        description: '  Fictitious mobile report  ',
        excerpt: 'Unselected content must stay on the phone',
        includeExcerpt: false
      },
      new AbortController().signal
    )
    expect(result).toEqual({ ok: true, receiptId: '43801fcf-2f57-4ed8-bdcb-47808a6ef80c' })
    expect(
      page.pair
        .readToShell()
        .flatMap((frame) =>
          frame.type === 'request' ? [{ method: frame.method, params: frame.params }] : []
        )
    ).toEqual([
      { method: 'native.aireport.submit', params: { description: 'Fictitious mobile report' } }
    ])
    expect(page.pair.rpc.requests).toEqual([])
  } finally {
    await page.close()
  }
})

it('refuses reporting on an older shell instead of fetching from the protected document', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new Error('An ungranted or malformed report must never use HTTPS')
  })
  const page = await reportPage(false)
  try {
    expect(
      await page.submit(
        { description: 'Fictitious mobile report', excerpt: '', includeExcerpt: false },
        new AbortController().signal
      )
    ).toEqual({ ok: false, reason: 'unavailable' })
  } finally {
    await page.close()
  }
})

it('rejects a page-supplied destination before native transmission', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new Error('An ungranted or malformed report must never use HTTPS')
  })
  const page = await reportPage()
  try {
    await expect(
      page.pair.client.callNativeVerb('native.aireport.submit', {
        description: 'Fictitious mobile report',
        url: 'https://another-destination.example/report'
      })
    ).rejects.toMatchObject({ code: 'native_verb_params' })
    expect(page.pair.rpc.requests).toEqual([])
  } finally {
    await page.close()
  }
})

it('preserves a native receiver refusal instead of confirming the report', async () => {
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }))
  const page = await reportPage()
  try {
    expect(
      await page.submit(
        { description: 'Fictitious mobile report', excerpt: '', includeExcerpt: false },
        new AbortController().signal
      )
    ).toEqual({ ok: false, reason: 'unavailable' })
  } finally {
    await page.close()
  }
})

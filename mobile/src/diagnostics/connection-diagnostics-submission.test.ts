import { afterEach, expect, it, vi } from 'vitest'

const configuration = vi.hoisted(() => {
  const value: { endpoint?: string } = {}
  return value
})
vi.mock('expo-constants', () => ({
  default: {
    get expoConfig() {
      return { extra: { pegolottiDiagnosticsEndpoint: configuration.endpoint } }
    }
  }
}))

import { submitConnectionDiagnostics } from './connection-diagnostics-submission'

afterEach(() => {
  delete configuration.endpoint
})

it('keeps a requested report local until an explicit non-upstream HTTPS destination is configured', async () => {
  const fetchImpl = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValue(new Response(null, { status: 204 }))
  const submission = { report: 'Fictitious redacted report', platform: 'ios', appVersion: '1.0.0' }
  for (const endpoint of [
    undefined,
    'https://orca.dev/v1/feedback',
    'https://orca.dev./v1/feedback',
    'https://relay.onorca.dev/feedback',
    'http://support.syntonomy.example/diagnostics'
  ]) {
    configuration.endpoint = endpoint
    expect(await submitConnectionDiagnostics(submission, fetchImpl)).toMatchObject({ ok: false })
  }
  expect(fetchImpl).not.toHaveBeenCalled()

  configuration.endpoint = 'https://support.syntonomy.example/diagnostics'
  expect(await submitConnectionDiagnostics(submission, fetchImpl)).toEqual({ ok: true })
  expect(fetchImpl).toHaveBeenCalledWith(
    'https://support.syntonomy.example/diagnostics',
    expect.objectContaining({ method: 'POST' })
  )
})

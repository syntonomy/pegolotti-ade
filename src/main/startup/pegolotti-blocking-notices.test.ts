import { describe, expect, it, vi } from 'vitest'
import {
  createPegolottiBlockingNotices,
  pegolottiConnectorBlocking
} from './pegolotti-blocking-notices'

vi.mock('../i18n/main-i18n', () => ({
  translateMain: (_key: string, fallback: string) => fallback
}))

describe('createPegolottiBlockingNotices', () => {
  it('notifies once per blocking state and again for a later block', () => {
    const publish = createPegolottiBlockingNotices()
    const notify = vi.fn()
    const blocked = (since: number) =>
      pegolottiConnectorBlocking('https://www.bullays.fr', 'ai-configuration-required', since)
    publish(notify, 'p1:connector:bullays', blocked(1_000))
    publish(notify, 'p1:connector:bullays', blocked(1_000))
    expect(notify).toHaveBeenCalledTimes(1)
    publish(notify, 'p1:connector:bullays', blocked(9_000))
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('journals each agent stop once and closes it when no subject still holds it', () => {
    const events: unknown[] = []
    const publish = createPegolottiBlockingNotices(() => (event) => events.push(event))
    const notify = vi.fn()
    const sharing = (origin: string) =>
      pegolottiConnectorBlocking(origin, 'ai-configuration-required', 1_000)
    publish(notify, 'p1:products', { kind: 'ai-usage-limit', resetsAt: Date.UTC(2026, 11, 13, 14) })
    publish(notify, 'p1:connector:a', sharing('https://a.example'))
    publish(notify, 'p1:connector:b', sharing('https://b.example'))
    publish(notify, 'p1:connector:a', null)
    publish(notify, 'p1:connector:b', null)
    expect(events).toEqual([
      { code: 'agent-usage-limit', operation: 'agent', retryAt: '2026-12-13T14:00:00.000Z' },
      { code: 'agent-sharing-required', operation: 'agent' },
      { code: 'agent-sharing-required', operation: 'agent' },
      { succeeded: ['agent'], startedAt: expect.any(String), codes: ['agent-sharing-required'] }
    ])
  })

  it('after a restart, lets only the owner of a stop close it, within its own profile', () => {
    const events: unknown[] = []
    const publish = createPegolottiBlockingNotices(() => (event) => events.push(event))
    const notify = vi.fn()
    publish(
      notify,
      'p1:connector:b',
      pegolottiConnectorBlocking('https://b.example', 'app-correction-required', 1_000)
    )
    publish(notify, 'p1:connector:a', null)
    publish(notify, 'p1:products', { kind: 'ai-usage-limit', resetsAt: null })
    publish(notify, 'p2:products', null)
    expect(events).toEqual([
      { code: 'agent-app-correction', operation: 'agent' },
      { succeeded: ['agent'], startedAt: expect.any(String), codes: ['agent-recovery-paused'] },
      { code: 'agent-usage-limit', operation: 'agent' },
      { succeeded: ['agent'], startedAt: expect.any(String), codes: ['agent-usage-limit'] }
    ])
  })

  it('after a restart, keeps a stop that a stored pause of another connector still holds', () => {
    const events: unknown[] = []
    const publish = createPegolottiBlockingNotices(() => (event) => events.push(event))
    publish(vi.fn(), 'p1:connector:a', null, {}, ['agent-app-correction'])
    expect(events).toEqual([
      { succeeded: ['agent'], startedAt: expect.any(String), codes: ['agent-recovery-paused'] }
    ])
  })
})

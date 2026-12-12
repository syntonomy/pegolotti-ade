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
})

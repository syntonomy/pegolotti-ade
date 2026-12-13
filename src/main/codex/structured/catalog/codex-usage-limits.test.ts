import { expect, it } from 'vitest'
import { CodexUsageLimits } from './codex-usage-limits'

const rejection = (message: string) => ({
  error: { message, codexErrorInfo: 'usageLimitExceeded', additionalDetails: null }
})

it('takes the reset stated in the provider message when no usage report gave one', () => {
  const limits = new CodexUsageLimits(() => new Date(2026, 11, 13, 17, 45).getTime())
  const failure = limits.failure(
    rejection(
      'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 19th, 2026 5:02 AM.'
    )
  )
  expect(failure).toMatchObject({
    kind: 'usageLimitReached',
    usageLimit: { resetsAt: new Date(2026, 11, 19, 5, 2).getTime() }
  })
  expect(
    limits.failure(rejection('You’ve hit your usage limit. Try again at Dec 13th, 2026 12:30 PM.'))
  ).toMatchObject({ usageLimit: { resetsAt: new Date(2026, 11, 13, 12, 30).getTime() } })
})

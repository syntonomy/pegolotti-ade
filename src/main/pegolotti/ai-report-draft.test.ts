import { describe, expect, it } from 'vitest'
import { pegolottiAiReportDraft } from './ai-report-draft'

describe('Pegolotti manual AI report draft', () => {
  it('keeps pasted header-like content inside the encoded body', () => {
    const url = new URL(
      pegolottiAiReportDraft(
        {
          description: 'Incorrect result &bcc=other@example.invalid\r\nTo: other@example.invalid',
          excerpt: 'Fictional answer: 12 < 15'
        },
        'AI report'
      )
    )
    expect(url.protocol).toBe('mailto:')
    expect(url.pathname).toBe('welcome@syntonomy.com')
    expect([...url.searchParams.keys()]).toEqual(['subject', 'body'])
    expect(url.searchParams.get('body')).toBe(
      'Incorrect result &bcc=other@example.invalid\r\nTo: other@example.invalid\n\nFictional answer: 12 < 15'
    )
  })

  it('refuses recipient, attachment and oversized input instead of opening a broader mail request', () => {
    expect(() =>
      pegolottiAiReportDraft({ description: 'Example', to: 'other@example.invalid' }, 'AI report')
    ).toThrow()
    expect(() =>
      pegolottiAiReportDraft(
        { description: 'Example', attachment: '/private/invoice.pdf' },
        'AI report'
      )
    ).toThrow()
    expect(() => pegolottiAiReportDraft({ description: 'x'.repeat(1001) }, 'AI report')).toThrow()
  })
})

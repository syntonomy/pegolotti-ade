import { z } from 'zod'

const reportInput = z.strictObject({
  description: z.string().trim().min(1).max(1000),
  excerpt: z.string().trim().max(1000).optional()
})

export function pegolottiAiReportDraft(input: unknown, subject: string): string {
  const report = reportInput.parse(input)
  const body = [report.description, report.excerpt].filter(Boolean).join('\n\n')
  return `mailto:welcome@syntonomy.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

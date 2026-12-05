import { pegolottiAiReportSchema } from '../../shared/pegolotti-ai-report'

export function pegolottiAiReportDraft(input: unknown, subject: string): string {
  const report = pegolottiAiReportSchema.parse(input)
  const body = [report.description, report.excerpt].filter(Boolean).join('\n\n')
  return `mailto:welcome@syntonomy.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

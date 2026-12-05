import { submitAiContentReport } from '../../ai-report/submit-ai-content-report'

export function useAiContentReport(): typeof submitAiContentReport {
  return submitAiContentReport
}

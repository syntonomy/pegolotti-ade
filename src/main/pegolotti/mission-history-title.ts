import { translateMain } from '../i18n/main-i18n'

/** Owner-facing title for a task whose stored title is an orchestration or maintenance label. */
export function missionHistoryTitle(title: string): string {
  if (title === 'New messages') {
    return translateMain(
      'pegolotti.missionHistory.followUpTitle',
      'Read the new messages from the team'
    )
  }
  if (/^Incident \S+ · \S+$/.test(title)) {
    return translateMain(
      'pegolotti.missionHistory.incidentTitle',
      'Diagnose a fault found by Pegolotti'
    )
  }
  return title
}

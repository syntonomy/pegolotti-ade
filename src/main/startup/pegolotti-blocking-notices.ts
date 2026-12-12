import { formatUsageLimitResetClock } from '../../shared/agent-session/failures/agent-session-usage-limit'
import { translateMain } from '../i18n/main-i18n'
import { PEGOLOTTI_APP_CORRECTION_CODE } from '../../shared/pegolotti-agent-app-integrity'
import type { OwnerNotice } from '../runtime/push/notifications/runtime-mobile-notification-controller'

type ConnectorBlockingKind =
  | 'ai-sharing'
  | 'agent-question'
  | 'recovery-abandoned'
  | 'app-correction'
type SupplierBlockingKind = ConnectorBlockingKind | 'supplier-login'

/** `since` tells a new block of a connector task from the one already announced. */
export type PegolottiBlocking =
  | { kind: 'ai-usage-limit'; resetsAt: number | null }
  | { kind: SupplierBlockingKind; origin: string; since: number }

type NoticeTarget = Pick<OwnerNotice, 'worktreeId' | 'paneKey'>

const CONNECTOR_BLOCKING_CODES: Record<string, ConnectorBlockingKind> = {
  'ai-configuration-required': 'ai-sharing',
  'agent-question-unanswered': 'agent-question',
  'recovery-engine-check-required': 'recovery-abandoned',
  'live-read-budget-exceeded': 'recovery-abandoned',
  [PEGOLOTTI_APP_CORRECTION_CODE]: 'app-correction'
}

export function pegolottiConnectorBlocking(
  origin: string,
  code: string,
  since: number
): PegolottiBlocking | null {
  const kind = CONNECTOR_BLOCKING_CODES[code]
  return kind ? { kind, origin, since } : null
}

function supplierLabel(origin: string): string {
  return URL.parse(origin)?.hostname.replace(/^www\./, '') || origin
}

function blockingCopy(blocking: PegolottiBlocking): Pick<OwnerNotice, 'title' | 'body'> {
  switch (blocking.kind) {
    case 'ai-usage-limit':
      return {
        title: translateMain('pegolotti.blockingNotices.quotaTitle', 'AI account out of quota'),
        body:
          blocking.resetsAt === null
            ? translateMain(
                'pegolotti.blockingNotices.quotaBody',
                'Pegolotti agents are paused. Switch AI account to continue now.'
              )
            : translateMain(
                'pegolotti.blockingNotices.quotaUntilBody',
                'Pegolotti agents are paused until {{time}}. Switch AI account to continue now.',
                { time: formatUsageLimitResetClock(blocking.resetsAt) }
              )
      }
    case 'ai-sharing':
      return {
        title: translateMain('pegolotti.blockingNotices.sharingTitle', 'AI sharing to allow'),
        body: translateMain(
          'pegolotti.blockingNotices.sharingBody',
          'Allow AI sharing so the work on {{supplier}} can continue.',
          { supplier: supplierLabel(blocking.origin) }
        )
      }
    case 'agent-question':
      return {
        title: translateMain(
          'pegolotti.blockingNotices.questionTitle',
          'Unanswered agent question'
        ),
        body: translateMain(
          'pegolotti.blockingNotices.questionBody',
          'An agent working on {{supplier}} is waiting for an answer.',
          { supplier: supplierLabel(blocking.origin) }
        )
      }
    case 'recovery-abandoned':
      return {
        title: translateMain('pegolotti.blockingNotices.recoveryTitle', 'Recovery paused'),
        body: translateMain(
          'pegolotti.blockingNotices.recoveryBody',
          'Automatic recovery is paused for {{supplier}}. Open Suppliers to see what is needed.',
          { supplier: supplierLabel(blocking.origin) }
        )
      }
    case 'app-correction':
      return {
        title: translateMain(
          'pegolotti.blockingNotices.appCorrectionTitle',
          'Pegolotti needs a fix'
        ),
        body: translateMain(
          'pegolotti.blockingNotices.appCorrectionBody',
          'The connector for {{supplier}} reached a limit of Pegolotti itself. Its work is kept; retry it once Pegolotti has been updated.',
          { supplier: supplierLabel(blocking.origin) }
        )
      }
    case 'supplier-login':
      return {
        title: translateMain(
          'pegolotti.supplierCredentials.reconnectNoticeTitle',
          'Supplier sign-in required'
        ),
        body: translateMain(
          'pegolotti.supplierCredentials.reconnectNoticeBody',
          'The {{supplier}} session expired and Pegolotti could not sign in again by itself. Open Suppliers, then “Reconnect”.',
          { supplier: supplierLabel(blocking.origin) }
        )
      }
  }
}

/** One owner notice per new blocking state of a subject; a cleared subject can alert again. */
export function createPegolottiBlockingNotices() {
  const shown = new Map<string, string>()
  return (
    notify: (notice: OwnerNotice) => void,
    subject: string,
    blocking: PegolottiBlocking | null,
    target: NoticeTarget = {}
  ) => {
    if (!blocking) {
      shown.delete(subject)
      return
    }
    const key = JSON.stringify(blocking)
    if (shown.get(subject) === key) {
      return
    }
    shown.set(subject, key)
    notify({ id: `pegolotti-blocking:${subject}`, ...blockingCopy(blocking), ...target })
  }
}

export const publishPegolottiBlocking = createPegolottiBlockingNotices()

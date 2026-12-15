import {
  requestPegolottiNavigation,
  type PegolottiNavigationRequest
} from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiLog } from '../../../../shared/pegolotti-logs'
import { formatPegolottiDate } from './pegolotti-format'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'

type NextAction = {
  text?: string
  link?: { label: string; target: PegolottiNavigationRequest }
}

function recordLink(
  operation: PegolottiLog['operation'],
  supplierId: PegolottiLiveSupplierId,
  t: Translate = translate
): NextAction['link'] {
  switch (operation) {
    case 'catalogue':
      return {
        label: t('pegolotti.desktop.5d8f90f1d990', 'View catalogue'),
        target: { destination: 'catalogue', supplierId }
      }
    case 'orders':
      return {
        label: t('pegolotti.desktop.e19019a3a2bd', 'View orders'),
        target: { destination: 'orders', supplierId }
      }
    case 'invoice-list':
    case 'invoice-analysis':
    case 'invoice-download':
      return {
        label: t('pegolotti.desktop.67763a5fc8c3', 'View invoices'),
        target: { destination: 'invoices', supplierId }
      }
    case 'connection':
    case 'promotions':
    case 'collection':
    case 'startup':
    case 'cart':
    case 'agent':
      return {
        label: t('pegolotti.desktop.34c6645f059d', 'View supplier'),
        target: { destination: 'suppliers', supplierId }
      }
  }
}

function nextAction(
  log: PegolottiLog,
  profileId: string,
  t: Translate = translate
): NextAction | null {
  const { supplierId, lastInvoiceId } = log
  if (isAgentStopCode(log.code)) {
    return agentStopAction(log.code, t)
  }
  if (!supplierId) {
    return null
  }
  switch (log.code) {
    case 'partial-coverage':
      if (log.operation === 'catalogue') {
        return {
          link: {
            label: t('pegolotti.desktop.85f23a04090c', 'View latest import'),
            target: { destination: 'suppliers', supplierId, importsFocus: { profileId } }
          }
        }
      }
      return { link: recordLink(log.operation, supplierId, t) }
    case 'login-required':
    case 'portal-access-denied':
      return {
        text:
          log.code === 'login-required'
            ? 'Reconnectez le compte fournisseur pour reprendre le relevé.'
            : 'Vérifiez que votre compte fournisseur a accès à cette opération.',
        link: {
          label: t('pegolotti.desktop.4e80e2afcbab', 'Open supplier connection'),
          target: { destination: 'suppliers', supplierId }
        }
      }
    case 'session-restore-failed':
      return {
        text: t(
          'pegolotti.supplierCredentials.sessionRestoreFailedNextAction',
          'The saved supplier session could not be restored on this computer. Check the connection; sign in again if Pegolotti asks you to.'
        ),
        link: {
          label: t('pegolotti.desktop.4e80e2afcbab', 'Open supplier connection'),
          target: { destination: 'suppliers', supplierId }
        }
      }
    case 'temporary-unavailable':
    case 'download-deferred': {
      const date = log.retryAt
      const schedule = date && date > log.lastAt ? formatPegolottiDate(date) : null
      return {
        text: schedule
          ? `Le relevé peut reprendre à partir du ${schedule}.`
          : log.code === 'download-deferred'
            ? 'Le téléchargement reprendra au prochain passage prévu.'
            : 'Le relevé reprendra quand le portail répondra de nouveau.'
      }
    }
    case 'invoice-unreadable':
      return {
        text: 'Relisez la facture pour vérifier les lignes extraites.',
        link: lastInvoiceId
          ? {
              label: t('pegolotti.desktop.5861476d7fb5', 'Review relevant PDF'),
              target: {
                destination: 'invoices',
                supplierId,
                invoiceFocus: { id: lastInvoiceId, profileId, mode: 'review' }
              }
            }
          : {
              label: t('pegolotti.desktop.b41c292e709b', 'View supplier invoices'),
              target: { destination: 'invoices', supplierId }
            }
      }
    case 'incompatible-response':
      return {
        text:
          log.task?.role === 'connectors'
            ? 'L’Agent Connecteurs répare le connecteur ; sa tâche montre où il en est.'
            : 'Le diagnostic du connecteur indique la suite.'
      }
    case 'cart-changed':
      return {
        text: t(
          'pegolotti.logs.cartChangedNext',
          'Pegolotti changed your cart on this supplier’s portal. Nothing was ordered: check the cart before ordering.'
        ),
        link: recordLink(log.operation, supplierId, t)
      }
    case 'product-unavailable':
    case 'operation-failed':
    case 'pagination-inconsistent':
    case 'startup-failed':
      return { link: recordLink(log.operation, supplierId, t) }
  }
}

type AgentStopCode = Extract<PegolottiLog['code'], `agent-${string}`>

function isAgentStopCode(code: PegolottiLog['code']): code is AgentStopCode {
  return code.startsWith('agent-')
}

function agentStopAction(code: AgentStopCode, t: Translate): NextAction {
  switch (code) {
    case 'agent-usage-limit':
      return {
        text: t(
          'pegolotti.logs.agentUsageLimitNext',
          'The agents resume on their own once the AI account is available again. To continue now, change the AI account in use.'
        ),
        link: {
          label: t('pegolotti.logs.openOverview', 'Open the overview'),
          target: { destination: 'overview' }
        }
      }
    case 'agent-sharing-required':
      return {
        text: t(
          'pegolotti.logs.agentSharingNext',
          'Allow AI sharing in the settings so the agents can continue.'
        ),
        link: {
          label: t('pegolotti.logs.openSettings', 'Open settings'),
          target: { destination: 'settings' }
        }
      }
    case 'agent-question':
    case 'agent-recovery-paused':
      return {
        text:
          code === 'agent-question'
            ? t('pegolotti.logs.agentQuestionNext', 'An agent is waiting for your answer.')
            : t(
                'pegolotti.logs.agentRecoveryNext',
                'Automatic recovery is paused until you check what is needed.'
              ),
        link: {
          label: t('pegolotti.desktop.34c6645f059d', 'View supplier'),
          target: { destination: 'suppliers' }
        }
      }
    case 'agent-app-correction':
      return {
        text: t(
          'pegolotti.logs.agentAppCorrectionNext',
          'The work is kept and can resume once Pegolotti has been updated.'
        )
      }
    case 'agent-tool-failed':
      return {
        text: t(
          'pegolotti.logs.agentToolFailedNext',
          'An internal error interrupted an agent’s read. The agent was told to retry once; this entry closes at its next successful read.'
        )
      }
    case 'agent-task-closed':
      return {
        text: t(
          'pegolotti.logs.agentTaskClosedNext',
          'This agent task had shown no activity for 24 hours, so Pegolotti closed it. Its unfinished work is not resumed automatically; team history shows it as stopped.'
        )
      }
  }
}

export function PegolottiLogNextAction({ log }: { log: PegolottiLog }): React.JSX.Element | null {
  const t = useTranslate()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const action = profileId && nextAction(log, profileId, t)
  if (!action) {
    return null
  }
  const { text, link } = action
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {text && <p>{text}</p>}
      {link && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => requestPegolottiNavigation(link.target)}
        >
          {link.label}
        </Button>
      )}
    </div>
  )
}

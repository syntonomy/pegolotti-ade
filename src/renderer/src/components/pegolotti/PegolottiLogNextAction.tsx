import {
  requestPegolottiNavigation,
  type PegolottiNavigationRequest
} from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiLog } from '../../../../shared/pegolotti-logs'
import { formatPegolottiDate } from './pegolotti-format'

type NextAction = {
  text?: string
  link?: { label: string; target: PegolottiNavigationRequest }
}

function recordLink(
  operation: PegolottiLog['operation'],
  supplierId: PegolottiLiveSupplierId
): NextAction['link'] {
  switch (operation) {
    case 'catalogue':
      return { label: 'Voir le catalogue', target: { destination: 'catalogue', supplierId } }
    case 'orders':
      return { label: 'Voir les commandes', target: { destination: 'orders', supplierId } }
    case 'invoice-list':
    case 'invoice-analysis':
    case 'invoice-download':
      return { label: 'Voir les factures', target: { destination: 'invoices', supplierId } }
    default:
      return { label: 'Voir le fournisseur', target: { destination: 'suppliers', supplierId } }
  }
}

function nextAction(log: PegolottiLog, profileId: string): NextAction | null {
  const { supplierId, lastInvoiceId } = log
  if (!supplierId) {
    return null
  }
  switch (log.code) {
    case 'partial-coverage':
      if (log.operation === 'catalogue') {
        return {
          link: {
            label: 'Voir le dernier import',
            target: { destination: 'suppliers', supplierId, importsFocus: { profileId } }
          }
        }
      }
      return { link: recordLink(log.operation, supplierId) }
    case 'login-required':
    case 'portal-access-denied':
      return {
        text:
          log.code === 'login-required'
            ? 'Reconnecte le compte fournisseur pour reprendre le relevé.'
            : 'Vérifie que ton compte fournisseur a accès à cette opération.',
        link: {
          label: 'Ouvrir la connexion fournisseur',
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
            ? 'Attends le prochain passage prévu pour le téléchargement.'
            : 'Attends que le portail réponde de nouveau avant de relancer le relevé.'
      }
    }
    case 'invoice-unreadable':
      return {
        text: 'Relis la facture pour vérifier les lignes extraites.',
        link: lastInvoiceId
          ? {
              label: 'Relire le PDF concerné',
              target: {
                destination: 'invoices',
                supplierId,
                invoiceFocus: { id: lastInvoiceId, profileId, mode: 'review' }
              }
            }
          : {
              label: 'Voir les factures du fournisseur',
              target: { destination: 'invoices', supplierId }
            }
      }
    case 'incompatible-response':
      return {
        text:
          log.task?.role === 'connectors'
            ? 'Consulte la tâche de l’Agent Connecteurs pour suivre la réparation.'
            : 'Consulte le diagnostic du connecteur.'
      }
    default:
      return { link: recordLink(log.operation, supplierId) }
  }
}

export function PegolottiLogNextAction({ log }: { log: PegolottiLog }): React.JSX.Element | null {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const action = profileId && nextAction(log, profileId)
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

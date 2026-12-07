import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { PegolottiConnectorPortalStatus } from '../../../../shared/pegolotti-connector-checklist'
import { useTranslate } from '@/i18n/use-translate'

const portalStatusText: Record<Exclude<PegolottiConnectorPortalStatus, 'ready'>, string> = {
  opening: 'Ouverture du portail fournisseur…',
  'awaiting-login':
    'Connecte-toi dans la fenêtre du portail. L’agent reprendra après vérification de la session.',
  connected: 'Session du portail vérifiée.',
  'resume-failed': 'La session est vérifiée. La reprise de l’agent a échoué.',
  closed: 'La fenêtre de connexion a été fermée.',
  failed: 'La connexion au portail reste à vérifier.'
}

export function PegolottiConnectorPortal({ taskId }: { taskId: string }): React.JSX.Element | null {
  const t = useTranslate()
  const api = window.api?.pegolotti
  const [status, setStatus] = useState<PegolottiConnectorPortalStatus>()
  const [error, setError] = useState(false)
  const [opening, setOpening] = useState(false)

  useEffect(() => {
    if (!api?.readConnectorPortalStatus) {
      return
    }
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    const update = async () => {
      await finishPegolottiAction(
        async () => {
          const next = await api.readConnectorPortalStatus(taskId)
          if (!disposed) {
            setStatus(next)
          }
        },
        () => {
          if (!disposed) {
            timer = setTimeout(() => void update().catch(() => undefined), 1500)
          }
        }
      )
    }
    void update().catch(() => undefined)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [api, taskId])

  if (!api?.openConnectorPortal) {
    return null
  }

  async function reopen() {
    setError(false)
    setOpening(true)
    await finishPegolottiAction(
      async () => {
        try {
          await api?.openConnectorPortal(taskId)
        } catch {
          setError(true)
        }
      },
      () => {
        setOpening(false)
      }
    )
  }

  const text = opening
    ? portalStatusText.opening
    : status === 'ready'
      ? t('pegolotti.connectorRequests.portalReady', 'Ready to connect to the supplier portal.')
      : status && portalStatusText[status]
  const canOpen = status !== 'connected' && status !== 'opening'
  const action =
    status === 'resume-failed'
      ? 'Reprendre l’intégration'
      : status
        ? 'Ouvrir le portail'
        : 'Se connecter au portail'

  return (
    <div className="space-y-2">
      {text && (
        <p role="status" className="text-sm text-muted-foreground">
          {text}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t('pegolotti.connectors.e867d6706a18', 'The portal could not be opened.')}
        </p>
      )}
      {canOpen && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={opening}
          onClick={() => void reopen()}
        >
          <KeyRound aria-hidden="true" />
          {action}
        </Button>
      )}
    </div>
  )
}

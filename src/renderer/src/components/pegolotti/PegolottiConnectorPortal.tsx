import { KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { PegolottiConnectorPortalStatus } from '../../../../shared/pegolotti-connector-checklist'

const portalStatusText: Record<PegolottiConnectorPortalStatus, string> = {
  opening: 'Ouverture du portail fournisseur…',
  'awaiting-login':
    'Connecte-toi dans la fenêtre du portail. L’agent reprendra après vérification de la session.',
  connected: 'Session du portail vérifiée.',
  'resume-failed': 'La session est vérifiée. La reprise de l’agent a échoué.',
  closed: 'La fenêtre de connexion a été fermée.',
  failed: 'La connexion au portail reste à vérifier.'
}

export function PegolottiConnectorPortal({ taskId }: { taskId: string }): React.JSX.Element | null {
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
      try {
        const next = await api.readConnectorPortalStatus(taskId)
        if (!disposed) {
          setStatus(next)
        }
      } finally {
        if (!disposed) {
          timer = setTimeout(() => void update().catch(() => undefined), 1500)
        }
      }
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
    try {
      await api?.openConnectorPortal(taskId)
    } catch {
      setError(true)
    } finally {
      setOpening(false)
    }
  }

  const text = opening ? portalStatusText.opening : status && portalStatusText[status]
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
          Le portail n’a pas pu être ouvert.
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

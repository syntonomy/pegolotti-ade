import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import {
  isPegolottiConnectorId,
  isPegolottiLiveSupplierId,
  type PegolottiSupplier
} from '../../../../shared/pegolotti'
import type { PegolottiConnectorLifecycle as Lifecycle } from '../../../../shared/pegolotti-connector-lifecycle'
import type { PegolottiConnectorLifecycleChatCard } from '../../../../shared/pegolotti-connector-lifecycle-chat'
import { PegolottiConnectorRequest } from './PegolottiConnectorRequest'

type Api = Pick<
  NonNullable<Window['api']['pegolotti']>,
  | 'connectorLifecycle'
  | 'archiveConnector'
  | 'restoreConnector'
  | 'requestConnector'
  | 'inspectConnectorCandidate'
>

export function PegolottiConnectorLifecycle({
  api,
  supplier,
  expertMode,
  onArchived,
  proposal
}: {
  api: Api
  supplier: Pick<PegolottiSupplier, 'id' | 'name' | 'connectorArchived'>
  expertMode: boolean
  onArchived: (result: 'archived' | 'restored') => void
  proposal?: PegolottiConnectorLifecycleChatCard
}) {
  const { name, connectorArchived: archived } = supplier
  const supplierId = isPegolottiLiveSupplierId(supplier.id) ? supplier.id : null
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [action, setAction] = useState<'archive' | 'restore' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [evidence, setEvidence] = useState<{
    profileId: string
    lifecycle: Lifecycle | null
  } | null>(null)
  const mounted = useMountedRef()
  const trigger = useRef<HTMLButtonElement>(null)
  const currentProfile = () => {
    const state = useAppStore.getState()
    return Boolean(
      profileId && !state.orcaProfileSwitching && state.activeOrcaProfileId === profileId
    )
  }

  useEffect(() => {
    if ((!action && !archived) || !profileId || !supplierId || !api.connectorLifecycle) {
      return
    }
    let current = true
    void api
      .connectorLifecycle({ profileId, supplierId })
      .then((lifecycle) => {
        if (current) {
          setEvidence({ profileId, lifecycle })
        }
      })
      .catch(() => {
        if (current) {
          setEvidence({ profileId, lifecycle: null })
        }
      })
    return () => {
      current = false
    }
  }, [api, action, archived, profileId, supplierId])

  const loaded = evidence?.profileId === profileId ? evidence?.lifecycle : undefined
  const lifecycle =
    proposal && loaded && !matchesConnectorLifecycle(loaded, proposal.expected) ? null : loaded
  if (proposal && (proposal.profileId !== profileId || proposal.supplierId !== supplierId)) {
    return null
  }
  if (archived) {
    if (proposal && lifecycle === null) {
      return (
        <p role="status" className="text-sm text-muted-foreground">
          L’état du connecteur a changé. Demande une nouvelle confirmation.
        </p>
      )
    }
    return lifecycle?.status === 'archived' && api.requestConnector && profileId && supplierId ? (
      <PegolottiConnectorRequest
        request={async (input) => {
          if (!currentProfile()) {
            throw new Error('Le profil actif a changé.')
          }
          if (proposal) {
            const latest = await api.connectorLifecycle?.({ profileId, supplierId })
            if (
              !currentProfile() ||
              !latest ||
              !matchesConnectorLifecycle(latest, proposal.expected) ||
              input.name !== name ||
              input.portal !== lifecycle.origin
            ) {
              throw new Error('L’état du connecteur a changé.')
            }
          }
          return api.requestConnector(input)
        }}
        inspect={api.inspectConnectorCandidate}
        prefill={{ name, portal: lifecycle.origin }}
      />
    ) : null
  }
  const canArchive =
    (!proposal || proposal.action === 'archiver') &&
    isPegolottiConnectorId(supplierId) &&
    Boolean(api.archiveConnector)
  const canRestore =
    (!proposal || proposal.action === 'restaurer') && expertMode && Boolean(api.restoreConnector)
  if (!profileId || !supplierId || (!canArchive && !canRestore) || !api.connectorLifecycle) {
    return null
  }

  const restoring = action === 'restore'
  const previous = lifecycle?.status === 'active' ? lifecycle.previous : undefined
  const changeConnector = async () => {
    if (
      !action ||
      lifecycle?.status !== 'active' ||
      busy ||
      !currentProfile() ||
      (restoring ? !canRestore : !canArchive)
    ) {
      return
    }
    const request = { profileId, supplierId, ...lifecycle.version }
    setBusy(true)
    setError(null)
    try {
      const result = restoring
        ? previous &&
          (await api.restoreConnector?.({ ...request, previousDispatchId: previous.dispatchId }))
        : isPegolottiConnectorId(supplierId) &&
          (await api.archiveConnector?.({ ...request, supplierId }))
      if (!mounted.current || !currentProfile()) {
        return
      }
      if (result === 'archived' || result === 'restored') {
        setAction(null)
        onArchived(result)
      } else if (result === 'busy') {
        setError('Une opération est en cours pour ce fournisseur. Attends sa fin, puis réessaie.')
      } else if (result === 'recipe-failed') {
        setError('Les vérifications de la version précédente ont échoué.')
      } else {
        setEvidence({ profileId, lifecycle: null })
        setError('La version du connecteur a changé. Ferme cette fenêtre, puis rouvre-la.')
      }
    } catch {
      if (mounted.current) {
        setError('La modification n’a pas pu être confirmée. Actualise la fiche du fournisseur.')
      }
    } finally {
      if (mounted.current) {
        setBusy(false)
      }
    }
  }

  const openAction = (next: 'archive' | 'restore' | null) => {
    if (!busy) {
      setEvidence(null)
      setError(null)
      setAction(next)
    }
  }

  return (
    <Dialog
      open={action !== null}
      onOpenChange={(next) => {
        if (!next) {
          openAction(null)
        }
      }}
    >
      {canRestore && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={(event) => {
            trigger.current = event.currentTarget
            openAction('restore')
          }}
        >
          Version précédente
        </Button>
      )}
      {canArchive && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={(event) => {
            trigger.current = event.currentTarget
            openAction('archive')
          }}
        >
          Retirer le connecteur
        </Button>
      )}
      <DialogContent
        surface="security"
        onCloseAutoFocus={(event) => {
          if (trigger.current?.isConnected) {
            event.preventDefault()
            trigger.current.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {restoring
              ? `Rétablir le connecteur précédent de ${name} ?`
              : `Retirer le connecteur de ${name} ?`}
          </DialogTitle>
          <DialogDescription>
            {restoring
              ? 'Pegolotti vérifie la version précédente avant de l’activer pour les prochains relevés.'
              : 'Les relevés sont suspendus. Les factures, commandes, prix et la connexion sont conservés.'}
          </DialogDescription>
        </DialogHeader>
        {lifecycle === undefined && (
          <p role="status" className="flex items-center gap-2 text-sm">
            <LoadingSpinner className="size-4" /> Vérification du connecteur…
          </p>
        )}
        {(error || lifecycle === null) && (
          <p role="alert" className="text-sm text-destructive">
            {error ??
              (proposal
                ? 'L’état du connecteur a changé ou cette action est indisponible.'
                : 'Cette action est indisponible pour ce connecteur.')}
          </p>
        )}
        {restoring && lifecycle?.status === 'active' && (
          <p className="text-sm text-muted-foreground">
            {previous?.commit === '0'.repeat(40)
              ? 'Version initiale de Pegolotti.'
              : previous
                ? 'Une version précédente compatible est disponible.'
                : 'Aucune version précédente compatible.'}
          </p>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="ghost" disabled={busy}>
              Annuler
            </Button>
          </DialogClose>
          <Button
            type="button"
            disabled={busy || lifecycle?.status !== 'active' || (restoring && !previous)}
            onClick={() => void changeConnector()}
          >
            {busy && <LoadingSpinner className="size-4" />}
            {restoring ? 'Rétablir' : 'Retirer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function matchesConnectorLifecycle(current: Lifecycle, expected: Lifecycle): boolean {
  if (current.status === 'archived') {
    return expected.status === 'archived' && current.origin === expected.origin
  }
  return (
    expected.status === 'active' &&
    current.version.dispatchId === expected.version.dispatchId &&
    current.version.commit === expected.version.commit &&
    current.version.revision === expected.version.revision &&
    current.previous?.dispatchId === expected.previous?.dispatchId &&
    current.previous?.commit === expected.previous?.commit
  )
}

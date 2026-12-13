import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter } from '@/components/ui/dialog'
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
import { PegolottiArchivedConnectorReinstall } from './PegolottiArchivedConnectorReinstall'
import { PegolottiConnectorLifecycleSummary } from './PegolottiConnectorLifecycleSummary'
import { PegolottiConnectorNextVersion } from './PegolottiConnectorNextVersion'
import { matchesConnectorLifecycle } from './pegolotti-connector-lifecycle-match'
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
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
    return (
      <PegolottiArchivedConnectorReinstall
        api={api}
        name={name}
        profileId={profileId}
        supplierId={supplierId}
        lifecycle={lifecycle}
        proposal={proposal}
        currentProfile={currentProfile}
      />
    )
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
    return await finishPegolottiAction(
      async () => {
        try {
          const result = restoring
            ? previous &&
              (await api.restoreConnector?.({
                ...request,
                previousDispatchId: previous.dispatchId
              }))
            : isPegolottiConnectorId(supplierId) &&
              (await api.archiveConnector?.({ ...request, supplierId }))
          if (!mounted.current || !currentProfile()) {
            return
          }
          if (result === 'archived' || result === 'restored') {
            setAction(null)
            onArchived(result)
          } else if (result === 'busy') {
            setError(
              'Une opération est en cours pour ce fournisseur. Attends sa fin, puis réessaie.'
            )
          } else if (result === 'recipe-failed') {
            setError('Les vérifications de la version précédente ont échoué.')
          } else {
            setEvidence({ profileId, lifecycle: null })
            setError('La version du connecteur a changé. Ferme cette fenêtre, puis rouvre-la.')
          }
        } catch {
          if (mounted.current) {
            setError(
              'La modification n’a pas pu être confirmée. Actualise la fiche du fournisseur.'
            )
          }
        }
      },
      () => {
        if (mounted.current) {
          setBusy(false)
        }
      }
    )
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
          {t('pegolotti.connectors.9384d32de547', 'Previous version')}
        </Button>
      )}
      {canArchive && !proposal && isPegolottiConnectorId(supplierId) && (
        <PegolottiConnectorNextVersion
          api={api}
          name={name}
          profileId={profileId}
          supplierId={supplierId}
          currentProfile={currentProfile}
        />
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
          {t('pegolotti.connectors.7bfe06ab5312', 'Remove connector')}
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
        <PegolottiConnectorLifecycleSummary
          name={name}
          restoring={restoring}
          lifecycle={lifecycle}
          previous={previous}
          error={error}
          proposal={Boolean(proposal)}
        />
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="ghost" disabled={busy}>
              {t('pegolotti.connectors.73a56be3ed11', 'Cancel')}
            </Button>
          </DialogClose>
          <Button
            type="button"
            disabled={busy || lifecycle?.status !== 'active' || (restoring && !previous)}
            onClick={() => void changeConnector()}
          >
            {busy && <LoadingSpinner className="size-4" />}
            {restoring
              ? t('pegolotti.connectors.4cd61773b465', 'Restore')
              : t('pegolotti.connectors.4e4b0a0d7cc8', 'Remove')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

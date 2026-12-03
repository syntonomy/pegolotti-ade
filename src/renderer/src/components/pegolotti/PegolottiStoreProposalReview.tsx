import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useState } from 'react'
import {
  requestPegolottiNavigation,
  type PegolottiStoreProposalFocus
} from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import {
  pegolottiSupplierName,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import {
  PEGOLOTTI_STORE_RELATIONSHIP_LABELS,
  type PegolottiRestaurantStoreApi,
  type PegolottiStoreProposalCandidate,
  type PegolottiStoreProposalDecision,
  type PegolottiStoreProposalKind,
  type PegolottiStoreProposalReview as ProposalReview,
  type PegolottiStoreProposalScope
} from '../../../../shared/pegolotti-restaurant-store'
import { useTranslate } from '@/i18n/use-translate'

const decisionLabels = {
  accepted: 'Confirmée',
  rejected: 'Refusée',
  withdrawn: 'Lien retiré',
  deferred: 'Reportée',
  pending: 'À vérifier'
} satisfies Record<PegolottiStoreProposalCandidate['decision'], string>

export function PegolottiStoreProposalReview({
  api,
  focus,
  suppliers,
  refresh,
  onRejected,
  onExamine
}: {
  api: Pick<PegolottiRestaurantStoreApi, 'proposalReview' | 'decideProposal'>
  focus: PegolottiStoreProposalFocus
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  refresh: number
  onRejected?: () => void
  onExamine: (
    offer: PegolottiCatalogueProduct,
    scope: PegolottiStoreProposalScope,
    relationship: PegolottiStoreProposalKind,
    quantityPerPack?: number
  ) => void
}) {
  const t = useTranslate()
  const { productId, profileId, proposalUid } = focus
  const currentProfile = useAppStore((state) => state.activeOrcaProfileId)
  const switchingProfile = useAppStore((state) => state.orcaProfileSwitching)
  const [review, setReview] = useState<ProposalReview | null>()
  const [retry, setRetry] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    const load = api.proposalReview
    if (!load || switchingProfile || currentProfile !== profileId) {
      return
    }
    let active = true
    const isCurrent = () => {
      const state = useAppStore.getState()
      return active && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
    }
    void load(profileId, proposalUid).then(
      (result) => {
        if (isCurrent()) {
          setReview(
            result?.profileId === profileId &&
              result.uid === proposalUid &&
              result.productId === productId
              ? result
              : null
          )
        }
      },
      () => {
        if (isCurrent()) {
          setReview(null)
        }
      }
    )
    return () => {
      active = false
    }
  }, [api, currentProfile, productId, profileId, proposalUid, refresh, retry, switchingProfile])

  async function decide(
    scope: PegolottiStoreProposalScope,
    candidate: PegolottiStoreProposalCandidate,
    decision: PegolottiStoreProposalDecision['decision']
  ): Promise<void> {
    if (
      pending ||
      !api.decideProposal ||
      useAppStore.getState().orcaProfileSwitching ||
      useAppStore.getState().activeOrcaProfileId !== profileId
    ) {
      return
    }
    const decideProposal = api.decideProposal
    setPending(true)
    setError(false)
    await finishPegolottiAction(
      async () => {
        try {
          await decideProposal({
            ...scope,
            supplierId: candidate.supplierId,
            supplierProductId: candidate.supplierProductId,
            decision
          })
          if (decision === 'rejected' && useAppStore.getState().activeOrcaProfileId === profileId) {
            onRejected?.()
          }
        } catch {
          if (useAppStore.getState().activeOrcaProfileId === profileId) {
            setError(true)
          }
        }
      },
      () => {
        if (useAppStore.getState().activeOrcaProfileId === profileId) {
          setRetry((value) => value + 1)
          setPending(false)
        }
      }
    )
  }

  if (switchingProfile || currentProfile !== profileId || !review) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {api.proposalReview && review === undefined && currentProfile === profileId
          ? t('pegolotti.desktop.9fb4173506af', 'Loading decision…')
          : t(
              'pegolotti.desktop.9a0b4d445195',
              'The exact reference for this decision still needs verification.'
            )}
      </p>
    )
  }
  const scope = { profileId, uid: proposalUid, revision: review.revision }
  const bySupplier = Map.groupBy(review.candidates, ({ supplierId }) => supplierId)
  return (
    <section
      className="space-y-3"
      aria-label={t('pegolotti.desktop.a2be6b14478d', 'Product Agent proposals')}
    >
      <h3 className="text-base font-semibold">
        {t('pegolotti.desktop.a2be6b14478d', 'Product Agent proposals')}
      </h3>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t('pegolotti.desktop.059a574aeef9', 'The decision changed or could not be saved.')}
        </p>
      )}
      {Array.from(bySupplier, ([supplierId, candidates]) => (
        <div key={supplierId} className="space-y-2">
          <h4 className="text-sm font-medium">{pegolottiSupplierName(supplierId, suppliers)}</h4>
          <ul className="divide-y divide-border rounded-md border border-border">
            {candidates.map((candidate) => {
              const { offer } = candidate
              const actionable =
                review.canDecide &&
                (candidate.decision === 'pending' || candidate.decision === 'deferred')
              const exactOffer =
                offer?.supplierId === candidate.supplierId &&
                offer.id === candidate.supplierProductId
                  ? offer
                  : null
              const availableOffer = exactOffer?.availability === 'unavailable' ? null : exactOffer
              return (
                <li key={candidate.supplierProductId} className="space-y-2 px-3 py-2.5">
                  <p className="text-sm font-medium">
                    {exactOffer?.name ?? candidate.supplierProductId} ·{' '}
                    {decisionLabels[candidate.decision]}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      PEGOLOTTI_STORE_RELATIONSHIP_LABELS[
                        candidate.confirmedRelationship ?? candidate.kind
                      ],
                      exactOffer?.packaging
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="text-xs whitespace-pre-line wrap-anywhere text-muted-foreground">
                    {candidate.evidence}
                  </p>
                  {!availableOffer && (
                    <p className="text-xs text-muted-foreground">
                      {t(
                        'pegolotti.desktop.393139abe88b',
                        'Reference unavailable in the current catalogue.'
                      )}
                    </p>
                  )}
                  {exactOffer && (
                    <Button
                      type="button"
                      size="xs"
                      variant="link"
                      className="h-auto px-0"
                      onClick={() => {
                        const state = useAppStore.getState()
                        if (
                          state.activeOrcaProfileId === profileId &&
                          !state.orcaProfileSwitching
                        ) {
                          requestPegolottiNavigation({
                            destination: 'catalogue',
                            supplierId: candidate.supplierId,
                            productId: candidate.supplierProductId
                          })
                        }
                      }}
                    >
                      {t('pegolotti.desktop.e743ae0364f1', 'View in catalogue')}
                    </Button>
                  )}
                  {actionable && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={pending || !availableOffer}
                        onClick={() => {
                          if (!availableOffer) {
                            return
                          }
                          if (candidate.quantityPerPack == null) {
                            onExamine(availableOffer, scope, candidate.kind)
                          } else {
                            onExamine(
                              availableOffer,
                              scope,
                              candidate.kind,
                              candidate.quantityPerPack
                            )
                          }
                        }}
                      >
                        {t('pegolotti.desktop.196b21b5f001', 'Review exact offer')}
                      </Button>
                      {api.decideProposal && (
                        <>
                          {candidate.decision !== 'deferred' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={pending}
                              onClick={() => void decide(scope, candidate, 'deferred')}
                            >
                              {t('pegolotti.desktop.3e6e3dc75a0d', 'Defer')}
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => void decide(scope, candidate, 'rejected')}
                          >
                            {t('pegolotti.desktop.5d7180d19001', 'Reject')}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </section>
  )
}

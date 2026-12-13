import { useEffect, useState } from 'react'
import { GraduationCap } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId
} from '../../../../shared/pegolotti'
import type { PegolottiSupplierRecords } from '../../../../shared/pegolotti-supplier-records'
import { isPegolottiInvoiceReviewable } from '../../../../shared/pegolotti-invoice-review'
import type { PegolottiMetroInvoiceBackfill } from '../../../../shared/pegolotti-metro-invoice-backfill'
import type { PegolottiSupplierWork } from '../../../../shared/pegolotti-supplier-collection-activity'
import { PegolottiMetroInvoiceProgress } from './PegolottiMetroInvoiceProgress'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { PegolottiProductOrderCaseQueue } from './PegolottiProductOrderCaseQueue'
import {
  subscribeToProductReviewActivity,
  type ProductReviewFeed
} from './world/product-review-activity-feed'
import { subscribeToSupplierCollectionActivity } from './world/supplier-collection-activity-feed'
import {
  openSupplierWork,
  primarySupplierWork,
  supplierWorkPhase
} from './world/world-supplier-work'

import {
  getPegolottiTrainingLessons,
  type PegolottiTrainingLesson as Lesson
} from './pegolotti-training-lessons'
import { trainingSupplierConnection } from './pegolotti-training-collection'
import { useTranslate } from '@/i18n/use-translate'

type TrainingApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'metroInvoiceBackfill' | 'onSupplierChange' | 'supplierRecords' | 'basketDraft'
>
type TrainingSnapshot = {
  profileId: string
  backfill: PegolottiMetroInvoiceBackfill | null
  records: Extract<PegolottiSupplierRecords, { view: 'training' }> | null
  draft: { count: number; revision: string } | null
}

export function PegolottiTraining({
  navigate,
  api
}: {
  navigate: (route: Lesson['route']) => void
  api: TrainingApi
}): React.JSX.Element {
  const t = useTranslate()
  const lessons = getPegolottiTrainingLessons(t)
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const [result, setResult] = useState<TrainingSnapshot>()
  const [work, setWork] = useState<{ profileId: string; value: readonly PegolottiSupplierWork[] }>()
  const [review, setReview] = useState<{ profileId: string; value: ProductReviewFeed | null }>()
  const visible = !switching && result?.profileId === profileId ? result : undefined
  const suppliers = visible?.records?.suppliers ?? []
  const metro = suppliers.some(({ id, connectorArchived }) => id === 'metro' && !connectorArchived)
    ? (visible?.backfill ?? null)
    : null
  const supplierWork = !switching && work?.profileId === profileId ? work.value : []
  const collect = primarySupplierWork(supplierWork)
  const toCheck = !switching && review?.profileId === profileId ? review.value?.orderCases : null

  useEffect(() => {
    if (!profileId || switching) {
      return
    }
    let sequence = 0
    let refresh: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      const reading = (sequence += 1)
      void Promise.allSettled([
        api.metroInvoiceBackfill(),
        api.supplierRecords('training'),
        api.basketDraft()
      ]).then(([backfill, records, draft]) => {
        if (reading === sequence) {
          setResult({
            profileId,
            backfill: backfill.status === 'fulfilled' ? backfill.value : null,
            records:
              records.status === 'fulfilled' && records.value.view === 'training'
                ? records.value
                : null,
            draft:
              draft.status === 'fulfilled'
                ? { count: draft.value.needs.length, revision: draft.value.revision }
                : null
          })
        }
      })
    }
    load()
    const unsubscribe = api.onSupplierChange(() => {
      if (refresh == null) {
        refresh = setTimeout(() => {
          refresh = undefined
          load()
        }, 250)
      }
    })
    const unsubscribeWork = subscribeToSupplierCollectionActivity(profileId, (value) => {
      setWork({ profileId, value: value ?? [] })
    })
    const unsubscribeReview = subscribeToProductReviewActivity(profileId, (value) => {
      setReview({ profileId, value })
    })
    return () => {
      sequence += 1
      clearTimeout(refresh)
      unsubscribe()
      unsubscribeWork()
      unsubscribeReview()
    }
  }, [api, profileId, switching])

  const connection = trainingSupplierConnection(suppliers, supplierWork)
  const connectedSupplier = suppliers.find(
    (supplier) =>
      isPegolottiLiveSupplierId(supplier.id) &&
      !supplier.connectorArchived &&
      supplier.connectionStatus === 'connected'
  )
  const pendingInvoices =
    visible?.records?.invoices.filter(
      (invoice) =>
        isPegolottiLiveSupplierId(invoice.supplierId) &&
        invoice.documentState !== 'replaced' &&
        (invoice.documentState === 'relation-to-review' ||
          invoice.documentState === 'credit-to-link' ||
          isPegolottiInvoiceReviewable(invoice.analysisStatus))
    ) ?? []
  const invoiceToReview =
    pendingInvoices.find(
      ({ supplierId, analysisStatus }) =>
        supplierId === connection?.blockedSupplierId && isPegolottiInvoiceReviewable(analysisStatus)
    ) ??
    pendingInvoices.find(({ analysisStatus }) => isPegolottiInvoiceReviewable(analysisStatus)) ??
    pendingInvoices[0]
  const storeExample = visible?.records?.storeExample

  function currentProfile(): boolean {
    const state = useAppStore.getState()
    return Boolean(
      profileId && !state.orcaProfileSwitching && state.activeOrcaProfileId === profileId
    )
  }

  function openSupplierPage(
    destination: 'suppliers' | 'invoices',
    supplierId: PegolottiLiveSupplierId
  ): void {
    if (!requestPegolottiNavigation({ destination, supplierId })) {
      navigate(destination)
    }
  }

  function context(lesson: Lesson): {
    note?: string
    steps?: readonly string[]
    action: string
    open: () => void
  } {
    if (lesson.id === 'connection' && profileId && connection) {
      const { supplierId, note, steps, action } = connection
      return {
        note,
        steps,
        action,
        open: () => {
          if (
            !requestPegolottiNavigation({
              destination: 'suppliers',
              supplierId,
              connectionFocus: { profileId }
            })
          ) {
            navigate('suppliers')
          }
        }
      }
    }
    if (lesson.id === 'connection' && profileId && collect) {
      return {
        note: `${collect.supplierName} · ${supplierWorkPhase(collect)}`,
        action: 'Suivre le relevé',
        open: () => openSupplierWork(profileId, collect)
      }
    }
    if (
      lesson.id === 'invoices' &&
      profileId &&
      invoiceToReview &&
      isPegolottiLiveSupplierId(invoiceToReview.supplierId)
    ) {
      const { supplierId, id, number, fileName, analysisStatus } = invoiceToReview
      const label = number || fileName
      const reviewable = isPegolottiInvoiceReviewable(analysisStatus)
      const reason =
        analysisStatus === 'partial'
          ? 'La lecture automatique est partielle. Des informations restent à vérifier.'
          : reviewable
            ? 'La lecture de cette facture n’a pas abouti.'
            : 'Le lien avec une autre pièce reste à vérifier.'
      return {
        note: label ? `${label} · ${reason}` : reason,
        ...(reviewable && {
          steps: [
            'Ouvre le PDF original de cette facture.',
            'Vérifie les lignes signalées. La relecture assistée ouvre le brouillon de l’Agent Factures avec les pages choisies.',
            'Relis les corrections proposées avant de les confirmer.'
          ]
        }),
        action: reviewable ? 'Ouvrir la relecture de la facture' : 'Ouvrir la facture à vérifier',
        open: () => {
          if (
            !requestPegolottiNavigation({
              destination: 'invoices',
              supplierId,
              invoiceFocus: {
                profileId,
                id,
                ...(reviewable && { mode: 'review' as const })
              }
            })
          ) {
            navigate('invoices')
          }
        }
      }
    }
    if (lesson.id === 'invoices' && metro) {
      return {
        action: 'Suivre les factures METRO',
        open: () => openSupplierPage('invoices', 'metro')
      }
    }
    if (lesson.id === 'store' && profileId && storeExample) {
      const { productId, productName } = storeExample
      return {
        note: productName,
        action: 'Ouvrir un article acheté',
        open: () => openStoreArticle(profileId, productId)
      }
    }
    if (lesson.id === 'store' && toCheck && toCheck.ordersToCheck > 0) {
      return {
        note:
          toCheck.ordersToCheck === 1
            ? '1 commande à vérifier.'
            : `${toCheck.ordersToCheck} commandes à vérifier.`,
        action: 'Ouvrir la vue d’ensemble',
        open: () => navigate('overview')
      }
    }
    if (lesson.id === 'purchase' && profileId && visible?.draft?.count) {
      const { count, revision } = visible.draft
      return {
        note:
          count === 1 ? '1 besoin dans la préparation.' : `${count} besoins dans la préparation.`,
        action: 'Reprendre la préparation',
        open: () => {
          if (
            !requestPegolottiNavigation({
              destination: 'store',
              basketDraftChange: { kind: 'basket-draft-open', profileId, revision }
            })
          ) {
            navigate('store')
          }
        }
      }
    }
    if (
      lesson.id === 'conditions' &&
      profileId &&
      connectedSupplier &&
      isPegolottiLiveSupplierId(connectedSupplier.id)
    ) {
      const supplierId = connectedSupplier.id
      return {
        note: connectedSupplier.name,
        action: 'Ouvrir les conditions d’achat',
        open: () => {
          if (
            !requestPegolottiNavigation({
              destination: 'suppliers',
              supplierId,
              conditionsFocus: { profileId }
            })
          ) {
            navigate('suppliers')
          }
        }
      }
    }
    return { action: lesson.action, open: () => navigate(lesson.route) }
  }

  function openStoreArticle(profileId: string, productId: string): void {
    if (!requestPegolottiNavigation({ destination: 'store', focus: { profileId, productId } })) {
      navigate('store')
    }
  }

  return (
    <PegolottiPage>
      <PegolottiPageHeader
        title={t('pegolotti.desktop.70d5fb50cd01', 'Training')}
        icon={GraduationCap}
      />
      <PegolottiPageContent>
        <div className="grid gap-4 @3xl/pego:grid-cols-3">
          {lessons.map((lesson) => {
            const { id, icon: Icon, title } = lesson
            const { note, steps: contextualSteps, action, open } = context(lesson)
            const steps = contextualSteps ?? lesson.steps
            return (
              <Card key={id} className="gap-4 py-5">
                <CardHeader className="gap-3 px-5">
                  <span className="grid size-9 place-items-center rounded-md bg-muted text-foreground">
                    <Icon aria-hidden="true" className="size-4" />
                  </span>
                  <CardTitle>
                    <h2 className="leading-snug">{title}</h2>
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col items-start gap-4 px-5">
                  <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
                    {steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  {id === 'invoices' && metro && (
                    <Button
                      type="button"
                      size="xs"
                      variant="link"
                      className="h-auto px-0 text-left"
                      onClick={() => {
                        if (currentProfile()) {
                          openSupplierPage('invoices', 'metro')
                        }
                      }}
                    >
                      <PegolottiMetroInvoiceProgress backfill={metro} compact />
                    </Button>
                  )}
                  {id === 'activity' && Boolean(toCheck?.waitingOverADay) && (
                    <p role="status" className="text-sm font-medium">
                      {t(
                        'pegolotti.training.orderCasesWaiting',
                        '{{count}} order matches have been waiting for more than 24 hours.',
                        {
                          count: toCheck?.waitingOverADay,
                          defaultValue_one:
                            '{{count}} order match has been waiting for more than 24 hours.'
                        }
                      )}
                    </p>
                  )}
                  {id === 'activity' && profileId && Boolean(toCheck?.incomplete) && (
                    <PegolottiProductOrderCaseQueue profileId={profileId} />
                  )}
                  {note && <p className="text-sm font-medium">{note}</p>}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-auto"
                    onClick={() => {
                      if (currentProfile()) {
                        open()
                      }
                    }}
                  >
                    {action}
                  </Button>
                </CardContent>
              </Card>
            )
          })}
        </div>
      </PegolottiPageContent>
    </PegolottiPage>
  )
}

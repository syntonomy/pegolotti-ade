import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useMountedRef } from '@/hooks/useMountedRef'
import { targetBotLinkItem } from '@/lib/agent-session/open/bot-link-item-target'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import { createCoalescingKeyedRunner } from '../../../../shared/concurrency/coalescing-keyed-runner'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type {
  InvoiceProductProcessingEntry,
  InvoiceProductProcessingReceipt,
  InvoiceProductProcessingRequest
} from '../../../../shared/pegolotti-invoice-product-processing'
import { PegolottiChatButton } from './PegolottiChatButton'
import { subscribeToProductReviewActivity } from './world/product-review-activity-feed'
import { useTranslate } from '@/i18n/use-translate'

const caseStatus = {
  pending: 'En attente',
  assigned: 'Confié à l’Agent Produits',
  incomplete: 'Examen sans conclusion',
  'insufficient-evidence': 'Preuves insuffisantes',
  'store-product': 'Article rattaché',
  proposal: 'Proposition enregistrée'
} satisfies Record<InvoiceProductProcessingEntry['status'], string>

function profileIsCurrent(profileId: string): boolean {
  const state = useAppStore.getState()
  return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
}

function sameReceiptProof(
  prior: InvoiceProductProcessingReceipt,
  next: InvoiceProductProcessingReceipt
): boolean {
  return prior.sourceHash === next.sourceHash && prior.analysisHash === next.analysisHash
}

async function readReceiptPages(
  readPage: (afterLine?: number) => Promise<InvoiceProductProcessingReceipt | null>,
  prior: InvoiceProductProcessingReceipt | null | undefined,
  current: () => boolean,
  more: boolean
): Promise<InvoiceProductProcessingReceipt | null> {
  if (more && prior?.afterLine != null) {
    const next = await readPage(prior.afterLine)
    return next && sameReceiptProof(prior, next)
      ? { ...next, entries: [...prior.entries, ...next.entries] }
      : current()
        ? readPage()
        : null
  }
  const first = await readPage()
  if (!prior || !first || !sameReceiptProof(prior, first)) {
    return first
  }
  let refreshed = first
  while (
    current() &&
    refreshed.afterLine != null &&
    refreshed.entries.length < prior.entries.length
  ) {
    const page = await readPage(refreshed.afterLine)
    if (!page || !sameReceiptProof(first, page)) {
      return current() ? readPage() : null
    }
    const previousCursor = refreshed.afterLine
    refreshed = { ...page, entries: [...refreshed.entries, ...page.entries] }
    if (page.afterLine !== null && page.afterLine <= previousCursor) {
      return first
    }
  }
  return refreshed
}

export function PegolottiInvoiceProductProcessing({
  supplierId,
  document,
  onOpened
}: {
  supplierId: PegolottiLiveSupplierId
  document: InvoiceProductProcessingRequest['document']
  onOpened?: () => void
}): React.JSX.Element | null {
  const activeProfileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  if (!activeProfileId) {
    return null
  }
  return (
    <InvoiceProductReceipt
      key={JSON.stringify([activeProfileId, supplierId, document.kind, document.id])}
      scope={{ profileId: activeProfileId, supplierId, document }}
      onOpened={onOpened}
    />
  )
}

function InvoiceProductReceipt({
  scope,
  onOpened
}: {
  scope: InvoiceProductProcessingRequest
  onOpened?: () => void
}) {
  const t = useTranslate()
  const api = window.api?.pegolotti
  const mounted = useMountedRef()
  const [receipt, setReceipt] = useState<InvoiceProductProcessingReceipt | null | undefined>(
    undefined
  )
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [opening, setOpening] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const loadMore = useRef<() => void>(() => {})
  const {
    profileId,
    supplierId,
    document: { kind, id }
  } = scope
  useEffect(() => {
    if (!open || !api || typeof api.invoiceProductProcessing !== 'function') {
      return
    }
    const run = createCoalescingKeyedRunner<void>()
    let watching = true
    let latest: InvoiceProductProcessingReceipt | null | undefined
    const current = () => watching && profileIsCurrent(profileId)
    const readPage = (afterLine?: number) =>
      api.invoiceProductProcessing({ profileId, supplierId, document: { kind, id }, afterLine })
    const load = (more = false) => {
      void run(id, more ? 'next' : 'refresh', async () => {
        if (!current()) {
          return
        }
        const showLoading = latest === undefined || more
        if (showLoading) {
          setLoading(true)
          setNotice(null)
        }
        await finishPegolottiAction(
          async () => {
            try {
              const value = await readReceiptPages(readPage, latest, current, more)
              if (current()) {
                latest = value
                setReceipt(value)
              }
            } catch {
              if (current()) {
                setNotice('Le suivi de ce document est indisponible.')
              }
            }
          },
          () => {
            if (showLoading && current()) {
              setLoading(false)
            }
          }
        )
      })
    }
    loadMore.current = () => load(true)
    setReceipt(undefined)
    const stopSupplier = api.onSupplierChange?.((changed) => {
      if (changed === supplierId) {
        load()
      }
    })
    const stopProducts = subscribeToProductReviewActivity(profileId, () => load())
    load()
    return () => {
      watching = false
      stopSupplier?.()
      stopProducts()
    }
  }, [api, open, profileId, supplierId, kind, id])

  if (
    !api ||
    typeof api.invoiceProductProcessing !== 'function' ||
    typeof api.openInvoiceProductProcessing !== 'function'
  ) {
    return null
  }
  const current = () => mounted.current && profileIsCurrent(profileId)

  async function follow(entry: InvoiceProductProcessingEntry) {
    if (!current() || !receipt || opening || !api) {
      return
    }
    setOpening(entry.caseId)
    setNotice(null)
    await finishPegolottiAction(
      async () => {
        try {
          const target = await api.openInvoiceProductProcessing({
            ...scope,
            sourceHash: receipt.sourceHash,
            analysisHash: receipt.analysisHash,
            caseId: entry.caseId,
            evidenceRevision: entry.evidenceRevision
          })
          if (current() && target) {
            await openPegolottiConversation({
              ...target,
              profileId: scope.profileId,
              displayName: 'Agent Produits',
              target: { kind: 'local' },
              onOpened: () => {
                targetBotLinkItem(target.sessionId, target.itemId)
                onOpened?.()
              }
            })
          } else if (current()) {
            setNotice('Le message exact de ce dossier n’est pas encore vérifiable.')
          }
        } catch {
          if (current()) {
            setNotice('Le message de ce dossier est indisponible.')
          }
        }
      },
      () => {
        if (current()) {
          setOpening(null)
        }
      }
    )
  }

  return (
    <Collapsible
      className="group shrink-0 border-b border-border px-4 py-2"
      open={open}
      onOpenChange={setOpen}
    >
      <CollapsibleTrigger variant="row" className="justify-start gap-2 text-sm">
        <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
        {t('pegolotti.invoices.2539d1c94dc8', 'Track product matching')}
      </CollapsibleTrigger>
      <CollapsibleContent className="scrollbar-sleek max-h-56 space-y-2 overflow-y-auto px-2 pb-2 text-sm">
        {loading && (
          <p role="status">{t('pegolotti.invoices.a80dd9bc3fb4', 'Reading tracking…')}</p>
        )}
        {notice && (
          <p role="status" className="text-muted-foreground">
            {notice}
          </p>
        )}
        {receipt === null && !loading && (
          <p className="text-muted-foreground">
            {t(
              'pegolotti.invoices.59a9901a5d68',
              'No matching evidence is available for this document.'
            )}
          </p>
        )}
        {receipt?.status === 'waiting-for-catalogue' && (
          <p>{t('pegolotti.invoices.626f2faf0062', 'The supplier catalogue is awaited.')}</p>
        )}
        {receipt?.status === 'waiting-for-review' && (
          <p>{t('pegolotti.invoices.a915ff87c4f3', 'The order is awaiting reference review.')}</p>
        )}
        {receipt?.status === 'examined' && !receipt.entries.length && (
          <p>{t('pegolotti.invoices.40a055d57c62', 'No product cases to review.')}</p>
        )}
        {receipt && receipt.entries.length > 0 && (
          <ul className="divide-y divide-border">
            {receipt.entries.map((entry) => (
              <li
                key={entry.caseId}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div className="min-w-0">
                  <p className="font-medium">{entry.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('pegolotti.invoices.2695921718c1', 'Page')} {entry.page} ·{' '}
                    {caseStatus[entry.status]}
                  </p>
                </div>
                {entry.hasDelivery && (
                  <PegolottiChatButton
                    label={t('pegolotti.invoices.531096d80aa0', 'Open Product Agent work')}
                    disabled={opening !== null}
                    pending={opening === entry.caseId}
                    onClick={() => void follow(entry)}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {receipt?.afterLine != null && (
          <Button size="xs" variant="outline" disabled={loading} onClick={() => loadMore.current()}>
            {t('pegolotti.invoices.298b9ddf277b', 'Next cases')}
          </Button>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

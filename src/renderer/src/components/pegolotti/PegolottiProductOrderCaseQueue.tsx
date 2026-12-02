import { ChevronRight } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  requestPegolottiNavigation,
  type PegolottiNavigationRequest
} from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useMountedRef } from '@/hooks/useMountedRef'
import { targetBotLinkItem } from '@/lib/agent-session/open/bot-link-item-target'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import type {
  ProductOrderCaseListEntry,
  ProductOrderCaseListPage,
  ProductOrderCaseMatchReason,
  ProductOrderCaseOrderScope
} from '../../../../shared/pegolotti-product-order-case-list'
import { PegolottiChatButton } from './PegolottiChatButton'

type Api = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'listIncompleteProductOrderCases' | 'openProductOrderCase'
>

type QueueProps = {
  profileId: string
  order?: ProductOrderCaseOrderScope
  onExamOpened?: () => void
  onOrderOpened?: () => void
}

const matchReasons = {
  'reference-or-gtin-conflict': 'Le code-barres et la référence fournisseur ne concordent pas.',
  'multiple-candidates': 'Plusieurs références du catalogue correspondent à cette ligne.',
  'label-candidates-to-review': 'Le libellé seul ne permet pas de confirmer une référence.'
} satisfies Record<ProductOrderCaseMatchReason, string>

const reviewReasons = {
  'native-rejected': 'La tâche n’a pas pu être confiée à l’Agent Produits.',
  'turn-without-result': 'L’Agent Produits n’a enregistré aucune conclusion.'
} satisfies Record<ProductOrderCaseListEntry['reason'], string>

export function PegolottiPortalOrderCaseQueue({
  order,
  onExamOpened
}: {
  order: ProductOrderCaseOrderScope
  onExamOpened?: () => void
}) {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  return profileId ? (
    <PegolottiProductOrderCaseQueue
      key={JSON.stringify([profileId, order.supplierId, order.orderId])}
      profileId={profileId}
      order={order}
      onExamOpened={onExamOpened}
    />
  ) : null
}

export function PegolottiProductOrderCaseQueue(props: QueueProps) {
  const [open, setOpen] = useState(false)
  const api = window.api?.pegolotti
  if (!api?.listIncompleteProductOrderCases || !api.openProductOrderCase) {
    return null
  }

  return (
    <Collapsible
      className={props.order ? 'group border-b border-border px-4 py-2' : 'group'}
      open={open}
      onOpenChange={setOpen}
    >
      <CollapsibleTrigger variant="summary" className="justify-start">
        <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
        {props.order
          ? 'Rapprochements de cette commande à examiner'
          : 'Rapprochements de commandes sans conclusion'}
      </CollapsibleTrigger>
      <CollapsibleContent>
        {open && <ProductOrderCaseList key={props.profileId} api={api} {...props} />}
      </CollapsibleContent>
    </Collapsible>
  )
}

function ProductOrderCaseList({
  api,
  profileId,
  order,
  onExamOpened,
  onOrderOpened
}: QueueProps & { api: Api }) {
  const mounted = useMountedRef()
  const pending = useRef(false)
  const [page, setPage] = useState<ProductOrderCaseListPage | null>(null)
  const [reading, setReading] = useState(false)
  const [readingError, setReadingError] = useState(false)
  const [opening, setOpening] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ caseId: string; message: string } | null>(null)
  const orderId = order?.orderId
  const supplierId = order?.supplierId

  const current = useCallback(() => {
    const profile = useAppStore.getState()
    return (
      mounted.current && profile.activeOrcaProfileId === profileId && !profile.orcaProfileSwitching
    )
  }, [mounted, profileId])

  const read = useCallback(
    async (after?: string) => {
      if (!current() || pending.current) {
        return
      }
      pending.current = true
      setReading(true)
      setReadingError(false)
      try {
        const next = await api.listIncompleteProductOrderCases({
          profileId,
          after,
          ...(supplierId && orderId && { order: { supplierId, orderId } })
        })
        if (current() && next) {
          setPage((prior) =>
            after && prior && prior.botId === next.botId
              ? { ...next, entries: [...prior.entries, ...next.entries] }
              : next
          )
        } else if (current()) {
          setReadingError(true)
        }
      } catch {
        if (current()) {
          setReadingError(true)
        }
      } finally {
        pending.current = false
        if (current()) {
          setReading(false)
        }
      }
    },
    [api, current, orderId, profileId, supplierId]
  )

  useEffect(() => {
    void read()
  }, [read])

  function openSource(caseId: string, request: PegolottiNavigationRequest) {
    if (!current()) {
      return
    }
    if (requestPegolottiNavigation(request)) {
      onOrderOpened?.()
    } else {
      setNotice({ caseId, message: 'Cette source est indisponible dans ce profil.' })
    }
  }

  async function openExam(entry: ProductOrderCaseListEntry) {
    if (!current() || !page?.botId || opening) {
      return
    }
    setOpening(entry.caseId)
    setNotice(null)
    try {
      const { supplierId, caseId, evidenceRevision } = entry
      const target = await api.openProductOrderCase({
        profileId,
        botId: page.botId,
        supplierId,
        caseId,
        evidenceRevision,
        ...(orderId && { orderId })
      })
      if (current() && target) {
        await openPegolottiConversation({
          ...target,
          profileId,
          displayName: 'Agent Produits',
          target: { kind: 'local' },
          onOpened: () => {
            targetBotLinkItem(target.sessionId, target.itemId)
            onExamOpened?.()
          }
        })
      } else if (current()) {
        setNotice({
          caseId: entry.caseId,
          message: orderId
            ? 'Le message exact de ce dossier n’est plus vérifiable. Actualisez les dossiers.'
            : 'Le message exact de ce dossier n’est plus vérifiable. Consultez la commande source.'
        })
      }
    } catch {
      if (current()) {
        setNotice({ caseId: entry.caseId, message: 'Le message du dossier est indisponible.' })
      }
    } finally {
      if (current()) {
        setOpening(null)
      }
    }
  }

  return (
    <div className="space-y-2 px-2.5 pb-2.5 text-sm">
      {!page && reading && <p role="status">Chargement des dossiers…</p>}
      {readingError && <p role="status">Impossible de lire les dossiers de l’Agent Produits.</p>}
      {page?.botId === null && <p>Agent Produits indisponible dans ce profil.</p>}
      {page?.botId && page.entries.length === 0 && (
        <p>
          {orderId
            ? 'Aucun dossier sans conclusion pour cette commande.'
            : 'Aucun dossier sans conclusion.'}
        </p>
      )}
      {page && page.entries.length > 0 && (
        <ul className="scrollbar-sleek max-h-80 divide-y divide-border overflow-y-auto">
          {page.entries.map((entry) => (
            <li key={entry.caseId} className="space-y-1 py-2">
              <p className="break-words font-medium text-foreground">{entry.name}</p>
              <p className="break-words text-xs text-muted-foreground">
                {entry.supplierName ?? 'Fournisseur'} · {entry.orderReference} · Ligne{' '}
                {entry.lineNumber}
                {entry.reference && ` · Réf. ${entry.reference}`}
              </p>
              <p className="text-xs text-muted-foreground">
                {entry.matchReason && `${matchReasons[entry.matchReason]} `}
                {reviewReasons[entry.reason]}
              </p>
              <div className="flex flex-wrap items-center gap-1">
                {!orderId && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      openSource(entry.caseId, {
                        destination: 'orders',
                        supplierId: entry.supplierId,
                        orderFocus: { id: entry.orderId, profileId }
                      })
                    }
                  >
                    Voir la commande
                  </Button>
                )}
                {entry.invoice && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      const invoice = entry.invoice
                      if (invoice) {
                        openSource(entry.caseId, {
                          destination: 'invoices',
                          supplierId: entry.supplierId,
                          invoiceFocus: { ...invoice, profileId }
                        })
                      }
                    }}
                  >
                    Facture · page {entry.invoice.page}
                  </Button>
                )}
                {entry.articleId && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      if (entry.articleId) {
                        openSource(entry.caseId, {
                          destination: 'store',
                          focus: { profileId, productId: entry.articleId }
                        })
                      }
                    }}
                  >
                    Voir dans Mon magasin
                  </Button>
                )}
                {entry.reason === 'turn-without-result' && (
                  <PegolottiChatButton
                    label="Voir l’examen de l’agent"
                    disabled={opening !== null}
                    pending={opening === entry.caseId}
                    onClick={() => void openExam(entry)}
                  />
                )}
              </div>
              {Boolean(entry.candidates?.length) && (
                <ul className="flex flex-wrap gap-x-3 px-2">
                  {entry.candidates?.map(({ productId, name, reference }) => (
                    <li key={productId} className="min-w-0">
                      <Button
                        type="button"
                        size="xs"
                        variant="link"
                        className="h-auto px-0 text-left whitespace-normal"
                        onClick={() =>
                          openSource(entry.caseId, {
                            destination: 'catalogue',
                            supplierId: entry.supplierId,
                            productId
                          })
                        }
                      >
                        {name
                          ? [name, reference].filter(Boolean).join(' · ')
                          : (reference ?? productId)}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {notice?.caseId === entry.caseId && (
                <p role="status" className="text-xs text-muted-foreground">
                  {notice.message}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {(page || readingError) && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={reading}
            onClick={() => void read()}
          >
            Actualiser
          </Button>
        )}
        {page?.nextCursor && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={reading}
            onClick={() => void read(page.nextCursor ?? undefined)}
          >
            Afficher la suite
          </Button>
        )}
      </div>
    </div>
  )
}

import { PegolottiDiscoveryProductSummary } from './PegolottiDiscoveryProductSummary'
import {
  PegolottiDiscoveryFilters,
  matches,
  searchText,
  type OfferFilter
} from './PegolottiDiscoveryFilters'
import {
  finishPegolottiAction,
  failPegolottiAction
} from '@/components/pegolotti/pegolotti-action-lifecycle'
import { Inbox, Search, SlidersHorizontal } from 'lucide-react'
import { useContext, useDeferredValue, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { openPegolottiAssistantChat } from '@/lib/pegolotti-assistant-chat'
import { useAppStore } from '@/store'
import type {
  PegolottiDiscoveryDecision,
  PegolottiDiscoveryInbox,
  PegolottiDiscoveryOffer,
  PegolottiDiscoveryProduct,
  PegolottiSupplierDiscoveryApi
} from '../../../../shared/pegolotti-supplier-discovery'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { PegolottiSupplierDiscoveryOffer } from './PegolottiSupplierDiscoveryOffer'
import { PegolottiSupplierDiscoveryPreferences } from './PegolottiSupplierDiscoveryPreferences'
import { PegolottiBusinessWorkspace } from './pegolotti-business-workspace'
import { OfferRows, ProductList, ProductListEmpty } from './PegolottiSupplierDiscoveryLists'

import { useTranslate } from '@/i18n/use-translate'

export function PegolottiSupplierDiscovery({
  api,
  profileId,
  initialProductId,
  initialQuery = '',
  onOpenChat
}: {
  api: PegolottiSupplierDiscoveryApi
  profileId: string
  initialProductId?: string
  initialQuery?: string
  onOpenChat: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [inbox, setInbox] = useState<PegolottiDiscoveryInbox>()
  const [focusedProduct, setFocusedProduct] = useState<PegolottiDiscoveryProduct>()
  const [offers, setOffers] = useState<{ productId: string; rows: PegolottiDiscoveryOffer[] }>()
  const [selectedId, setSelectedId] = useState(initialProductId)
  const [filter, setFilter] = useState<OfferFilter>('all')
  const [followed, setFollowed] = useState(false)
  const [productQuery, setProductQuery] = useState(initialProductId ? '' : initialQuery)
  const [offerQuery, setOfferQuery] = useState(initialProductId ? initialQuery : '')
  const [offerId, setOfferId] = useState<string>()
  const [preferences, showPreferences] = useState(false)
  const [changing, setChanging] = useState(false)
  const [searching, setSearching] = useState(false)
  const [failedInbox, setFailedInbox] = useState(false)
  const [failedOffers, setFailedOffers] = useState(false)
  const [revision, setRevision] = useState(0)
  const mainAssistant = useContext(PegolottiBusinessWorkspace)?.inMainAssistant

  const refresh = () => setRevision((value) => value + 1)
  useEffect(
    () =>
      api.onChanged((updatedProfile) => {
        if (updatedProfile === profileId) {
          setRevision((value) => value + 1)
        }
      }),
    [api, profileId]
  )
  useEffect(() => {
    let current = true
    void api.inbox(profileId).then(
      async (value) => {
        const focused =
          initialProductId &&
          !value.products.some((product) => product.productId === initialProductId)
            ? await api.product({ profileId, productId: initialProductId }).catch(() => undefined)
            : undefined
        if (current) {
          setInbox(value)
          setFocusedProduct(focused)
          setSelectedId((id) =>
            (id && id === focused?.productId) ||
            value.products.some((item) => item.productId === id)
              ? id
              : (value.products.find((item) => item.unreadCount > 0) ?? value.products[0])
                  ?.productId
          )
          setFailedInbox(false)
        }
      },
      () => {
        if (current) {
          setFailedInbox(true)
        }
      }
    )
    return () => {
      current = false
    }
  }, [api, initialProductId, profileId, revision])

  const productSearch = searchText(useDeferredValue(productQuery))
  const products =
    inbox?.products.filter(
      (item) => (!followed || item.enabled) && searchText(item.name).includes(productSearch)
    ) ?? []
  const exactProduct = selectedId && selectedId === initialProductId && !productSearch
  const product =
    products.find((item) => item.productId === selectedId) ??
    (exactProduct && focusedProduct?.productId === selectedId
      ? focusedProduct
      : (products.find((item) => item.unreadCount > 0) ?? products[0]))
  const productId = product?.productId

  useEffect(() => {
    if (!productId) {
      return
    }
    let current = true
    setFailedOffers(false)
    void api.offers({ profileId, productId }).then(
      (rows) => {
        if (current) {
          setOffers({ productId, rows })
        }
      },
      () => {
        if (current) {
          setFailedOffers(true)
        }
      }
    )
    return () => {
      current = false
    }
  }, [api, profileId, productId, revision])

  const rows = offers?.productId === productId ? (offers?.rows ?? []) : []
  const offer = rows.find(({ id }) => id === offerId)
  const offerSearch = searchText(offerQuery)
  const visible = rows.filter(
    (item) =>
      matches(item, filter) &&
      searchText([item.name, item.supplierName, item.reference].filter(Boolean).join(' ')).includes(
        offerSearch
      )
  )

  function select(id: string) {
    setSelectedId(id)
    setFilter('all')
    setOfferQuery('')
    setOfferId(undefined)
    showPreferences(false)
  }

  function openOffer(item: PegolottiDiscoveryOffer) {
    setSelectedId(item.productId)
    setOfferId(item.id)
    if (!item.readAt) {
      void api
        .markRead({ profileId, productId: item.productId, offerId: item.id })
        .then((saved) => {
          if (saved) {
            refresh()
          }
        })
        .catch(() =>
          toast.error(t('pegolotti.suppliers.e34f0c6c27aa', 'Could not mark this offer as read.'))
        )
    }
  }

  async function decide(decision: PegolottiDiscoveryDecision['decision']) {
    if (!offer || changing) {
      return
    }
    setChanging(true)
    await finishPegolottiAction(
      async () => {
        try {
          if (
            !(await api.decide({
              profileId,
              productId: offer.productId,
              offerId: offer.id,
              decision
            }))
          ) {
            failPegolottiAction('Offer unavailable')
          }
          refresh()
          setOfferId(undefined)
        } catch {
          toast.error(t('pegolotti.suppliers.e3bb445ad722', 'Could not save the decision.'))
        }
      },
      () => {
        setChanging(false)
      }
    )
  }

  async function search() {
    if (!productId || searching) {
      return
    }
    setSearching(true)
    return await finishPegolottiAction(
      async () => {
        try {
          const bot = await api.search({ profileId, productId })
          const state = useAppStore.getState()
          if (state.activeOrcaProfileId !== profileId || state.orcaProfileSwitching) {
            return
          }
          toast.success(
            t('pegolotti.suppliers.631731daf533', 'Search started. Offers will appear here.')
          )
          if (!mainAssistant && (await openPegolottiAssistantChat(bot))) {
            onOpenChat()
          }
        } catch {
          toast.error(
            t(
              'pegolotti.suppliers.329fe7328520',
              'Could not start the search. Open the Research Agent to check its access.'
            )
          )
        }
      },
      () => {
        setSearching(false)
      }
    )
  }

  return (
    <PegolottiPage>
      <PegolottiPageHeader title={t('pegolotti.suppliers.9dd834644a0d', 'New offers')} icon={Inbox}>
        <PegolottiAgentButton
          name="Agent Recherche"
          role="discovery"
          prepare={api.prepareAssistant}
          onOpened={onOpenChat}
        />
      </PegolottiPageHeader>
      <PegolottiPageContent>
        {failedInbox && (
          <div
            role="alert"
            className="mb-3 flex flex-wrap items-center gap-2 text-sm text-destructive"
          >
            {t('pegolotti.suppliers.dffe5f836bb1', 'Could not load the inbox.')}
            <Button type="button" variant="outline" size="sm" onClick={refresh}>
              {t('pegolotti.suppliers.a643680800f4', 'Retry')}
            </Button>
          </div>
        )}
        <div className="grid min-w-0 items-start gap-4 @4xl/pego:grid-cols-[minmax(14rem,1fr)_minmax(0,2.6fr)]">
          <section
            aria-label={t('pegolotti.suppliers.91271a48fe5d', 'Store items')}
            className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
          >
            <div className="space-y-2 border-b border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">
                  {t('pegolotti.suppliers.3ea977e899d7', 'Boxes per item')}
                </h2>
                {!!inbox?.unreadCount && (
                  <Badge variant="secondary">
                    {t('pegolotti.suppliers.discoveryUnreadCount', '{{count}} unread', {
                      count: inbox.unreadCount,
                      defaultValue_one: '{{count}} unread'
                    })}
                  </Badge>
                )}
              </div>
              <Input
                aria-label={t('pegolotti.suppliers.dab155b7b8ca', 'Search for a store item')}
                placeholder={t('pegolotti.suppliers.5bb8f716dcec', 'Search for an item…')}
                value={productQuery}
                onChange={(event) => setProductQuery(event.target.value)}
              />
              <Button
                type="button"
                variant={followed ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={followed}
                onClick={() => setFollowed((value) => !value)}
              >
                {t('pegolotti.suppliers.c9d90fbe4d18', 'Tracked items')}
              </Button>
            </div>
            <ProductList products={products} selected={productId} onSelect={select} />
            {!products.length && (
              <ProductListEmpty
                status={
                  inbox
                    ? inbox.products.length
                      ? 'filtered'
                      : 'empty'
                    : failedInbox
                      ? 'failed'
                      : 'loading'
                }
              />
            )}
          </section>
          {product && (
            <section
              aria-label={t('pegolotti.suppliers.4d99c61a9784', 'Offers for {{value0}}', {
                value0: product.name
              })}
              className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
            >
              <div className="space-y-3 border-b border-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <PegolottiDiscoveryProductSummary product={product} />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => showPreferences(true)}
                    >
                      <SlidersHorizontal aria-hidden="true" />{' '}
                      {t('pegolotti.suppliers.602961557500', 'Preferences')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={searching}
                      onClick={() => void search()}
                    >
                      <Search aria-hidden="true" />{' '}
                      {searching
                        ? t('pegolotti.suppliers.8f63cd25daa0', 'Starting…')
                        : t('pegolotti.suppliers.8d835e16488f', 'Search for offers')}
                    </Button>
                  </div>
                </div>
                <PegolottiDiscoveryFilters
                  rows={rows}
                  filter={filter}
                  onFilter={setFilter}
                  query={offerQuery}
                  onQuery={setOfferQuery}
                />
              </div>
              <OfferRows offers={visible} onOpen={openOffer} />
              {visible.length === 0 && (
                <div className="p-4 text-sm text-muted-foreground" role="status">
                  {failedOffers ? (
                    <>
                      {t('pegolotti.suppliers.65b9a31efcf7', 'Could not load these offers.')}{' '}
                      <Button type="button" variant="outline" size="sm" onClick={refresh}>
                        {t('pegolotti.suppliers.a643680800f4', 'Retry')}
                      </Button>
                    </>
                  ) : offers?.productId !== productId ? (
                    t('pegolotti.suppliers.faab629365de', 'Loading offers…')
                  ) : rows.length > 0 ? (
                    t('pegolotti.suppliers.b831fb263230', 'No offers match this filter.')
                  ) : (
                    t('pegolotti.suppliers.a69f95d1da61', 'No offers received for this item.')
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </PegolottiPageContent>
      {offer && product && (
        <PegolottiSupplierDiscoveryOffer
          offer={offer}
          productName={product.name}
          changing={changing}
          onDecide={(decision) => void decide(decision)}
          onClose={() => setOfferId(undefined)}
        />
      )}
      {preferences && product && (
        <PegolottiSupplierDiscoveryPreferences
          key={product.productId}
          product={product}
          onSave={async (input) => {
            await api.savePreference({ ...input, profileId, productId: product.productId })
            refresh()
          }}
          onClose={() => showPreferences(false)}
        />
      )}
    </PegolottiPage>
  )
}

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

const filters = [
  { id: 'all', label: 'Toutes' },
  { id: 'unread', label: 'Non lues' },
  { id: 'pending', label: 'À examiner' },
  { id: 'accepted', label: 'Retenues' },
  { id: 'rejected', label: 'Écartées' }
] as const

type OfferFilter = (typeof filters)[number]['id']

function matches(offer: PegolottiDiscoveryOffer, filter: OfferFilter): boolean {
  return filter === 'all' || (filter === 'unread' ? !offer.readAt : offer.decision === filter)
}

function searchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('fr')
    .trim()
}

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
        .catch(() => toast.error('Impossible de marquer cette offre comme lue.'))
    }
  }

  async function decide(decision: PegolottiDiscoveryDecision['decision']) {
    if (!offer || changing) {
      return
    }
    setChanging(true)
    try {
      if (
        !(await api.decide({ profileId, productId: offer.productId, offerId: offer.id, decision }))
      ) {
        throw new Error('Offer unavailable')
      }
      refresh()
      setOfferId(undefined)
    } catch {
      toast.error('Impossible d’enregistrer la décision.')
    } finally {
      setChanging(false)
    }
  }

  async function search() {
    if (!productId || searching) {
      return
    }
    setSearching(true)
    try {
      const bot = await api.search({ profileId, productId })
      const state = useAppStore.getState()
      if (state.activeOrcaProfileId !== profileId || state.orcaProfileSwitching) {
        return
      }
      toast.success('Recherche lancée. Les offres apparaîtront ici.')
      if (!mainAssistant && (await openPegolottiAssistantChat(bot))) {
        onOpenChat()
      }
    } catch {
      toast.error(
        'Impossible de lancer la recherche. Ouvre l’Agent Recherche pour vérifier son accès.'
      )
    } finally {
      setSearching(false)
    }
  }

  return (
    <PegolottiPage>
      <PegolottiPageHeader title="Nouvelles offres" icon={Inbox}>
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
            Impossible de charger la boîte de réception.
            <Button type="button" variant="outline" size="sm" onClick={refresh}>
              Réessayer
            </Button>
          </div>
        )}
        <div className="grid min-w-0 items-start gap-4 @4xl/pego:grid-cols-[minmax(14rem,1fr)_minmax(0,2.6fr)]">
          <section
            aria-label="Articles du magasin"
            className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
          >
            <div className="space-y-2 border-b border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Boîtes par article</h2>
                {!!inbox?.unreadCount && (
                  <Badge variant="secondary">{inbox.unreadCount} non lues</Badge>
                )}
              </div>
              <Input
                aria-label="Rechercher un article du magasin"
                placeholder="Rechercher un article…"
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
                Articles suivis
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
              aria-label={`Offres pour ${product.name}`}
              className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
            >
              <div className="space-y-3 border-b border-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-semibold wrap-anywhere">{product.name}</h2>
                    <p className="text-sm text-muted-foreground">
                      {product.offerCount} {product.offerCount === 1 ? 'offre' : 'offres'} ·{' '}
                      {product.unreadCount} non {product.unreadCount === 1 ? 'lue' : 'lues'}
                    </p>
                    {product.enabled && (
                      <Badge variant="outline" className="mt-2">
                        En recherche
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => showPreferences(true)}
                    >
                      <SlidersHorizontal aria-hidden="true" /> Préférences
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={searching}
                      onClick={() => void search()}
                    >
                      <Search aria-hidden="true" />{' '}
                      {searching ? 'Lancement…' : 'Rechercher des offres'}
                    </Button>
                  </div>
                </div>
                <div role="group" aria-label="Filtrer les offres" className="flex flex-wrap gap-1">
                  {filters.map(({ id, label }) => (
                    <Button
                      type="button"
                      key={id}
                      size="sm"
                      variant={id === filter ? 'secondary' : 'ghost'}
                      aria-pressed={id === filter}
                      onClick={() => setFilter(id)}
                    >
                      {label}{' '}
                      <span className="tabular-nums text-muted-foreground">
                        {rows.filter((item) => matches(item, id)).length}
                      </span>
                    </Button>
                  ))}
                </div>
                {rows.length > 0 && (
                  <Input
                    aria-label="Rechercher dans les offres"
                    placeholder="Offre, fournisseur ou référence…"
                    value={offerQuery}
                    onChange={(event) => setOfferQuery(event.target.value)}
                  />
                )}
              </div>
              <OfferRows offers={visible} onOpen={openOffer} />
              {visible.length === 0 && (
                <div className="p-4 text-sm text-muted-foreground" role="status">
                  {failedOffers ? (
                    <>
                      Impossible de charger ces offres.{' '}
                      <Button type="button" variant="outline" size="sm" onClick={refresh}>
                        Réessayer
                      </Button>
                    </>
                  ) : offers?.productId !== productId ? (
                    'Chargement des offres…'
                  ) : rows.length > 0 ? (
                    'Aucune offre ne correspond à ce filtre.'
                  ) : (
                    'Aucune offre reçue pour cet article.'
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

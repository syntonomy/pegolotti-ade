import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketInput, PegolottiBasketResult } from '../../shared/pegolotti-basket'
import {
  PEGOLOTTI_DEMO_PRODUCTS,
  PEGOLOTTI_DEMO_SUPPLIERS,
  type PegolottiDemoBasketNeed
} from '../../shared/pegolotti-demo-basket'
import type { PegolottiStoreProductDetails } from '../../shared/pegolotti-restaurant-store'
import type { DeclaredDispatchCondition } from './declared-dispatch-pricing'
import { withCommercialEvidence } from './gpt-basket-commercial-application'
import { planPegolottiBasketFromCurrentEvidence } from './gpt-basket-current'
import { incompleteDispatch } from './gpt-basket-result'
import {
  gptDispatchSourceFingerprint,
  type GptDispatchCommercialProgram,
  type GptDispatchCommercialRule
} from './gpt-dispatch/engine'
import type { SupplierDispatchOffer } from './supplier-adapter'

const date = '2026-11-02'
const observedAt = `${date}T12:00:00.000Z`
const rates = [
  {
    supplierId: 'grossiste-alpha',
    packs: [
      [2.5, 460],
      [5, 2050],
      [100, 1700]
    ]
  },
  {
    supplierId: 'grossiste-beta',
    packs: [
      [5, 1700],
      [5, 1185],
      [100, 1550]
    ]
  },
  {
    supplierId: 'grossiste-gamma',
    packs: [
      [2.5, 785],
      [5, 1800],
      [50, 475]
    ]
  }
] as const satisfies readonly {
  supplierId: PegolottiLiveSupplierId
  packs: readonly (readonly [number, number])[]
}[]

const minimum = 5
const freeDeliveryFrom = 45
const deliveryFee = 2.5
const discount = 2
const deliveryVat = 20
const deliveryVatClause = `TVA de démonstration sur la livraison de ${deliveryVat} %.`
const commercialText =
  `Exemple fictif. Minimum de ${minimum} € HT après remise. Livraison de ${deliveryFee} € HT sous ${freeDeliveryFrom} € HT net, gratuite à partir de ce seuil. ` +
  `Remise immédiate de ${discount} % sur les produits. Aucune remise de fin d’année. ${deliveryVatClause}`

function demoDeclaration(supplierId: PegolottiLiveSupplierId): DeclaredDispatchCondition {
  const selector = { allTags: [], anyTags: [], excludeTags: [], offerIds: [] }
  const timing = { anchor: 'order', days: 0, certain: true } as const
  const citationIds = ['AGREEMENT_001']
  const common = {
    scope: 'supplier',
    selector,
    when: { anyOf: [] },
    basis: 'net',
    rate: 0,
    amount: 0,
    quantity: 0,
    priority: 0,
    stacking: 'successive',
    exclusiveGroup: '',
    timing,
    citationIds
  } satisfies Omit<GptDispatchCommercialRule, 'id' | 'kind'>
  const program: GptDispatchCommercialProgram = {
    supplier: supplierId,
    status: 'supported',
    rules: [
      { ...common, id: 'remise-demo', kind: 'discount', rate: discount },
      { ...common, id: 'minimum-demo', kind: 'minimum', amount: minimum },
      {
        ...common,
        id: 'livraison-demo',
        kind: 'fee',
        amount: deliveryFee,
        when: {
          anyOf: [{ allOf: [{ metric: 'net_eur', op: 'lt', value: freeDeliveryFrom, selector }] }]
        }
      }
    ],
    rebate: { basis: 'net', selector, timing, citationIds },
    generalCitationIds: citationIds,
    unsupported: [],
    ambiguities: []
  }
  return {
    supplierId,
    text: commercialText,
    summary: commercialText,
    program,
    revision: 1,
    updatedAt: observedAt,
    annualRebate: { status: 'none' },
    example: true
  }
}

export async function calculatePegolottiDemoBasket(
  needs: readonly PegolottiDemoBasketNeed[]
): Promise<PegolottiBasketResult> {
  const offers: SupplierDispatchOffer[] = []
  const records = new Map<string, PegolottiStoreProductDetails>()
  PEGOLOTTI_DEMO_PRODUCTS.forEach((product, index) => {
    const links = rates.map(({ supplierId, packs }, supplierIndex) => {
      const [quantityPerPack, amountCents] = packs[index]!
      const reference = `DEMO-${index + 1}-${supplierIndex + 1}`
      const packaging = `${quantityPerPack.toLocaleString('fr-FR')} ${product.unit === 'piece' ? 'pièces' : product.unit}`
      const offer = {
        id: reference,
        supplierId,
        reference,
        name: `${product.name} · ${packaging}`,
        observedAt,
        amountCents,
        packaging,
        taxBasis: 'HT',
        availability: 'available'
      } as const
      offers.push({
        product: offer,
        vatRate: product.unit === 'piece' ? 20 : 5.5,
        stockPacks: 180,
        fulfillment: 'delivery',
        availableOn: date,
        deliveryOn: date,
        validThrough: date
      })
      return {
        id: reference,
        supplierId,
        supplierProductId: reference,
        kind: 'exact',
        quantityPerPack,
        linkedAt: observedAt,
        endedAt: null,
        provenance: 'manual',
        packagingChanged: false,
        offer,
        offerWhenLinked: offer
      } as const
    })
    records.set(product.id, { product, offers: links, history: [] })
  })

  const input: PegolottiBasketInput = { needs: [], terms: [] }
  const seen = new Set<string>()
  for (const { productId, quantity } of needs) {
    const record = records.get(productId)
    if (
      !record ||
      seen.has(productId) ||
      !Number.isFinite(quantity) ||
      quantity < 0 ||
      quantity > 10_000 ||
      Math.round(quantity * 1000) / 1000 !== quantity ||
      (record.product.unit === 'piece' && !Number.isInteger(quantity))
    ) {
      return incompleteDispatch(
        date,
        ['Vérifie les articles et les quantités de la démonstration.'],
        [],
        'current'
      )
    }
    seen.add(productId)
    if (quantity === 0) {
      continue
    }
    const packageCeilings = record.offers.flatMap(({ quantityPerPack }) =>
      quantityPerPack ? [Math.ceil(quantity / quantityPerPack) * quantityPerPack] : []
    )
    input.needs.push({
      productId,
      quantity,
      maximumQuantity: Math.min(10_000, Math.max(quantity, ...packageCeilings))
    })
  }

  const declarations = new Map(
    PEGOLOTTI_DEMO_SUPPLIERS.map((supplierId) => [supplierId, demoDeclaration(supplierId)])
  )
  return await planPegolottiBasketFromCurrentEvidence(
    input,
    { product: (productId) => records.get(productId) ?? null },
    {
      offers,
      search: { timeoutMs: 1500 },
      commercial: (data, asOf) => {
        const evaluated = withCommercialEvidence(data, asOf, declarations)
        return {
          ...evaluated,
          data: {
            ...evaluated.data,
            registry: {
              ...evaluated.data.registry,
              supplierFacts: evaluated.data.scenario.suppliers.map(({ id, agreementText }) => ({
                supplierId: id,
                sourceFingerprint: gptDispatchSourceFingerprint(agreementText),
                shippingVatRate: deliveryVat,
                evidence: [{ field: 'agreementText', quote: deliveryVatClause }]
              }))
            }
          }
        }
      }
    },
    new Date(observedAt)
  )
}

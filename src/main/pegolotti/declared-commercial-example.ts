import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { GptDispatchCommercialProgram, GptDispatchCommercialRule } from './gpt-dispatch/engine'

export function declaredCommercialExample(supplierId: PegolottiLiveSupplierId) {
  const text =
    'Exemple fictif. Minimum après remise de 100 € HT par commande. Livraison à 12 € HT si le total après remise est inférieur à 250 € HT. Remise de 5 % sur les produits avant les frais de livraison. Aucune remise de fin d’année.'
  const selector = { allTags: [], anyTags: [], excludeTags: [], offerIds: [] }
  const timing = { anchor: 'order', days: 0, certain: true } as const
  const citationIds = ['AGREEMENT_001']
  const common = {
    selector,
    when: { anyOf: [] },
    basis: 'gross',
    rate: 0,
    amount: 0,
    quantity: 0,
    priority: 0,
    stacking: 'successive',
    exclusiveGroup: '',
    timing,
    citationIds
  } satisfies Omit<GptDispatchCommercialRule, 'id' | 'kind' | 'scope'>
  const program: GptDispatchCommercialProgram = {
    supplier: supplierId,
    status: 'supported',
    generalCitationIds: citationIds,
    unsupported: [],
    ambiguities: [],
    rebate: { basis: 'net', selector, timing: { ...timing, anchor: 'period_end' }, citationIds },
    rules: [
      { ...common, id: 'remise-exemple', kind: 'discount', scope: 'supplier', rate: 5 },
      {
        ...common,
        id: 'minimum-exemple',
        kind: 'minimum',
        scope: 'supplier',
        basis: 'net',
        amount: 100
      },
      {
        ...common,
        id: 'livraison-exemple',
        kind: 'fee',
        scope: 'supplier',
        basis: 'net',
        amount: 12,
        when: { anyOf: [{ allOf: [{ metric: 'net_eur', op: 'lt', value: 250, selector }] }] }
      }
    ]
  }
  return {
    text,
    program,
    summary:
      'Minimum 100 € HT · Franco 250 € HT · Port 12 € HT sous le franco · Remise 5 % · Aucune RFA'
  }
}

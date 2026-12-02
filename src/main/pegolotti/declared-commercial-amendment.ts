import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import * as z from 'zod'
import { commercialAgreementCitationsV7 } from '../../../vendor/pegolotti-gpt/lab/commercial-program-v7.mjs'
import type {
  PegolottiCommercialAmendmentProof,
  PegolottiCommercialConditionDocument,
  PegolottiDeclaredAnnualRebate,
  PegolottiDeclaredCommercialAmendment
} from '../../shared/pegolotti-declared-commercial-conditions'
import type { StoredCommercialConditions } from './declared-commercial-condition-versions'

const citations = z.array(z.string()).min(1)
const cited = z.looseObject({ citationIds: citations })
const rule = cited.extend({ id: z.string().min(1), kind: z.string(), scope: z.string() })
const program = z.looseObject({
  rules: z.array(rule).max(200),
  rebate: cited,
  generalCitationIds: citations
})

export function conditionFingerprint(base: StoredCommercialConditions): string {
  return createHash('sha256').update(JSON.stringify(base)).digest('hex')
}

type Terms = {
  program: unknown
  annualRebate?: PegolottiDeclaredAnnualRebate
  paymentDays?: number
}

export function composeDeclaredCommercialAmendment(
  base: StoredCommercialConditions,
  document: PegolottiCommercialConditionDocument,
  patch: Terms,
  amendment: PegolottiDeclaredCommercialAmendment
): Terms & {
  pricingText: string
  documents: PegolottiCommercialConditionDocument[]
  amendment: PegolottiCommercialAmendmentProof
  example: boolean
} {
  if (conditionFingerprint(base) !== amendment.baseFingerprint) {
    throw new Error(
      'Les conditions de référence ont changé à cette date. Relis-les avant de préparer l’avenant.'
    )
  }
  const previous = program.parse(base.program)
  const proposed = program.parse(patch.program)
  const baseText = base.pricingText ?? base.text
  const pricingText = `${baseText}\n\n${document.text}`
  if (pricingText.length > 100_000) {
    throw new Error(
      'L’accord cumulé dépasse la taille prise en charge. Confirme un accord consolidé.'
    )
  }
  const all = commercialAgreementCitationsV7(pricingText)
  const previousIds = commercialAgreementCitationsV7(baseText)
  const proposedIds = commercialAgreementCitationsV7(document.text)
  const toEffectiveIds = (
    ids: string[],
    source: Record<string, string>,
    preserveOfferCitations: boolean
  ): string[] => {
    return [
      ...new Set(
        ids.flatMap((id) => {
          if (preserveOfferCitations && /^OFFER\d+_\d+$/.test(id)) {
            return [id]
          }
          if (!Object.hasOwn(source, id)) {
            throw new Error('Une citation ne provient pas du document indiqué.')
          }
          const available = Object.entries(all)
          const exact = available.find(([, text]) => text === source[id])
          if (exact) {
            return [exact[0]]
          }
          const fragments = new Set(Object.values(commercialAgreementCitationsV7(source[id])))
          const fragmentsIds = available
            .filter(([, text]) => fragments.has(text))
            .map(([candidate]) => candidate)
          if (!fragmentsIds.length) {
            throw new Error('Le passage cité ne peut pas être retrouvé dans l’accord cumulé.')
          }
          return fragmentsIds
        })
      )
    ]
  }
  const patchQuote = (quote: string) => {
    if (!document.text.includes(quote)) {
      throw new Error('Chaque modification doit citer un passage exact de l’avenant.')
    }
    const id = Object.entries(proposedIds).find(([, text]) => text.includes(quote))?.[0]
    if (!id) {
      throw new Error('La modification ne dispose pas d’une citation exploitable.')
    }
    return toEffectiveIds([id], proposedIds, false)
  }
  const edits = new Map(amendment.edits.map((edit) => [edit.ruleId, edit]))
  const replacements = new Map(proposed.rules.map((change) => [change.id, change]))
  const baseIds = new Set(previous.rules.map(({ id }) => id))
  if (
    edits.size !== amendment.edits.length ||
    replacements.size !== proposed.rules.length ||
    amendment.edits.some(
      ({ ruleId, action }) =>
        !baseIds.has(ruleId) || (action === 'replace') !== replacements.has(ruleId)
    ) ||
    proposed.rules.some(({ id }) => baseIds.has(id) && !edits.has(id))
  ) {
    throw new Error('L’avenant doit identifier chaque règle remplacée ou retirée sans conflit.')
  }
  const hasRebateChange = Boolean(amendment.annualRebateQuote)
  const hasPaymentChange = Boolean(amendment.paymentDaysQuote)
  if (
    hasRebateChange !== (patch.annualRebate !== undefined) ||
    hasPaymentChange !== (patch.paymentDays !== undefined)
  ) {
    throw new Error('Toute nouvelle modalité de ristourne ou de paiement doit être citée.')
  }
  const clauses = [
    ...amendment.edits.map(({ quote }) => quote),
    ...(amendment.annualRebateQuote ? [amendment.annualRebateQuote] : []),
    ...(amendment.paymentDaysQuote ? [amendment.paymentDaysQuote] : [])
  ]
  if (!clauses.length && !proposed.rules.length) {
    throw new Error('L’avenant ne modifie aucune règle.')
  }
  const retained = previous.rules.filter(({ id }) => !edits.has(id))
  const newRules = proposed.rules.map((change) => {
    const original = previous.rules.find(({ id }) => id === change.id)
    if (original && original.kind !== change.kind) {
      throw new Error(
        'Pour changer le type de règle, identifie le retrait et ajoute une nouvelle règle.'
      )
    }
    if (
      change.kind !== 'discount' &&
      retained.some(
        (other) =>
          change.kind === other.kind &&
          change.scope === other.scope &&
          isDeepStrictEqual(change.selector, other.selector) &&
          isDeepStrictEqual(change.when, other.when)
      )
    ) {
      throw new Error(
        'Deux règles se recouvrent. Précise la règle existante que l’avenant remplace.'
      )
    }
    const quote = edits.get(change.id)?.quote
    return {
      ...change,
      citationIds: [
        ...new Set([
          ...toEffectiveIds(change.citationIds, proposedIds, false),
          ...(quote ? patchQuote(quote) : [])
        ])
      ]
    }
  })
  const rules = [
    ...retained.map((unchanged) => ({
      ...unchanged,
      citationIds: toEffectiveIds(unchanged.citationIds, previousIds, true)
    })),
    ...newRules
  ]
  if (rules.length > 200) {
    throw new Error('L’accord cumulé dépasse le nombre de règles pris en charge.')
  }
  const rebate = hasRebateChange ? proposed.rebate : previous.rebate
  return {
    example: base.example,
    documents: [
      ...(base.documents ?? [
        {
          kind: 'agreement' as const,
          versionId: base.versionId,
          effectiveFrom: base.effectiveFrom,
          text: base.text,
          source: base.source
        }
      ]),
      document
    ],
    amendment: {
      baseFingerprint: amendment.baseFingerprint,
      baseVersionId: base.versionId,
      effectiveFrom: amendment.effectiveFrom,
      clauses: [...new Set(clauses)],
      retainedRuleIds: retained.map(({ id }) => id)
    },
    pricingText,
    annualRebate: hasRebateChange ? patch.annualRebate : base.annualRebate,
    paymentDays: hasPaymentChange ? patch.paymentDays : base.paymentDays,
    program: {
      ...proposed,
      rules,
      rebate: {
        ...rebate,
        citationIds: toEffectiveIds(
          rebate.citationIds,
          hasRebateChange ? proposedIds : previousIds,
          !hasRebateChange
        )
      },
      generalCitationIds: [
        ...new Set([
          ...toEffectiveIds(previous.generalCitationIds, previousIds, true),
          ...toEffectiveIds(proposed.generalCitationIds, proposedIds, false),
          ...clauses.flatMap(patchQuote)
        ])
      ]
    }
  }
}

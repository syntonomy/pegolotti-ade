import * as z from 'zod'
import type {
  PegolottiAppliedCommercialRule,
  PegolottiBasketConditionAgreement,
  PegolottiBasketConditionProof,
  PegolottiCommercialCitation
} from '../../shared/pegolotti-basket-conditions'
import type { GptDispatchCandidate, GptDispatchLine } from './gpt-dispatch/result'
import type { GptDispatchRegistry } from './gpt-dispatch/snapshot'

const id = z.string().min(1).max(240)
const ruleKind = z.enum(['fee', 'discount', 'minimum', 'deferred_credit'])
const traceKind = ruleKind.or(z.literal('incremental_rebate'))
const ratio = z.object({
  numerator: z.string().regex(/^-?\d{1,128}$/),
  denominator: z.string().regex(/^[1-9]\d{0,127}$/)
})
const declaredRule = z.object({
  id,
  kind: z.string(),
  scope: z.enum(['offer_delivery', 'delivery', 'supplier']),
  basis: z.enum(['gross', 'net']),
  selector: z.object({ offerIds: z.array(id) }),
  rate: z.number().min(0).max(100),
  amount: z.number().nonnegative().optional(),
  stacking: z.enum(['successive', 'exclusive']).optional(),
  citationIds: z.array(id).min(1)
})
const registeredProgram = z.object({
  format: z.literal('commercial-program-v7'),
  status: z.literal('supported'),
  supplier: id,
  rules: z.array(declaredRule),
  rebate: z.object({ basis: z.literal('net'), citationIds: z.array(id).min(1) }),
  sources: z.record(id, z.unknown()),
  source: z.object({
    supplier: z.object({ id, agreementText: z.string() }),
    offerConditions: z.array(z.object({ offerId: id, conditionsText: z.string() })),
    invoiceReport: z.unknown()
  })
})
const ruleTrace = z.object({
  supplier: id,
  kind: traceKind,
  rule: id,
  group: z.string().max(1_024).optional(),
  citationIds: z.array(id).min(1),
  amountEur: z.number().nonnegative(),
  exactAmount: ratio.optional(),
  basisEur: z.number().nonnegative().optional(),
  exactBasis: ratio.optional(),
  includedInEconomic: z.boolean().optional()
})
const sourceCitation = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agreement'), text: z.string().min(1) }),
  z.object({ kind: z.literal('offer_conditions'), text: z.string().min(1), offerId: id }),
  z.object({ kind: z.literal('invoice_report') })
])
const invoicePeriod = z.object({
  period: z.object({ start: z.iso.date(), end: z.iso.date(), asOf: z.iso.date().optional() })
})
const offerGroup = z.tuple([z.string().min(1), id])
type Program = z.infer<typeof registeredProgram>
type DeclaredRule = z.infer<typeof declaredRule>
type Trace = z.infer<typeof ruleTrace>

type ProgramEntry = NonNullable<GptDispatchRegistry['commercialPrograms']>[number]
type NativeQuote = GptDispatchCandidate['nativeQuotes'][number]

function projectCitation(program: Program, citationId: string): PegolottiCommercialCitation | null {
  if (!Object.hasOwn(program.sources, citationId)) {
    return null
  }
  const source = sourceCitation.safeParse(program.sources[citationId]).data
  if (!source) {
    return null
  }
  if (source.kind === 'invoice_report') {
    if (!program.source.invoiceReport) {
      return null
    }
    const period = invoicePeriod.safeParse(program.source.invoiceReport).data?.period
    return { id: citationId, kind: source.kind, ...(period && { period }) }
  }
  const text =
    source.kind === 'agreement'
      ? program.source.supplier.agreementText
      : program.source.offerConditions.find(({ offerId }) => offerId === source.offerId)
          ?.conditionsText
  if (!text?.includes(source.text) || !source.text.trim()) {
    return null
  }
  const excerpt = Array.from(source.text.trim()).slice(0, 240).join('')
  return source.kind === 'agreement'
    ? { id: citationId, kind: source.kind, excerpt }
    : { id: citationId, kind: source.kind, excerpt, offerId: source.offerId }
}

function projectProduct(rule: DeclaredRule, trace: Trace, lines: readonly GptDispatchLine[]) {
  // Cached native order indices are quote-local. The offer in the native group is stable.
  const offerId =
    rule.scope === 'offer_delivery'
      ? readOfferGroup(trace.group)
      : rule.selector.offerIds.length === 1
        ? rule.selector.offerIds[0]
        : undefined
  if (!offerId || (rule.selector.offerIds.length && !rule.selector.offerIds.includes(offerId))) {
    return undefined
  }
  const products = new Set(
    lines
      .filter((line) => line.supplierId === trace.supplier && line.offerId === offerId)
      .map(({ productId }) => productId)
  )
  const [productId] = products
  return products.size === 1 && productId ? { productId, offerId } : undefined
}

function readOfferGroup(group: string | undefined): string | undefined {
  if (!group) {
    return undefined
  }
  try {
    return offerGroup.safeParse(JSON.parse(group)).data?.[1]
  } catch {
    return undefined
  }
}

function projectRule(
  program: Program,
  trace: Trace,
  lines: readonly GptDispatchLine[]
): PegolottiAppliedCommercialRule | null {
  if (trace.supplier !== program.supplier) {
    return null
  }
  const rebate =
    trace.kind === 'incremental_rebate' && trace.rule === 'annual_rebate' ? program.rebate : null
  const rule =
    trace.kind === 'incremental_rebate'
      ? undefined
      : program.rules.find(({ id, kind }) => id === trace.rule && kind === trace.kind)
  const selected = rebate ?? rule
  if (
    !selected ||
    selected.citationIds.length !== trace.citationIds.length ||
    selected.citationIds.some((citation, index) => citation !== trace.citationIds[index])
  ) {
    return null
  }
  const citations: PegolottiCommercialCitation[] = []
  for (const citationId of new Set(trace.citationIds)) {
    const citation = projectCitation(program, citationId)
    if (!citation) {
      return null
    }
    citations.push(citation)
  }
  const product = rule && projectProduct(rule, trace, lines)
  return {
    ruleId: trace.rule,
    kind: trace.kind,
    amountHtEur: trace.amountEur,
    basis: selected.basis,
    ...(trace.exactAmount && { exactAmount: trace.exactAmount }),
    ...(trace.basisEur !== undefined && { basisHtEur: trace.basisEur }),
    ...(trace.exactBasis && { exactBasis: trace.exactBasis }),
    ...(rule && { ratePercent: rule.rate }),
    ...(trace.includedInEconomic !== undefined && { includedInEconomic: trace.includedInEconomic }),
    ...(trace.kind === 'minimum' && rule?.amount !== undefined && { minimumHtEur: rule.amount }),
    ...(trace.kind === 'discount' && rule?.stacking && { stacking: rule.stacking }),
    ...(product && { product }),
    citations
  }
}

export function projectGptBasketConditionProof(
  agreement: PegolottiBasketConditionAgreement,
  entry: ProgramEntry,
  quote: NativeQuote,
  lines: readonly GptDispatchLine[]
): PegolottiBasketConditionProof | null {
  if (
    !agreement.sourceKey ||
    agreement.sourceKey !== entry.sourceKey ||
    entry.supplierId !== quote.supplierId ||
    !quote.totals ||
    !quote.trace
  ) {
    return null
  }
  const program = registeredProgram.safeParse(entry.program).data
  if (
    !program ||
    program.supplier !== entry.supplierId ||
    program.source.supplier.id !== entry.supplierId
  ) {
    return null
  }
  const rules: PegolottiAppliedCommercialRule[] = []
  const { documentCitations, ...proof } = agreement
  for (const output of quote.trace) {
    if (!traceKind.safeParse(output.kind).success) {
      continue
    }
    const trace = ruleTrace.safeParse(output).data
    const rule = trace && projectRule(program, trace, lines)
    if (!rule) {
      return null
    }
    rules.push({
      ...rule,
      citations: rule.citations.map((citation) => {
        const documents = documentCitations?.[citation.id]
        return citation.kind === 'agreement' && documents?.length
          ? { ...citation, documents }
          : citation
      })
    })
  }
  return rules.length ? { ...proof, rules } : null
}

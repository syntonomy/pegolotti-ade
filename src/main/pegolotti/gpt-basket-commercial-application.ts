import type { PegolottiBasketConditionAgreement } from '../../shared/pegolotti-basket-conditions'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  declaredDispatchDocumentEvidence,
  declaredDispatchPurchase,
  prepareDeclaredDispatchPricing,
  type DeclaredDispatchCondition
} from './declared-dispatch-pricing'
import {
  projectGptBasketModuleControls,
  type GptBasketModuleControls
} from './gpt-basket-module-controls'
import {
  withDispatchOfferQuantityRules,
  type DispatchOfferQuantityRule
} from './dispatch-offer-quantity-rules'
import type { GptDispatchData, GptDispatchRegistry } from './gpt-dispatch/engine'

export function withCommercialEvidence(
  data: GptDispatchData,
  asOf: string,
  declared: ReadonlyMap<string, DeclaredDispatchCondition>,
  controls: GptBasketModuleControls = { stock: null, treasury: null },
  verifyTreasury = false,
  quantityRules: ReadonlyMap<string, DispatchOfferQuantityRule> = new Map()
) {
  const { settings, blockers } = projectGptBasketModuleControls(data, controls, verifyTreasury)
  const conditionIssues: { supplierId: PegolottiLiveSupplierId; message: string }[] = []
  function blockConditions(supplierId: string, message: string) {
    blockers.push(message)
    if (isPegolottiLiveSupplierId(supplierId)) {
      conditionIssues.push({ supplierId, message })
    }
  }
  const suppliers = data.scenario.suppliers.map((supplier) => {
    const declaration = declared.get(supplier.id)
    if (declaration) {
      return { ...supplier, agreementText: declaration.text }
    }
    blockConditions(
      supplier.id,
      `${supplier.name} · Déclare les conditions ou charge un exemple dans Fournisseurs.`
    )
    return supplier
  })
  const declaredPurchases = Object.fromEntries(
    suppliers.flatMap(({ id }) => {
      const condition = declared.get(id)
      return condition ? [[id, declaredDispatchPurchase(condition, asOf)] as const] : []
    })
  )
  const hasDeclaredPurchase = Object.keys(declaredPurchases).length > 0
  const undatedReceptionOfferIds =
    data.invoiceContext && 'undatedReceptionOfferIds' in data.invoiceContext
      ? data.invoiceContext.undatedReceptionOfferIds
      : undefined
  const current: GptDispatchData = {
    ...data,
    scenario: { ...data.scenario, suppliers },
    registry: { ...data.registry, commercialPrograms: [] },
    commercialWorkspace: hasDeclaredPurchase
      ? {
          format: 'commercial-v7',
          buyer: null,
          offerFacts: data.commercialWorkspace?.offerFacts ?? [],
          catalogueCategories: data.commercialWorkspace?.catalogueCategories
        }
      : undefined,
    invoiceContext: {
      reports: [],
      ...(hasDeclaredPurchase && { declaredPurchases }),
      ...(undatedReceptionOfferIds?.length && { undatedReceptionOfferIds })
    }
  }
  const programs: NonNullable<GptDispatchRegistry['commercialPrograms']> = []
  const conditionAgreements = new Map<string, PegolottiBasketConditionAgreement>()
  for (const supplier of suppliers) {
    const declaration = declared.get(supplier.id)
    if (!declaration) {
      continue
    }
    const entry = prepareDeclaredDispatchPricing(current, {
      ...declaration,
      program: withDispatchOfferQuantityRules(
        declaration.program,
        current,
        supplier.id,
        quantityRules
      )
    })
    if (!entry) {
      blockConditions(
        supplier.id,
        `${supplier.name} · Les conditions déclarées ne correspondent pas aux règles d’achat prises en charge.`
      )
      continue
    }
    programs.push(entry)
    conditionAgreements.set(supplier.id, {
      agreementVersion: declaration.revision,
      effectiveFrom: declaration.effectiveFrom ?? null,
      effectiveUntil: declaration.effectiveUntil ?? null,
      sourceKey: entry.sourceKey,
      ...declaredDispatchDocumentEvidence(declaration),
      ...(declaration.versionId && { declaredVersionId: declaration.versionId }),
      ...(declaration.source && { contractSource: declaration.source })
    })
  }
  return {
    data: { ...current, registry: { ...current.registry, commercialPrograms: programs } },
    settings,
    blockers,
    conditionIssues,
    conditionAgreements
  }
}

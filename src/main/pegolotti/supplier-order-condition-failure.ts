import {
  supplierOrderRequirementEvidence,
  type PegolottiSupplierOrderRequirement
} from '../../shared/pegolotti-supplier-order-requirements'
import { SupplierPortalContractError } from './supplier-failure-log'

const unretrievedConditionsHint =
  'Le programme n’a pas retrouvé une condition de commande vérifiée qui bloque encore le panier. Déclare dans programs.orderConditions.reads les chemins GET/XHR dont dépend le rendu, puis teste de nouveau le lecteur.'

export class SupplierOrderConditionsNotRetrievedError extends SupplierPortalContractError {
  readonly code = 'order-conditions-not-retrieved'
  readonly hint = unretrievedConditionsHint
  readonly requirements: PegolottiSupplierOrderRequirement[]

  constructor(requirements: readonly PegolottiSupplierOrderRequirement[]) {
    super(unretrievedConditionsHint)
    this.requirements = requirements.flatMap((rule) => {
      const evidence = supplierOrderRequirementEvidence(rule)
      return evidence ? [evidence] : []
    })
  }
}

export function isSupplierOrderConditionsNotRetrievedError(
  error: unknown
): error is SupplierOrderConditionsNotRetrievedError {
  return error instanceof SupplierOrderConditionsNotRetrievedError
}

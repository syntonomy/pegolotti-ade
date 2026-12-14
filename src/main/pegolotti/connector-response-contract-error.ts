import { z } from 'zod'
import type { ConnectorResponseRole } from '../../shared/pegolotti-connector-projection'
import { connectorProgramRouteDiagnostic } from './connector-program-route-diagnostic'
import { describeResponseShape } from './connector-response-shape'
import { supplierObservationText } from './supplier-portal-observation-data'
import { SupplierPortalContractError } from './supplier-failure-log'

export class ConnectorResponseContractError extends SupplierPortalContractError {
  readonly connectorProgramRoute
  readonly issues
  readonly code

  constructor(
    role: ConnectorResponseRole,
    path: string,
    origin: string,
    failure?: unknown,
    response?: unknown
  ) {
    super(
      'La réponse du portail ne respecte pas le contrat Pegolotti.',
      response === undefined ? undefined : describeResponseShape(response)
    )
    this.connectorProgramRoute = connectorProgramRouteDiagnostic(role, path, origin)
    this.issues =
      failure instanceof z.ZodError
        ? failure.issues.slice(0, 64).map((issue) => ({
            path: issue.path
              .slice(0, 24)
              .map((part) =>
                typeof part === 'number' && Number.isSafeInteger(part) && part >= 0
                  ? part
                  : supplierObservationText(String(part), 160)
              ),
            code: issue.code,
            message: 'Le champ ne respecte pas le contrat canonique.'
          }))
        : []
    this.code = this.issues.length ? 'response-schema-invalid' : 'response-contract-invalid'
  }
}

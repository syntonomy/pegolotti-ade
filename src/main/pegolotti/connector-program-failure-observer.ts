import type { ConnectorResponseRole } from '../../shared/pegolotti-connector-projection'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'

export type ConnectorProgramFailureObserver = (role: ConnectorResponseRole, error: unknown) => void
export type ConnectorProgramSessionOptions = SupplierPortalSessionOptions & {
  onProgramFailure?: ConnectorProgramFailureObserver
}

type ReadScope = { role: ConnectorResponseRole; failure?: { error: unknown } }

export function createConnectorProgramFailureObserver() {
  const active = new Set<ReadScope>()
  return {
    onProgramFailure(role: ConnectorResponseRole, error: unknown) {
      for (const scope of active) {
        if (scope.role === role) {
          scope.failure = { error }
        }
      }
    },
    async read<T>(role: ConnectorResponseRole, read: () => Promise<T>) {
      const scope: ReadScope = { role }
      active.add(scope)
      try {
        const value = await read()
        return { value, failure: scope.failure }
      } finally {
        active.delete(scope)
      }
    }
  }
}

export type ConnectorProgramReadObserver = ReturnType<typeof createConnectorProgramFailureObserver>

import type { PegolottiConnectorLifecycle as Lifecycle } from '../../../../shared/pegolotti-connector-lifecycle'

export function matchesConnectorLifecycle(current: Lifecycle, expected: Lifecycle): boolean {
  if (current.status === 'archived') {
    return expected.status === 'archived' && current.origin === expected.origin
  }
  return (
    expected.status === 'active' &&
    current.version.dispatchId === expected.version.dispatchId &&
    current.version.commit === expected.version.commit &&
    current.version.revision === expected.version.revision &&
    current.previous?.dispatchId === expected.previous?.dispatchId &&
    current.previous?.commit === expected.previous?.commit
  )
}

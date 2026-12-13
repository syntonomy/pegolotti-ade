export type ConnectorPortalUnavailableReason =
  | 'call-mismatch'
  | 'worker-scope'
  | 'call-aborted'
  | 'worker-lease'
  | 'task-status'
  | 'coordinator-revision'
  | 'repair-replacement'
  | 'portal-discovery'

export function connectorPortalUnavailable(reason: ConnectorPortalUnavailableReason) {
  return {
    success: false,
    text: JSON.stringify({
      code: 'connector_portal_unavailable',
      reason,
      message: 'Le portail authentifié demandé est indisponible.'
    })
  }
}

// Names the first ownership check that failed so the worker can report it.
export function connectorPortalOwnership(input: {
  signal: AbortSignal
  scope: { isCurrent(): boolean; isCoordinatorCurrent(ownMutation?: boolean): boolean }
  taskStatus(): string | undefined
  statuses: readonly string[]
  replacementMatches?: boolean
}) {
  const callLoss = (): ConnectorPortalUnavailableReason | null =>
    input.signal.aborted
      ? 'call-aborted'
      : !input.scope.isCurrent()
        ? 'worker-lease'
        : !input.statuses.includes(input.taskStatus() ?? '')
          ? 'task-status'
          : null
  const loss = (ownMutation = false): ConnectorPortalUnavailableReason | null =>
    callLoss() ??
    (!input.scope.isCoordinatorCurrent(ownMutation)
      ? 'coordinator-revision'
      : input.replacementMatches === false
        ? 'repair-replacement'
        : null)
  const refusal = () => {
    const reason = loss()
    return reason ? connectorPortalUnavailable(reason) : null
  }
  return {
    loss,
    refusal,
    ownsCall: () => !callLoss(),
    owns: (ownMutation = false) => !loss(ownMutation),
    guard: <T>(value: T) => refusal() ?? value
  }
}

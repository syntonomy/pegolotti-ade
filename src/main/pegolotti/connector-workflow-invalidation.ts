import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'

const dependants: Partial<Record<ConnectorProgramRole, ConnectorProgramRole[]>> = {
  catalogue: ['offer', 'cartChange'],
  cart: ['cartChange', 'orderConditions'],
  orders: ['invoices']
}

export function invalidateConnectorWorkflowFixtures(
  record: ConnectorWorkflowRecord,
  changed: Set<ConnectorProgramRole>
): void {
  const affected = new Set(changed)
  for (const role of affected) {
    for (const child of dependants[role] ?? []) {
      affected.add(child)
    }
  }
  delete record.fixture
  delete record.portal
  for (const role of record.roles) {
    if (affected.has(role.role)) {
      delete role.fixtureHash
      for (const step of role.steps) {
        if (step.phase === 'recette-fictive' && step.state !== 'unsupported') {
          Object.assign(step, { state: 'ready', blockedBy: [] })
          delete step.proofKind
          delete step.diagnosticCode
        }
      }
    }
    for (const step of role.steps) {
      if (step.phase === 'recette-portail' && step.state !== 'unsupported') {
        Object.assign(step, { state: 'locked', blockedBy: ['recette-fictive'] })
        delete step.proofKind
        delete step.diagnosticCode
      }
    }
  }
  for (const step of record.steps) {
    if (step.diagnosticCode === 'cart-restoration-unverified') {
      continue
    }
    if (['recette-fictive', 'recette-portail', 'activer', 'importer'].includes(step.phase)) {
      Object.assign(step, {
        state: 'locked',
        blockedBy: [step.phase === 'recette-fictive' ? 'construire' : 'recette-fictive']
      })
      delete step.proofKind
      delete step.diagnosticCode
    }
  }
}

export function lockConnectorWorkflowDescendants(record: ConnectorWorkflowRecord): void {
  for (let index = 1; index < record.steps.length; index++) {
    const step = record.steps[index]!
    if (step.diagnosticCode === 'cart-restoration-unverified') {
      continue
    }
    const previous = record.steps[index - 1]!
    const ready = previous.state === 'verified' || previous.state === 'unsupported'
    if (!ready) {
      if (step.diagnosticCode) {
        step.lastDiagnosticCode = step.diagnosticCode
      }
      delete step.diagnosticCode
      delete step.proofKind
      Object.assign(step, { state: 'locked', blockedBy: [previous.phase] })
    } else if (step.state === 'locked' || step.state === 'ready') {
      Object.assign(step, { state: 'ready', blockedBy: [] })
    }
  }
  if (record.steps.some((step) => step.diagnosticCode === 'cart-restoration-unverified')) {
    return
  }
  const fixturesReady =
    record.steps.find((step) => step.phase === 'recette-fictive')?.state === 'verified'
  for (const role of record.roles) {
    const portal = role.steps.find((step) => step.phase === 'recette-portail')
    if (!portal || (portal.state !== 'locked' && portal.state !== 'ready')) {
      continue
    }
    const ready =
      fixturesReady &&
      role.steps.find((step) => step.phase === 'recette-fictive')?.state === 'verified'
    Object.assign(portal, {
      state: ready ? 'ready' : 'locked',
      blockedBy: ready ? [] : ['recette-fictive']
    })
  }
}

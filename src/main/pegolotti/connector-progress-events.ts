import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { createHash } from 'node:crypto'
import type {
  PegolottiConnectorProgressCapability as Capability,
  PegolottiConnectorProgressStep as Step
} from '../../shared/pegolotti-connector-progress'
import {
  connectorProgressCapabilities,
  connectorProgressJson,
  connectorProgressNativeReport,
  connectorProgressPrograms,
  connectorProgressRecord,
  connectorProgressRoleCapabilities,
  emptyConnectorProgressCapability
} from './connector-progress-report'

export type ConnectorProgressEvent = {
  itemId: string
  sequence: number
  revision: number
  observedAt: number
  step: Step
  capabilities: Capability[]
  validated?: true
  manifestDigest?: string | null
}

function resultOf(head: string | undefined) {
  let result = connectorProgressJson(head)
  for (let depth = 0; depth < 2 && result && typeof result.text === 'string'; depth++) {
    result = connectorProgressJson(result.text)
  }
  return result
}

function discovered(result: Record<string, unknown> | undefined): Capability[] {
  const rows = Array.isArray(result?.capabilities) ? result.capabilities.slice(0, 20) : []
  return connectorProgressCapabilities.flatMap((id) => {
    const row = rows.map(connectorProgressRecord).find((entry) => entry?.capability === id)
    if (row?.state !== 'verified') {
      return []
    }
    return [
      {
        ...emptyConnectorProgressCapability(id),
        source: 'native-read' as const,
        phases: {
          discovery: 'verified' as const,
          script: 'pending' as const,
          test: 'pending' as const
        }
      }
    ]
  })
}

function failedCapabilities(report: Record<string, unknown> | undefined) {
  const diagnostic = connectorProgressRecord(report?.diagnostic)
  const request = connectorProgressRecord(diagnostic?.request)
  const role = report?.role ?? request?.role ?? diagnostic?.stage
  if (diagnostic?.code === 'order-conditions-not-retrieved') {
    return ['orderRequirements'] as const
  }
  if (report?.code === 'live-cart-test-failed' || role === 'cart') {
    return ['cart'] as const
  }
  if (role === 'orderConditions' || role === 'order-conditions') {
    return ['orderRequirements'] as const
  }
  return connectorProgressRoleCapabilities(role)
}

export function connectorProgressEvent(
  item: AgentJournalRenderItem
): ConnectorProgressEvent | undefined {
  const tool = item.body
  if (tool.kind !== 'tool-call' || !Number.isFinite(item.observedAt)) {
    return undefined
  }
  const name = tool.name.startsWith('functions.') ? tool.name.slice(10) : tool.name
  const kind =
    name === 'observer_portail_fournisseur'
      ? connectorProgressRecord(tool.input)?.connexion === true
        ? 'connection'
        : 'discovery'
      : name === 'consulter_contrat_connecteur'
        ? 'scripts'
        : name === 'tester_manifeste_connecteur'
          ? 'tests'
          : name === 'livrer_manifeste_connecteur'
            ? 'activation'
            : undefined
  if (!kind) {
    return undefined
  }
  const result = tool.output?.truncated ? undefined : resultOf(tool.output?.head)
  const failed =
    tool.state === 'failed' ||
    (tool.state === 'completed' && (result?.code !== undefined || result?.success === false))
  const report =
    result?.status === 'candidate-recorded' ? connectorProgressRecord(result.validation) : result
  const submitted = kind === 'tests' || kind === 'activation'
  const manifest = submitted
    ? connectorProgressJson(connectorProgressRecord(tool.input)?.manifeste)
    : undefined
  const manifestDigest = manifest
    ? createHash('sha256').update(JSON.stringify(manifest)).digest('hex')
    : null
  const capabilities =
    kind === 'discovery'
      ? discovered(result)
      : report
        ? connectorProgressNativeReport(report, connectorProgressPrograms(tool.input))
        : []
  const validated =
    manifestDigest && report?.status === 'validated' && report.source === 'fixture-and-native-read'
  if (submitted && !manifestDigest) {
    for (const capability of capabilities) {
      capability.phases.script = 'pending'
      capability.phases.test = 'pending'
      capability.state = 'pending'
    }
  }
  const state = failed
    ? 'failed'
    : tool.state === 'running'
      ? 'running'
      : kind === 'connection' &&
          (result?.state === 'connected' || result?.state === 'resume-failed')
        ? 'verified'
        : validated && kind === 'tests'
          ? 'verified'
          : 'running'
  if (failed && kind === 'tests') {
    for (const id of failedCapabilities(report)) {
      capabilities.push({
        ...emptyConnectorProgressCapability(id),
        state: 'failed',
        phases: { discovery: 'pending', script: 'running', test: 'failed' }
      })
    }
  }
  if (!validated && (kind === 'tests' || kind === 'activation') && !failed) {
    for (const id of connectorProgressPrograms(tool.input) ?? []) {
      capabilities.push({
        ...emptyConnectorProgressCapability(id),
        implementation: 'program',
        state: 'running',
        phases: { discovery: 'pending', script: 'running', test: 'running' }
      })
    }
  }
  return {
    itemId: item.itemId,
    sequence: item.sequence,
    revision: item.revision,
    observedAt: item.observedAt,
    step: { id: kind, state, observedAt: item.observedAt },
    capabilities,
    ...(submitted && { manifestDigest }),
    ...(validated && { validated: true })
  }
}

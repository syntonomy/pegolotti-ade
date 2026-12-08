import type {
  AgentSessionHistoryRequest,
  AgentSessionHistoryResult
} from '../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { connectorProgramTestSchema, type ConnectorProgramTest } from './connector-program-recipe'
import { connectorProgressJson, connectorProgressRecord } from './connector-progress-report'
import { connectorWorkflowDigest } from './connector-workflow-plan'
import {
  connectorWorkflowPhases,
  type ConnectorWorkflowPhase
} from '../../shared/pegolotti-connector-workflow'

type History = (request: AgentSessionHistoryRequest) => Promise<AgentSessionHistoryResult>
export type ConnectorLegacyDraft = {
  manifest: string
  tests: ConnectorProgramTest[]
  failure?: { code: string; phase: ConnectorWorkflowPhase }
}

function nativeFailure(item: AgentJournalRenderItem): ConnectorLegacyDraft['failure'] {
  if (item.body.kind !== 'tool-call' || item.body.output?.truncated) {
    return
  }
  let report = connectorProgressJson(item.body.output?.head)
  for (let depth = 0; depth < 2 && typeof report?.text === 'string'; depth++) {
    report = connectorProgressJson(report.text)
  }
  const nested = connectorProgressRecord(report?.validation)
  report = nested ?? report
  if (
    connectorProgressRecord(report?.cart)?.restored === false ||
    connectorProgressRecord(report?.liveCart)?.restored === false
  ) {
    return { code: 'cart-restoration-unverified', phase: 'recette-portail' }
  }
  const diagnostic = connectorProgressRecord(report?.diagnostic)
  const code = typeof diagnostic?.code === 'string' ? diagnostic.code : report?.code
  if (typeof code !== 'string' || !/^[a-z][a-z0-9._-]{0,95}$/.test(code)) {
    return
  }
  return {
    code,
    phase:
      connectorWorkflowPhases.find((phase) => phase === report?.failurePhase) ??
      (report?.stage === 'recette-portail' || report?.code === 'live-cart-test-failed'
        ? 'recette-portail'
        : item.body.name.endsWith('livrer_manifeste_connecteur')
          ? 'activer'
          : 'recette-fictive')
  }
}

export async function readConnectorLegacyDraft(input: {
  sessionId: string
  origin: string
  startedAt: number
  completedAt: number
  history: History
  assertCurrent: () => void
}): Promise<ConnectorLegacyDraft | undefined> {
  if (!Number.isFinite(input.startedAt) || !Number.isFinite(input.completedAt)) {
    return
  }
  let cursor: AgentSessionHistoryRequest['cursor']
  const items = new Map<string, AgentJournalRenderItem>()
  for (let pageIndex = 0; pageIndex < 4; pageIndex++) {
    input.assertCurrent()
    const result = await input.history({
      sessionId: input.sessionId,
      direction: cursor ? 'before' : 'tail',
      ...(cursor && { cursor }),
      limit: 128
    })
    input.assertCurrent()
    if (!result.ok || result.page.sessionId !== input.sessionId) {
      return
    }
    for (const item of result.page.items) {
      if (
        !item.agentId &&
        !item.shortened &&
        !item.recovered &&
        item.observedAt >= input.startedAt &&
        item.observedAt <= input.completedAt
      ) {
        items.set(item.itemId, item)
      }
    }
    if (!result.page.hasOlder) {
      break
    }
    cursor = result.page.window.oldest ?? result.page.window.nextCursor
    if (!cursor) {
      break
    }
  }
  let draft: ConnectorLegacyDraft | undefined
  let draftDigest: string | undefined
  for (const item of [...items.values()].sort((a, b) => a.sequence - b.sequence)) {
    const tool = item.body
    if (
      tool.kind !== 'tool-call' ||
      !['tester_manifeste_connecteur', 'livrer_manifeste_connecteur'].includes(
        tool.name.replace(/^functions\./, '')
      )
    ) {
      continue
    }
    const args = connectorProgressRecord(tool.input)
    const blob = args?.manifeste
    const manifest = connectorProgressJson(blob)
    const parsed = pegolottiConnectorManifestSchema.safeParse(manifest)
    if (
      typeof blob !== 'string' ||
      Buffer.byteLength(blob) > 512 * 1024 ||
      !parsed.success ||
      parsed.data.origin !== input.origin
    ) {
      continue
    }
    const tests = connectorProgramTestSchema
      .array()
      .max(128)
      .safeParse(args?.tests ?? [])
    if (!tests.success || Buffer.byteLength(JSON.stringify(tests.data)) > 512 * 1024) {
      continue
    }
    const digest = connectorWorkflowDigest(parsed.data)
    const failure = nativeFailure(item)
    draft = {
      manifest: blob,
      tests: tests.data.length ? tests.data : draftDigest === digest ? (draft?.tests ?? []) : [],
      ...(failure && { failure })
    }
    draftDigest = digest
  }
  return draft
}

import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentSessionLeaseAdmitsWriter,
  isAgentSessionFenceCurrent
} from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { findAgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { CodexStructuredDynamicToolCall } from '../codex/structured/tools/codex-structured-dynamic-tool'
import type { SupplierOrderCatalogueCaseDelivery } from './supplier-order-catalogue-case-delivery'

export type ReviewLeaseRecord = Pick<
  AgentSessionRecord,
  'sessionId' | 'location' | 'provider' | 'lease' | 'providerHandleChain'
>
export type ReviewCall = Pick<
  CodexStructuredDynamicToolCall,
  'sessionId' | 'workspaceId' | 'fence' | 'threadId' | 'turnId' | 'signal'
>

export function authorizesOrderCaseToolCall(
  delivery: SupplierOrderCatalogueCaseDelivery,
  call: ReviewCall,
  readAuthority: () => ReviewLeaseRecord | null
): boolean {
  if (
    call.signal.aborted ||
    call.sessionId !== delivery.sessionId ||
    call.workspaceId !== delivery.workspaceId
  ) {
    return false
  }
  const record = readAuthority()
  if (
    !record ||
    !agentSessionLeaseAdmitsWriter(record.lease) ||
    !isAgentSessionFenceCurrent(record.lease, call.fence) ||
    !record.lease.provenHandleLinkId
  ) {
    return false
  }
  const link = findAgentSessionProviderHandleLink(
    record.providerHandleChain,
    record.lease.provenHandleLinkId
  )
  return (
    link?.handle.agent === 'codex' &&
    link.handle.transport === 'codex-app-server' &&
    link.handle.nativeId === call.threadId
  )
}

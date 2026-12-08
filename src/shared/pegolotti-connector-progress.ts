import type { NativeChatTaskList } from './native-chat/input/task-lists/native-chat-task-list'

export type PegolottiConnectorProgressState =
  | 'pending'
  | 'running'
  | 'verified'
  | 'failed'
  | 'unsupported'

export type PegolottiConnectorProgressStepId =
  | 'connection'
  | 'discovery'
  | 'scripts'
  | 'tests'
  | 'activation'

export type PegolottiConnectorProgressCapabilityId =
  | 'catalogue'
  | 'prices'
  | 'photos'
  | 'minQuantity'
  | 'quantityStep'
  | 'stock'
  | 'cart'
  | 'orders'
  | 'invoices'
  | 'promotions'
  | 'offer'
  | 'orderRequirements'
  | 'checkout'

export type PegolottiConnectorProgressStep = {
  id: PegolottiConnectorProgressStepId
  state: PegolottiConnectorProgressState
  observedAt?: number
}

export type PegolottiConnectorProgressCapability = {
  id: PegolottiConnectorProgressCapabilityId
  state: PegolottiConnectorProgressState
  phases: Record<'discovery' | 'script' | 'test', PegolottiConnectorProgressState>
  implementation?: 'native' | 'program'
  source?: 'native-read' | 'native-probe' | 'supplier-disabled'
  count?: number
  detail?: 'image-load-unverified' | 'checkout-unverified' | 'sampled' | 'partial'
}

export type PegolottiConnectorProgress = {
  dispatchId: string | null
  historyPending?: boolean
  agentPlan?: NativeChatTaskList
  steps: PegolottiConnectorProgressStep[]
  capabilities: PegolottiConnectorProgressCapability[]
  lastActivity?: {
    kind: PegolottiConnectorProgressStepId
    state: PegolottiConnectorProgressState
    observedAt: number
  }
}

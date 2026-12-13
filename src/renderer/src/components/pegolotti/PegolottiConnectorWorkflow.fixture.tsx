import { defineFixture } from '@/component-fixtures/component-fixture'
import type { ConnectorWorkflowSummary } from '../../../../shared/pegolotti-connector-workflow'
import { PegolottiConnectorWorkflow } from './PegolottiConnectorWorkflow'

const workflow: ConnectorWorkflowSummary = {
  taskId: 'task_0123456789ab',
  origin: 'https://supplier.example.com',
  revision: 3,
  updatedAt: 1796716800000,
  dispatchId: 'ctx_0123456789ab',
  hasDraft: true,
  steps: [
    { phase: 'decouvrir', state: 'verified', blockedBy: [], proofKind: 'native-observation' },
    { phase: 'construire', state: 'verified', blockedBy: [], proofKind: 'native-draft' },
    {
      phase: 'recette-fictive',
      state: 'needs-fix',
      blockedBy: [],
      diagnosticCode: 'recipe-failed'
    },
    { phase: 'recette-portail', state: 'locked', blockedBy: ['recette-fictive'] },
    { phase: 'activer', state: 'locked', blockedBy: ['recette-fictive', 'recette-portail'] },
    { phase: 'importer', state: 'locked', blockedBy: ['activer'] }
  ],
  roles: [
    {
      role: 'catalogue',
      implementation: 'program',
      implementationHash: 'a'.repeat(64),
      steps: [
        { phase: 'construire', state: 'verified', blockedBy: [], proofKind: 'native-draft' },
        {
          phase: 'recette-fictive',
          state: 'needs-fix',
          blockedBy: [],
          diagnosticCode: 'fixture-mismatch'
        },
        { phase: 'recette-portail', state: 'locked', blockedBy: ['recette-fictive'] }
      ]
    },
    {
      role: 'orders',
      implementation: 'native',
      implementationHash: 'b'.repeat(64),
      steps: [
        { phase: 'recette-fictive', state: 'verified', blockedBy: [], proofKind: 'native-fixture' },
        { phase: 'recette-portail', state: 'locked', blockedBy: ['recette-fictive'] }
      ]
    },
    {
      role: 'invoices',
      implementation: 'native',
      implementationHash: 'c'.repeat(64),
      steps: [
        { phase: 'recette-fictive', state: 'unsupported', blockedBy: [] },
        { phase: 'recette-portail', state: 'unsupported', blockedBy: [] }
      ]
    },
    {
      role: 'cartChange',
      implementation: 'program',
      implementationHash: 'd'.repeat(64),
      steps: [
        { phase: 'construire', state: 'verified', blockedBy: [], proofKind: 'native-draft' },
        { phase: 'recette-portail', state: 'locked', blockedBy: ['recette-fictive'] }
      ]
    }
  ],
  recovery: { attempts: 1, limit: 3, nextAt: 1796716860000, state: 'scheduled' }
}
const render = () => (
  <div className="bg-card p-4 text-card-foreground">
    <PegolottiConnectorWorkflow workflow={workflow} />
  </div>
)
export const desktop = defineFixture({ width: 900, render })
export const narrow = defineFixture({ width: 420, render })
export const coordinator = defineFixture({
  width: 900,
  render: () => (
    <div className="bg-card p-4 text-card-foreground">
      <PegolottiConnectorWorkflow
        workflow={{
          ...workflow,
          recovery: {
            attempts: 1,
            limit: 8,
            nextAt: 1796716860000,
            state: 'waiting-user',
            code: 'coordinator-answer-pending'
          }
        }}
      />
    </div>
  )
})
export const legacy = defineFixture({
  width: 420,
  render: () => (
    <div className="p-4">
      <PegolottiConnectorWorkflow hasPreviousProgress />
    </div>
  )
})

const nativeRecovery: ConnectorWorkflowSummary = {
  ...workflow,
  nativeCartRecoveryPending: true,
  steps: [
    { phase: 'decouvrir', state: 'verified', blockedBy: [], proofKind: 'native-observation' },
    { phase: 'construire', state: 'verified', blockedBy: [], proofKind: 'native-draft' },
    { phase: 'recette-fictive', state: 'verified', blockedBy: [], proofKind: 'native-fixture' },
    {
      phase: 'recette-portail',
      state: 'waiting-user',
      blockedBy: [],
      diagnosticCode: 'cart-restoration-unverified'
    },
    { phase: 'activer', state: 'locked', blockedBy: ['recette-portail'] },
    { phase: 'importer', state: 'locked', blockedBy: ['activer'] }
  ],
  roles: [],
  recovery: {
    attempts: 1,
    limit: 8,
    nextAt: 1796716860000,
    state: 'waiting-user',
    code: 'cart-restoration-unverified'
  }
}
const renderNativeRecovery = () => (
  <div className="bg-card p-4 text-card-foreground">
    <PegolottiConnectorWorkflow workflow={nativeRecovery} />
  </div>
)
export const automaticCartRecovery = defineFixture({ width: 900, render: renderNativeRecovery })
export const narrowAutomaticCartRecovery = defineFixture({
  width: 420,
  render: renderNativeRecovery
})

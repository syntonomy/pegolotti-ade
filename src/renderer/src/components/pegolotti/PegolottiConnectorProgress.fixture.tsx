import { defineFixture } from '@/component-fixtures/component-fixture'
import type { PegolottiConnectorProgress as Progress } from '../../../../shared/pegolotti-connector-progress'
import { PegolottiConnectorProgress } from './PegolottiConnectorProgress'

const progress: Progress = {
  dispatchId: 'fixture-dispatch',
  steps: [
    { id: 'connection', state: 'verified' },
    { id: 'discovery', state: 'verified' },
    { id: 'scripts', state: 'running' },
    { id: 'tests', state: 'running' },
    { id: 'activation', state: 'pending' }
  ],
  capabilities: [
    ...(['catalogue', 'prices'] as const).map((id) => ({
      id,
      state: 'verified' as const,
      implementation: 'program' as const,
      phases: {
        discovery: 'verified' as const,
        script: 'verified' as const,
        test: 'verified' as const
      }
    })),
    ...(['photos', 'stock'] as const).map((id) => ({
      id,
      state: 'pending' as const,
      phases: {
        discovery: 'pending' as const,
        script: 'pending' as const,
        test: 'pending' as const
      }
    })),
    {
      id: 'promotions',
      state: 'unsupported',
      source: 'supplier-disabled',
      phases: { discovery: 'unsupported', script: 'unsupported', test: 'unsupported' }
    },
    {
      id: 'orders',
      state: 'running',
      phases: { discovery: 'verified', script: 'running', test: 'pending' }
    },
    {
      id: 'invoices',
      state: 'failed',
      phases: { discovery: 'verified', script: 'verified', test: 'failed' }
    },
    ...(['cart', 'checkout'] as const).map((id) => ({
      id,
      state: 'verified' as const,
      implementation: 'native' as const,
      phases: {
        discovery: 'verified' as const,
        script: 'verified' as const,
        test: 'verified' as const
      }
    }))
  ],
  lastActivity: { kind: 'tests', state: 'running', observedAt: 1796716800000 }
}

const render = () => (
  <div className="bg-card p-4 text-card-foreground">
    <PegolottiConnectorProgress progress={progress} />
  </div>
)

export const desktop = defineFixture({ width: 900, render })
export const narrow = defineFixture({ width: 420, render })

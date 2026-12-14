import type { AutomationService } from '../../../automations/automation-service'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import type {
  AutomationDestination,
  AutomationUpdatePreconditions
} from '../../../../shared/automations/ownership/automation-owner-precondition'
import type {
  RuntimeAutomationCreateInput,
  RuntimeAutomationUpdateInput
} from './runtime-automation-run-context'

export async function createBuiltinAutomation(
  store: RuntimeStore,
  service: AutomationService | null,
  input: RuntimeAutomationCreateInput,
  destination?: AutomationDestination,
  beforeWrite?: () => void
) {
  const chosen = destination ?? input.destination
  if (
    !store.createAutomation ||
    !service?.supportsAction ||
    (chosen && chosen.selector.kind !== 'self')
  ) {
    throw new Error('La collecte fournisseur est disponible sur le poste Pegolotti.')
  }
  beforeWrite?.()
  const { action, name, timezoneExplicit, rrule, dtstart, enabled, missedRunGraceMinutes } = input
  const automation = store.createAutomation(
    {
      action,
      name,
      prompt: '',
      agentId: 'codex',
      projectId: '',
      workspaceMode: 'existing',
      timezone: input.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      timezoneExplicit,
      rrule,
      dtstart,
      enabled,
      missedRunGraceMinutes
    },
    { destination: chosen }
  )
  await store.flushPendingOrThrowAsync?.({ drainToStableGeneration: false })
  return automation
}

export async function updateBuiltinAutomation(
  store: RuntimeStore,
  id: string,
  updates: RuntimeAutomationUpdateInput,
  options?: AutomationUpdatePreconditions
) {
  if (!store.updateAutomation) {
    throw new Error('runtime_unavailable')
  }
  const { name, timezone, timezoneExplicit, rrule, dtstart, enabled, missedRunGraceMinutes } =
    updates
  const automation = store.updateAutomation(
    id,
    { name, timezone, timezoneExplicit, rrule, dtstart, enabled, missedRunGraceMinutes },
    {
      expectedOwner: options?.expectedOwner
    }
  )
  await store.flushPendingOrThrowAsync?.({ drainToStableGeneration: false })
  return automation
}

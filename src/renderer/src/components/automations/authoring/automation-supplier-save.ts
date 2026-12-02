import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  Automation,
  AutomationCreateInput
} from '../../../../../shared/automations/automation-definition'
import { completeAutomationSave } from './automation-save-completion'
import type { AutomationSaveContext } from './automation-save-context'
import { buildDraftSchedule } from './automation-draft-model'

export async function saveSupplierAutomation(
  context: AutomationSaveContext,
  action: NonNullable<Automation['action']>,
  time: { hour: number; minute: number; now: number; scheduleEdited: boolean }
): Promise<void> {
  const { draft, editingAutomationId } = context.local
  const name = draft.name.trim()
  const schedule = buildDraftSchedule(draft, time)
  const target = { kind: 'local' } as const
  const options = { timeoutMs: 15_000 }
  let result: { automation: Automation }
  if (editingAutomationId === null) {
    const input: AutomationCreateInput = {
      action,
      name,
      prompt: '',
      agentId: 'codex',
      projectId: '',
      workspaceMode: 'existing',
      ...schedule,
      dtstart: time.now
    }
    result = await callRuntimeRpc(target, 'automation.create', input, options)
    context.destination.invalidateWrittenHost(
      { authority: { kind: 'desktop' }, selector: { kind: 'self' } },
      'definition'
    )
  } else {
    result = await callRuntimeRpc(
      target,
      'automation.update',
      {
        id: editingAutomationId,
        updates: {
          name,
          ...(time.scheduleEdited ? { rrule: schedule.rrule, dtstart: time.now } : {})
        }
      },
      options
    )
  }
  await completeAutomationSave(context, result.automation, null, true)
}

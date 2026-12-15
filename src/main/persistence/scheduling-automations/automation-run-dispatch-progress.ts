import type {
  AutomationDispatchResult,
  AutomationRun
} from '../../../shared/automations/history/automation-run'

/** A dispatch's phase is kept until the next one is written; refusals count until it is dispatched. */
export function dispatchProgressFields(
  result: AutomationDispatchResult,
  previous: Pick<AutomationRun, 'dispatchPhase' | 'retryRefusals'>
): Pick<AutomationRun, 'dispatchPhase' | 'retryRefusals'> {
  const dispatchPhase = result.dispatchPhase ?? previous.dispatchPhase
  const retryRefusals =
    result.status === 'dispatched' ? undefined : (result.retryRefusals ?? previous.retryRefusals)
  return {
    ...(dispatchPhase ? { dispatchPhase } : {}),
    ...(retryRefusals ? { retryRefusals } : {})
  }
}

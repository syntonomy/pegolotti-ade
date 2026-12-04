import { describe, expect, it } from 'vitest'
import {
  EVENT_ONLY_SCHEDULE,
  type AutomationEventTrigger
} from '../../../../../shared/automation-event-triggers'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { automationWontFire } from './automation-wont-fire'

const SLACK = { appId: 'A1', teamId: 'T1' }
const BOT_TARGET = {
  botId: 'bot-1',
  runsIn: 'new',
  resultsTo: 'chat'
} as const
const SLACK_MENTIONED: AutomationEventTrigger = {
  id: 's',
  source: 'slack',
  event: 'mentioned'
}

describe('automationWontFire for a signed-out local host', () => {
  const wontFire = (hostId?: ExecutionHostId) =>
    automationWontFire(
      { bot: BOT_TARGET, on: [SLACK_MENTIONED], dtstart: EVENT_ONLY_SCHEDULE.dtstart },
      [{ id: 'bot-1', name: 'Ranger', slack: SLACK, hostId }],
      false,
      true
    )

  it('requires sign-in for an event whose connector is already configured', () => {
    expect(wontFire()).toMatchObject({ bot: { id: 'bot-1' }, needsConnector: false })
  })

  it('leaves a paired server’s bot to its own host’s sign-in', () => {
    expect(wontFire('runtime:server')).toBeNull()
  })
})

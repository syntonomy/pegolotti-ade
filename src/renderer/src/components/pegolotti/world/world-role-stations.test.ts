import { expect, it } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import { PEGOLOTTI_PURCHASING_TEMPLATE } from '../../../../../shared/bots/bot-template-catalog/pegolotti'
import { worldHomeSupplier } from './world-role-stations'

it('uses the single configured supplier for a home station', () => {
  const legacy: Bot = {
    id: 'legacy-purchasing',
    name: 'Renommé',
    hostId: 'local',
    folder: 'purchasing',
    folderWorkspaceId: 'purchasing-home',
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1,
    templateId: PEGOLOTTI_PURCHASING_TEMPLATE,
    pegolottiConnectorReadAccess: { 'connector-0123456789abcdef': true }
  }
  expect(worldHomeSupplier(legacy)).toBe('connector-0123456789abcdef')
  expect(
    worldHomeSupplier({
      ...legacy,
      name: 'Pegolotti · Bullay’s',
      pegolottiConnectorReadAccess: undefined
    })
  ).toBeUndefined()
  expect(
    worldHomeSupplier({
      ...legacy,
      pegolottiConnectorReadAccess: {
        'connector-0123456789abcdef': true,
        'connector-fedcba9876543210': true
      }
    })
  ).toBeUndefined()
})

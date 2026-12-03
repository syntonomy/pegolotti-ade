import { beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { PEGOLOTTI_INVOICES_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import {
  canSetPegolottiSupplierReadAccess,
  hasPegolottiSupplierReadAccess
} from '../../shared/bots/pegolotti-supplier-access'
import type { BotCreateParams } from '../../shared/rpc-contract/bots-params'
import type { BotOrigin } from '../bots/bot-controller'
import { makeTestBot } from '../bots/bot.test-fixture'
import { prepareInvoicesAssistant, prepareMainAssistant } from './pegolotti-assistant-provisioning'

const fixtures = vi.hoisted(() => {
  const bots = { enabled: () => true, create: vi.fn(), list: vi.fn() }
  return {
    bots,
    state: { activeOrcaProfile: { profile: { id: 'restaurant' } }, runtime: { bots } }
  }
})

vi.mock('./main-process-state', () => ({ mainProcessState: fixtures.state }))
vi.mock('./pegolotti-profile-service', () => ({ getPegolottiServiceForProfile: vi.fn() }))
vi.mock('../runtime/rpc/methods/bots-share-create-deps', () => ({
  botShareCreateDeps: () => ({
    bots: fixtures.bots,
    filesystem: { makeDirectory: async () => undefined, writeText: async () => undefined },
    botsRoot: () => 'bots',
    createPausedSchedule: async () => undefined
  })
}))

let bots: Bot[]

beforeEach(() => {
  bots = []
  fixtures.bots.list.mockImplementation(() => bots)
  fixtures.bots.create.mockImplementation(async (input: BotCreateParams, origin: BotOrigin) => {
    await Promise.resolve()
    const bot = makeTestBot({
      id: 'default-invoices',
      name: input.name,
      agent: input.agent,
      permissionMode: input.permissionMode,
      firstRun: true,
      ...origin
    })
    bots.push(bot)
    return bot
  })
})

it('keeps the principal paused when startup and the assistant shortcut prepare the same chat', async () => {
  const existing = makeTestBot({
    id: 'principal',
    pegolottiManagedRole: 'main-assistant',
    paused: true,
    chatSessionId: 'my-restaurant-assistant'
  })
  bots.push(existing)

  const [atStartup, atOpening] = await Promise.all([prepareMainAssistant(), prepareMainAssistant()])
  expect(atStartup).toBe(existing)
  expect(atOpening).toMatchObject({ paused: true, chatSessionId: 'my-restaurant-assistant' })
  expect(bots).toEqual([existing])
})

it('adopts a finished legacy invoices chat without changing its pause or provider access', async () => {
  const finished = makeTestBot({
    id: 'existing-invoices',
    name: 'Mes justificatifs',
    templateId: PEGOLOTTI_INVOICES_TEMPLATE,
    chatSessionId: 'historical-session',
    paused: true,
    pegolottiConnectorReadAccess: { metro: false },
    createdAt: 10
  })
  bots.push(
    makeTestBot({
      id: 'unfinished-invoices',
      templateId: PEGOLOTTI_INVOICES_TEMPLATE,
      firstRun: true,
      createdAt: 1
    }),
    makeTestBot({ id: 'later-invoices', templateId: PEGOLOTTI_INVOICES_TEMPLATE, createdAt: 20 }),
    finished
  )

  const bot = await prepareInvoicesAssistant('restaurant')
  expect(bot).toMatchObject({
    id: 'existing-invoices',
    name: 'Mes justificatifs',
    chatSessionId: 'historical-session',
    paused: true,
    pegolottiConnectorReadAccess: { metro: false }
  })
  expect(bot.pegolottiManagedRole).toBeUndefined()
  expect(hasPegolottiSupplierReadAccess(bot, 'bullays')).toBe(true)
  expect(hasPegolottiSupplierReadAccess(bot, 'halal-food-service')).toBe(true)
  expect(hasPegolottiSupplierReadAccess(bot, 'metro')).toBe(true)
  expect(canSetPegolottiSupplierReadAccess(bot, false)).toBe(false)
})

it('prepares one native invoices assistant with supplier reads as part of its role', async () => {
  bots.push(
    makeTestBot({
      id: 'unfinished-invoices',
      name: 'Agent Factures',
      templateId: PEGOLOTTI_INVOICES_TEMPLATE,
      firstRun: true,
      chatSessionId: 'pending-session'
    })
  )

  const [first, second] = await Promise.all([
    prepareInvoicesAssistant('restaurant'),
    prepareInvoicesAssistant('restaurant')
  ])
  expect(first.id).toBe('default-invoices')
  expect(second.id).toBe('default-invoices')
  expect((await prepareInvoicesAssistant('restaurant')).id).toBe('default-invoices')
  expect(bots.map((bot) => bot.id)).toEqual(['unfinished-invoices', 'default-invoices'])
  expect(first).toMatchObject({
    name: 'Agent Factures 2',
    templateId: 'pegolotti-factures',
    pegolottiManagedRole: 'invoices',
    agent: 'codex',
    permissionMode: 'ask',
    chatSessionId: null
  })
  expect(first.firstRun).toBeUndefined()
  expect(bots[0]).toMatchObject({ firstRun: true, chatSessionId: 'pending-session' })
  expect(hasPegolottiSupplierReadAccess(bots[0]!, 'metro')).toBe(false)
  for (const supplier of ['bullays', 'halal-food-service', 'metro'] as const) {
    expect(hasPegolottiSupplierReadAccess(first, supplier)).toBe(true)
  }
  expect(canSetPegolottiSupplierReadAccess({ ...first, templateId: 'unrelated-role' }, true)).toBe(
    false
  )
})

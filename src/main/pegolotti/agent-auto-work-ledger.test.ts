import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { AgentAutoWorkLedger } from './agent-auto-work-ledger'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

it('keeps an agent switched off across restarts and forgets hand-overs older than two weeks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-auto-work-'))
  roots.push(root)
  const path = join(root, 'agent-auto-work.json')
  const now = Date.UTC(2026, 11, 13)
  const ledger = new AgentAutoWorkLedger(path)
  await ledger.setEnabled('purchasing', false)
  await ledger.remember({ handed: ['old'] }, now - 15 * 24 * 60 * 60_000)
  await ledger.remember({ handed: ['new'], observed: { 'purchasing:hfs': '{}' } }, now)

  const restarted = new AgentAutoWorkLedger(path)
  expect(await restarted.settings()).toEqual({
    conditions: true,
    purchasing: false,
    suppliers: true,
    products: true
  })
  expect(await restarted.memory()).toEqual({
    handed: { new: now },
    observed: { 'purchasing:hfs': '{}' }
  })
})

import { describe, expect, it, vi } from 'vitest'
import type { CodexManagedAccount } from '../../shared/agent-accounts/managed-account-types'
import {
  createPegolottiCodexAccountPin,
  type PegolottiCodexAccountPinPorts
} from './pegolotti-codex-account-pin'

const account: CodexManagedAccount = {
  id: 'pegolotti',
  email: 'owner@example.test',
  managedHomePath: '/profile/codex-accounts/pegolotti/home',
  managedHomeRuntime: 'host',
  createdAt: 1,
  updatedAt: 1,
  lastAuthenticatedAt: 1
}

function pinFor(chosen: boolean, primary: string | null = 'pegolotti') {
  let host: string | null = null
  const select = vi.fn(async (accountId: string) => {
    host = accountId
  })
  const settings = () => ({
    codexManagedAccounts: [account],
    activeCodexManagedAccountId: host,
    activeCodexManagedAccountIdsByRuntime: { host, wsl: {} },
    pegolottiAiAccountPlan: {
      primaryCodexAccountId: primary,
      backupCodexAccountIds: [],
      providerName: 'OpenAI',
      endpoint: null,
      disclosureVersion: 1 as const,
      destinationKeys: ['key'],
      decidedAt: '2026-12-01T09:00:00Z'
    },
    ...(chosen ? { pegolottiCodexComputerSignInChosen: true } : {})
  })
  const authorize = vi.fn(async () => 'allowed' as const)
  const ports: PegolottiCodexAccountPinPorts = {
    settings,
    select,
    authorize,
    forgetComputerSignInChoice: () => {},
    log: () => {}
  }
  return { pin: createPegolottiCodexAccountPin(ports), select, authorize }
}

describe('createPegolottiCodexAccountPin', () => {
  it("moves agents off the computer's own sign-in onto the profile's saved account", async () => {
    const { pin, select, authorize } = pinFor(false)
    expect(await pin()).toBe(true)
    expect(select.mock.calls).toEqual([['pegolotti']])
    // The plan's sharing permission follows the agents to that account's destination.
    expect(authorize).toHaveBeenCalledTimes(1)
  })

  it("keeps the computer's own sign-in when the profile setup made it the main account", async () => {
    const { pin, select } = pinFor(false, null)
    expect(await pin()).toBe(false)
    expect(select).not.toHaveBeenCalled()
  })

  it("keeps the computer's own sign-in the owner picked", async () => {
    const { pin, select } = pinFor(true)
    expect(await pin()).toBe(false)
    expect(select).not.toHaveBeenCalled()
  })
})

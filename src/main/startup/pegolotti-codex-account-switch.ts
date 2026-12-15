import type { PegolottiAiSharingStatus } from '../../shared/pegolotti-ai-sharing'
import { readPegolottiAiSharingStatus } from '../pegolotti/ai-sharing-authorization'
import { preparePegolottiConnectorSharingScope } from '../pegolotti/connector-ai-sharing'
import type { Store } from '../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { wakePegolottiAgentQueueRecovery } from './pegolotti-agent-queue-recovery-schedule'
import { carryPegolottiAiSharingConsent } from './pegolotti-ai-sharing-consents'
import { pegolottiConnectorDirectoryForProfile } from './pegolotti-connector-activation'
import { withPegolottiCodexHostChoice } from './pegolotti-codex-account-pin'

type PegolottiCodexAccountSwitchRuntime = Parameters<
  typeof preparePegolottiConnectorSharingScope
>[0] &
  Pick<OrcaRuntimeService, 'pegolottiAiSharingContext'>

let switching: Promise<unknown> | null = null

/** Settles once the owner's account switch carried its permission, so setup never reads it halfway. */
export async function settledPegolottiCodexAccountSwitch(): Promise<void> {
  await switching?.catch(() => undefined)
}

/** The destination the profile setup authorized, read for the account selected now. */
async function codexSharingStatus(
  runtime: PegolottiCodexAccountSwitchRuntime,
  store: Store,
  profileId: string
): Promise<PegolottiAiSharingStatus | null> {
  const assertCurrent = (): void => {
    if (state.activeOrcaProfile?.profile.id !== profileId || state.store !== store) {
      throw new Error('pegolotti_codex_account_switch_profile_changed')
    }
  }
  try {
    const scope = await preparePegolottiConnectorSharingScope(
      runtime,
      profileId,
      pegolottiConnectorDirectoryForProfile(profileId),
      assertCurrent
    )
    const context = await runtime.pegolottiAiSharingContext(scope)
    return await readPegolottiAiSharingStatus(profileId, context, store.getSettings())
  } catch {
    return null
  }
}

/** The owner's switch of the AI account Pegolotti runs on, by picking one or signing in a new one
 *  (accountId undefined): a pick is remembered, and the permission already given follows the new
 *  account, so the switch asks nothing again. */
export async function switchPegolottiCodexAccount<T>(
  store: Store,
  runtime: PegolottiCodexAccountSwitchRuntime,
  accountId: string | null | undefined,
  select: () => Promise<T>
): Promise<T> {
  const profileId = state.activeOrcaProfile?.profile.id
  const change = (): Promise<T> =>
    accountId === undefined ? select() : withPegolottiCodexHostChoice(store, accountId, select)
  if (!profileId || !store.isPegolottiDesktopProfile?.()) {
    return change()
  }
  const before = await codexSharingStatus(runtime, store, profileId)
  const result = await change()
  if (!before?.allowed) {
    return result
  }
  const carry = (async () => {
    const after = await codexSharingStatus(runtime, store, profileId)
    if (after && state.activeOrcaProfile?.profile.id === profileId) {
      if (await carryPegolottiAiSharingConsent(store, before, after)) {
        wakePegolottiAgentQueueRecovery('sharing')
      }
    }
  })()
  switching = carry
  try {
    await carry
  } catch (error) {
    console.warn('[pegolotti] Autorisation non reportée sur le nouveau compte IA.', error)
  } finally {
    if (switching === carry) {
      switching = null
    }
  }
  return result
}

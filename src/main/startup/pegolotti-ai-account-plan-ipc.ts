import { ipcMain } from 'electron'
import * as z from 'zod'
import { PEGOLOTTI_AI_DISCLOSURE_VERSION } from '../../shared/pegolotti-ai-sharing'
import { pegolottiCodexAccountOrder } from '../../shared/pegolotti-ai-account-plan'
import { normalizeCodexRuntimeSelection } from '../codex-accounts/account-management/runtime-selection'
import { preparePegolottiAccessSetup } from './pegolotti-access-setup-ipc'

const backupInput = z.strictObject({
  profileId: z.string().min(1).max(128),
  accountId: z.string().min(1).max(256).nullable()
})

/** The owner names the backup AI account; the permission for the main one then covers it. */
export function registerPegolottiAiAccountPlanIpc(): void {
  ipcMain.handle('pegolotti:aiSharing:setBackupAccount', async (event, raw: unknown) => {
    const parsed = backupInput.safeParse(raw)
    if (!parsed.success) {
      throw new Error('pegolotti_ai_backup_invalid')
    }
    const { profileId, accountId } = parsed.data
    const { status, store, assertCurrent } = await preparePegolottiAccessSetup(event, profileId)
    if (!status.allowed || !status.destinationKey || !status.providerName) {
      throw new Error('pegolotti_ai_backup_requires_sharing')
    }
    const settings = store.getSettings()
    const prior = settings.pegolottiAiAccountPlan
    const active = normalizeCodexRuntimeSelection(settings).host
    // While on the backup after a switch, the owner's main account stays the main one.
    const primary =
      prior && pegolottiCodexAccountOrder(prior).includes(active)
        ? prior.primaryCodexAccountId
        : active
    const account = settings.codexManagedAccounts.find((entry) => entry.id === accountId)
    if (
      accountId !== null &&
      (!account || (account.managedHomeRuntime ?? 'host') !== 'host' || accountId === primary)
    ) {
      throw new Error('pegolotti_ai_backup_invalid_account')
    }
    const keptKeys =
      prior?.providerName === status.providerName && prior.endpoint === status.endpoint
        ? prior.destinationKeys
        : []
    assertCurrent()
    store.updateSettings(
      {
        pegolottiAiAccountPlan: {
          primaryCodexAccountId: primary,
          backupCodexAccountIds: accountId === null ? [] : [accountId],
          providerName: status.providerName,
          endpoint: status.endpoint,
          disclosureVersion: PEGOLOTTI_AI_DISCLOSURE_VERSION,
          destinationKeys: [...new Set([...keptKeys, status.destinationKey])],
          decidedAt: new Date().toISOString()
        }
      },
      { notifyListeners: true }
    )
    await store.flushPendingOrThrowAsync()
    assertCurrent()
  })
}

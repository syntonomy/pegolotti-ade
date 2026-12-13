import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import * as z from 'zod'
import {
  PEGOLOTTI_AI_DISCLOSURE_VERSION,
  PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION
} from '../../shared/pegolotti-ai-sharing'
import { isMacAppStoreBuild } from '../../shared/mac-app-store'
import { getDistributionChannel } from '../../shared/distribution/distribution-policy'
import {
  pegolottiSystemPermissionOrder,
  type PegolottiSystemAccessReview
} from '../../shared/pegolotti-system-access'
import {
  pegolottiAiSharingLaunchSettingsFingerprint,
  readPegolottiAiSharingStatus
} from '../pegolotti/ai-sharing-authorization'
import { preparePegolottiConnectorSharingScope } from '../pegolotti/connector-ai-sharing'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'
import { pegolottiConnectorDirectoryForProfile } from './pegolotti-connector-activation'
import { readPegolottiCodexReadiness } from './pegolotti-codex-ipc'
import type { Store } from '../persistence/loading-store/store'
import { settledPegolottiAiAccountSwitch } from './pegolotti-ai-account-fallback'

const requiresSystemAccessReview = process.platform === 'darwin' && !isMacAppStoreBuild
const systemAccessPermission = z.enum(pegolottiSystemPermissionOrder)
const systemAccessReviewSchema = z.strictObject({
  version: z.literal(PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION),
  permissions: z.partialRecord(
    systemAccessPermission,
    z.strictObject({
      requestedAt: z.iso.datetime({ offset: true }).optional(),
      reviewedAt: z.iso.datetime({ offset: true }).optional()
    })
  ),
  limitedChoice: z.boolean().optional()
})
const systemAccessRecordInput = z.strictObject({
  profileId: z.string().min(1).max(128),
  permissionId: systemAccessPermission.optional(),
  phase: z.enum(['requested', 'reviewed', 'limited'])
})

function requireSystemAccessProfile(event: IpcMainInvokeEvent, profileId: unknown) {
  const { store, activeOrcaProfile } = state
  const assertCurrent = () => {
    requirePegolottiMainWindow(event)
    if (
      typeof profileId !== 'string' ||
      profileId !== requirePegolottiActiveProfile() ||
      !store?.isPegolottiDesktopProfile() ||
      state.store !== store ||
      state.activeOrcaProfile !== activeOrcaProfile
    ) {
      throw new Error('pegolotti_access_setup_profile_changed')
    }
  }
  assertCurrent()
  if (!store) {
    throw new Error('pegolotti_access_setup_unavailable')
  }
  return { store, assertCurrent }
}

function readSystemAccessReview(store: Store): PegolottiSystemAccessReview | null {
  const saved = systemAccessReviewSchema.safeParse(store.getSettings().pegolottiSystemAccessReview)
  return saved.success ? saved.data : null
}

function registerSystemAccessReviewIpc(): void {
  ipcMain.handle('pegolotti:aiSharing:readSystemAccessReview', (event, profileId: unknown) => {
    const { store } = requireSystemAccessProfile(event, profileId)
    return process.platform === 'darwin' && getDistributionChannel() === 'direct'
      ? readSystemAccessReview(store)
      : null
  })
  ipcMain.handle('pegolotti:aiSharing:recordSystemAccessReview', async (event, raw: unknown) => {
    requirePegolottiMainWindow(event)
    const parsed = systemAccessRecordInput.safeParse(raw)
    if (!parsed.success) {
      throw new Error('pegolotti_system_access_review_invalid')
    }
    const input = parsed.data
    const { store, assertCurrent } = requireSystemAccessProfile(event, input.profileId)
    if (process.platform !== 'darwin' || getDistributionChannel() !== 'direct') {
      throw new Error('pegolotti_system_access_review_unsupported')
    }
    const prior = readSystemAccessReview(store)
    const review: PegolottiSystemAccessReview = {
      version: PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION,
      permissions: { ...prior?.permissions }
    }
    if (input.phase === 'limited') {
      if (input.permissionId !== undefined) {
        throw new Error('pegolotti_system_access_review_invalid')
      }
      review.limitedChoice = true
    } else {
      const id = input.permissionId
      if (id === undefined) {
        throw new Error('pegolotti_system_access_review_invalid')
      }
      const timestamp = new Date().toISOString()
      review.permissions[id] =
        input.phase === 'requested'
          ? { requestedAt: timestamp }
          : { ...prior?.permissions[id], reviewedAt: timestamp }
    }
    store.updateSettings({ pegolottiSystemAccessReview: review }, { notifyListeners: true })
    await store.flushPendingOrThrowAsync()
    assertCurrent()
    return review
  })
}

export async function preparePegolottiAccessSetup(event: IpcMainInvokeEvent, profileId: string) {
  const { runtime, store, activeOrcaProfile } = state
  const assertCurrent = () => {
    requirePegolottiMainWindow(event)
    if (
      typeof profileId !== 'string' ||
      profileId !== requirePegolottiActiveProfile() ||
      !store?.isPegolottiDesktopProfile() ||
      !runtime ||
      state.store !== store ||
      state.runtime !== runtime ||
      state.activeOrcaProfile !== activeOrcaProfile
    ) {
      throw new Error('pegolotti_access_setup_profile_changed')
    }
  }
  assertCurrent()
  if (!runtime || !store) {
    throw new Error('pegolotti_access_setup_unavailable')
  }
  const fingerprint = pegolottiAiSharingLaunchSettingsFingerprint(store.getSettings())
  const consents = JSON.stringify(store.getSettings().pegolottiAiSharingConsents)
  const scope = await preparePegolottiConnectorSharingScope(
    runtime,
    profileId,
    pegolottiConnectorDirectoryForProfile(profileId),
    assertCurrent
  )
  const context = await runtime.pegolottiAiSharingContext(scope)
  const status = await readPegolottiAiSharingStatus(profileId, context, store.getSettings())
  const assertDestination = () => {
    assertCurrent()
    if (
      pegolottiAiSharingLaunchSettingsFingerprint(store.getSettings()) !== fingerprint ||
      JSON.stringify(store.getSettings().pegolottiAiSharingConsents) !== consents
    ) {
      throw new Error('pegolotti_access_setup_destination_changed')
    }
  }
  assertDestination()
  return { scope, status, store, assertCurrent: assertDestination }
}

export function registerPegolottiAccessSetupIpc(): void {
  registerSystemAccessReviewIpc()
  ipcMain.handle('pegolotti:aiSharing:prepareSetup', async (event, profileId: string) => {
    requirePegolottiMainWindow(event)
    if (profileId !== requirePegolottiActiveProfile()) {
      throw new Error('pegolotti_access_setup_profile_changed')
    }
    if (!state.store) {
      throw new Error('pegolotti_access_setup_unavailable')
    }
    if (!state.store.isPegolottiDesktopProfile()) {
      return { scope: null, completed: true }
    }
    // An automatic AI account switch extends the permission right after it selects the account.
    await settledPegolottiAiAccountSwitch()
    const { scope, status, store, assertCurrent } = await preparePegolottiAccessSetup(
      event,
      profileId
    )
    const setup = store.getSettings().pegolottiAccessSetup
    const readiness = setup && status.allowed ? await readPegolottiCodexReadiness(profileId) : null
    assertCurrent()
    return {
      scope,
      completed:
        status.allowed &&
        status.destinationKey !== null &&
        setup !== undefined &&
        (setup.destinationKey === status.destinationKey ||
          store
            .getSettings()
            .pegolottiAiAccountPlan?.destinationKeys.includes(status.destinationKey) === true) &&
        setup.disclosureVersion === PEGOLOTTI_AI_DISCLOSURE_VERSION &&
        (!requiresSystemAccessReview ||
          setup.systemAccessVersion === PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION) &&
        Number.isFinite(Date.parse(setup.completedAt)) &&
        readiness?.account === 'signed_in' &&
        readiness.runtime.state === 'ready'
    }
  })
  ipcMain.handle(
    'pegolotti:aiSharing:completeSetup',
    async (event, input: { profileId: string; destinationKey: string }) => {
      if (!input || typeof input.destinationKey !== 'string') {
        throw new Error('pegolotti_access_setup_invalid_destination')
      }
      const { status, store, assertCurrent } = await preparePegolottiAccessSetup(
        event,
        input.profileId
      )
      if (!status.allowed || status.destinationKey !== input.destinationKey) {
        throw new Error('pegolotti_access_setup_permission_required')
      }
      const readiness = await readPegolottiCodexReadiness(input.profileId)
      assertCurrent()
      if (readiness.account !== 'signed_in' || readiness.runtime.state !== 'ready') {
        throw new Error('pegolotti_access_setup_account_changed')
      }
      store.updateSettings(
        {
          pegolottiAccessSetup: {
            destinationKey: input.destinationKey,
            disclosureVersion: PEGOLOTTI_AI_DISCLOSURE_VERSION,
            completedAt: new Date().toISOString(),
            ...(requiresSystemAccessReview && {
              systemAccessVersion: PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION
            })
          }
        },
        { notifyListeners: true }
      )
      await store.flushPendingOrThrowAsync()
      assertCurrent()
    }
  )
}

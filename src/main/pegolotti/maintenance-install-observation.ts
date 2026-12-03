import { app } from 'electron'
import { lstat, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { launchOriginSchema, type MaintenanceReceipt } from './maintenance-delivery-evidence'
import type { MaintenanceDeliveryAccess } from './maintenance-delivery-access'
import {
  maintenanceInstallDirectory,
  maintenanceInstallInstance
} from './maintenance-install-windows'

const markerSchema = z.object({
  id: z.uuid(),
  reason: z.enum(['start-failed', 'readiness-expired', 'profile-check-failed']).optional()
})
const readySchema = markerSchema.and(launchOriginSchema)

async function marker<T>(
  directory: string,
  id: string,
  name: string,
  schema: z.ZodType<T & { id: string }>
): Promise<(T & { id: string }) | null> {
  const path = join(directory, `${name}.json`)
  try {
    const entry = await lstat(path)
    if (!entry.isFile() || entry.size > 4096) {
      return null
    }
    const result = schema.safeParse(JSON.parse(await readFile(path, 'utf8')))
    return result.success && result.data.id === id ? result.data : null
  } catch {
    return null
  }
}

async function reconcile(
  journal: MaintenanceDeliveryAccess,
  receipt: MaintenanceReceipt,
  directory: string,
  id: string
): Promise<boolean> {
  if (await marker(directory, id, 'cancelled', markerSchema)) {
    await journal.cancelUnstartedInstall(receipt.scope, id)
    return true
  }
  const candidateFailed = await marker(directory, id, 'candidate-failed', markerSchema)
  const supervisionFailed = await marker(directory, id, 'supervision-failed', markerSchema)
  let launch = (await journal.read(receipt.scope))?.launch
  if (launch?.authorizationId !== id) {
    return true
  }
  if ((candidateFailed || supervisionFailed) && !launch.candidate.outcome) {
    launch = (
      await journal.recordObservation({
        scope: receipt.scope,
        attemptId: launch.candidate.id,
        outcome: { status: 'failed', reason: candidateFailed?.reason ?? 'start-failed' }
      })
    ).launch
  }
  const rollback = launch?.rollback
  const rollbackFailed = rollback && (await marker(directory, id, 'rollback-failed', markerSchema))
  if (rollback && (rollbackFailed || supervisionFailed) && !rollback.outcome) {
    await journal.recordObservation({
      scope: receipt.scope,
      attemptId: rollback.id,
      outcome: { status: 'failed', reason: rollbackFailed?.reason ?? 'start-failed' }
    })
    return true
  }
  const attempt = rollback ?? launch?.candidate
  if (!attempt || attempt.outcome) {
    return Boolean(attempt?.outcome)
  }
  const result = await marker(directory, id, rollback ? 'restored' : 'installed', markerSchema)
  if (!result) {
    return false
  }
  const ready = await marker(
    directory,
    id,
    rollback ? 'incumbent-ready' : 'candidate-ready',
    readySchema
  )
  if (!ready) {
    return false
  }
  await journal.recordObservation({
    scope: receipt.scope,
    attemptId: attempt.id,
    outcome: {
      status: 'ready',
      processId: ready.processId,
      instanceId: ready.instanceId,
      profileId: ready.profileId,
      artifact: rollback ? receipt.incumbent : receipt.candidate,
      profileChecksPassed: true
    }
  })
  return true
}

export async function observePegolottiInstallStartup(
  journal: MaintenanceDeliveryAccess,
  profileId: string,
  isCurrent: () => boolean
): Promise<boolean> {
  if (process.platform !== 'win32' || !app.isPackaged || !isCurrent()) {
    return false
  }
  const receipt = await journal.readActive(profileId)
  const id = receipt?.launch?.authorizationId
  if (!isCurrent() || !receipt || !id || !z.uuid().safeParse(id).success) {
    return false
  }
  const directory = maintenanceInstallDirectory(id)
  const probe = process.env.PEGOLOTTI_INSTALL_PROBE
  const kind =
    probe === `${id}:candidate` ? 'candidate' : probe === `${id}:incumbent` ? 'incumbent' : null
  if (kind) {
    const commit = typeof ORCA_BUILD_COMMIT === 'string' ? ORCA_BUILD_COMMIT : ''
    if (
      !/^[a-f0-9]{12,64}$/.test(commit) ||
      !receipt[kind].commit.startsWith(commit) ||
      receipt.validation.signedVersions?.[kind] !== app.getVersion() ||
      !receipt.launch?.before ||
      receipt.launch.before.processId === process.pid ||
      receipt.launch.before.instanceId === maintenanceInstallInstance
    ) {
      return false
    }
    const ready = join(directory, `${kind}-ready.json`)
    try {
      await writeFile(
        `${ready}.next`,
        JSON.stringify({
          id,
          processId: process.pid,
          instanceId: maintenanceInstallInstance,
          profileId
        }),
        { flag: 'wx' }
      )
      if (!isCurrent()) {
        return false
      }
      await rename(`${ready}.next`, ready)
    } catch {
      if (!(await marker(directory, id, `${kind}-ready`, readySchema))) {
        return false
      }
    }
  }
  for (let attempt = 0; attempt < (kind ? 24 : 1) && isCurrent(); attempt++) {
    if (await reconcile(journal, receipt, directory, id)) {
      return true
    }
    if (kind) {
      await delay(250)
    }
  }
  return false
}

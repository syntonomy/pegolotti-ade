import { spawnDetachedWithoutInheritance } from '@orca/process-host/isolated-detached-spawn'
import { app, dialog, type BrowserWindow } from 'electron'
import { createHash, randomUUID, type KeyObject } from 'node:crypto'
import { once } from 'node:events'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, realpath, statfs, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { getDistributionChannel } from '../../shared/distribution/distribution-policy'
import { setTimeout as delay } from 'node:timers/promises'
import { getRelocatedDaemonHostAsync } from '../daemon/executable-host/windows/daemon-host-async-lookup'
import { lstat as nativeLstat, open as openNativeFile } from '../filesystem/asar-transparent-fs'
import { mainProcessState as state } from '../startup/main-process-state'
import { preserveStateBeforeUpdateRestart } from '../updater/update-restart-preservation'
import { prepareRendererForUpdate } from '../window/renderer-relays/native-unload-coordinator'
import type { MaintenanceSourceReview } from './maintenance-delivery-evidence'
import type { MaintenanceDeliveryAccess } from './maintenance-delivery-access'
import { verifyPegolottiReleaseFolder } from './maintenance-release-publisher'
import {
  dedicatedInstallDirectory,
  isolatedMaintenanceExecutable
} from './maintenance-windows-install-location'

export const maintenanceInstallInstance = randomUUID()
export function maintenanceInstallDirectory(id: string): string {
  return join(app.getPath('userData'), 'pegolotti-release-recovery', id)
}

async function digestRegularFile(path: string): Promise<string> {
  if (!(await nativeLstat(path)).isFile()) {
    throw new Error('L’archive installée est indisponible.')
  }
  const handle = await openNativeFile(path, 'r')
  try {
    const digest = createHash('sha256')
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      digest.update(chunk)
    }
    return digest.digest('hex')
  } finally {
    await handle.close()
  }
}

const packageFiles = ['release.json', 'release.sig', 'candidate.exe', 'incumbent.exe']
let preparing = false

export async function startPegolottiSignedInstall(input: {
  directory: string
  publisher: KeyObject
  review: MaintenanceSourceReview
  journal: MaintenanceDeliveryAccess
  window: BrowserWindow
  isCurrent: () => boolean
  hasActiveWork: () => boolean
}): Promise<'started' | 'cancelled'> {
  if (getDistributionChannel() !== 'direct') {
    throw new Error('Les mises à jour de cette édition sont gérées par son Store.')
  }
  if (process.platform !== 'win32' || !app.isPackaged) {
    throw new Error('L’installation supervisée est disponible sur la version Windows installée.')
  }
  if (preparing) {
    throw new Error('Une livraison est déjà en cours pour ce profil.')
  }
  preparing = true
  const id = randomUUID()
  const target = maintenanceInstallDirectory(id)
  const scope = input.review.scope
  let releaseRenderer: (() => void) | null = null
  let authorized = false
  let launched = false
  try {
    if (await input.journal.readActive(input.review.scope.profileId)) {
      throw new Error('Une livraison est déjà en cours pour ce profil.')
    }
    const installDirectory = await dedicatedInstallDirectory()
    const supervisorHost = await getRelocatedDaemonHostAsync()
    if (!installDirectory || !supervisorHost || input.hasActiveWork()) {
      throw new Error('Vérifie l’installation Windows et attends la fin des travaux en cours.')
    }
    const sourceProof = await verifyPegolottiReleaseFolder({
      ...input,
      runningVersion: app.getVersion(),
      platform: process.platform,
      architecture: process.arch
    })
    const stored = await input.journal.read(scope)
    if (
      sourceProof.status !== 'attested' ||
      !sourceProof.archives ||
      sourceProof.proof.validation.rollbackCompatibility !== 'passed' ||
      !stored ||
      (await input.journal.readSourceReview(scope))?.delivery !== 'verified' ||
      stored.validation.signedProofSha256 !== sourceProof.proof.validation.signedProofSha256 ||
      sourceProof.archives.incumbent !==
        (await digestRegularFile(join(process.resourcesPath, 'app.asar')))
    ) {
      throw new Error(
        'Le dossier signé doit attester les deux archives et la compatibilité du profil après retour.'
      )
    }
    if (!input.isCurrent() || input.hasActiveWork()) {
      throw new Error('Le profil ou ses travaux ont changé pendant la préparation.')
    }
    const choice = await dialog.showMessageBox(input.window, {
      type: 'warning',
      title: 'Installer la mise à jour signée',
      message: `Installer Pegolotti ${sourceProof.candidateVersion} et redémarrer ce profil ?`,
      detail: `Pegolotti restaurera la version ${sourceProof.incumbentVersion} si le nouveau démarrage échoue.`,
      buttons: ['Annuler', 'Installer et redémarrer'],
      defaultId: 0,
      cancelId: 0
    })
    if (choice.response !== 1) {
      return 'cancelled'
    }
    if (!input.isCurrent() || input.hasActiveWork()) {
      throw new Error('Le profil ou ses travaux ont changé pendant la confirmation.')
    }
    const source = await realpath(input.directory)
    const entries = await Promise.all(packageFiles.map((name) => lstat(join(source, name))))
    const bytes = entries.reduce((total, entry) => total + entry.size, 0)
    const exactFreeBytes = bytes + sourceProof.archives.requiredFreeBytes
    const volumes = await Promise.all([
      statfs(app.getPath('userData')),
      statfs(app.getPath('temp')),
      statfs(installDirectory)
    ])
    if (
      entries.some((entry) => !entry.isFile()) ||
      volumes.some((volume) => volume.bavail * volume.bsize < exactFreeBytes)
    ) {
      throw new Error('Espace insuffisant pour conserver la version de retour.')
    }
    const parent = dirname(target)
    await mkdir(parent, { recursive: true })
    if (relative(await realpath(parent), parent)) {
      throw new Error('Le dossier de récupération doit se trouver dans les données de Pegolotti.')
    }
    await mkdir(target)
    for (const name of packageFiles) {
      await copyFile(join(source, name), join(target, name), constants.COPYFILE_EXCL)
    }
    const staged = await verifyPegolottiReleaseFolder({
      ...input,
      directory: target,
      runningVersion: app.getVersion(),
      platform: process.platform,
      architecture: process.arch
    })
    if (
      staged.status !== 'attested' ||
      staged.proof.validation.signedProofSha256 !== stored.validation.signedProofSha256 ||
      !staged.archives
    ) {
      throw new Error('Les fichiers de mise à jour ont changé.')
    }
    const store = state.store
    releaseRenderer = await prepareRendererForUpdate(input.window.webContents)
    if (!store || !releaseRenderer || !input.isCurrent() || input.hasActiveWork()) {
      throw new Error('Le profil doit pouvoir enregistrer ses travaux avant l’installation.')
    }
    await preserveStateBeforeUpdateRestart({ codexRuntimeHome: state.codexRuntimeHome, store })
    if (!input.isCurrent() || input.hasActiveWork()) {
      throw new Error('Le profil ou ses travaux ont changé pendant la préparation.')
    }
    await writeFile(
      join(target, 'plan.json'),
      JSON.stringify({
        id,
        parentPid: process.pid,
        installDirectory,
        executable: process.execPath,
        userData: app.getPath('userData'),
        candidate: {
          installerSha256: stored.candidate.sha256,
          archiveSha256: staged.archives.candidate
        },
        incumbent: {
          installerSha256: stored.incumbent.sha256,
          archiveSha256: staged.archives.incumbent
        }
      }),
      { flag: 'wx' }
    )
    await input.journal.authorize(scope, id, {
      profileId: scope.profileId,
      processId: process.pid,
      instanceId: maintenanceInstallInstance
    })
    authorized = true
    const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    delete env.NODE_OPTIONS
    delete env.NODE_REPL_EXTERNAL_MODULE
    delete env.PEGOLOTTI_INSTALL_PROBE
    const supervisorExecutable = await isolatedMaintenanceExecutable(supervisorHost.execPath)
    if (!input.isCurrent() || input.hasActiveWork()) {
      throw new Error('Le profil ou ses travaux ont changé avant le lancement.')
    }
    const child = spawnDetachedWithoutInheritance({
      program: supervisorExecutable,
      args: [
        join(process.resourcesPath, 'pegolotti-update', 'maintenance-install-supervisor.cjs'),
        target
      ],
      cwd: target,
      env
    })
    await once(child, 'spawn')
    child.on('error', () => {})
    child.unref()
    const deadline = Date.now() + 5000
    while (
      !(await lstat(join(target, 'armed.json')).then(
        (entry) => entry.isFile(),
        () => false
      ))
    ) {
      if (Date.now() >= deadline) {
        throw new Error('Le superviseur de mise à jour n’a pas répondu.')
      }
      await delay(100)
    }
    if (!input.isCurrent() || input.hasActiveWork()) {
      throw new Error('Le profil ou ses travaux ont changé avant le redémarrage.')
    }
    if ((await dedicatedInstallDirectory()) !== installDirectory) {
      throw new Error(
        'L’inscription de Pegolotti a changé dans Windows ou une autre instance est ouverte.'
      )
    }
    if (!input.isCurrent() || input.hasActiveWork()) {
      throw new Error('Le profil ou ses travaux ont changé avant le redémarrage.')
    }
    await writeFile(join(target, 'commit.json'), JSON.stringify({ id }), { flag: 'wx' })
    launched = true
    releaseRenderer()
    releaseRenderer = null
    app.quit()
    return 'started'
  } finally {
    releaseRenderer?.()
    if (!launched) {
      if (authorized) {
        await writeFile(join(target, 'cancelled.json'), JSON.stringify({ id }), {
          flag: 'wx'
        }).catch(() => {})
        try {
          await input.journal.cancelUnstartedInstall(scope, id)
        } catch {
          // Startup reconciles the cancellation marker after profile authority has returned.
        }
      }
      await Promise.all(
        [...packageFiles, 'plan.json'].map((name) => unlink(join(target, name)).catch(() => {}))
      )
    }
    preparing = false
  }
}

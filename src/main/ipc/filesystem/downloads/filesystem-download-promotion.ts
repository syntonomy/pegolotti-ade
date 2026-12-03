import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { isENOENT } from '../../../filesystem/local-file-io/filesystem-path-containment'

export function decodeDownloadedFileContent(content: string, encoding: 'utf8' | 'base64'): Buffer {
  return encoding === 'base64' ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf8')
}

export function createSiblingTransferPath(destinationPath: string, suffix: string): string {
  // Keep staging beside destination so promotion rename stays on one volume.
  return join(dirname(destinationPath), `.${randomUUID()}.${suffix}`)
}

export function createDownloadTransferPath(destinationPath: string): string {
  return process.mas
    ? join(getAppEnvironment().getPath('temp'), `${randomUUID()}.download`)
    : createSiblingTransferPath(destinationPath, 'download')
}

export async function cleanupLocalTransferPath(filePath: string | null): Promise<void> {
  if (!filePath) {
    return
  }
  await rm(filePath, { force: true }).catch(() => {})
}

export async function inspectDownloadDestination(
  destinationPath: string
): Promise<{ existed: boolean }> {
  try {
    const destinationStat = await stat(destinationPath)
    if (destinationStat.isDirectory()) {
      throw new Error('Cannot download to a directory')
    }
    return { existed: true }
  } catch (error) {
    if (isENOENT(error)) {
      return { existed: false }
    }
    throw error
  }
}

export async function assertDestinationStillUnclaimed(destinationPath: string): Promise<void> {
  try {
    await stat(destinationPath)
  } catch (error) {
    if (isENOENT(error)) {
      return
    }
    throw error
  }
  throw new Error('Destination file appeared before download completed')
}

export async function promoteDownloadedFile(
  tempPath: string,
  destinationPath: string,
  destinationExisted: boolean
): Promise<void> {
  if (!destinationExisted) {
    if (process.mas) {
      await copyFile(tempPath, destinationPath, constants.COPYFILE_EXCL)
      await cleanupLocalTransferPath(tempPath)
      return
    }
    await assertDestinationStillUnclaimed(destinationPath)
    await rename(tempPath, destinationPath)
    return
  }

  const fileGrantOnly = process.mas === true
  const backupPath = fileGrantOnly
    ? join(getAppEnvironment().getPath('temp'), `${randomUUID()}.backup`)
    : createSiblingTransferPath(destinationPath, 'backup')
  let backupCreated = false
  try {
    await (fileGrantOnly
      ? copyFile(destinationPath, backupPath, constants.COPYFILE_EXCL)
      : rename(destinationPath, backupPath))
    backupCreated = true
    if (fileGrantOnly) {
      await copyFile(tempPath, destinationPath)
      await cleanupLocalTransferPath(tempPath)
    } else {
      await rename(tempPath, destinationPath)
    }
    await cleanupLocalTransferPath(backupPath)
  } catch (error) {
    if (backupCreated) {
      if (fileGrantOnly) {
        await copyFile(backupPath, destinationPath)
        await cleanupLocalTransferPath(backupPath)
      } else {
        await rename(backupPath, destinationPath).catch(() => {})
      }
    }
    throw error
  }
}

export type DownloadFileResult = { canceled: true } | { canceled: false; destinationPath: string }

export const DOWNLOAD_SESSION_TTL_MS = 30 * 60 * 1000

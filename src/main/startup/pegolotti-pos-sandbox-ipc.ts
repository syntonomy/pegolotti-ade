import { translateMain } from '../i18n/main-i18n'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import * as z from 'zod'
import {
  posSandboxCommandRequest,
  type PegolottiPosSandboxCommandResult
} from '../../shared/pegolotti-pos-sandbox'
import {
  posSandboxCsvRequest,
  posSandboxReportRequest
} from '../../shared/pegolotti-pos-sandbox-report'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { openPegolottiPosSandbox } from '../pegolotti/pos-sandbox'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'

const readRequest = z.strictObject({ profileId: z.string().min(1).max(128) })

async function sandbox(event: IpcMainInvokeEvent, profileId: string) {
  requirePegolottiMainWindow(event)
  const assertExtension = await requirePegolottiCommercialAccess('pos', profileId)
  const assertAccess = () => {
    requirePegolottiMainWindow(event)
    assertExtension()
  }
  assertAccess()
  return openPegolottiPosSandbox({
    profileId,
    userDataPath: getProfileUserDataPath(),
    assertAccess
  })
}

function refused(
  error: unknown
): Extract<PegolottiPosSandboxCommandResult, { status: 'refused' }> | null {
  if (!(error instanceof Error)) {
    return null
  }
  const status = 'status' in error ? error.status : null
  if (status === 409) {
    return { status: 'refused', reason: 'conflict', message: error.message }
  }
  if (status === 422 || error.name === 'PosValidationError') {
    return { status: 'refused', reason: 'invalid', message: error.message }
  }
  return null
}

export function registerPegolottiPosSandboxIpc(): void {
  ipcMain.handle('pegolotti:posSandbox:read', async (event, input: unknown) => {
    const { profileId } = readRequest.parse(input)
    return (await sandbox(event, profileId)).read()
  })
  ipcMain.handle('pegolotti:posSandbox:report', async (event, input: unknown) => {
    const request = posSandboxReportRequest.parse(input)
    return (await sandbox(event, request.profileId)).report(request)
  })
  ipcMain.handle('pegolotti:posSandbox:exportCsv', async (event, input: unknown) => {
    const request = posSandboxCsvRequest.parse(input)
    return (await sandbox(event, request.profileId)).exportCsv(request)
  })
  ipcMain.handle(
    'pegolotti:posSandbox:apply',
    async (event, input: unknown): Promise<PegolottiPosSandboxCommandResult> => {
      requirePegolottiMainWindow(event)
      const request = posSandboxCommandRequest.safeParse(input).data
      if (!request) {
        return {
          status: 'refused',
          reason: 'invalid',
          message: translateMain(
            'pegolotti.startup.pegolotti.pos.sandbox.ipc.65d699bb1e',
            'Check the simulation values.'
          )
        }
      }
      if (request.profileId !== requirePegolottiActiveProfile()) {
        return {
          status: 'refused',
          reason: 'scope',
          message: translateMain(
            'pegolotti.startup.pegolotti.pos.sandbox.ipc.4d826688bc',
            'The Pegolotti profile changed.'
          )
        }
      }
      const local = await sandbox(event, request.profileId).catch(() => null)
      if (!local) {
        return {
          status: 'refused',
          reason: 'scope',
          message: translateMain(
            'pegolotti.startup.pegolotti.pos.sandbox.ipc.e2541d1c2d',
            'Reopen sandbox checkout from Extensions.'
          )
        }
      }
      try {
        return { status: 'applied', snapshot: await local.apply(request) }
      } catch (error) {
        const rejected = refused(error)
        if (rejected) {
          return rejected
        }
        throw new Error('Le résultat de l’opération de caisse est indisponible.')
      }
    }
  )
}

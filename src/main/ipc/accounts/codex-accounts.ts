import { ipcMain } from 'electron'
import type { CodexAccountService } from '../../codex-accounts/service'
import type { CodexAccountAddTarget } from '../../codex-accounts/account-management/codex-account-service-types'
import type { CodexAccountSelectionTarget } from '../../../shared/agent-accounts/codex/codex-selection-lane'
import { broadcastCodexPendingLoginUrl } from './codex-pending-login-url-broadcast'
import { openAccountSignInLink } from './account-sign-in-link-opener'
import { listRecordedCodexPaneLanes } from '../../codex/configuration/homes/codex-pane-account-registry'
import {
  forgetStaleCodexPanes,
  listStaleCodexPanes
} from '../../codex/configuration/homes/codex-stale-pane-accounts'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { UserHostCodexSelection } from '../../runtime/agent-session/environment/runtime-host-account-sign-in'

export function registerCodexAccountHandlers(
  codexAccounts: CodexAccountService,
  getSettings?: () => GlobalSettings,
  onUserHostSelection?: UserHostCodexSelection
): void {
  ipcMain.handle('codexAccounts:listStalePanes', (_event, args: { ptyIds?: unknown }) => {
    const settings = getSettings?.()
    if (!settings || !Array.isArray(args?.ptyIds)) {
      return []
    }
    return listStaleCodexPanes({
      ptyIds: args.ptyIds.filter((ptyId): ptyId is string => typeof ptyId === 'string'),
      settings
    })
  })
  ipcMain.handle('codexAccounts:listRecordedPaneLanes', (_event, args: { ptyIds?: unknown }) => {
    if (!Array.isArray(args?.ptyIds)) {
      return {}
    }
    return listRecordedCodexPaneLanes(
      args.ptyIds.filter((ptyId): ptyId is string => typeof ptyId === 'string')
    )
  })
  ipcMain.handle('codexAccounts:forgetStalePanes', (_event, args: { ptyIds?: unknown }) => {
    if (!Array.isArray(args?.ptyIds)) {
      return
    }
    forgetStaleCodexPanes(args.ptyIds.filter((ptyId): ptyId is string => typeof ptyId === 'string'))
  })
  ipcMain.handle('codexAccounts:list', () => codexAccounts.listAccounts())
  ipcMain.handle('codexAccounts:add', (_event, args?: CodexAccountAddTarget) => {
    const add = () => codexAccounts.addAccount(args)
    return args?.runtime !== 'wsl' && onUserHostSelection
      ? onUserHostSelection(undefined, add)
      : add()
  })
  ipcMain.handle('codexAccounts:cancelPendingLogin', () => codexAccounts.cancelPendingLogin())
  ipcMain.handle('codexAccounts:pendingLoginUrl', () => codexAccounts.getPendingLoginUrl())
  // Settings reads the current link on mount; broadcasts carry later changes.
  codexAccounts.onPendingLoginUrlChanged(broadcastCodexPendingLoginUrl)
  codexAccounts.setWslLoginUrlOpener((url) => openAccountSignInLink('codex', url))
  ipcMain.handle(
    'codexAccounts:reauthenticate',
    (_event, args: { accountId: string; activateIfSelectionWasEmpty?: boolean }) =>
      codexAccounts.reauthenticateAccount(args.accountId, {
        activateIfSelectionWasEmpty: args.activateIfSelectionWasEmpty === true
      })
  )
  ipcMain.handle('codexAccounts:remove', (_event, args: { accountId: string }) =>
    codexAccounts.removeAccount(args.accountId)
  )
  ipcMain.handle(
    'codexAccounts:rename',
    (_event, args: { accountId: string; displayName: string | null }) =>
      codexAccounts.renameAccount(args.accountId, args.displayName)
  )
  ipcMain.handle(
    'codexAccounts:select',
    (_event, args: { accountId: string | null } & CodexAccountSelectionTarget) => {
      const select = () =>
        // Legacy renderers omit runtime; infer it from the account so valid WSL selection still works.
        args.runtime
          ? codexAccounts.selectAccountForTarget(args.accountId, args)
          : codexAccounts.selectAccount(args.accountId)
      return args.runtime !== 'wsl' && onUserHostSelection
        ? onUserHostSelection(args.accountId, select)
        : select()
    }
  )
}

/** OS login-item state; `requires-approval` means macOS waits for the owner in Login Items. */
export type PegolottiOpenAtLoginStatus =
  | 'enabled'
  | 'disabled'
  | 'requires-approval'
  | 'unsupported'

export type PegolottiBackgroundCollectionApi = {
  openAtLogin(): Promise<PegolottiOpenAtLoginStatus>
  setOpenAtLogin(enabled: boolean): Promise<PegolottiOpenAtLoginStatus>
  openLoginItemsSettings(): Promise<void>
}

/** Default on: closing the last window keeps scheduled supplier collections running. */
export function keepsCollectingWhenClosed(
  settings: { pegolottiKeepCollectingWhenClosed?: boolean } | null | undefined
): boolean {
  return settings?.pegolottiKeepCollectingWhenClosed !== false
}

/** Linux has no tray to show the windowless app is still running, so closing the last window quits there. */
export function canKeepCollectingWhenClosed(platform: string): boolean {
  return platform !== 'linux'
}

export function shouldQuitWhenAllWindowsClosed(options: {
  platform: NodeJS.Platform
  isQuitting: boolean
  isServeMode: boolean
  hasOpenedMainWindow: boolean
  /** Pegolotti desktop profiles only: the owner's choice to keep collections running; null elsewhere. */
  pegolottiKeepCollecting?: boolean | null
}): boolean {
  if (options.isQuitting) {
    return true
  }
  // Hidden helper windows (extension native pages) can close before the first main window exists.
  if (options.isServeMode || !options.hasOpenedMainWindow) {
    return false
  }
  if (typeof options.pegolottiKeepCollecting === 'boolean') {
    // Scheduled supplier collections run in main, so staying alive is what keeps them running.
    return !options.pegolottiKeepCollecting
  }
  return options.platform !== 'darwin'
}

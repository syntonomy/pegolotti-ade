import type { Session } from 'electron'
import type { CdpCookie } from '../browser-cdp-cookie'
import { cdpCookieScopeKey } from '../browser-cookie-clear-store'
import { mergeCdpCookiesIntoSession } from '../browser-partition-cookie-copy'
import { noteScopeChange } from './browser-session-cookie-scopes'
import type { SessionCookieTracker } from './browser-session-cookie-tracker'
import { restoreUnpartitionedCookies } from './browser-session-cookie-unpartitioned-restore'

/** `unreadable`: a saved file could not be opened; `partial`: some cookies did not go back. */
export type SessionCookieRestoreOutcome = 'restored' | 'empty' | 'unreadable' | 'partial' | 'failed'

export type ReadSessionCookieSnapshot = {
  label: string
  target: Session
  saved: CdpCookie[]
  tracker: SessionCookieTracker
  unreadable: boolean
}

/** Writes each read snapshot back into its jar; resolves one outcome per snapshot, in order. */
export async function putSavedCookiesBack(
  restores: readonly ReadSessionCookieSnapshot[],
  current: (tracker: SessionCookieTracker) => boolean,
  acquireHelperSlot: () => Promise<() => void>
): Promise<SessionCookieRestoreOutcome[]> {
  const outcomes = new Map<SessionCookieTracker, SessionCookieRestoreOutcome>()
  for (const { tracker, saved, unreadable } of restores) {
    outcomes.set(tracker, unreadable ? 'unreadable' : saved.length === 0 ? 'empty' : 'restored')
  }
  const leftovers = await Promise.all(
    restores
      .filter(({ saved, tracker }) => saved.length > 0 && current(tracker))
      .map(async (restore) => {
        try {
          return {
            ...restore,
            saved: await restoreUnpartitionedCookies(restore.target, restore.saved)
          }
        } catch (error) {
          console.warn('[browser-session-cookies] Restore failed for', restore.label, error)
          outcomes.set(restore.tracker, 'failed')
          return restore
        }
      })
  )
  await Promise.all(
    leftovers.map(async ({ label, target, saved, tracker }) => {
      if (saved.length === 0) {
        return
      }
      // Shared with saves, so route partitions opening at once can't multiply hidden helpers.
      const release = await acquireHelperSlot()
      let allWritten = false
      try {
        if (!current(tracker)) {
          return
        }
        allWritten =
          (await mergeCdpCookiesIntoSession(saved, target, { sameJar: true })).copied ===
          saved.length
      } catch (error) {
        console.warn('[browser-session-cookies] Restore failed for', label, error)
        outcomes.set(tracker, 'failed')
      } finally {
        release()
      }
      if (allWritten) {
        outcomes.set(tracker, 'restored')
        return
      }
      if (outcomes.get(tracker) === 'restored') {
        outcomes.set(tracker, 'partial')
      }
      // The jar may hold another cookie there, so only a CDP read can tell what a later change is.
      for (const cookie of saved) {
        const key = cdpCookieScopeKey(cookie)
        if (key) {
          noteScopeChange(tracker.changedScopes, key, 'other')
        }
      }
    })
  )
  return restores.map(({ tracker }) => outcomes.get(tracker) ?? 'failed')
}

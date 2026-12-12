import { liveCookieTracker, saveSessionCookies } from './browser-session-cookie-restore'
import { supplierSnapshotPath } from './browser-session-cookie-snapshot-file'
import { cancelPendingSave } from './browser-session-cookie-tracker'

/** After a supplier sign-in: saves its session cookies now instead of after the 30 s delay. */
export async function persistSupplierPortalSessionCookies(
  profileId: string,
  partition: string,
  directory: string
): Promise<void> {
  const tracker = liveCookieTracker(supplierSnapshotPath(profileId, partition, directory))
  // A file still being read, or a save already reading, keeps its own scheduled save.
  if (!tracker || tracker.reading || tracker.changedDuringSave) {
    return
  }
  if (tracker.changedScopes.size > 0) {
    cancelPendingSave(tracker)
    await saveSessionCookies(tracker)
  }
  await tracker.target.cookies.flushStore()
}

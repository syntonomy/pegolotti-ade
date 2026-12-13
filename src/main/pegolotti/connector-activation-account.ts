import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { withConnectorLiveReadDeadline } from './connector-live-capability-read'
import { createSupplierConnector, readVerifiedSupplierAccount } from './supplier-connectors'

export async function verifySupplierConnectorAccount(
  profileId: string,
  manifest: PegolottiConnectorManifest,
  isCurrent: () => boolean
): Promise<string> {
  const assertCurrent = () => {
    if (!isCurrent()) {
      throw new Error('La demande de connexion fournisseur a changé.')
    }
  }
  assertCurrent()
  const { session, adapter } = createSupplierConnector(profileId, manifest, { passive: true })
  try {
    const account = await withConnectorLiveReadDeadline(Date.now() + 30_000, () =>
      withPegolottiDatabaseAuthority(assertCurrent, () => readVerifiedSupplierAccount(adapter))
    )
    assertCurrent()
    return account
  } finally {
    session.close()
  }
}

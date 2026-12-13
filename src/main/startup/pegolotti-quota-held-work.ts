import { requestPegolottiAgentAutoWork } from './pegolotti-agent-auto-work'
import { refreshPegolottiConnectorActivation } from './pegolotti-connector-activation'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { requestPegolottiProductReview } from './pegolotti-product-review'

/** Offers again the work an AI quota hold paused; each dispatcher rereads the hold before sending. */
export function wakePegolottiQuotaHeldWork(profileId: string): void {
  requestPegolottiProductReview(profileId)
  try {
    for (const id of getPegolottiServiceForProfile(profileId).liveSupplierIds()) {
      requestPegolottiAgentAutoWork(profileId, id)
    }
  } catch {
    // The profile service is still starting; its startup resume covers these suppliers.
  }
  refreshPegolottiConnectorActivation()
}

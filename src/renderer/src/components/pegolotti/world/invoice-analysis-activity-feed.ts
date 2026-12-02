import type { PegolottiInvoiceAnalysisUpdate } from '../../../../../shared/pegolotti-invoice-analysis-activity'
import { shareProfileActivityFeed } from './profile-activity-feed'

export const subscribeToInvoiceAnalysisActivity =
  shareProfileActivityFeed<PegolottiInvoiceAnalysisUpdate>(() => {
    const api = window.api?.pegolotti
    const envelope = (update: PegolottiInvoiceAnalysisUpdate) => ({
      profileId: update.profileId,
      activity: update
    })
    return api?.invoiceAnalysisActivity && api.onInvoiceAnalysisActivity
      ? {
          read: () => api.invoiceAnalysisActivity().then(envelope),
          subscribe: (callback) =>
            api.onInvoiceAnalysisActivity((update) => callback(envelope(update)))
        }
      : undefined
  })

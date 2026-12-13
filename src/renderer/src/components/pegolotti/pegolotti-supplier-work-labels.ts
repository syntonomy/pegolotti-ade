import { translate } from '@/i18n/i18n'
import type { SupplierAction } from './PegolottiSupplierCard'

// Getters, so each label follows the interface language at each read.
export const catalogueStatusLabels = {
  get idle() {
    return translate('pegolotti.supplierWork.catalogueIdle', 'To import')
  },
  get running() {
    return translate('pegolotti.supplierWork.catalogueRunning', 'In progress')
  },
  get paused() {
    return translate('pegolotti.supplierWork.cataloguePaused', 'Paused')
  },
  get complete() {
    return translate('pegolotti.supplierWork.catalogueComplete', 'Done')
  },
  get partial() {
    return translate('pegolotti.supplierWork.cataloguePartial', 'Partial')
  },
  get failed() {
    return translate('pegolotti.supplierWork.catalogueFailed', 'Interrupted')
  }
}

const collectionUnavailable = () =>
  translate('pegolotti.supplierWork.sourceUnavailable', 'Collection unavailable')

export const invoiceSourceLabels = {
  get portal() {
    return translate('pegolotti.supplierWork.invoicePortal', 'From the portal')
  },
  get manual() {
    return translate('pegolotti.supplierWork.invoiceManual', 'Manual import')
  },
  get unavailable() {
    return collectionUnavailable()
  }
}

export const orderSourceLabels = {
  get portal() {
    return translate('pegolotti.supplierWork.orderPortal', 'Portal history')
  },
  get invoice() {
    return translate('pegolotti.supplierWork.orderInvoice', 'From invoices')
  },
  get unavailable() {
    return collectionUnavailable()
  }
}

export const supplierActionErrorMessages: Record<SupplierAction, string> = {
  get sync() {
    return translate('pegolotti.home.syncFailed', 'Synchronisation failed. Please try again.')
  },
  get agent() {
    return translate('pegolotti.home.agentFailed', 'The agent could not be opened.')
  },
  get connect() {
    return translate(
      'pegolotti.home.connectFailed',
      'The supplier portal could not be opened. Please try again.'
    )
  },
  get checkConnection() {
    return translate(
      'pegolotti.home.checkConnectionFailed',
      'The portal connection could not be checked. Please try again.'
    )
  },
  get importInvoices() {
    return translate(
      'pegolotti.home.importInvoicesFailed',
      'The PDFs could not be imported. Please try again.'
    )
  }
}

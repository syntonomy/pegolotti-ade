import { watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { pdfTextViaWorker } from '../google/google-pdf-text-client'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import type { PegolottiService } from '../pegolotti'
import {
  prepareSupplierInvoiceInbox,
  sortSupplierInvoiceInbox
} from '../pegolotti/supplier-invoice-inbox'

const RESCAN_DELAY_MS = 3_000

export function pegolottiInvoiceInboxDirectory(profileId: string): string {
  return join(getOrcaProfileDirectory(profileId), 'pegolotti-ade', 'Factures reçues')
}

let stopActive: (() => void) | undefined

export function stopPegolottiInvoiceInbox(): void {
  stopActive?.()
  stopActive = undefined
}

/** Imports the PDFs dropped (by hand or by a mail rule) in the profile's invoice inbox. */
export function startPegolottiInvoiceInbox(
  {
    profileId,
    service,
    portalOrigin
  }: {
    profileId: string
    service: PegolottiService
    portalOrigin: (id: PegolottiLiveSupplierId) => string | null
  },
  isCurrent: () => boolean
): void {
  stopPegolottiInvoiceInbox()
  const directory = pegolottiInvoiceInboxDirectory(profileId)
  let stopped = false
  let watcher: FSWatcher | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let again = false
  const assertCurrent = () => {
    if (stopped || !isCurrent()) {
      throw new Error('Le profil Pegolotti a changé pendant le tri des factures.')
    }
  }
  const schedule = () => {
    if (!stopped && !timer) {
      timer = setTimeout(() => {
        timer = undefined
        run()
      }, RESCAN_DELAY_MS)
    }
  }
  const run = () => {
    if (running) {
      again = true
      return
    }
    running = true
    again = false
    void sortSupplierInvoiceInbox({
      directory,
      assertCurrent,
      candidates: () =>
        service.supplierDirectory().map(({ id, name }) => ({ id, name, origin: portalOrigin(id) })),
      readText: async (pdf) => (await pdfTextViaWorker(pdf)).text,
      importInvoice: (id, invoice) => service.importManualInvoices(id, [invoice])
    })
      .then(({ pending }) => {
        again ||= pending
      })
      .catch((error: unknown) => {
        if (!stopped) {
          console.warn('[pegolotti] Tri des factures reçues indisponible.', error)
        }
      })
      .finally(() => {
        running = false
        if (again) {
          schedule()
        }
      })
  }
  stopActive = () => {
    stopped = true
    clearTimeout(timer)
    watcher?.close()
  }
  void prepareSupplierInvoiceInbox(directory)
    .then(() => {
      if (stopped) {
        return
      }
      watcher = watch(directory, schedule)
      watcher.on('error', () => watcher?.close())
      schedule()
    })
    .catch((error: unknown) =>
      console.warn('[pegolotti] Dossier des factures reçues indisponible.', error)
    )
}

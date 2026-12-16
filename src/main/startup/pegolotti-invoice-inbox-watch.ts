import { watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { PdfTextExtractionError, pdfTextViaWorker } from '../google/google-pdf-text-client'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import type { PegolottiService } from '../pegolotti'
import {
  prepareSupplierInvoiceInbox,
  sortSupplierInvoiceInbox
} from '../pegolotti/supplier-invoice-inbox'
import { readPegolottiSupplierChatResult } from '../../shared/pegolotti-supplier-chat'
import { mainProcessState as state } from './main-process-state'
import { postPegolottiSupplierEvent } from './pegolotti-conversation-event'

const RESCAN_DELAY_MS = 3_000
const MAX_RETRY_DELAY_MS = 5 * 60_000

export function pegolottiInvoiceInboxDirectory(profileId: string): string {
  return join(getOrcaProfileDirectory(profileId), 'pegolotti-ade', 'Factures reçues')
}

let stopActive: (() => void) | undefined

function publishInvoiceInboxChange(profileId: string): void {
  const window = state.mainWindow
  if (!window || window.isDestroyed() || state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  try {
    window.webContents.send('pegolotti:invoiceInboxChanged')
  } catch (error) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      console.warn('[pegolotti] État du dossier des factures non transmis.', error)
    }
  }
}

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
  let failedRuns = 0
  const failedReads = new Map<string, number>()
  const assertCurrent = () => {
    if (stopped || !isCurrent()) {
      throw new Error('Le profil Pegolotti a changé pendant le tri des factures.')
    }
  }
  const schedule = (delay = RESCAN_DELAY_MS) => {
    if (!stopped && !timer) {
      timer = setTimeout(() => {
        timer = undefined
        run()
      }, delay)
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
      readText: (pdf) =>
        pdfTextViaWorker(pdf).then(
          ({ text }) => text,
          (error: unknown) => {
            if (error instanceof PdfTextExtractionError && error.reason !== 'read-failed') {
              return null
            }
            throw error
          }
        ),
      importInvoice: async (id, invoice) => {
        await service.importManualInvoices(id, [invoice])
        const supplierName = service.supplierDirectory().find((entry) => entry.id === id)?.name
        void service
          .supplierInvoiceAnalysisProgress(id)
          .catch(() => undefined)
          .then((progress) =>
            postPegolottiSupplierEvent(profileId, id, {
              id: `invoice-inbox:${id}:${invoice.fileName}`,
              text: `Facture reçue dans le dossier des factures : ${invoice.fileName}`,
              // An unreadable bilan leaves the message without its card.
              card:
                progress &&
                readPegolottiSupplierChatResult({
                  ...progress,
                  kind: 'invoice-queue',
                  profileId,
                  supplierName,
                  invoiceImport: null
                })
            })
          )
          .catch((error: unknown) => {
            console.warn('[pegolotti] Facture reçue non annoncée dans la conversation.', error)
          })
      },
      failedReads
    })
      .then(({ pending, toSort, failed }) => {
        again ||= pending
        failedRuns = failed ? failedRuns + 1 : 0
        if (toSort) {
          publishInvoiceInboxChange(profileId)
        }
      })
      .catch((error: unknown) => {
        if (!stopped && isCurrent()) {
          failedRuns += 1
          console.warn('[pegolotti] Tri des factures reçues indisponible.', error)
        }
      })
      .finally(() => {
        running = false
        if (failedRuns) {
          // Locked files and a busy PDF reader recover on their own; retry without a new file event.
          schedule(Math.min(RESCAN_DELAY_MS * 2 ** failedRuns, MAX_RETRY_DELAY_MS))
        } else if (again) {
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
      watcher = watch(directory, () => schedule())
      watcher.on('error', () => watcher?.close())
      schedule()
    })
    .catch((error: unknown) =>
      console.warn('[pegolotti] Dossier des factures reçues indisponible.', error)
    )
}

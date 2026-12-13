import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { startSpan } from '../observability/tracer'
import type { PegolottiLogReporter } from '../pegolotti/pegolotti-logs'
import { PegolottiStorageUnavailable } from '../pegolotti/database-worker/pegolotti-storage-unavailable'
import {
  SupplierPortalHttpError,
  SupplierPortalTransportError
} from '../pegolotti/supplier-failure-log'

const conduct = {
  retry_later:
    'Réessaie plus tard. Cette panne passagère ne justifie pas de classer l’élément à vérifier.',
  supplier_login_required:
    'La connexion à ce fournisseur doit être renouvelée. Continue avec les autres fournisseurs et signale-le dans ton compte rendu.',
  write_unconfirmed:
    'Le stockage n’a pas confirmé cette écriture, qui a peut-être été enregistrée. Relis les données concernées avant de la relancer.',
  access_missing:
    'L’onboarding n’autorise pas cette lecture pour cet agent. Ne réessaie pas : signale le droit manquant.',
  access_changed:
    'Le profil ou les autorisations ont changé pendant l’appel. Arrête cette tâche sans rien conclure.',
  data_missing:
    'Pegolotti n’a pas encore ces données. Ne réessaie pas en boucle : signale la donnée absente.',
  not_supported:
    'Ce fournisseur ne prend pas en charge cette opération. Ne réessaie pas : continue sans elle et signale la capacité manquante.',
  invalid_request: 'Les arguments ont été refusés. Corrige-les d’après la description de l’outil.',
  internal_error:
    'Erreur interne de Pegolotti. Réessaie une seule fois, puis signale ce code dans ton compte rendu.'
} as const

export type PegolottiToolFailureCode = keyof typeof conduct

/** A failure whose cause the tool knows; its message is written for the agent. */
export class PegolottiToolRefusal extends Error {
  constructor(
    readonly code: PegolottiToolFailureCode,
    message: string
  ) {
    super(message)
    this.name = 'PegolottiToolRefusal'
  }
}

/** The supplier's connector does not offer this operation. */
export function pegolottiToolUnsupported(operation: string): PegolottiToolRefusal {
  return new PegolottiToolRefusal(
    'not_supported',
    `Ce fournisseur ne prend pas en charge ${operation}.`
  )
}

function classify(error: unknown): { code: PegolottiToolFailureCode; cause: string } {
  if (error instanceof PegolottiToolRefusal) {
    return { code: error.code, cause: error.message }
  }
  if (error instanceof PegolottiStorageUnavailable) {
    const code = {
      busy: 'retry_later',
      'unconfirmed-write': 'write_unconfirmed',
      'crash-loop': 'internal_error'
    } as const
    return { code: code[error.kind], cause: error.message }
  }
  const name = error instanceof Error ? error.name : typeof error
  if (
    error instanceof SupplierPortalTransportError ||
    (error instanceof Error && 'code' in error && error.code === 'SQLITE_BUSY') ||
    (error instanceof SupplierPortalHttpError && (error.status === 429 || error.status >= 500))
  ) {
    return { code: 'retry_later', cause: 'Le stockage ou le portail ne répond pas pour le moment.' }
  }
  if (name === 'SupplierLoginRequired') {
    return { code: 'supplier_login_required', cause: 'La session du fournisseur a expiré.' }
  }
  if (name === 'ZodError') {
    return { code: 'invalid_request', cause: 'Les arguments ne respectent pas le format attendu.' }
  }
  return { code: 'internal_error', cause: `Erreur inattendue (${name}).` }
}

/** The agent's view of a failed tool call: a precise code, its cause and what to do next. */
export function pegolottiToolFailure(error: unknown) {
  const { code, cause } = classify(error)
  if (code === 'internal_error' || code === 'retry_later' || code === 'write_unconfirmed') {
    console.warn('[pegolotti-tools] Lecture métier en échec', code, error)
  }
  try {
    // Console output is not kept on a packaged build; the trace keeps the code, never the data.
    startSpan('pegolotti.agent-tool-failure', {
      attributes: { code, errorName: error instanceof Error ? error.name : typeof error }
    }).end()
  } catch {
    // Diagnostics must never change the tool's answer.
  }
  return { erreur: code, cause, conduite: conduct[code] }
}

// The profile service a journal belongs to, so a failure never reaches another profile's journal.
export type PegolottiToolJournalOwner = WeakKey
const failureJournals = new WeakMap<PegolottiToolJournalOwner, PegolottiLogReporter>()
// Suppliers known to have no open entry; the journal outlives this memory, so it starts empty.
const closedFailures = new WeakMap<PegolottiToolJournalOwner, Set<string>>()
const journaledCodes: readonly PegolottiToolFailureCode[] = ['internal_error', 'write_unconfirmed']

export function journalPegolottiToolFailures(
  service: PegolottiToolJournalOwner,
  report: PegolottiLogReporter
): void {
  failureJournals.set(service, report)
}

/** Records a failure the owner should see, and closes it at the next success for that supplier. */
export function journalPegolottiToolOutcome(
  service: unknown,
  supplierId: PegolottiLiveSupplierId | undefined,
  code: PegolottiToolFailureCode | null
): void {
  const report = typeof service === 'object' && service ? failureJournals.get(service) : undefined
  if (!report || !service) {
    return
  }
  const closed = closedFailures.get(service) ?? new Set<string>()
  closedFailures.set(service, closed)
  const key = supplierId ?? ''
  try {
    if (code && journaledCodes.includes(code)) {
      closed.delete(key)
      report({ code: 'agent-tool-failed', operation: 'agent', ...(supplierId && { supplierId }) })
    } else if (!code && !closed.has(key)) {
      closed.add(key)
      report({
        succeeded: ['agent'],
        startedAt: new Date().toISOString(),
        codes: ['agent-tool-failed'],
        ...(supplierId && { supplierId })
      })
    }
  } catch {
    // The journal must never change the tool's answer.
  }
}

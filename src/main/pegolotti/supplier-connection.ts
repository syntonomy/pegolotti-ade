import type {
  PegolottiConnectionStatus,
  PegolottiSupplier,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type { PegolottiSupplierOrderPortalResult } from '../../shared/pegolotti-catalogue'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import type { SupplierStorage } from './database-worker/supplier-storage-client'
import type { PegolottiLogReporter } from './pegolotti-logs'
import { SupplierPortalPacingPause, supplierFailureLog } from './supplier-failure-log'
import { SupplierPortalPreviewChecks } from './supplier-portal-preview-check'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { SupplierSignInEpisodes } from './supplier-sign-in-episodes'

type Connection = {
  connectionStatus: PegolottiConnectionStatus
  connectionError: string | null
}

export type SupplierReconnection = Pick<
  SupplierConnections,
  'reconnectNotice' | 'allowAutomaticSignIn' | 'status'
>

export class SupplierConnections {
  private readonly attempts = new Map<PegolottiSupplierId, symbol>()
  private readonly checks = new Map<
    PegolottiSupplierId,
    { promise: Promise<string>; expectedAccountKey?: string }
  >()
  private readonly states = new Map<PegolottiSupplierId, Connection>()
  private readonly previews: SupplierPortalPreviewChecks
  private readonly signIn = new SupplierSignInEpisodes(this)
  private previewGeneration = 0

  constructor(
    private readonly storage: SupplierStorage,
    private readonly nextRun: () => string,
    private readonly onChange?: (id: PegolottiSupplierId) => void,
    private readonly report?: PegolottiLogReporter,
    private readonly onConnected?: (id: PegolottiSupplierId) => Promise<void>
  ) {
    this.previews = new SupplierPortalPreviewChecks(onChange)
  }

  stop(): void {
    this.previewGeneration += 1
    this.previews.stop()
  }

  resetAdapter(id: PegolottiSupplierId): void {
    this.previews.forget(id)
    this.states.delete(id)
    this.signIn.close(id)
  }

  readonly reconnectNotice = (id: PegolottiSupplierId) =>
    this.signIn.notice(id, this.states.get(id)?.connectionStatus)

  readonly allowAutomaticSignIn = (id: PegolottiSupplierId) => this.signIn.allowAnotherAttempt(id)
  readonly awaitsAutomaticSignIn = (id: PegolottiSupplierId) => this.signIn.awaitsAttempt(id)

  readonly status = (id: PegolottiSupplierId) => this.states.get(id)?.connectionStatus

  invalidate(id: PegolottiSupplierId): void {
    this.resetAdapter(id)
    this.set(id, 'needs_login')
  }

  isPending(id: PegolottiSupplierId): boolean {
    return this.hasOpenPortal(id) || this.isChecking(id)
  }

  hasOpenPortal(id: PegolottiSupplierId): boolean {
    return this.attempts.has(id)
  }

  assertPortalClosed(id: PegolottiSupplierId): void {
    if (this.hasOpenPortal(id)) {
      throw new SupplierLoginRequired('Terminez la connexion dans le portail fournisseur.')
    }
  }

  async setLegacyMonitoring(
    supplier: SupplierAdapter,
    enabled: boolean,
    native: boolean
  ): Promise<void> {
    if (!supplier.collect) {
      throw new Error('Ce fournisseur utilise l’import manuel des factures.')
    }
    if (native) {
      throw new Error('La surveillance de ce fournisseur se règle dans Automatisations.')
    }
    if (
      enabled &&
      supplier.verifyAccount &&
      (await this.read(supplier.id)).connectionStatus !== 'connected'
    ) {
      throw new SupplierLoginRequired('Vérifie d’abord la connexion au fournisseur.')
    }
    await this.storage.setMonitoring(supplier.id, enabled, this.nextRun())
    this.onChange?.(supplier.id)
  }

  isChecking(id: PegolottiSupplierId): boolean {
    return this.checks.has(id)
  }

  async verifyForOnboarding(
    supplier: SupplierAdapter,
    restore: boolean,
    isCurrent: () => boolean,
    expectedAccountKey?: string
  ): Promise<string | null> {
    const alreadyBound = restore && (await this.storage.hasBoundAccount(supplier.id))
    if (!supplier.verifyAccount || (restore && !alreadyBound && expectedAccountKey === undefined)) {
      return null
    }
    const previewGeneration = this.previewGeneration
    const verify = () => this.verify(supplier, alreadyBound, expectedAccountKey)
    const accountKey = await (
      expectedAccountKey === undefined
        ? verify()
        : withPegolottiDatabaseAuthority(() => {
            if (!isCurrent()) {
              throw new SupplierLoginRequired('La connexion fournisseur a changé.')
            }
          }, verify)
    ).catch(() => null)
    if (accountKey && isCurrent()) {
      try {
        await this.onConnected?.(supplier.id)
      } catch {
        if (isCurrent()) {
          this.report?.({
            code: 'operation-failed',
            operation: 'collection',
            supplierId: supplier.id
          })
        }
      }
      if (this.previewGeneration === previewGeneration && isCurrent()) {
        this.previews.begin(supplier, accountKey)
      }
    }
    return accountKey
  }

  async verifyAttachedAccount(supplier: SupplierAdapter): Promise<string> {
    if (this.hasOpenPortal(supplier.id)) {
      throw new SupplierLoginRequired('Terminez la connexion au portail.')
    }
    if (!(await this.storage.hasBoundAccount(supplier.id))) {
      throw new SupplierLoginRequired('Connecte ce fournisseur depuis Fournisseurs.')
    }
    return this.verify(supplier, true)
  }

  async openOrderPortal(
    supplier: SupplierAdapter,
    assertCurrent: () => void
  ): Promise<PegolottiSupplierOrderPortalResult> {
    assertCurrent()
    const { id, openOrderPortal } = supplier
    if (!openOrderPortal) {
      throw new Error('Ce fournisseur ne propose pas de commande directe.')
    }
    try {
      const accountKey = await this.verifyAttachedAccount(supplier)
      const revision = this.storage.accountRevision(id)
      const account = await this.storage.boundAccount(id)
      const assertAccount = (): void => {
        assertCurrent()
        this.assertPortalClosed(id)
        if (account !== accountKey || this.storage.accountRevision(id) !== revision) {
          throw new SupplierLoginRequired('La connexion au fournisseur a changé.')
        }
      }
      assertAccount()
      const result = await openOrderPortal(accountKey, assertAccount)
      assertAccount()
      return result
    } catch (error) {
      assertCurrent()
      if (error instanceof SupplierLoginRequired) {
        return { status: 'session-required' }
      }
      throw error
    }
  }

  async read(id: PegolottiSupplierId): Promise<Connection> {
    return (
      this.states.get(id) ?? {
        connectionStatus: (await this.storage.hasBoundAccount(id)) ? 'checking' : 'needs_login',
        connectionError: null
      }
    )
  }

  async withState(
    supplier: PegolottiSupplier,
    adapter: SupplierAdapter,
    schedule?: Pick<PegolottiSupplier, 'monitoring' | 'nextRunAt'>
  ): Promise<PegolottiSupplier> {
    if (!adapter.verifyAccount) {
      return supplier
    }
    const connection = await this.read(supplier.id)
    const portalPreview = this.previews.status(adapter, connection.connectionStatus === 'connected')
    return { ...supplier, ...schedule, ...connection, ...(portalPreview && { portalPreview }) }
  }

  set(
    id: PegolottiSupplierId,
    connectionStatus: PegolottiConnectionStatus,
    connectionError: string | null = null
  ): void {
    const previous = this.states.get(id)
    this.signIn.observe(id, previous?.connectionStatus, connectionStatus)
    if (
      previous?.connectionStatus === connectionStatus &&
      previous.connectionError === connectionError
    ) {
      return
    }
    this.states.set(id, { connectionStatus, connectionError })
    this.onChange?.(id)
  }

  async open(supplier: SupplierAdapter, onReturn: () => void): Promise<void> {
    const { id, connect } = supplier
    if (!connect) {
      throw new Error('La connexion est indisponible pour ce fournisseur.')
    }
    // A manual window must never adopt the hidden automatic one; saved credentials are tried first.
    if (await this.signIn.beforeManualLogin(supplier)) {
      onReturn()
      return
    }
    this.previews.forget(id)
    const attempt = this.attempts.get(id) ?? Symbol()
    this.attempts.set(id, attempt)
    this.set(id, 'awaiting_login')
    try {
      await connect(() => {
        if (this.attempts.get(id) === attempt) {
          this.attempts.delete(id)
          onReturn()
        }
      })
    } catch {
      if (this.attempts.get(id) === attempt) {
        this.attempts.delete(id)
        this.set(id, 'failed', `Impossible d’ouvrir la page de connexion ${supplier.name}.`)
        this.report?.({ code: 'operation-failed', operation: 'connection', supplierId: id })
      }
    }
  }

  async verify(
    supplier: SupplierAdapter,
    restoreExisting = false,
    expectedAccountKey?: string
  ): Promise<string> {
    const { id, verifyAccount } = supplier
    if (!verifyAccount) {
      throw new Error('La vérification est indisponible pour ce fournisseur.')
    }
    const existing = this.checks.get(id)
    if (existing) {
      if (expectedAccountKey !== undefined && existing.expectedAccountKey !== expectedAccountKey) {
        throw new SupplierLoginRequired('Une autre vérification de ce compte est en cours.')
      }
      return existing.promise
    }
    let wasConnected = false
    const pending = Promise.resolve()
      .then(async () => {
        wasConnected = (await this.read(id)).connectionStatus === 'connected'
        if (!wasConnected) {
          this.set(id, 'checking')
        }
        try {
          return await verifyAccount()
        } catch (error) {
          await this.signIn.signInAgain(supplier, error, restoreExisting || wasConnected)
          return verifyAccount()
        }
      })
      .then(async (key) => {
        if (expectedAccountKey !== undefined && key !== expectedAccountKey) {
          throw new SupplierLoginRequired('Le compte fournisseur diffère du compte vérifié.')
        }
        await this.storage.bindAccount(id, key, restoreExisting)
        if (!restoreExisting) {
          await this.storage.resumeMonitoring(id, this.nextRun())
        }
        this.attempts.delete(id)
        this.set(id, 'connected')
        if (!wasConnected) {
          void supplier.persistSession?.().catch((error: unknown) => {
            console.warn('[pegolotti] Session fournisseur non enregistrée.', error)
          })
        }
        return key
      })
      .catch((error: unknown) => {
        // A connected session stays connected while the portal's wait runs.
        if (!(error instanceof SupplierPortalPacingPause && wasConnected)) {
          this.report?.({ ...supplierFailureLog(error), operation: 'connection', supplierId: id })
          this.set(
            id,
            error instanceof SupplierLoginRequired ? 'needs_login' : 'failed',
            error instanceof Error ? error.message : 'Vérification indisponible.'
          )
        }
        throw error
      })
      .finally(() => this.checks.delete(id))
    this.checks.set(id, { promise: pending, expectedAccountKey })
    return pending
  }
}

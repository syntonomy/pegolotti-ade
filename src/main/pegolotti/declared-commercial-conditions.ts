import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import { commercialAgreementCitationsV7 } from '../../../vendor/pegolotti-gpt/lab/commercial-program-v7.mjs'
import {
  MAX_DECLARED_COMMERCIAL_TEXT_LENGTH,
  type PegolottiCommercialContractSource,
  type PegolottiDeclaredCommercialConditions
} from '../../shared/pegolotti-declared-commercial-conditions'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { clearPegolottiBasketCartPlan } from './basket-cart-application-store'
import {
  composeDeclaredCommercialAmendment,
  conditionFingerprint
} from './declared-commercial-amendment'
import {
  projectDeclaredCommercialDraft,
  proposedConditions,
  readDeclaredCommercialDraft,
  type StoredCommercialDraft
} from './declared-commercial-condition-drafts'
import {
  confirmConditionVersion,
  initializeDeclaredConditionVersions,
  publicConditionVersion,
  readActiveConditionVersion,
  readConditionVersionHistory,
  type StoredCommercialConditions
} from './declared-commercial-condition-versions'
import { declaredCommercialExample } from './declared-commercial-example'
import { agreementBoundary } from './commercial-condition-dates'
import { gptDispatchCivilDate } from './gpt-dispatch/civil-date'

export function initializeDeclaredCommercialConditions(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierDeclaredCommercialConditions (
      supplierId TEXT PRIMARY KEY REFERENCES suppliers(id),
      document TEXT NOT NULL CHECK (json_valid(document))
    );
    CREATE TABLE IF NOT EXISTS supplierCommercialConditionHistory (
      sequence INTEGER PRIMARY KEY,
      supplierId TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      supersededAt TEXT NOT NULL,
      document TEXT NOT NULL CHECK (json_valid(document))
    );
    CREATE INDEX IF NOT EXISTS supplierCommercialConditionHistoryBySupplier
      ON supplierCommercialConditionHistory(supplierId, sequence DESC);
  `)
  initializeDeclaredConditionVersions(db)
}

export class DeclaredCommercialConditions {
  constructor(
    private readonly withDatabase: <T>(work: (db: Database) => T) => T,
    private readonly onChange?: (supplierId: PegolottiLiveSupplierId) => void
  ) {}

  read(
    supplierId: PegolottiLiveSupplierId,
    options?: { includeHistory?: boolean; now?: Date }
  ): PegolottiDeclaredCommercialConditions {
    const now = options?.now ?? new Date()
    return this.withDatabase((db) => {
      const entry = readDeclaredCommercialDraft(db, supplierId)
      const { active, validUntil } = readActiveConditionVersion(db, supplierId, entry.active, now)
      return {
        ...projectDeclaredCommercialDraft(supplierId, entry, active),
        ...(options?.includeHistory && {
          ...readConditionVersionHistory(db, supplierId, entry.active, now),
          civilDate: gptDispatchCivilDate(now),
          ...(Number.isFinite(validUntil) && { nextEffectiveAt: validUntil })
        })
      }
    })
  }

  activeFor(supplierId: PegolottiLiveSupplierId, now = new Date()) {
    return this.dispatchFor(supplierId, now).condition
  }

  dispatchFor(supplierId: PegolottiLiveSupplierId, now: Date) {
    return this.withDatabase((db) => {
      const { active, validUntil } = readActiveConditionVersion(
        db,
        supplierId,
        readDeclaredCommercialDraft(db, supplierId).active,
        now
      )
      return {
        condition: active && {
          ...active,
          text: active.pricingText ?? active.text,
          supplierId,
          ...(Number.isFinite(validUntil) && {
            effectiveUntil: gptDispatchCivilDate(new Date(validUntil - 1))
          })
        },
        validUntil
      }
    })
  }

  amendmentContext(supplierId: PegolottiLiveSupplierId, revision: number, effectiveFrom: string) {
    return this.withDatabase((db) => {
      const entry = readDeclaredCommercialDraft(db, supplierId)
      if (entry.revision !== revision || !entry.text) {
        throw new Error('Relis la déclaration d’avenant avant de préparer ses règles.')
      }
      const active = amendmentBase(db, supplierId, entry.active, effectiveFrom, new Date())
      return {
        effectiveFrom,
        baseFingerprint: conditionFingerprint(active),
        agreement: publicConditionVersion(active),
        baseProgram: active.program,
        amendmentCitations: commercialAgreementCitationsV7(entry.text)
      }
    })
  }

  save(
    supplierId: PegolottiLiveSupplierId,
    input: { expectedRevision: number; text: string; retainContract?: boolean }
  ) {
    const text = z.string().trim().min(1).max(MAX_DECLARED_COMMERCIAL_TEXT_LENGTH).parse(input.text)
    return this.write(supplierId, input.expectedRevision, (entry) =>
      entry.text === text
        ? entry
        : {
            ...entry,
            text,
            source:
              input.retainContract && entry.source ? { ...entry.source, edited: true } : undefined,
            revision: entry.revision + 1,
            updatedAt: new Date().toISOString(),
            proposal: null
          }
    )
  }

  importContract(
    supplierId: PegolottiLiveSupplierId,
    expectedRevision: number,
    input: { text: string; source: PegolottiCommercialContractSource }
  ) {
    const text = z.string().trim().min(1).max(MAX_DECLARED_COMMERCIAL_TEXT_LENGTH).parse(input.text)
    return this.write(supplierId, expectedRevision, (entry) => ({
      ...entry,
      text,
      source: input.source,
      revision: entry.revision + 1,
      updatedAt: input.source.importedAt,
      proposal: null
    }))
  }

  example(supplierId: PegolottiLiveSupplierId, expectedRevision: number) {
    const { text, summary, program } = declaredCommercialExample(supplierId)
    return this.write(supplierId, expectedRevision, (entry) => {
      const revision = entry.revision + 1
      return {
        ...entry,
        text,
        source: undefined,
        revision,
        updatedAt: new Date().toISOString(),
        proposal: {
          id: randomUUID(),
          summary,
          program,
          revision,
          annualRebate: { status: 'none' },
          example: true
        }
      }
    })
  }

  propose(supplierId: PegolottiLiveSupplierId, input: unknown) {
    const { amendment, ...proposal } = proposedConditions.parse(input)
    if (
      proposal.program.supplier !== supplierId ||
      JSON.stringify(proposal.program).length > 150_000
    ) {
      throw new Error('Les règles doivent correspondre au fournisseur de cette déclaration.')
    }
    return this.write(supplierId, proposal.revision, (entry, db, now) => {
      const id = randomUUID()
      const composed = amendment
        ? composeDeclaredCommercialAmendment(
            amendmentBase(db, supplierId, entry.active, amendment.effectiveFrom, now),
            {
              kind: 'amendment',
              versionId: id,
              effectiveFrom: amendment.effectiveFrom,
              text: entry.text,
              source: entry.source
            },
            proposal,
            amendment
          )
        : null
      return { ...entry, proposal: { ...proposal, id, example: false, ...composed } }
    })
  }

  confirm(
    supplierId: PegolottiLiveSupplierId,
    revision: number,
    proposalId: string,
    options?: { effectiveFrom?: string; replacesVersionId?: string }
  ) {
    return this.write(supplierId, revision, (entry, db, now) => {
      const proposal = entry.proposal
      if (!proposal || proposal.id !== proposalId || proposal.revision !== revision) {
        throw new Error('La proposition a changé. Actualise les conditions avant de confirmer.')
      }
      const { summary, program, annualRebate, paymentDays, example } = proposal
      const timestamp = now.toISOString()
      const today = gptDispatchCivilDate(now)
      const effectiveFrom = options?.effectiveFrom
        ? z.iso.date().parse(options.effectiveFrom)
        : (proposal.amendment?.effectiveFrom ?? today)
      if (
        proposal.amendment &&
        (effectiveFrom !== proposal.amendment.effectiveFrom ||
          conditionFingerprint(amendmentBase(db, supplierId, entry.active, effectiveFrom, now)) !==
            proposal.amendment.baseFingerprint)
      ) {
        throw new Error(
          'La date ou les conditions de référence ont changé. Fais préparer de nouveau l’avenant.'
        )
      }
      confirmConditionVersion(
        db,
        supplierId,
        {
          revision,
          versionId: proposalId,
          effectiveFrom,
          text: entry.text,
          source: entry.source,
          summary,
          program,
          annualRebate,
          amendment: proposal.amendment,
          documents: proposal.documents,
          pricingText: proposal.pricingText,
          paymentDays,
          example,
          updatedAt: timestamp,
          activatedAt: timestamp
        },
        today,
        options?.replacesVersionId
      )
      clearPegolottiBasketCartPlan(db)
      return { ...entry, proposal: null }
    })
  }

  private write(
    supplierId: PegolottiLiveSupplierId,
    revision: number,
    edit: (entry: StoredCommercialDraft, db: Database, now: Date) => StoredCommercialDraft
  ) {
    const view = this.withDatabase((db) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const current = readDeclaredCommercialDraft(db, supplierId)
        if (current.revision !== revision) {
          throw new Error('La déclaration a changé. Actualise les conditions avant de continuer.')
        }
        const now = new Date()
        const next = edit(current, db, now)
        db.prepare(`
          INSERT INTO supplierDeclaredCommercialConditions (supplierId, document) VALUES (?, ?)
          ON CONFLICT (supplierId) DO UPDATE SET document = excluded.document
        `).run(supplierId, JSON.stringify(next))
        const result = projectDeclaredCommercialDraft(
          supplierId,
          next,
          readActiveConditionVersion(db, supplierId, next.active, now).active
        )
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    })
    this.onChange?.(supplierId)
    return view
  }
}

function amendmentBase(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  legacy: StoredCommercialConditions | null,
  effectiveFrom: string,
  now: Date
): StoredCommercialConditions {
  if (z.iso.date().parse(effectiveFrom) < gptDispatchCivilDate(now)) {
    throw new Error('La date d’effet de l’avenant doit être aujourd’hui ou une date à venir.')
  }
  const at = new Date(Math.max(agreementBoundary(effectiveFrom), now.getTime()))
  const { active } = readActiveConditionVersion(db, supplierId, legacy, at)
  if (!active) {
    throw new Error('Confirme d’abord l’accord auquel appliquer cet avenant.')
  }
  return active
}

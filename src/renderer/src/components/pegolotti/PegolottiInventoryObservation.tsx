import { InventoryForm } from './PegolottiInventoryForm'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'

import type {
  PegolottiCommercialModulesApi,
  PegolottiInventoryObservation as InventoryEvent,
  PegolottiInventoryView
} from '../../../../shared/pegolotti-commercial-modules'
import {
  findPegolottiStockCorrectionEvent,
  type PegolottiStockCorrectionProposal
} from '../../../../shared/pegolotti-stock-chat'
import { formatPegolottiDate, formatPegolottiStockQuantity } from './pegolotti-format'
import { PegolottiInventoryHistory } from './PegolottiInventoryHistory'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

type InventoryApi = Pick<PegolottiCommercialModulesApi, 'readInventory' | 'recordInventory'>

export function PegolottiInventoryObservation({
  api,
  profileId,
  productId,
  proposal,
  onRecorded
}: {
  api: InventoryApi
  profileId: string
  productId: string
  proposal?: PegolottiStockCorrectionProposal
  onRecorded?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [inventory, setInventory] = useState<PegolottiInventoryView | null>(null)
  const [failed, setFailed] = useState(false)
  const [form, setForm] = useState<{
    correction?: InventoryEvent
    proposal?: typeof proposal
  } | null>(null)
  const [proposalUnavailable, setProposalUnavailable] = useState(false)
  const [recorded, setRecorded] = useState<InventoryEvent | null>(null)
  const updateButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    let active = true
    void api.readInventory(profileId, productId).then(
      async (result) => {
        if (!active) {
          return
        }
        setInventory(result)
        setFailed(false)
        if (!proposal) {
          return
        }
        const sameRegister = (view: PegolottiInventoryView) =>
          view.identity === proposal.identity && view.unit === proposal.unit
        let correction = sameRegister(result)
          ? findPegolottiStockCorrectionEvent(result, proposal)
          : undefined
        if (!correction && sameRegister(result) && result.revision === proposal.expectedRevision) {
          const page = await api
            .readInventory(profileId, productId, proposal.eventRevision + 1)
            .catch(() => null)
          correction =
            page && sameRegister(page)
              ? findPegolottiStockCorrectionEvent(page, proposal)
              : undefined
        }
        if (active) {
          setProposalUnavailable(!correction)
          if (correction) {
            setForm({ correction, proposal })
          }
        }
      },
      () => {
        if (active) {
          setFailed(true)
        }
      }
    )
    return () => {
      active = false
    }
  }, [api, profileId, productId, proposal])

  const balance = inventory?.balance
  const stockText = failed
    ? 'Le stock physique est indisponible.'
    : !inventory
      ? 'Lecture du stock…'
      : balance?.quantity !== null && balance?.quantity !== undefined
        ? `${formatPegolottiStockQuantity(balance.quantity)} ${restaurantUnitLabels[inventory.unit]}`
        : balance?.status === 'invalid_balance'
          ? 'Écart de stock à vérifier avec un comptage.'
          : 'Inventaire de départ à renseigner.'
  return (
    <section className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">
            {t('pegolotti.desktop.a7b3e085d49a', 'Physical stock')}
          </h3>
          <p className="text-sm text-muted-foreground">
            {stockText}
            {inventory?.observation &&
              t('pegolotti.desktop.a642cfe90eae', ' · Count on {{value0}}', {
                value0: formatPegolottiDate(inventory.observation.occurredAt)
              })}
          </p>
        </div>
        <Button
          ref={updateButton}
          variant="outline"
          size="sm"
          disabled={!inventory}
          onClick={() => setForm({})}
        >
          {t('pegolotti.desktop.d7074c7fd7d8', 'Update stock')}
        </Button>
      </div>
      {proposalUnavailable && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(
            'pegolotti.desktop.c78dd1efe007',
            'Review the movement in the history to prepare a new correction.'
          )}
        </p>
      )}
      {recorded?.kind === 'correction' && inventory && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('pegolotti.desktop.dcfd1027f69a', 'Correction saved ·')}{' '}
          {formatPegolottiStockQuantity(recorded.quantity)} {restaurantUnitLabels[inventory.unit]} ·{' '}
          {formatPegolottiDate(recorded.recordedAt)}
        </p>
      )}
      {inventory && inventory.events.length > 0 && (
        <PegolottiInventoryHistory
          key={`${inventory.identity}:${inventory.revision}`}
          inventory={inventory}
          onLoad={(before) => api.readInventory(profileId, productId, before)}
          onCorrect={(correction) => setForm({ correction })}
        />
      )}
      {inventory && form && (
        <InventoryForm
          inventory={inventory}
          correction={form.correction}
          proposal={form.proposal}
          onClose={() => setForm(null)}
          onRestoreFocus={() => updateButton.current?.focus()}
          onRecord={async (input) => {
            setRecorded(await api.recordInventory(profileId, input))
            onRecorded?.()
            try {
              setInventory(await api.readInventory(profileId, productId))
              setFailed(false)
            } catch {
              setFailed(true)
            }
          }}
        />
      )}
    </section>
  )
}

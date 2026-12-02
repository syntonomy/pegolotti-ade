import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type {
  PegolottiCommercialModulesApi,
  PegolottiInventoryObservation as InventoryEvent,
  PegolottiInventoryView,
  PegolottiRecordInventory,
  PegolottiStockEventKind
} from '../../../../shared/pegolotti-commercial-modules'
import {
  findPegolottiStockCorrectionEvent,
  type PegolottiStockCorrectionProposal
} from '../../../../shared/pegolotti-stock-chat'
import {
  formatPegolottiDate,
  formatPegolottiStockQuantity,
  pegolottiStockEventLabels
} from './pegolotti-format'
import { PegolottiInventoryHistory } from './PegolottiInventoryHistory'
import { restaurantUnitLabels } from './PegolottiStoreSelect'

type InventoryApi = Pick<PegolottiCommercialModulesApi, 'readInventory' | 'recordInventory'>
const movementKinds = ['inventory', 'receipt', 'consumption', 'loss'] as const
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
          <h3 className="text-base font-semibold">Stock physique</h3>
          <p className="text-sm text-muted-foreground">
            {stockText}
            {inventory?.observation &&
              ` · Comptage du ${formatPegolottiDate(inventory.observation.occurredAt)}`}
          </p>
        </div>
        <Button
          ref={updateButton}
          variant="outline"
          size="sm"
          disabled={!inventory}
          onClick={() => setForm({})}
        >
          Mettre à jour le stock
        </Button>
      </div>
      {proposalUnavailable && (
        <p role="status" className="text-sm text-muted-foreground">
          Relis le mouvement dans l’historique pour préparer une nouvelle correction.
        </p>
      )}
      {recorded?.kind === 'correction' && inventory && (
        <p role="status" className="text-sm text-muted-foreground">
          Correction enregistrée · {formatPegolottiStockQuantity(recorded.quantity)}{' '}
          {restaurantUnitLabels[inventory.unit]} · {formatPegolottiDate(recorded.recordedAt)}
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

function InventoryForm({
  inventory,
  correction,
  proposal,
  onClose,
  onRestoreFocus,
  onRecord
}: {
  inventory: PegolottiInventoryView
  correction?: InventoryEvent
  proposal?: Pick<PegolottiStockCorrectionProposal, 'reason' | 'quantity'>
  onClose: () => void
  onRestoreFocus: () => void
  onRecord: (input: PegolottiRecordInventory) => Promise<void>
}): React.JSX.Element {
  const quantityId = useId()
  const confirmId = useId()
  const kindId = useId()
  const dateId = useId()
  const reasonId = useId()
  const [kind, setKind] = useState<PegolottiStockEventKind>(correction ? 'correction' : 'inventory')
  const [date, setDate] = useState('')
  const [reason, setReason] = useState(proposal?.reason ?? '')
  const [draft, setDraft] = useState(proposal ? String(proposal.quantity) : '')
  const [confirmed, setConfirmed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const command = useRef<PegolottiRecordInventory | null>(null)
  const cleaned = draft.trim().replace(',', '.')
  const quantity = /^-?\d+(?:\.\d{1,6})?$/.test(cleaned) ? Number(cleaned) : null
  const validQuantity =
    quantity !== null &&
    Math.abs(quantity) <= 1_000_000 &&
    (kind === 'inventory' ? quantity >= 0 : kind === 'correction' ? quantity !== 0 : quantity > 0)
  const canSave =
    confirmed && validQuantity && (!correction || reason.trim().length >= 2) && !saving
  const clearIntent = () => {
    command.current = null
    setConfirmed(false)
  }
  async function save(): Promise<void> {
    if (!canSave || quantity === null) {
      return
    }
    const time = date ? new Date(date) : new Date()
    if (!Number.isFinite(time.getTime())) {
      setFailed(true)
      return
    }
    const occurredAt = correction?.occurredAt ?? time.toISOString()
    command.current ??= {
      productId: inventory.productId,
      identity: inventory.identity,
      unit: inventory.unit,
      quantity,
      kind,
      ...(correction && { correctsEventId: correction.commandId }),
      expectedRevision: inventory.revision,
      commandId: createNonSecureContextUuid(),
      occurredAt,
      confirmedByUser: true,
      attestation: reason.trim() || 'Constat confirmé par le restaurateur'
    }
    setSaving(true)
    setFailed(false)
    try {
      await onRecord(command.current)
      onClose()
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open
      onOpenChange={(next) => {
        if (!next && !saving) {
          onClose()
        }
      }}
    >
      <SheetContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onRestoreFocus()
        }}
      >
        <SheetHeader>
          <SheetTitle>{correction ? 'Corriger un mouvement' : 'Mettre à jour le stock'}</SheetTitle>
          <SheetDescription>{inventory.name}</SheetDescription>
        </SheetHeader>
        <form
          className="space-y-4 px-4 pb-4"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          {correction ? (
            <p className="text-sm text-muted-foreground">
              {pegolottiStockEventLabels[correction.kind]} de{' '}
              {formatPegolottiStockQuantity(correction.quantity)}{' '}
              {restaurantUnitLabels[inventory.unit]} · {formatPegolottiDate(correction.occurredAt)}
            </p>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor={kindId}>Type de constat</Label>
              <Select
                value={kind}
                disabled={saving}
                onValueChange={(choice) => {
                  const selected = movementKinds.find((item) => item === choice)
                  if (selected) {
                    clearIntent()
                    setKind(selected)
                  }
                }}
              >
                <SelectTrigger id={kindId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {movementKinds.map((item) => (
                    <SelectItem key={item} value={item}>
                      {pegolottiStockEventLabels[item]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={quantityId}>
              {correction
                ? 'Ajustement du solde (+ ou −)'
                : kind === 'inventory'
                  ? 'Quantité comptée'
                  : 'Quantité'}{' '}
              ({restaurantUnitLabels[inventory.unit]})
            </Label>
            <Input
              id={quantityId}
              inputMode="decimal"
              value={draft}
              disabled={saving}
              onChange={(event) => {
                clearIntent()
                setDraft(event.target.value)
              }}
            />
          </div>
          {!correction && kind !== 'inventory' && (
            <div className="space-y-1.5">
              <Label htmlFor={dateId}>Date et heure du mouvement</Label>
              <Input
                id={dateId}
                type="datetime-local"
                value={date}
                disabled={saving}
                onChange={(event) => {
                  clearIntent()
                  setDate(event.target.value)
                }}
              />
              {!date && (
                <p className="text-xs text-muted-foreground">La date actuelle sera utilisée.</p>
              )}
            </div>
          )}
          {correction && (
            <div className="space-y-1.5">
              <Label htmlFor={reasonId}>Motif de la correction</Label>
              <Input
                id={reasonId}
                value={reason}
                maxLength={500}
                disabled={saving}
                onChange={(event) => {
                  clearIntent()
                  setReason(event.target.value)
                }}
              />
            </div>
          )}
          <div className="flex items-start gap-2">
            <Checkbox
              id={confirmId}
              checked={confirmed}
              disabled={saving}
              onCheckedChange={(value) => setConfirmed(value === true)}
            />
            <Label htmlFor={confirmId}>
              {kind === 'inventory'
                ? 'J’ai compté cette quantité.'
                : 'Je confirme ce constat dans le restaurant.'}
            </Label>
          </div>
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              L’enregistrement reste à confirmer. Réessaie ou recharge la fiche.
            </p>
          )}
          <Button type="submit" disabled={!canSave}>
            {saving
              ? 'Enregistrement…'
              : kind === 'inventory'
                ? 'Confirmer le comptage'
                : 'Enregistrer le constat'}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}

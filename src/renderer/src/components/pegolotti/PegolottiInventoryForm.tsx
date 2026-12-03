import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useId, useRef, useState } from 'react'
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
  PegolottiInventoryObservation as InventoryEvent,
  PegolottiInventoryView,
  PegolottiRecordInventory,
  PegolottiStockEventKind
} from '../../../../shared/pegolotti-commercial-modules'
import type { PegolottiStockCorrectionProposal } from '../../../../shared/pegolotti-stock-chat'
import {
  formatPegolottiDate,
  formatPegolottiStockQuantity,
  pegolottiStockEventLabels
} from './pegolotti-format'

import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

const movementKinds = ['inventory', 'receipt', 'consumption', 'loss'] as const

export function InventoryForm({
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
  const t = useTranslate()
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
    if (command.current == null) {
      command.current = {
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
    }
    const recordedCommand = command.current
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await onRecord(recordedCommand)
          onClose()
        } catch {
          setFailed(true)
        }
      },
      () => {
        setSaving(false)
      }
    )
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
          <SheetTitle>
            {correction
              ? t('pegolotti.desktop.882e93667470', 'Correct a movement')
              : t('pegolotti.desktop.d7074c7fd7d8', 'Update stock')}
          </SheetTitle>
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
              {pegolottiStockEventLabels[correction.kind]}{' '}
              {t('pegolotti.desktop.a5a9ed0b1e0e', 'from')}{' '}
              {formatPegolottiStockQuantity(correction.quantity)}{' '}
              {restaurantUnitLabels[inventory.unit]} · {formatPegolottiDate(correction.occurredAt)}
            </p>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor={kindId}>
                {t('pegolotti.desktop.a175e313b87a', 'Observation type')}
              </Label>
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
                ? t('pegolotti.desktop.803535d70725', 'Balance adjustment (+ or −)')
                : kind === 'inventory'
                  ? t('pegolotti.desktop.c29a395d0868', 'Counted quantity')
                  : t('pegolotti.desktop.f7dab056ade0', 'Quantity')}{' '}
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
              <Label htmlFor={dateId}>
                {t('pegolotti.desktop.18d3cce679fb', 'Movement date and time')}
              </Label>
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
                <p className="text-xs text-muted-foreground">
                  {t('pegolotti.desktop.43cb0e066b4b', 'The current date will be used.')}
                </p>
              )}
            </div>
          )}
          {correction && (
            <div className="space-y-1.5">
              <Label htmlFor={reasonId}>
                {t('pegolotti.desktop.dc102163385c', 'Correction reason')}
              </Label>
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
                ? t('pegolotti.desktop.1a640b9d8afc', 'I counted this quantity.')
                : t(
                    'pegolotti.desktop.0c4cb5bf4481',
                    'I confirm this observation in the restaurant.'
                  )}
            </Label>
          </div>
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'pegolotti.desktop.9ad0995c81d3',
                'Saving still needs confirmation. Try again or reload the sheet.'
              )}
            </p>
          )}
          <Button type="submit" disabled={!canSave}>
            {saving
              ? t('pegolotti.desktop.1211348e938f', 'Saving…')
              : kind === 'inventory'
                ? t('pegolotti.desktop.31a26cf3ba9d', 'Confirm count')
                : t('pegolotti.desktop.66f3fb657bab', 'Save observation')}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}

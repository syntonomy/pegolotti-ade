import { useId, useState, type ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { PegolottiPosSandboxTicket } from '../../../../shared/pegolotti-pos-sandbox'
import {
  posSandboxChannel,
  posSandboxService
} from '../../../../shared/pegolotti-pos-sandbox-report'

export type PosSandboxTarget =
  | { kind: 'create-ticket' }
  | { kind: 'pay' | 'void' | 'refund'; ticket: PegolottiPosSandboxTicket }
  | { kind: 'move-cash' | 'close'; sessionId: string }

const posSandboxPaymentLabels = {
  cash: 'Espèces',
  card: 'Carte',
  voucher: 'Titres restaurant',
  platform: 'Plateforme',
  transfer: 'Virement'
}

export const posSandboxChannelOptions = posSandboxChannel.options.map(
  (name) => [name, name] as const
)
export const posSandboxServiceOptions = posSandboxService.options.map(
  (name) => [name, name] as const
)
const paris = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' })

export function posSandboxToday(): string {
  return paris.format(new Date())
}

function Field({ label, ...input }: ComponentProps<typeof Input> & { label: string }) {
  const id = useId()
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} {...input} />
    </div>
  )
}

function Option({
  label,
  name,
  options,
  disabled
}: {
  label: string
  name: string
  options: readonly (readonly [string, string])[]
  disabled: boolean
}) {
  const id = useId()
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Select name={name} defaultValue={options[0]?.[0]} disabled={disabled}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([value, caption]) => (
            <SelectItem key={value} value={value}>
              {caption}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export { Field as PosSandboxField, Option as PosSandboxOption }

function centimes(value: FormDataEntryValue | null): number {
  const match = typeof value === 'string' && /^(-?)(\d{1,7})(?:[,.](\d{1,2}))?$/u.exec(value.trim())
  if (!match) {
    return Number.NaN
  }
  const [, sign, units, fraction = ''] = match
  return (Number(units) * 100 + Number(fraction.padEnd(2, '0'))) * (sign ? -1 : 1)
}

export function requestedCommand(
  data: FormData,
  target: PosSandboxTarget,
  lineCount: number
): unknown {
  const { kind } = target
  switch (kind) {
    case 'create-ticket':
      return {
        kind,
        date: data.get('date'),
        service: data.get('service'),
        channel: data.get('channel'),
        lines: Array.from({ length: lineCount }, (_, index) => ({
          name: data.get(`name-${index}`),
          quantity: Number(data.get(`quantity-${index}`)),
          unitTtcCents: centimes(data.get(`amount-${index}`)),
          taxRateBps: centimes(data.get(`tax-${index}`))
        }))
      }
    case 'pay':
      return {
        kind,
        ticketId: target.ticket.id,
        method: data.get('method'),
        amountCents: centimes(data.get('amount')),
        tipCents: data.get('tip') === '' ? 0 : centimes(data.get('tip'))
      }
    case 'void':
      return { kind, ticketId: target.ticket.id, reason: data.get('reason') }
    case 'refund':
      return {
        kind,
        ticketId: target.ticket.id,
        reason: data.get('reason'),
        lines: [{ lineId: data.get('line'), quantity: Number(data.get('quantity')) }]
      }
    case 'move-cash':
      return {
        kind,
        sessionId: target.sessionId,
        amountCents: centimes(data.get('amount')),
        reason: data.get('reason')
      }
    case 'close':
      return {
        kind,
        sessionId: target.sessionId,
        countedCents: centimes(data.get('counted')),
        reason: String(data.get('reason') ?? '').trim() || undefined
      }
  }
}

export function PosSandboxCommandFields({
  target,
  lineCount,
  onLineCount,
  locked
}: {
  target: PosSandboxTarget
  lineCount: number
  onLineCount(count: number): void
  locked: boolean
}) {
  const [date] = useState(posSandboxToday)
  switch (target.kind) {
    case 'create-ticket':
      return (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Date" name="date" type="date" defaultValue={date} required />
            <Option
              label="Service"
              name="service"
              options={posSandboxServiceOptions}
              disabled={locked}
            />
            <Option
              label="Canal"
              name="channel"
              options={posSandboxChannelOptions}
              disabled={locked}
            />
          </div>
          {Array.from({ length: lineCount }, (_, index) => (
            <div
              key={index}
              className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-3"
            >
              <div className="sm:col-span-3">
                <Field label="Article" name={`name-${index}`} required maxLength={160} />
              </div>
              <Field
                label="Quantité"
                name={`quantity-${index}`}
                type="number"
                min={1}
                max={1_000}
                defaultValue={1}
                required
              />
              <Field
                label="Prix unitaire TTC (€)"
                name={`amount-${index}`}
                inputMode="decimal"
                required
                maxLength={12}
              />
              <Field
                label="TVA (%)"
                name={`tax-${index}`}
                inputMode="decimal"
                required
                maxLength={6}
              />
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={lineCount >= 80}
              onClick={() => onLineCount(lineCount + 1)}
            >
              Ajouter un article
            </Button>
            {lineCount > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onLineCount(lineCount - 1)}
              >
                Retirer le dernier article
              </Button>
            )}
          </div>
        </>
      )
    case 'pay':
      return (
        <>
          <Option
            label="Moyen de paiement"
            name="method"
            options={Object.entries(posSandboxPaymentLabels)}
            disabled={locked}
          />
          <Field label="Montant (€)" name="amount" inputMode="decimal" required maxLength={12} />
          <Field label="Pourboire (€)" name="tip" inputMode="decimal" maxLength={10} />
        </>
      )
    case 'void':
      return <Field label="Motif" name="reason" required maxLength={160} />
    case 'refund':
      return (
        <>
          <Option
            label="Ligne à rembourser"
            name="line"
            options={target.ticket.lines.map(({ id, name }) => [id, name])}
            disabled={locked}
          />
          <Field
            label="Quantité remboursée"
            name="quantity"
            type="number"
            min={1}
            max={1_000}
            defaultValue={1}
            required
          />
          <Field label="Motif" name="reason" required maxLength={160} />
        </>
      )
    case 'move-cash':
      return (
        <>
          <Field
            label="Montant signé (€)"
            name="amount"
            inputMode="decimal"
            required
            maxLength={12}
          />
          <p className="text-xs text-muted-foreground">
            Saisis un montant négatif pour un retrait d’espèces.
          </p>
          <Field label="Motif" name="reason" required maxLength={160} />
        </>
      )
    case 'close':
      return (
        <>
          <Field
            label="Espèces comptées (€)"
            name="counted"
            inputMode="decimal"
            required
            maxLength={12}
          />
          <Field label="Motif si le comptage diffère" name="reason" maxLength={160} />
        </>
      )
  }
}

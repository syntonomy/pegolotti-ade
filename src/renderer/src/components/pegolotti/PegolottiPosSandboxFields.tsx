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
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
  const [date] = useState(posSandboxToday)
  switch (target.kind) {
    case 'create-ticket':
      return (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              label={t('pegolotti.desktop.021f563b8ac2', 'Date')}
              name="date"
              type="date"
              defaultValue={date}
              required
            />
            <Option
              label={t('pegolotti.desktop.d9d5592647d1', 'Service')}
              name="service"
              options={posSandboxServiceOptions}
              disabled={locked}
            />
            <Option
              label={t('pegolotti.desktop.371f83bbaa2f', 'Channel')}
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
                <Field
                  label={t('pegolotti.desktop.eb2c62f25df4', 'Item')}
                  name={`name-${index}`}
                  required
                  maxLength={160}
                />
              </div>
              <Field
                label={t('pegolotti.desktop.84464374b4c1', 'Quantity')}
                name={`quantity-${index}`}
                type="number"
                min={1}
                max={1_000}
                defaultValue={1}
                required
              />
              <Field
                label={t('pegolotti.desktop.8323d1361b3b', 'Unit price including tax (€)')}
                name={`amount-${index}`}
                inputMode="decimal"
                required
                maxLength={12}
              />
              <Field
                label={t('pegolotti.desktop.7b0e4b2488f5', 'VAT (%)')}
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
              {t('pegolotti.desktop.ce3748aa1667', 'Add item')}
            </Button>
            {lineCount > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onLineCount(lineCount - 1)}
              >
                {t('pegolotti.desktop.6757ce21d13a', 'Remove last item')}
              </Button>
            )}
          </div>
        </>
      )
    case 'pay':
      return (
        <>
          <Option
            label={t('pegolotti.desktop.51ce9e5cda76', 'Payment method')}
            name="method"
            options={Object.entries(posSandboxPaymentLabels)}
            disabled={locked}
          />
          <Field
            label={t('pegolotti.desktop.9100ea994d32', 'Amount (€)')}
            name="amount"
            inputMode="decimal"
            required
            maxLength={12}
          />
          <Field
            label={t('pegolotti.desktop.b453c1b8732d', 'Tip (€)')}
            name="tip"
            inputMode="decimal"
            maxLength={10}
          />
        </>
      )
    case 'void':
      return (
        <Field
          label={t('pegolotti.desktop.b3906096b5ab', 'Reason')}
          name="reason"
          required
          maxLength={160}
        />
      )
    case 'refund':
      return (
        <>
          <Option
            label={t('pegolotti.desktop.3e88913d8029', 'Line to refund')}
            name="line"
            options={target.ticket.lines.map(({ id, name }) => [id, name])}
            disabled={locked}
          />
          <Field
            label={t('pegolotti.desktop.c28773484099', 'Refunded quantity')}
            name="quantity"
            type="number"
            min={1}
            max={1_000}
            defaultValue={1}
            required
          />
          <Field
            label={t('pegolotti.desktop.b3906096b5ab', 'Reason')}
            name="reason"
            required
            maxLength={160}
          />
        </>
      )
    case 'move-cash':
      return (
        <>
          <Field
            label={t('pegolotti.desktop.6cc10b3a41b8', 'Signed amount (€)')}
            name="amount"
            inputMode="decimal"
            required
            maxLength={12}
          />
          <p className="text-xs text-muted-foreground">
            {t('pegolotti.desktop.634fafe7f44f', 'Enter a negative amount for a cash withdrawal.')}
          </p>
          <Field
            label={t('pegolotti.desktop.b3906096b5ab', 'Reason')}
            name="reason"
            required
            maxLength={160}
          />
        </>
      )
    case 'close':
      return (
        <>
          <Field
            label={t('pegolotti.desktop.1ed65975925f', 'Counted cash (€)')}
            name="counted"
            inputMode="decimal"
            required
            maxLength={12}
          />
          <Field
            label={t('pegolotti.desktop.01d63a35458c', 'Reason if the count differs')}
            name="reason"
            maxLength={160}
          />
        </>
      )
  }
}

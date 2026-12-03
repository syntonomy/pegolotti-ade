import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { PegolottiInvoice } from '../../../../shared/pegolotti'
import type {
  PegolottiInvoiceRelationKind,
  PegolottiInvoiceRelationPreview,
  PegolottiInvoiceRelationPreviewRequest,
  PegolottiInvoiceRelationTarget,
  PegolottiInvoiceRelationTargetsResult
} from '../../../../shared/pegolotti-invoice-relations'
import type { PegolottiInvoiceVersionScope } from '../../../../shared/pegolotti-invoice-versions'
import { formatPegolottiDate } from './pegolotti-format'
import { PegolottiInvoiceDocumentaryNet } from './PegolottiInvoiceDocumentaryNet'
import { useTranslate } from '@/i18n/use-translate'

export type InvoiceRelationsApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'invoiceRelationTargets' | 'previewInvoiceRelation' | 'confirmInvoiceRelation'
> &
  Partial<Pick<NonNullable<Window['api']['pegolotti']>, 'invoiceDocumentaryNet'>>

function relationError(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const marker = error.message.indexOf('Error: ')
    const message = marker === -1 ? error.message : error.message.slice(marker + 7)
    if (message.length > 0 && message.length < 180 && !message.includes('\n')) {
      return message
    }
  }
  return fallback
}

export type PegolottiInvoiceRelationPlan = {
  target: PegolottiInvoiceRelationTarget
  request: PegolottiInvoiceRelationPreviewRequest
  proof: PegolottiInvoiceRelationPreview
}

export function PegolottiInvoiceRelations({
  scope,
  documentState,
  api,
  onViewTarget,
  prefill
}: {
  scope: PegolottiInvoiceVersionScope
  documentState: PegolottiInvoice['documentState']
  api: InvoiceRelationsApi
  onViewTarget: (target: PegolottiInvoiceRelationTarget, hash: string) => Promise<void>
  prefill?: PegolottiInvoiceRelationPlan
}): React.JSX.Element {
  const t = useTranslate()
  const credit =
    prefill?.request.kind === 'credit' ||
    documentState === 'credit-to-link' ||
    documentState === 'credit-linked'
  const [expanded, setExpanded] = useState(Boolean(prefill))
  const [kind, setKind] = useState<PegolottiInvoiceRelationKind>(
    prefill?.request.kind ?? (credit ? 'credit' : 'replacement')
  )
  const [picker, setPicker] = useState(false)
  const [search, setSearch] = useState('')
  const [targets, setTargets] = useState<PegolottiInvoiceRelationTargetsResult | null>(null)
  const [plan, setPlan] = useState<PegolottiInvoiceRelationPlan | null>(prefill ?? null)
  const [evidence, setEvidence] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const submission = useRef<{
    plan: PegolottiInvoiceRelationPlan
    evidence: string
    commandId: string
  } | null>(null)
  const reasonId = useId()
  const panelId = useId()

  useEffect(() => {
    if (!expanded) {
      return
    }
    let current = true
    void api.invoiceRelationTargets({ ...scope, kind, search }).then(
      (result) => {
        if (current) {
          setTargets(result)
        }
      },
      (error) => {
        if (current) {
          setError(relationError(error, 'Les pièces liées sont indisponibles.'))
        }
      }
    )
    return () => {
      current = false
    }
  }, [api, expanded, kind, revision, scope, search])

  function changeKind(next: PegolottiInvoiceRelationKind): void {
    setKind(next)
    setTargets(null)
    setPlan(null)
    setEvidence('')
    setError(null)
    setPicker(false)
    setSearch('')
  }

  async function review(target: PegolottiInvoiceRelationTarget, action: 'attach' | 'withdraw') {
    setPicker(false)
    setPlan(null)
    setEvidence('')
    setError(null)
    setReceipt(null)
    setPending(true)
    const request = { ...scope, kind, targetId: target.id, action }
    await finishPegolottiAction(
      async () => {
        try {
          const proof = await api.previewInvoiceRelation(request)
          setPlan({ target, request, proof })
        } catch (error) {
          setError(relationError(error, 'Ce rattachement n’a pas pu être vérifié.'))
        }
      },
      () => {
        setPending(false)
      }
    )
  }

  async function confirm() {
    if (!plan || evidence.trim().length < 3 || pending) {
      return
    }
    setError(null)
    setPending(true)
    await finishPegolottiAction(
      async () => {
        try {
          const reason = evidence.trim()
          if (submission.current?.plan !== plan || submission.current.evidence !== reason) {
            submission.current = { plan, evidence: reason, commandId: createBrowserUuid() }
          }
          await api.confirmInvoiceRelation({
            ...plan.request,
            ...plan.proof,
            commandId: submission.current.commandId,
            evidence: reason
          })
          setReceipt(
            plan.request.action === 'withdraw' ? 'Rattachement retiré.' : 'Rattachement enregistré.'
          )
          setPlan(null)
          setEvidence('')
          setRevision((revision) => revision + 1)
        } catch (error) {
          setError(relationError(error, 'Le rattachement n’a pas pu être enregistré.'))
        }
      },
      () => {
        setPending(false)
      }
    )
  }

  async function viewProof(plan: PegolottiInvoiceRelationPlan) {
    setError(null)
    setPending(true)
    await finishPegolottiAction(
      async () => {
        try {
          await onViewTarget(plan.target, plan.proof.target.hash)
        } catch (error) {
          setError(relationError(error, 'Le PDF de la pièce liée est indisponible.'))
        }
      },
      () => {
        setPending(false)
      }
    )
  }

  const Chevron = expanded ? ChevronDown : ChevronRight
  return (
    <div className="max-h-[32vh] shrink-0 overflow-auto border-b border-border scrollbar-sleek px-5 py-2">
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded(!expanded)}
      >
        <Chevron aria-hidden="true" /> {t('pegolotti.invoices.7e41c4b5aad4', 'Linked documents')}
      </Button>
      {expanded && (
        <div className="space-y-3 px-2 py-2" id={panelId}>
          {credit && (
            <div
              className="flex flex-wrap gap-2"
              aria-label={t('pegolotti.invoices.778fa518bf66', 'Association type')}
            >
              <Button
                size="sm"
                variant={kind === 'credit' ? 'secondary' : 'outline'}
                aria-pressed={kind === 'credit'}
                disabled={pending}
                onClick={() => changeKind('credit')}
              >
                {t('pegolotti.invoices.e0525406c8d7', 'Credit note')}
              </Button>
              <Button
                size="sm"
                variant={kind === 'replacement' ? 'secondary' : 'outline'}
                aria-pressed={kind === 'replacement'}
                disabled={pending}
                onClick={() => changeKind('replacement')}
              >
                {t('pegolotti.invoices.368f0ec2b4af', 'Correction document')}
              </Button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {targets?.linkedTarget && (
              <>
                <span className="text-sm">
                  {t('pegolotti.invoices.f8baa9dc9db4', 'Linked document ·')}{' '}
                  {targets.linkedTarget.title}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => void review(targets.linkedTarget!, 'withdraw')}
                >
                  {t('pegolotti.invoices.08d119c1e81a', 'Remove link')}
                </Button>
              </>
            )}
            <Popover open={picker} onOpenChange={setPicker}>
              <PopoverTrigger asChild>
                <Button size="sm" variant="outline" disabled={pending}>
                  {kind === 'credit'
                    ? t('pegolotti.invoices.ed2a2d9d901a', "Choose the credit note's invoice")
                    : t('pegolotti.invoices.6b7c0e1d77b1', 'Choose the replaced document')}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-80 p-0" align="start">
                <Command shouldFilter={false}>
                  <CommandInput
                    aria-label={t('pegolotti.invoices.24de9387c435', 'Search for a document')}
                    placeholder={t('pegolotti.invoices.8449ad1ef0df', 'PDF number or name')}
                    value={search}
                    onValueChange={(value) => {
                      setSearch(value)
                      setTargets(null)
                    }}
                  />
                  <CommandList>
                    {!targets?.items.length ? (
                      <p className="px-3 py-2 text-sm text-muted-foreground">
                        {targets
                          ? t('pegolotti.invoices.7a58a84c9775', 'No documents found')
                          : t('pegolotti.invoices.7110907c0bac', 'Searching…')}
                      </p>
                    ) : (
                      targets.items.map((target) => (
                        <CommandItem
                          key={target.id}
                          value={target.id}
                          onSelect={() => void review(target, 'attach')}
                        >
                          <span className="truncate">{target.title}</span>
                          {target.issuedOn && (
                            <span className="ml-auto text-xs text-muted-foreground">
                              {formatPegolottiDate(target.issuedOn)}
                            </span>
                          )}
                        </CommandItem>
                      ))
                    )}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
          {plan && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault()
                void confirm()
              }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm">
                  {plan.request.action === 'withdraw'
                    ? t('pegolotti.invoices.094e9b72dad0', 'Link removal')
                    : t('pegolotti.invoices.92cffddc9d18', 'Association')}{' '}
                  · {plan.target.title}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => void viewProof(plan)}
                >
                  {t('pegolotti.invoices.b8bac246f5e8', 'View PDF for this document')}
                </Button>
              </div>
              <Label htmlFor={reasonId}>
                {t('pegolotti.invoices.fef5de86f40f', 'Reason or note on the PDF')}
              </Label>
              <Textarea
                id={reasonId}
                maxLength={2000}
                rows={2}
                value={evidence}
                disabled={pending}
                onChange={(event) => setEvidence(event.target.value)}
              />
              <Button type="submit" size="sm" disabled={pending || evidence.trim().length < 3}>
                {plan.request.action === 'withdraw'
                  ? t('pegolotti.invoices.db5f730f72e8', 'Confirm removal')
                  : t('pegolotti.invoices.4419ab3f8f2d', 'Confirm link')}
              </Button>
            </form>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {receipt && (
            <p role="status" className="text-sm text-muted-foreground">
              {receipt}
            </p>
          )}
          {api.invoiceDocumentaryNet && (
            <PegolottiInvoiceDocumentaryNet
              scope={scope}
              read={api.invoiceDocumentaryNet}
              revision={revision}
              includeSingle={credit}
            />
          )}
        </div>
      )}
    </div>
  )
}

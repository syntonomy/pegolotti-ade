import { ImeTextarea } from '@/lib/text-input/ime/ime-text-field'
import React from 'react'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { AutomationDraft } from './AutomationEditorDialog'
import { AutomationEditorPromptEditor } from './AutomationEditorPromptEditor'
import type { AutomationTemplate } from './automation-templates'
import { pegolottiSupplierName } from '../../../../../shared/pegolotti'
import { supplierPortalBusyLabel } from '@/components/pegolotti/pegolotti-portal-busy-copy'
import type { usePegolottiSupplierConnection } from '@/components/pegolotti/use-pegolotti-supplier-connection'
import { Field } from '../automation-page-parts'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

type AutomationEditorPromptSectionProps = {
  draft: AutomationDraft
  isPegolotti?: boolean
  allowChangeAction?: boolean
  templates: readonly AutomationTemplate[]
  supplierConnection?: ReturnType<typeof usePegolottiSupplierConnection>
  onDraftChange: (updater: (current: AutomationDraft) => AutomationDraft) => void
  onDismiss: () => void
}

export function AutomationEditorPromptSection({
  draft,
  isPegolotti,
  allowChangeAction,
  templates,
  supplierConnection,
  onDraftChange,
  onDismiss
}: AutomationEditorPromptSectionProps): React.JSX.Element {
  const t = useTranslate()
  const titleRef = React.useRef<HTMLTextAreaElement>(null)
  const supplierId = draft.action?.supplierId
  const supplier = supplierId
    ? (supplierConnection?.supplierName ?? pegolottiSupplierName(supplierId))
    : null
  const template = supplierId
    ? templates.find((candidate) => candidate.action?.supplierId === supplierId)
    : undefined
  const namePlaceholder = isPegolotti
    ? t('automations.pegolotti.namePlaceholder', 'Name your automation')
    : t('auto.components.automations.AutomationEditorDialogHeader.1d9826933e', 'Weekday repo audit')
  const nameLabel = t(
    'auto.components.automations.AutomationEditorDialogHeader.58f56b73d9',
    'Automation name'
  )
  const editNameLabel = t(
    'auto.components.automations.AutomationEditorPromptSection.a7c3e91b04',
    'Edit name'
  )

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-8 py-6">
      {draft.scheduleWarning ? (
        <div className="mb-4 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          {draft.scheduleWarning}
        </div>
      ) : null}
      <div className="group/title mb-5 flex max-w-full items-start gap-1">
        <ImeTextarea
          ref={titleRef}
          value={draft.name}
          rows={1}
          placeholder={namePlaceholder}
          aria-label={nameLabel}
          onChange={(event) =>
            onDraftChange((current) => ({ ...current, name: event.target.value }))
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
            }
          }}
          className="max-w-[calc(100%-2rem)] min-w-0 resize-none overflow-hidden border-0 bg-transparent px-0 py-0 text-[28px] font-semibold leading-tight text-foreground shadow-none outline-none ring-0 [field-sizing:content] placeholder:text-muted-foreground"
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={editNameLabel}
              onClick={() => titleRef.current?.focus()}
              className="mt-1 shrink-0 text-muted-foreground can-hover:opacity-0 transition-opacity group-hover/title:opacity-100 group-focus-within/title:opacity-100 focus-visible:opacity-100"
            >
              <Pencil className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {editNameLabel}
          </TooltipContent>
        </Tooltip>
      </div>
      {allowChangeAction ? (
        <Field className="mb-5" label={t('automations.pegolotti.action', 'Action')}>
          <Select
            value={supplierId ?? 'agent'}
            onValueChange={(kind) =>
              onDraftChange((current) => {
                const selected = templates.find((item) => item.action?.supplierId === kind)
                const name = current.name === template?.name ? '' : current.name
                if (selected) {
                  return {
                    ...current,
                    action: selected.action,
                    name: name.trim() || selected.name,
                    preset: selected.preset,
                    time: selected.time ?? current.time,
                    missedRunGraceMinutes:
                      selected.missedRunGraceMinutes ?? current.missedRunGraceMinutes,
                    scheduleWarning: null,
                    eventsOnly: false,
                    bot: null
                  }
                }
                return {
                  ...current,
                  action: undefined,
                  name
                }
              })
            }
          >
            <SelectTrigger
              className="w-full"
              aria-label={t('automations.pegolotti.action', 'Action')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {templates.map((item) =>
                item.action ? (
                  <SelectItem key={item.id} value={item.action.supplierId}>
                    {item.label}
                  </SelectItem>
                ) : null
              )}
              {supplierId && !template && <SelectItem value={supplierId}>{supplier}</SelectItem>}
              <SelectItem value="agent">
                {t('automations.pegolotti.agentAction', 'Run an assistant')}
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>
      ) : null}
      {supplier ? (
        <div className="space-y-3">
          {!allowChangeAction ? (
            <h3 className="text-sm font-medium">{template?.label ?? supplier}</h3>
          ) : null}
          {template && <p className="text-sm text-muted-foreground">{template.description}</p>}
          {supplierConnection ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-muted-foreground" role="status">
                {supplierConnection.portalBusy
                  ? supplierPortalBusyLabel(supplierConnection.portalBusy.kind)
                  : supplierConnection.status === 'connected'
                    ? t('automations.pegolotti.connected', '{{supplier}} account connected.', {
                        supplier
                      })
                    : supplierConnection.status === 'awaiting_login'
                      ? t(
                          'automations.pegolotti.awaitingLogin',
                          'Finish signing in on the {{supplier}} portal.',
                          { supplier }
                        )
                      : supplierConnection.status === 'checking' ||
                          supplierConnection.status === null
                        ? t(
                            'automations.pegolotti.checking',
                            'Checking the {{supplier}} account…',
                            {
                              supplier
                            }
                          )
                        : t(
                            'automations.pegolotti.connectionRequired',
                            'Connect your {{supplier}} account to enable collection.',
                            { supplier }
                          )}
              </p>
              {supplierConnection.status !== null &&
              supplierConnection.status !== 'connected' &&
              supplierConnection.status !== 'checking' ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={supplierConnection.connecting || Boolean(supplierConnection.portalBusy)}
                  onClick={() => void supplierConnection.connect()}
                >
                  {t('automations.pegolotti.connect', 'Open the {{supplier}} portal', { supplier })}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
            {draft.bot
              ? t('automations.botTarget.prompt', 'What should it do?')
              : t('auto.components.automations.AutomationEditorDialog.058c23cb3f', 'Prompt')}
          </div>
          <AutomationEditorPromptEditor
            value={draft.prompt}
            placeholder={
              isPegolotti
                ? t(
                    'automations.pegolotti.promptPlaceholder',
                    'Prepare a summary of this week’s tasks.'
                  )
                : t(
                    'auto.components.automations.AutomationEditorDialog.6d778190b7',
                    'Run the weekly dependency audit and summarize risky changes.'
                  )
            }
            ariaLabel={t('auto.components.automations.AutomationEditorDialog.058c23cb3f', 'Prompt')}
            onChange={(prompt) => onDraftChange((current) => ({ ...current, prompt }))}
            onDismiss={onDismiss}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            {t(
              'auto.components.automations.AutomationEditorDialog.827b25a81e',
              'Supports skills, file paths, and built-in commands like'
            )}{' '}
            <code className="rounded bg-muted px-1 font-mono text-[11px]">
              {t('auto.components.automations.AutomationEditorDialog.a4ac8fcc62', '/goal')}
            </code>
            .
          </p>
        </>
      )}
    </div>
  )
}

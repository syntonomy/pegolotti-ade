import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { FileUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useMountedGuard } from '@/hooks/useMountedRef'
import { openPegolottiAssistantChat } from '@/lib/pegolotti-assistant-chat'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type {
  PegolottiCommercialContractImportFailure,
  PegolottiDeclaredCommercialConditions
} from '../../../../shared/pegolotti-declared-commercial-conditions'
import type { PegolottiCommercialConditionsApi } from '../../../../preload/api/pegolotti-commercial-conditions-api'
import { PegolottiChatButton } from './PegolottiChatButton'
import { PegolottiCommercialConditionsProposal } from './PegolottiCommercialConditionsProposal'
import {
  ContractSource,
  PegolottiConfirmedSupplierConditions
} from './PegolottiConfirmedSupplierConditions'
import { useTranslate } from '@/i18n/use-translate'

type Api = PegolottiCommercialConditionsApi & {
  onSupplierChange?: (listener: (id: string) => void) => () => void
}

type Edit = { text: string; revision: number }
type Action = 'save' | 'import' | 'example' | 'prepare' | 'amendment' | 'confirm'

const errorMessages: Record<Action, string> = {
  save: 'L’enregistrement a échoué. Ton texte est encore dans le champ.',
  import: 'L’import a échoué. Actualise les conditions, puis réessaie.',
  example: 'L’exemple de test n’a pas pu être chargé.',
  prepare: 'La conversation de l’agent n’a pas pu être ouverte.',
  amendment: 'La conversation de l’agent n’a pas pu être ouverte.',
  confirm: 'La proposition n’a pas pu être confirmée. Actualise pour vérifier sa version.'
}

const importFailureMessages: Record<PegolottiCommercialContractImportFailure, string> = {
  unreadable: 'Le contrat n’a pas pu être lu. Choisis un PDF ou un fichier texte UTF-8.',
  'text-missing': 'Aucun texte lisible dans le contrat. Copie les clauses utiles dans le champ.',
  'too-large':
    'Le contrat dépasse la limite d’import. Importe ou copie les clauses d’achat utiles.',
  'password-required':
    'Le PDF est protégé. Choisis la version déverrouillée ou copie les clauses utiles.'
}

export function PegolottiDeclaredSupplierConditions({
  api,
  profileId,
  supplierId,
  onOpenChat
}: {
  api: Api
  profileId: string
  supplierId: PegolottiLiveSupplierId
  onOpenChat: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const textId = useId()
  const hintId = useId()
  const mounted = useMountedGuard()
  const generation = useRef(0)
  const operation = useRef<Action | null>(null)
  const [conditions, setConditions] = useState<PegolottiDeclaredCommercialConditions>()
  const [edit, setEdit] = useState<Edit | null>(null)
  const [pending, setPending] = useState<Action | null>(null)
  const [notice, setNotice] = useState<string>()
  const [readFailed, setReadFailed] = useState(false)
  const current = useCallback(() => {
    const state = useAppStore.getState()
    return mounted() && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }, [mounted, profileId])

  const refresh = useCallback(async () => {
    if (!current() || operation.current) {
      return
    }
    const selected = ++generation.current
    try {
      const view = await api.readDeclaredCommercialConditions({ profileId, supplierId })
      if (current() && selected === generation.current && view.supplierId === supplierId) {
        setConditions(view)
        setReadFailed(false)
      }
    } catch {
      if (current() && selected === generation.current) {
        setReadFailed(true)
      }
    }
  }, [api, current, profileId, supplierId])

  useEffect(() => {
    void refresh()
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    const unsubscribe = api.onSupplierChange?.((id) => {
      if (id === supplierId) {
        void refresh()
      }
    })
    return () => {
      window.removeEventListener('focus', onFocus)
      unsubscribe?.()
    }
  }, [api, refresh, supplierId])

  const nextEffectiveAt = conditions?.nextEffectiveAt
  useEffect(() => {
    if (!nextEffectiveAt) {
      return undefined
    }
    const wait = Math.max(0, nextEffectiveAt - Date.now())
    if (wait > 2_147_483_647) {
      return undefined
    }
    const deadline = window.setTimeout(() => void refresh(), wait)
    return () => window.clearTimeout(deadline)
  }, [nextEffectiveAt, refresh])

  async function perform(action: Action, effect: () => Promise<void>): Promise<void> {
    if (operation.current || !current()) {
      return
    }
    operation.current = action
    generation.current++
    setPending(action)
    setNotice(undefined)
    await finishPegolottiAction(
      async () => {
        try {
          await effect()
        } catch {
          if (current()) {
            setNotice(errorMessages[action])
          }
        }
      },
      () => {
        operation.current = null
        if (current()) {
          setPending(null)
          if (action === 'confirm') {
            void refresh()
          }
        }
      }
    )
  }

  function receive(view: PegolottiDeclaredCommercialConditions, clearEdit: boolean): void {
    if (current() && view.supplierId === supplierId) {
      setConditions((previous) => ({ ...previous, ...view }))
      setReadFailed(false)
      if (clearEdit) {
        setEdit(null)
      }
    }
  }

  if (!conditions) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="text-muted-foreground">
          {readFailed
            ? t('pegolotti.suppliers.862bd0992e76', 'The entered terms are unavailable.')
            : t('pegolotti.suppliers.cfb96534e467', 'Reading terms…')}
        </p>
        {readFailed && (
          <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
            {t('pegolotti.suppliers.10caa25837e3', 'Retry')}
          </Button>
        )}
      </div>
    )
  }

  const scope = { profileId, supplierId }
  const { revision, proposal, active, history, scheduled, civilDate, source } = conditions
  const importContract = api.importDeclaredCommercialContract
  const text = edit?.text ?? conditions.text
  const dirty = text !== conditions.text
  const stale = Boolean(dirty && edit?.revision !== revision)
  const usableProposal = proposal?.revision === revision ? proposal : null

  function save(event: FormEvent): void {
    event.preventDefault()
    if (!edit || stale || !dirty || !text.trim()) {
      return
    }
    void perform('save', async () =>
      receive(
        await api.saveDeclaredCommercialConditions({
          ...scope,
          text,
          expectedRevision: edit.revision,
          ...(source && { retainContract: true })
        }),
        true
      )
    )
  }

  async function importDocument(): Promise<void> {
    const result = await importContract?.({ ...scope, expectedRevision: revision })
    if (!result || !current() || result.status === 'cancelled') {
      return
    }
    if (result.status === 'imported') {
      receive(result.view, true)
    } else {
      setNotice(importFailureMessages[result.status])
    }
  }

  function prepareRules(amendment = false): void {
    void perform(amendment ? 'amendment' : 'prepare', async () => {
      const { bot, draft } = await api.prepareCommercialConditionsAssistant({
        ...scope,
        revision,
        ...(amendment && { amendment })
      })
      if (!current()) {
        return
      }
      if (!(await openPegolottiAssistantChat(bot, draft))) {
        throw new Error('Conversation indisponible')
      }
      if (current()) {
        onOpenChat()
      }
    })
  }

  return (
    <div className="space-y-4">
      <form className="space-y-3" onSubmit={save}>
        <div className="space-y-2">
          <Label htmlFor={textId}>{t('pegolotti.suppliers.a4f6a8df6397', 'Declared terms')}</Label>
          <Textarea
            id={textId}
            value={text}
            rows={4}
            aria-describedby={hintId}
            disabled={pending !== null}
            onChange={(event) =>
              setEdit({
                text: event.target.value,
                revision: dirty ? (edit?.revision ?? revision) : revision
              })
            }
          />
          <p id={hintId} className="text-xs text-muted-foreground">
            {t(
              'pegolotti.suppliers.cf5d3f3f0252',
              'Enter your terms or import a PDF or text agreement. Specify the minimum order, free shipping threshold, shipping fees, discounts and their stacking order. For deferred credit, specify its due date. For an annual rebate, specify the period, thresholds excluding tax and their rates, calculation method, eligible turnover already achieved and due date.'
            )}
          </p>
          {source && <ContractSource source={source} />}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            size="sm"
            disabled={pending !== null || stale || !dirty || !text.trim()}
          >
            {pending === 'save'
              ? t('pegolotti.suppliers.f84e91e2bcde', 'Saving…')
              : t('pegolotti.suppliers.029c954a535b', 'Save text')}
          </Button>
          {importContract && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending !== null || dirty}
              onClick={() => void perform('import', importDocument)}
            >
              <FileUp aria-hidden="true" />
              {pending === 'import'
                ? t('pegolotti.suppliers.e9ec4abe4613', 'Reading agreement…')
                : t('pegolotti.suppliers.0091b87e63e8', 'Import an agreement as a draft')}
            </Button>
          )}
          <PegolottiChatButton
            label={t('pegolotti.suppliers.7572ed77196e', 'Prepare rules')}
            showLabel
            disabled={pending !== null || dirty || revision === 0 || !conditions.text.trim()}
            pending={pending === 'prepare'}
            onClick={() => prepareRules()}
          />
          <PegolottiChatButton
            label={t('pegolotti.suppliers.e9a0169a8c6a', 'Prepare a partial amendment')}
            showLabel
            disabled={pending !== null || dirty || revision === 0 || !conditions.text.trim()}
            pending={pending === 'amendment'}
            onClick={() => prepareRules(true)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending !== null || dirty}
            onClick={() =>
              void perform('example', async () =>
                receive(
                  await api.loadDeclaredCommercialConditionsExample({
                    ...scope,
                    expectedRevision: revision
                  }),
                  true
                )
              )
            }
          >
            {pending === 'example'
              ? t('pegolotti.suppliers.997be3a7e470', 'Loading…')
              : t('pegolotti.suppliers.fd1201da4404', 'Load a test example')}
          </Button>
        </div>
      </form>
      {stale && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2"
        >
          <p>
            {t(
              'pegolotti.suppliers.14c18e715b2f',
              'Another version was saved. Your text is still in the field.'
            )}
          </p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => setEdit({ text, revision })}
          >
            {t('pegolotti.suppliers.bf115d318c38', 'Use my text in the new version')}
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => setEdit(null)}>
            {t('pegolotti.suppliers.a6e2189ec4ec', 'Show saved text')}
          </Button>
        </div>
      )}
      {notice && (
        <p role="alert" className="text-destructive">
          {notice}
        </p>
      )}
      {readFailed && (
        <p role="status" className="text-muted-foreground">
          {t('pegolotti.suppliers.aa888e080ed7', 'The last refresh failed.')}
        </p>
      )}
      <PegolottiConfirmedSupplierConditions
        active={active}
        history={history}
        scheduled={scheduled}
      />
      <PegolottiCommercialConditionsProposal
        key={usableProposal?.id}
        proposal={usableProposal}
        scheduled={scheduled}
        civilDate={civilDate}
        busy={pending !== null}
        confirming={pending === 'confirm'}
        dirty={dirty}
        onRefresh={() => void refresh()}
        onConfirm={(proposalId, effectiveFrom, replacesVersionId) =>
          void perform('confirm', async () =>
            receive(
              await api.confirmDeclaredCommercialConditions({
                ...scope,
                revision,
                proposalId,
                effectiveFrom,
                replacesVersionId
              }),
              false
            )
          )
        }
      />
    </div>
  )
}

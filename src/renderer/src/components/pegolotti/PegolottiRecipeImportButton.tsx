import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { FileUp } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { Button } from '@/components/ui/button'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { PegolottiRecipeArchiveApi } from '../../../../shared/pegolotti-recipe-archive'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiRecipeImportButton({
  api,
  profileId,
  onOpenChat
}: {
  api: PegolottiRecipeArchiveApi
  profileId: string
  onOpenChat?: () => void
}) {
  const t = useTranslate()
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController | null>(null)
  const errorId = useId()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => () => pending.current?.abort(), [profileId])

  async function prepare(file: File) {
    if (pending.current) {
      return
    }
    const attempt = new AbortController()
    pending.current = attempt
    setWorking(true)
    setError(null)
    await finishPegolottiAction(
      async () => {
        try {
          const { preparePegolottiRecipeImportDraft } = await loadRecipeImportDraft()
          const destination = await preparePegolottiRecipeImportDraft({
            api,
            profileId,
            file,
            signal: attempt.signal
          })
          attempt.signal.throwIfAborted()
          await openPegolottiConversation({
            ...destination,
            profileId,
            displayName: 'Agent Recettes',
            target: { kind: 'local' },
            onOpened: () => {
              if (!attempt.signal.aborted) {
                onOpenChat?.()
                requestNativeChatComposerFocus(structuredAgentSessionTabId(destination.sessionId), {
                  revealDraft: true
                })
              }
            }
          })
        } catch (reason) {
          if (!attempt.signal.aborted) {
            setError(
              reason instanceof Error ? reason.message : 'Le document n’a pas pu être joint.'
            )
          }
        }
      },
      () => {
        if (pending.current === attempt) {
          pending.current = null
          if (!attempt.signal.aborted) {
            setWorking(false)
          }
        }
      }
    )
  }

  if (!api.stageImport) {
    return null
  }
  return (
    <div className="space-y-1">
      <input
        ref={input}
        type="file"
        accept=".pdf,.png,application/pdf,image/png"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) {
            void prepare(file)
          }
        }}
      />
      <Button
        variant="outline"
        disabled={working}
        aria-describedby={error ? errorId : undefined}
        onClick={() => input.current?.click()}
      >
        <FileUp aria-hidden="true" />
        {working
          ? t('pegolotti.menu.efdcb15920b3', 'Preparing…')
          : t('pegolotti.menu.0f66385f87ed', 'Import a PDF or PNG sheet')}
      </Button>
      {error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function loadRecipeImportDraft() {
  return import('./pegolotti-recipe-import-draft')
}

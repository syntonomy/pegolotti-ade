import { ArrowRight, BookOpen } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { formatPegolottiStockQuantity } from '@/components/pegolotti/pegolotti-format'
import { PegolottiCreateRecipeDialog } from '@/components/pegolotti/PegolottiCreateRecipeDialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiSupplierChatResult } from '../../../../../shared/pegolotti-supplier-chat'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { useTranslate } from '@/i18n/use-translate'

export function NativeChatPegolottiRecipeCard({
  result
}: {
  result: Extract<PegolottiSupplierChatResult, { kind: 'recipe-detail' }>
}): React.JSX.Element | null {
  const t = useTranslate()
  const { name, profileId, target, preparation } = result
  const isCurrent = useAppStore(
    (state) => state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  )
  const owner = useNativeChatVisualOwner()
  if (!isCurrent || owner?.target.kind !== 'local') {
    return null
  }
  return (
    <Card className="gap-0 py-0 shadow-none">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <span className="flex items-center gap-2 text-sm font-medium">
          <BookOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {name}
          {preparation && (
            <span className="text-xs text-muted-foreground">
              {formatPegolottiStockQuantity(preparation.portions)}{' '}
              {t('pegolotti.menu.e01c8e77e550', 'portions')}
            </span>
          )}
        </span>
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            requestPegolottiNavigation({
              destination: 'recipes',
              focus: { profileId, target, preparation }
            })
          }
        >
          {preparation
            ? t('pegolotti.menu.e9d99da1f16e', 'Verify requirements')
            : t('pegolotti.menu.e3c53062987f', 'Open sheet')}
          <ArrowRight aria-hidden="true" />
        </Button>
      </CardContent>
    </Card>
  )
}

export function NativeChatPegolottiRecipeImportCard({
  result
}: {
  result: Extract<PegolottiSupplierChatResult, { kind: 'recipe-import' }>
}): React.JSX.Element | null {
  const t = useTranslate()
  const { profileId, name, pages, draft, importId } = result
  const isCurrent = useAppStore(
    (state) => state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  )
  const owner = useNativeChatVisualOwner()
  const create = window.api?.pegolotti?.recipeArchive?.create
  if (!create || !isCurrent || owner?.target.kind !== 'local') {
    return null
  }
  return (
    <Card className="gap-0 py-0 shadow-none">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium break-words">{draft.name}</p>
          <p className="text-xs break-words text-muted-foreground">
            {name} · {pages}{' '}
            {pages === 1
              ? t('pegolotti.menu.6c8682e8f4a2', 'page')
              : t('pegolotti.menu.444e9709be31', 'pages')}
          </p>
        </div>
        <PegolottiCreateRecipeDialog
          profileId={profileId}
          create={create}
          imported={{ sourceName: name, importId, draft }}
          onCreated={(target) =>
            requestPegolottiNavigation({ destination: 'recipes', focus: { profileId, target } })
          }
        />
      </CardContent>
    </Card>
  )
}

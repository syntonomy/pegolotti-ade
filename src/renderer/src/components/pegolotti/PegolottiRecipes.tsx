import { useEffect, useMemo, useState } from 'react'
import { BookOpen, ChevronLeft, ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  sameRecipeArchiveTarget,
  type PegolottiRecipeFocus
} from '../../../../shared/pegolotti-recipe-chat'
import type {
  PegolottiRecipeArchiveApi,
  PegolottiRecipeArchiveTarget,
  PegolottiRecipeArchiveUnavailable
} from '../../../../shared/pegolotti-recipe-archive'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiCreateRecipeDialog } from './PegolottiCreateRecipeDialog'
import { PegolottiRecipeDetail } from './PegolottiRecipeDetail'
import { PegolottiRecipeImportButton } from './PegolottiRecipeImportButton'
import { PegolottiRestaurantMenu } from './PegolottiRestaurantMenu'
import { PegolottiRestaurantMenuImport } from './PegolottiRestaurantMenuImport'
import { formatPegolottiStockQuantity } from './pegolotti-format'
import { recipeArchivePageSize, useRecipePage } from './usePegolottiRecipePage'
import { usePegolottiRecordRead } from './usePegolottiRecordRead'
import { useTranslate } from '@/i18n/use-translate'

const messages: Record<PegolottiRecipeArchiveUnavailable['reason'], string> = {
  'profile-changed': 'Le profil a changé. Ouvrez de nouveau Recettes.',
  'read-failed': 'Impossible de lire les fiches techniques.',
  'target-unavailable': 'Cette fiche a changé ou est indisponible.'
}

function RecipeReadStatus({
  result,
  restart
}: {
  result?: PegolottiRecipeArchiveUnavailable
  restart?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Card className="flex-row items-center justify-between gap-3 px-4 py-3">
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        {!result && <LoadingSpinner className="size-4" />}
        {result
          ? messages[result.reason]
          : t('pegolotti.menu.7ba4fac3b9ed', 'Reading recipe sheets…')}
      </p>
      {result?.reason === 'target-unavailable' && restart && (
        <Button variant="outline" size="sm" onClick={restart}>
          {t('pegolotti.menu.ec4c6e978092', 'First page')}
        </Button>
      )}
    </Card>
  )
}

function RecipePages({
  offset,
  count,
  total,
  previous,
  next,
  beforeChange
}: {
  offset: number
  count: number
  total: number
  previous?: () => void
  next?: () => void
  beforeChange?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (total <= recipeArchivePageSize) {
    return null
  }
  return (
    <nav
      aria-label={t('pegolotti.menu.e9c43beb76cc', 'Recipe sheet pages')}
      className="flex items-center justify-between gap-2 border-t border-border px-3 py-2"
    >
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={t('pegolotti.menu.b41d756e6cdc', 'Previous page')}
        disabled={!previous}
        onClick={() => {
          beforeChange?.()
          previous?.()
        }}
      >
        <ChevronLeft />
      </Button>
      <span className="text-xs text-muted-foreground">
        {offset + 1}–{offset + count} {t('pegolotti.menu.0ba78293e0db', 'out of')} {total}
      </span>
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={t('pegolotti.menu.e120c03a3580', 'Next page')}
        disabled={!next}
        onClick={() => {
          beforeChange?.()
          next?.()
        }}
      >
        <ChevronRight />
      </Button>
    </nav>
  )
}

function RecipeRecords({
  api,
  profileId,
  initialFocus,
  selected,
  selectRecipe
}: {
  api: PegolottiRecipeArchiveApi
  profileId: string
  initialFocus?: PegolottiRecipeFocus
  selected: PegolottiRecipeArchiveTarget | null
  selectRecipe: (target: PegolottiRecipeArchiveTarget | null, name?: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { page, restart, ...pagination } = useRecipePage(api.recipes, profileId)
  const target = selected ?? (page?.status === 'historical' ? page.items[0]?.target : null)
  const request = useMemo(() => (target ? { profileId, ...target } : null), [profileId, target])
  const detail = usePegolottiRecordRead(api.detail, request)
  if (!page || page.status === 'unavailable') {
    return <RecipeReadStatus result={page} restart={restart} />
  }
  if (page.items.length === 0 && !request) {
    return (
      <p className="text-sm text-muted-foreground">
        {t('pegolotti.menu.69e2d96c4901', 'No recipe sheets.')}
      </p>
    )
  }
  return (
    <section className="space-y-3" aria-label={t('pegolotti.menu.5204295f7812', 'Recipe sheets')}>
      <div className="grid items-start gap-4 @xl/pego:grid-cols-[minmax(14rem,2fr)_minmax(0,3fr)]">
        <Card className="min-w-0 gap-0 py-0">
          <ul className="divide-y divide-border">
            {page.items.map((item) => {
              const current = sameRecipeArchiveTarget(target, item.target)
              return (
                <li key={`${item.target.manifestDigest}:${item.target.recipeId}`}>
                  <Button
                    variant="ghost"
                    aria-current={current}
                    data-current={current}
                    className="h-auto min-h-11 w-full justify-between gap-3 px-3 py-2 text-left data-[current=true]:bg-accent"
                    onClick={() => selectRecipe(item.target, item.name)}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{item.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.kind === 'preparation'
                          ? t('pegolotti.menu.3fcf60a4a2f3', 'Order preparation')
                          : t('pegolotti.menu.c96e16a5ced1', 'Recipe sheet')}
                        {item.declaredPortions !== null &&
                          t('pegolotti.menu.7bf8725a2852', ' · {{value0}} portions', {
                            value0: formatPegolottiStockQuantity(item.declaredPortions)
                          })}
                      </span>
                    </span>
                    <Badge variant="outline">
                      {item.status === 'confirmed'
                        ? t('pegolotti.menu.4f3fa2ebe538', 'Confirmed')
                        : t('pegolotti.menu.cd0571fcc59f', 'Draft')}
                    </Badge>
                  </Button>
                </li>
              )
            })}
          </ul>
          <RecipePages
            {...pagination}
            count={page.items.length}
            total={page.total}
            beforeChange={() => selectRecipe(null)}
          />
        </Card>
        {detail?.status === 'historical' ? (
          <PegolottiRecipeDetail
            key={`${profileId}:${detail.target.manifestDigest}:${detail.target.revision}:${detail.target.recipeId}`}
            detail={detail}
            profileId={profileId}
            api={api}
            initialPreparation={
              initialFocus && sameRecipeArchiveTarget(initialFocus.target, detail.target)
                ? initialFocus.preparation
                : undefined
            }
          />
        ) : (
          <RecipeReadStatus
            result={detail}
            restart={() => {
              selectRecipe(null)
              restart()
            }}
          />
        )}
      </div>
    </section>
  )
}

export function PegolottiRecipes({
  api,
  profileId,
  initialFocus,
  initialMenuQuery,
  initialMenuCategory,
  onOpenChat
}: {
  api: PegolottiRecipeArchiveApi
  profileId: string
  initialFocus?: PegolottiRecipeFocus
  initialMenuQuery?: string
  initialMenuCategory?: string
  onOpenChat?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const menuApi = window.api?.pegolotti?.restaurantMenu
  const [tab, setTab] = useState(initialFocus || !menuApi ? 'recipes' : 'menu')
  const [menuRevision, setMenuRevision] = useState(0)
  const [savedMenuId, setSavedMenuId] = useState<string>()
  const [selection, setSelection] = useState<{
    profileId: string
    target: PegolottiRecipeArchiveTarget
    name?: string
  } | null>(() => initialFocus ?? null)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!menuApi?.onSaved) {
      return
    }
    return menuApi.onSaved(({ profileId: savedProfileId, id }) => {
      if (savedProfileId !== profileId) {
        return
      }
      setSavedMenuId(id)
      setMenuRevision((current) => current + 1)
      setTab('menu')
    })
  }, [menuApi, profileId])
  const selectRecipe = (target: PegolottiRecipeArchiveTarget | null, name?: string) =>
    setSelection(target && { profileId, target, name })
  const recipeRecords = (
    <RecipeRecords
      key={revision}
      api={api}
      profileId={profileId}
      initialFocus={initialFocus}
      selected={selection?.profileId === profileId ? selection.target : null}
      selectRecipe={selectRecipe}
    />
  )
  return (
    <PegolottiPage>
      <PegolottiPageHeader
        title={
          menuApi
            ? t('pegolotti.menu.6d35b815c094', 'Menu and recipes')
            : t('pegolotti.menu.c129b0be5a97', 'Recipes')
        }
        icon={BookOpen}
      >
        {onOpenChat && (
          <PegolottiAgentButton
            role="recipes"
            name="Agent Recettes"
            prepare={api.prepareAssistant}
            draft={
              tab === 'recipes' && selection?.profileId === profileId
                ? {
                    text: selection.name
                      ? `Peux-tu m’expliquer la fiche « ${selection.name} » ?`
                      : 'Peux-tu m’expliquer cette fiche technique ?',
                    context: `Consulte la fiche sélectionnée avec son dossier exact : ${JSON.stringify(selection.target)}.`
                  }
                : undefined
            }
            onOpened={onOpenChat}
          />
        )}
        {tab === 'recipes' && onOpenChat && (
          <PegolottiRecipeImportButton
            key={profileId}
            api={api}
            profileId={profileId}
            onOpenChat={onOpenChat}
          />
        )}
        {tab === 'recipes' && (
          <PegolottiCreateRecipeDialog
            profileId={profileId}
            create={api.create}
            onCreated={(target) => {
              setRevision((current) => current + 1)
              selectRecipe(target)
            }}
          />
        )}
        {tab === 'menu' && menuApi?.startImport && (
          <PegolottiRestaurantMenuImport key={profileId} api={menuApi} profileId={profileId} />
        )}
      </PegolottiPageHeader>
      <PegolottiPageContent>
        {menuApi ? (
          <Tabs value={tab} onValueChange={setTab} className="gap-4">
            <TabsList aria-label={t('pegolotti.menu.6d35b815c094', 'Menu and recipes')}>
              <TabsTrigger value="menu">{t('pegolotti.menu.a8c559ae37f8', 'My Menu')}</TabsTrigger>
              <TabsTrigger value="recipes">
                {t('pegolotti.menu.5204295f7812', 'Recipe sheets')}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="menu">
              <PegolottiRestaurantMenu
                list={menuApi.list}
                importApi={menuApi}
                profileId={profileId}
                revision={menuRevision}
                savedMenuId={savedMenuId}
                initialQuery={savedMenuId ? undefined : initialMenuQuery}
                initialCategory={savedMenuId ? undefined : initialMenuCategory}
              />
            </TabsContent>
            <TabsContent value="recipes">{recipeRecords}</TabsContent>
          </Tabs>
        ) : (
          recipeRecords
        )}
      </PegolottiPageContent>
    </PegolottiPage>
  )
}

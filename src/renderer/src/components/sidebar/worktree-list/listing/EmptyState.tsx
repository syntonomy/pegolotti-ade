import React, { useMemo } from 'react'
import { CircleX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { isRepoHidden } from '../../../../../../shared/project/catalog/hidden-projects'

export function SidebarWorktreeListEmptyState({
  hasFilters,
  onClearFilters,
  guidedWorkspaces = false
}: {
  hasFilters: boolean
  onClearFilters: () => void
  guidedWorkspaces?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const discoveryCompleted = useAppStore((s) => s.startupWorktreeRefreshCompleted)
  const repos = useAppStore((s) => s.repos)
  const everyProjectHidden = useMemo(() => repos.length > 0 && repos.every(isRepoHidden), [repos])
  return (
    <div
      data-worktree-sidebar-container
      data-contextual-tour-target="workspace-list"
      className="relative min-h-0 flex-1"
    >
      <div className="worktree-sidebar-scrollbar flex h-full flex-col overflow-y-auto overflow-x-hidden pl-1 scrollbar-sleek pt-px">
        <div className="flex flex-col items-center gap-2 px-4 py-6 text-center text-[11px] text-muted-foreground">
          {discoveryCompleted && (
            <span>
              {guidedWorkspaces
                ? t('pegolotti.navigation.7f9cef626e02', 'No task')
                : t('auto.components.sidebar.WorktreeList.b7acbf038b', 'No workspaces found')}
            </span>
          )}
          {!guidedWorkspaces && everyProjectHidden && (
            <span>
              {t(
                'sidebar.hiddenProjects.allHidden',
                'Every project is hidden. Show one from Hidden projects below.'
              )}
            </span>
          )}
          {hasFilters && (
            <Button
              variant="secondary"
              size="xs"
              onClick={onClearFilters}
              className="gap-1.5 border border-border/80 text-[11px]"
            >
              <CircleX className="size-3.5" />
              {t('auto.components.sidebar.WorktreeList.370c6a55dd', 'Clear Filters')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

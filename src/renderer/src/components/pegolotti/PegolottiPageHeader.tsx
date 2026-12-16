import type { LucideIcon } from 'lucide-react'
import { useContext, type ComponentProps, type ReactNode } from 'react'
import { Box } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { PegolottiBusinessWorkspace } from './pegolotti-business-workspace'
import { useTranslate } from '@/i18n/use-translate'

export const PEGOLOTTI_PAGE_COLUMN = 'mx-auto w-full max-w-7xl px-4 @lg:px-8'

export function PegolottiPage({ className, ...props }: ComponentProps<'main'>): React.JSX.Element {
  return (
    <main
      {...props}
      className={cn(
        'scrollbar-sleek @container/pego min-h-0 min-w-0 flex-1 overflow-auto bg-background text-foreground [scrollbar-gutter:stable]',
        className
      )}
    />
  )
}

export function PegolottiPageContent({
  className,
  ...props
}: ComponentProps<'div'>): React.JSX.Element {
  return <div {...props} className={cn(PEGOLOTTI_PAGE_COLUMN, 'py-5', className)} />
}

export function PegolottiPageHeader({
  title,
  lead,
  icon: Icon,
  compact,
  children
}: {
  title: string
  /** Shown in place of the icon and title, which stays the header's name. */
  lead?: ReactNode
  icon?: LucideIcon
  compact?: boolean
  children?: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const openWorld = useContext(PegolottiBusinessWorkspace)?.openWorld
  return (
    <header className="shrink-0 border-b border-border bg-card text-card-foreground">
      <div
        className={cn(
          PEGOLOTTI_PAGE_COLUMN,
          'flex flex-wrap items-center justify-between',
          compact ? 'gap-x-4 gap-y-2 px-4 py-3 @lg:px-4' : 'min-h-17 gap-x-6 gap-y-3 py-3'
        )}
      >
        <h1
          className={cn(
            'flex min-w-0 items-center font-semibold tracking-tight',
            compact ? 'gap-2 text-lg' : 'gap-3 text-2xl @lg:text-3xl'
          )}
        >
          {lead ?? (
            <>
              {Icon && <Icon aria-hidden="true" className="size-5 shrink-0" />}
              {title}
            </>
          )}
        </h1>
        {(children || openWorld) && (
          <div className="flex flex-wrap items-center gap-2">
            {openWorld && (
              <Button type="button" variant="outline" onClick={openWorld}>
                <Box aria-hidden="true" /> {t('pegolotti.desktop.2e189bf6eefe', '3D view')}
              </Button>
            )}
            {children}
          </div>
        )}
      </div>
    </header>
  )
}

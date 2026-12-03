import type { ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import { AUTOMATION_EDITOR_SECTION_LABEL_CLASS } from '../automation-page-parts'

export function AutomationRunSection({
  title,
  children,
  className
}: {
  title: string
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <section className={cn('min-w-0 rounded-lg border border-border/60', className)}>
      <h3
        className={cn(
          'border-b border-border/60 px-4 py-2.5 text-muted-foreground',
          AUTOMATION_EDITOR_SECTION_LABEL_CLASS
        )}
      >
        {title}
      </h3>
      <div className="px-4 py-3">{children}</div>
    </section>
  )
}

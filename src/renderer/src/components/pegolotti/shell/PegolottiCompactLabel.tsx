import type { ReactElement } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** Names an icon-only sidebar row in a tooltip once the navigation is compact. */
export function CompactLabel({
  compact,
  label,
  children
}: {
  compact: boolean
  label: string
  children: ReactElement
}): ReactElement {
  if (!compact) {
    return children
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

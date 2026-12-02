import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { PegolottiBrandMark } from './shell/PegolottiBrandMark'

export function PegolottiChatButton({
  label,
  onClick,
  pending,
  disabled,
  expanded,
  showLabel,
  className
}: {
  label: string
  onClick: () => void
  pending?: boolean
  disabled?: boolean
  expanded?: boolean
  showLabel?: boolean
  className?: string
}): React.JSX.Element {
  const button = (
    <Button
      type="button"
      size={showLabel ? 'sm' : 'icon-sm'}
      variant={expanded ? 'secondary' : showLabel ? 'outline' : 'ghost'}
      aria-label={label}
      aria-expanded={expanded}
      aria-busy={pending || undefined}
      disabled={disabled || pending}
      className={cn('shrink-0', className)}
      onClick={onClick}
    >
      {pending ? (
        <LoadingSpinner className="size-4" />
      ) : (
        <PegolottiBrandMark className="size-4 rounded-sm" />
      )}
      {showLabel && label}
    </Button>
  )
  return showLabel ? (
    button
  ) : (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

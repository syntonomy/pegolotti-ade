import { cn } from '@/lib/class-names'
import mark from './pegolotti-mark.png'

export function PegolottiBrandMark({ className }: { className?: string }): React.JSX.Element {
  return (
    <img
      src={mark}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn('size-8 shrink-0 rounded-md object-contain', className)}
    />
  )
}

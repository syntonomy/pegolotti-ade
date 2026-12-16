import { Settings, Store, Truck, type LucideIcon } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { PegolottiBrandMark } from '../shell/PegolottiBrandMark'

export type PegolottiDestination = 'pegolotti' | 'store' | 'suppliers' | 'settings'

function Destination({
  label,
  current,
  unread,
  brand,
  Icon,
  className,
  onOpen
}: {
  label: string
  current: boolean
  unread?: number
  brand?: boolean
  Icon?: LucideIcon
  className?: string
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      aria-label={
        unread
          ? t('pegolotti.desktop.28076547c14b', '{{value0}} · {{value1}} unread', {
              value0: label,
              value1: unread
            })
          : label
      }
      onClick={onOpen}
      className={cn(
        'relative flex min-h-16 flex-none flex-col items-center justify-center gap-1 rounded-[14px] text-[11px] leading-4 font-semibold tracking-tight outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring',
        current
          ? brand
            ? 'bg-[var(--pegolotti-yellow-soft)] font-bold'
            : 'bg-[var(--pegolotti-ink)] font-bold text-[var(--pegolotti-surface)] dark:bg-[var(--pegolotti-rail-hover)]'
          : 'text-muted-foreground hover:bg-card hover:text-foreground',
        className
      )}
    >
      {brand ? (
        <PegolottiBrandMark className="size-8 rounded-md" />
      ) : (
        Icon && (
          <Icon
            aria-hidden="true"
            className={cn('size-[23px]', current && 'text-[var(--pegolotti-yellow)]')}
          />
        )
      )}
      <span aria-hidden="true">{label}</span>
      {unread ? (
        <span
          aria-hidden="true"
          className="absolute top-1 right-2 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[var(--pegolotti-yellow)] px-1 text-[11px] font-bold text-[var(--pegolotti-ink)]"
        >
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </button>
  )
}

/** The mockup's icon rail: one destination per part of the restaurant's purchasing. */
export function PegolottiDestinationRail({
  current,
  unread,
  showStore,
  onOpen
}: {
  current: PegolottiDestination | undefined
  unread: Partial<Record<PegolottiDestination, number>>
  showStore: boolean
  onOpen: (destination: PegolottiDestination) => void
}): React.JSX.Element {
  const t = useTranslate()
  const item = (
    destination: PegolottiDestination,
    label: string,
    Icon?: LucideIcon,
    className?: string
  ): React.JSX.Element => (
    <Destination
      label={label}
      current={current === destination}
      unread={unread[destination]}
      brand={destination === 'pegolotti'}
      Icon={Icon}
      className={className}
      onOpen={() => onOpen(destination)}
    />
  )
  return (
    <nav
      aria-label={t('pegolotti.desktop.360b21d2584e', 'Pegolotti navigation')}
      className="flex w-[82px] shrink-0 flex-col gap-2 scrollbar-sleek overflow-y-auto border-r border-border bg-background px-1 py-3"
    >
      {item('pegolotti', t('pegolotti.desktop.cabf8713d3db', 'Pegolotti'), undefined, 'mb-2')}
      {showStore && item('store', t('pegolotti.conversations.store', 'Store'), Store)}
      {item('suppliers', t('pegolotti.conversations.suppliers', 'Suppliers'), Truck)}
      {item('settings', t('pegolotti.conversations.settings', 'Settings'), Settings, 'mt-auto')}
    </nav>
  )
}

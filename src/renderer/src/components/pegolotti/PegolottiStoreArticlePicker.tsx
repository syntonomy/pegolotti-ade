import { Plus, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiStoreArticlePicker({
  listProducts,
  disabled = false,
  exclude,
  onSelect,
  label,
  searchLabel = 'Rechercher un article à ajouter',
  icon: Icon = Plus,
  showUnit = false
}: {
  listProducts: (query: string) => Promise<PegolottiStoreProduct[]>
  disabled?: boolean
  exclude?: (product: PegolottiStoreProduct) => boolean
  onSelect: (product: PegolottiStoreProduct) => void
  label: string
  searchLabel?: string
  icon?: LucideIcon
  showUnit?: boolean
}) {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [result, setResult] = useState<{
    query: string
    products: PegolottiStoreProduct[] | null
  }>()
  const open = pickerOpen && !disabled

  useEffect(() => {
    if (!open) {
      return
    }
    let active = true
    void listProducts(query).then(
      (products) => {
        if (active) {
          setResult({ query, products })
        }
      },
      () => {
        if (active) {
          setResult({ query, products: null })
        }
      }
    )
    return () => {
      active = false
    }
  }, [listProducts, open, query])

  function setOpen(next: boolean): void {
    setPickerOpen(next)
    if (!next) {
      setQuery('')
      setResult(undefined)
    }
  }

  const current = result?.query === query ? result : undefined
  const available = current?.products?.filter((product) => !exclude?.(product)) ?? []
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>
          <Icon aria-hidden="true" /> {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <Command shouldFilter={false}>
          <CommandInput
            aria-label={searchLabel}
            placeholder={t('pegolotti.desktop.8759142411a3', 'Search for a store item')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className="max-h-52">
            <CommandEmpty>
              {!current
                ? t('pegolotti.desktop.5bdbfaa1bfb7', 'Loading items…')
                : current.products === null
                  ? t('pegolotti.desktop.5c5e58e8545d', 'The store is temporarily unavailable.')
                  : t('pegolotti.desktop.c381a0de5990', 'No items available for this search.')}
            </CommandEmpty>
            {available.map((product) => (
              <CommandItem
                key={product.id}
                value={product.id}
                onSelect={() => {
                  onSelect(product)
                  setOpen(false)
                }}
              >
                <span className="min-w-0 flex-1 wrap-anywhere">{product.name}</span>
                {showUnit && (
                  <span className="text-xs text-muted-foreground">
                    {restaurantUnitLabels[product.unit]}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

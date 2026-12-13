import { useId } from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { pegolottiSupplierMinimumScope } from '../../../../shared/pegolotti-basket-preferences'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { usePegolottiBasketPreferences } from './use-pegolotti-basket-preferences'

export function PegolottiSupplierMinimumScope({
  profileId,
  supplierId
}: {
  profileId: string
  supplierId: PegolottiLiveSupplierId
}): React.JSX.Element | null {
  const t = useTranslate()
  const label = useId()
  const { view, saving, failed, save } = usePegolottiBasketPreferences(profileId)
  const categories = view?.categoryMinimums[supplierId]
  if (!view || !categories?.length) {
    return null
  }
  const scope = pegolottiSupplierMinimumScope(view, supplierId)
  return (
    <div className="space-y-1">
      <Label id={label}>
        {t('pegolotti.suppliers.minimumScope.label', 'The minimum applies to')}
      </Label>
      <Select
        value={scope}
        disabled={saving}
        onValueChange={(value) => {
          if (value === 'order' || value === 'category') {
            save({ supplierId, minimumScope: value })
          }
        }}
      >
        <SelectTrigger size="sm" aria-labelledby={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="order">
            {t('pegolotti.suppliers.minimumScope.order', 'The whole order')}
          </SelectItem>
          <SelectItem value="category">
            {t('pegolotti.suppliers.minimumScope.category', 'Only the {{categories}} category', {
              categories: categories.join(', ')
            })}
          </SelectItem>
        </SelectContent>
      </Select>
      {failed && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('pegolotti.suppliers.minimumScope.failed', 'This choice could not be saved.')}
        </p>
      )}
    </div>
  )
}

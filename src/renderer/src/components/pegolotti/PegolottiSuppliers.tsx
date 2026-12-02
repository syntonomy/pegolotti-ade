import { Check, ChevronRight, Search, Store } from 'lucide-react'
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/class-names'
import { pegolottiRecordSearch } from './pegolotti-record-filters'
import { PegolottiBusinessWorkspace } from './pegolotti-business-workspace'
import {
  isPegolottiAutomatedSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplier,
  type PegolottiSupplierId
} from '../../../../shared/pegolotti'

const supplierFilters = [
  { value: 'all', label: 'Tous les états' },
  { value: 'attention', label: 'À traiter' },
  { value: 'connected', label: 'Connectés' },
  { value: 'manual', label: 'Import manuel' },
  { value: 'archived', label: 'Retirés' }
] as const

export type PegolottiSupplierFilter = (typeof supplierFilters)[number]['value']

function supplierState(supplier: PegolottiSupplier): {
  label: string
  verified?: boolean
  needsAttention?: boolean
  variant: 'outline' | 'secondary' | 'warning'
} {
  if (supplier.connectorArchived) {
    return { label: 'Retiré', variant: 'outline' }
  }
  if (
    !isPegolottiAutomatedSupplierId(supplier.id) ||
    supplier.connector?.session === 'unavailable'
  ) {
    return {
      label: supplier.invoiceImport === 'manual' ? 'Import manuel' : 'Portail indisponible',
      variant: 'outline'
    }
  }
  switch (supplier.connectionStatus) {
    case 'awaiting_login':
      return { label: 'Connexion en cours', needsAttention: true, variant: 'secondary' }
    case 'checking':
      return { label: 'Vérification', variant: 'secondary' }
    case 'failed':
      return { label: 'Connexion à vérifier', needsAttention: true, variant: 'warning' }
    case 'connected':
      return {
        label: 'Connecté',
        variant: 'outline',
        verified: true,
        needsAttention: supplier.status === 'failed'
      }
    default:
      return { label: 'À connecter', needsAttention: true, variant: 'outline' }
  }
}

export function PegolottiSuppliers({
  suppliers,
  initialSupplier,
  initialQuery = '',
  initialFilter = 'all',
  renderDetails
}: {
  suppliers: readonly PegolottiSupplier[]
  initialSupplier?: PegolottiLiveSupplierId
  initialQuery?: string
  initialFilter?: PegolottiSupplierFilter
  renderDetails: (supplier: PegolottiSupplier) => ReactNode
}): React.JSX.Element {
  const [query, setQuery] = useState(initialQuery)
  const [filter, setFilter] = useState(initialFilter)
  const [selectedId, setSelectedId] = useState<PegolottiSupplierId | undefined>(initialSupplier)
  const onSupplierChanged = useContext(PegolottiBusinessWorkspace)?.onSupplierChanged

  const matches = pegolottiRecordSearch(query)
  const visible = suppliers
    .map((supplier) => ({ supplier, state: supplierState(supplier) }))
    .filter(
      ({ supplier, state }) =>
        matches(supplier.name) &&
        (filter === 'all' ||
          (filter === 'attention' && state.needsAttention) ||
          (filter === 'connected' && supplier.connectionStatus === 'connected') ||
          (filter === 'manual' &&
            !supplier.connectorArchived &&
            supplier.invoiceImport === 'manual') ||
          (filter === 'archived' && supplier.connectorArchived))
    )
  const selected = visible.find(({ supplier }) => supplier.id === selectedId) ?? visible[0]
  const currentSupplierId = selected?.supplier.id
  const previousSupplier = useRef(currentSupplierId)
  useEffect(() => {
    if (previousSupplier.current && previousSupplier.current !== currentSupplierId) {
      onSupplierChanged?.()
    }
    previousSupplier.current = currentSupplierId
  }, [currentSupplierId, onSupplierChanged])

  const filters = (
    <div className="flex flex-wrap items-center gap-2 @3xl/pego:flex-col @3xl/pego:items-stretch">
      <div className="relative min-w-0 grow basis-40 @3xl/pego:basis-auto">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          className="pl-9"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Rechercher un fournisseur"
          placeholder="Rechercher…"
        />
      </div>
      <Select
        value={filter}
        onValueChange={(value) => {
          const nextFilter = supplierFilters.find((option) => option.value === value)
          if (nextFilter) {
            setFilter(nextFilter.value)
          }
        }}
      >
        <SelectTrigger
          aria-label="Filtrer les fournisseurs par état"
          className="max-w-full @3xl/pego:w-full"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {supplierFilters.map(({ value, label }) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
  return (
    <section aria-label="Comptes fournisseurs">
      {selected ? (
        <Tabs
          orientation="vertical"
          value={selected.supplier.id}
          onValueChange={(value) => {
            const next = visible.find(({ supplier }) => supplier.id === value)
            if (next) {
              setSelectedId(next.supplier.id)
            }
          }}
          className="grid items-start gap-4 @3xl/pego:grid-cols-[13rem_minmax(0,1fr)] @5xl/pego:grid-cols-[17rem_minmax(0,1fr)]"
        >
          <Card className="min-w-0 gap-0 border-border p-3 shadow-xs">
            {filters}
            <p className="px-2 pt-4 pb-2 text-xs font-medium text-muted-foreground">
              {visible.length} fournisseur{visible.length === 1 ? '' : 's'}
            </p>
            <TabsList
              aria-label="Choisir un fournisseur"
              className="w-full items-stretch gap-1 rounded-none bg-transparent p-0"
            >
              {visible.map(({ supplier, state }) => (
                <TabsTrigger
                  key={supplier.id}
                  value={supplier.id}
                  data-current={supplier.id === selected.supplier.id}
                  className="h-auto min-h-14 justify-start gap-3 px-2.5 py-2.5 text-left text-foreground hover:bg-accent data-[state=active]:border-border data-[state=active]:bg-accent dark:data-[state=active]:border-border dark:data-[state=active]:bg-accent"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted">
                    <Store aria-hidden="true" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                    <span className="w-full font-semibold wrap-anywhere whitespace-normal text-foreground">
                      {supplier.name}
                    </span>
                    <Badge
                      variant={state.variant}
                      className={cn(
                        state.verified &&
                          'border-status-success-border bg-status-success-background text-status-success'
                      )}
                    >
                      {state.verified && <Check aria-hidden="true" />}
                      {state.label}
                    </Badge>
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                </TabsTrigger>
              ))}
            </TabsList>
          </Card>
          {visible.map(({ supplier }) => (
            <TabsContent key={supplier.id} value={supplier.id} className="min-w-0 space-y-4">
              {supplier.id === selected.supplier.id && renderDetails(supplier)}
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        <Card size="sm" className="p-4">
          {filters}
          <p role="status" className="text-sm text-muted-foreground">
            {suppliers.length === 0
              ? 'Aucun fournisseur disponible.'
              : 'Aucun fournisseur ne correspond aux filtres.'}
          </p>
          {suppliers.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setQuery('')
                setFilter('all')
              }}
            >
              Effacer les filtres
            </Button>
          )}
        </Card>
      )}
    </section>
  )
}

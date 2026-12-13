import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiCatalogueGraph } from '../../../../../shared/pegolotti-catalogue-graph'

const pageSize = 200

export function CatalogueGraphResults({
  graph,
  results,
  filtering,
  supplierName,
  onSelect
}: {
  graph: PegolottiCatalogueGraph
  results: readonly number[]
  filtering: boolean
  supplierName: (supplierId: string) => string
  onSelect: (node: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [shown, setShown] = useState(pageSize)
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2">
      <h2 className="text-xs font-medium text-muted-foreground">
        {filtering
          ? t('pegolotti.catalogueGraph.matches', '{{value0}} of {{value1}} products', {
              value0: results.length.toLocaleString('fr-FR'),
              value1: graph.nodes.length.toLocaleString('fr-FR')
            })
          : t('pegolotti.catalogueGraph.allProducts', 'All products ({{value0}})', {
              value0: graph.nodes.length.toLocaleString('fr-FR')
            })}
      </h2>
      <ul className="scrollbar-sleek -mx-1 min-h-0 flex-1 overflow-auto">
        {results.slice(0, shown).map((node) => (
          <li key={node}>
            <button
              type="button"
              className="flex w-full flex-col rounded-md px-1 py-1.5 text-left hover:bg-accent"
              onClick={() => onSelect(node)}
            >
              <span className="text-xs break-words">{graph.nodes[node]!.name}</span>
              <span className="truncate text-[11px] text-muted-foreground">
                {supplierName(graph.nodes[node]!.supplierId)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {results.length > shown && (
        <Button type="button" variant="ghost" size="sm" onClick={() => setShown(shown + pageSize)}>
          {t('pegolotti.catalogueGraph.showMore', 'Show {{value0}} more', {
            value0: Math.min(pageSize, results.length - shown)
          })}
        </Button>
      )}
    </section>
  )
}

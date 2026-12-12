import { PackageOpen, X } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  PegolottiCatalogueGraph,
  PegolottiCatalogueGraphLinkKind
} from '../../../../../shared/pegolotti-catalogue-graph'
import { formatPegolottiAmount, formatPegolottiUnitPrice } from '../pegolotti-format'
import { catalogueGraphNeighbours, catalogueGraphUnitPrice } from './catalogue-graph-view'

export function catalogueLinkKindLabel(t: Translate, kind: PegolottiCatalogueGraphLinkKind) {
  return {
    same: t('pegolotti.catalogueGraph.kind.same', 'Same product'),
    equivalent: t('pegolotti.catalogueGraph.kind.equivalent', 'Equivalent'),
    substitute: t('pegolotti.catalogueGraph.kind.substitute', 'Substitute'),
    family: t('pegolotti.catalogueGraph.kind.family', 'Same family')
  }[kind]
}

function unitLabel(t: Translate, unit: 'kg' | 'l' | 'piece'): string {
  return unit === 'piece' ? t('pegolotti.catalogueGraph.unit.piece', 'unit') : unit.toUpperCase()
}

export function CatalogueGraphProductPanel({
  graph,
  node,
  supplierName,
  onSelect
}: {
  graph: PegolottiCatalogueGraph
  node: number
  supplierName: (supplierId: string) => string
  onSelect: (node: number | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const product = graph.nodes[node]!
  const unitPrice = catalogueGraphUnitPrice(product)
  const facts: [string, string | null][] = [
    [t('pegolotti.catalogueGraph.supplier', 'Supplier'), supplierName(product.supplierId)],
    [t('pegolotti.catalogueGraph.brand', 'Brand'), product.brand],
    [t('pegolotti.catalogueGraph.category', 'Category'), product.category],
    [t('pegolotti.catalogueGraph.reference', 'Reference'), product.reference],
    [t('pegolotti.catalogueGraph.gtin', 'EAN'), product.gtin],
    [
      t('pegolotti.catalogueGraph.price', 'Price'),
      product.amountCents === null
        ? null
        : `${formatPegolottiAmount(product.amountCents)} ${product.taxBasis ?? ''}`.trim()
    ],
    [
      t('pegolotti.catalogueGraph.content', 'Pack content'),
      product.content
        ? `${product.content.amount.toLocaleString('fr-FR')} ${unitLabel(t, product.content.unit)}`
        : null
    ],
    [
      t('pegolotti.catalogueGraph.unitPrice', 'Unit price'),
      unitPrice
        ? `${formatPegolottiUnitPrice(unitPrice.cents * 10_000)} / ${unitLabel(t, unitPrice.unit)}`
        : null
    ]
  ]
  const neighbours = catalogueGraphNeighbours(graph, node)
  return (
    <section className="flex min-h-0 flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-sm font-semibold break-words">{product.name}</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('pegolotti.catalogueGraph.close', 'Close the product sheet')}
          onClick={() => onSelect(null)}
        >
          <X />
        </Button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {facts
          .filter((fact): fact is [string, string] => Boolean(fact[1]))
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
      </dl>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() =>
          requestPegolottiNavigation({
            destination: 'catalogue',
            supplierId: product.supplierId,
            productId: product.productId
          })
        }
      >
        <PackageOpen />
        {t('pegolotti.catalogueGraph.openInCatalogue', 'Open in the catalogue')}
      </Button>
      <h3 className="text-xs font-medium text-muted-foreground">
        {t('pegolotti.catalogueGraph.neighbours', 'Similar products ({{value0}})', {
          value0: neighbours.length
        })}
      </h3>
      <ul className="scrollbar-sleek -mx-1 min-h-0 flex-1 overflow-auto">
        {neighbours.map(({ node: other, edge }) => (
          <li key={other}>
            <button
              type="button"
              className="flex w-full flex-col gap-0.5 rounded-md px-1 py-1.5 text-left hover:bg-accent"
              onClick={() => onSelect(other)}
            >
              <span className="text-xs break-words">{graph.nodes[other]!.name}</span>
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Badge variant="outline">{catalogueLinkKindLabel(t, edge.kind)}</Badge>
                {Math.round(edge.score * 100)} %
                <span className="truncate">· {supplierName(graph.nodes[other]!.supplierId)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

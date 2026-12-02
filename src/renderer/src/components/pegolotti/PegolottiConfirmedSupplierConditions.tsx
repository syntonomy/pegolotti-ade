import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type {
  PegolottiCommercialContractSource,
  PegolottiConfirmedCommercialConditions,
  PegolottiDeclaredCommercialConditions
} from '../../../../shared/pegolotti-declared-commercial-conditions'
import { formatPegolottiDate, formatPegolottiDeclaredAnnualRebate } from './pegolotti-format'

export function ContractSource({ source }: { source: PegolottiCommercialContractSource }) {
  return (
    <p className="text-xs text-muted-foreground wrap-anywhere">
      {source.fileName} · Contrat importé le {formatPegolottiDate(source.importedAt)}
      {source.edited && ' · Texte revu'}
      {source.pages !== undefined &&
        source.textPageCount !== undefined &&
        source.textPageCount < source.pages &&
        ` · Texte extrait de ${source.textPageCount} page(s) sur ${source.pages}. Vérifie les autres pages dans le contrat.`}
    </p>
  )
}

function ConfirmedRules({ version }: { version: PegolottiConfirmedCommercialConditions }) {
  return (
    <>
      <p className="whitespace-pre-wrap wrap-anywhere">{version.summary}</p>
      <p className="text-sm text-muted-foreground">
        {formatPegolottiDeclaredAnnualRebate(version.annualRebate)}
      </p>
      {version.paymentDays !== undefined && (
        <p className="text-sm text-muted-foreground">
          Délai de paiement · {version.paymentDays} jour(s)
        </p>
      )}
      {version.source && <ContractSource source={version.source} />}
      {version.amendment && (
        <p className="text-xs text-muted-foreground">
          Avenant partiel · {version.amendment.retainedRuleIds.length} règle(s) conservée(s).
        </p>
      )}
      {version.documents
        ?.slice(0, -1)
        .map(
          (document, index) =>
            document.source && (
              <ContractSource key={document.versionId ?? index} source={document.source} />
            )
        )}
      {version.effectiveFrom && (
        <p className="text-xs text-muted-foreground">
          Date d’effet · {formatPegolottiDate(version.effectiveFrom)}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Confirmées le {formatPegolottiDate(version.activatedAt)}
      </p>
    </>
  )
}

function VersionDetails({
  version,
  label
}: {
  version: PegolottiConfirmedCommercialConditions
  label: string
}) {
  return (
    <Collapsible className="rounded-md border border-border">
      <CollapsibleTrigger variant="summary" className="justify-start">
        <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
        {label}
        {version.example && <Badge variant="warning">Exemple de test</Badge>}
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 px-3 pb-3">
        <ConfirmedRules version={version} />
        <h4 className="text-sm font-medium">Texte confirmé</h4>
        <p className="max-h-64 overflow-y-auto whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground">
          {version.text}
        </p>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function PegolottiConfirmedSupplierConditions({
  active,
  history,
  scheduled
}: Pick<PegolottiDeclaredCommercialConditions, 'active' | 'history' | 'scheduled'>) {
  return (
    <>
      {active && (
        <div className="space-y-1 rounded-md border border-border px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">Conditions en vigueur</h3>
            {active.example && <Badge variant="warning">Exemple de test</Badge>}
          </div>
          <ConfirmedRules version={active} />
        </div>
      )}
      {scheduled && scheduled.length > 0 && (
        <section className="space-y-2 rounded-md border border-border px-3 py-2">
          <h3 className="font-semibold">Conditions à venir</h3>
          {scheduled.map(
            (version) =>
              version.effectiveFrom && (
                <VersionDetails
                  key={version.versionId}
                  version={version}
                  label={`Prévues le ${formatPegolottiDate(version.effectiveFrom)}`}
                />
              )
          )}
        </section>
      )}
      {history && history.length > 0 && (
        <Collapsible className="rounded-md border border-border">
          <CollapsibleTrigger variant="summary" className="justify-start">
            <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
            Dernières versions des conditions d’achat
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-2 px-3 pb-3">
            {history.map((version) => (
              <VersionDetails
                key={version.versionId ?? version.sequence}
                version={version}
                label={`Remplacées le ${formatPegolottiDate(version.supersededAt)}`}
              />
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </>
  )
}

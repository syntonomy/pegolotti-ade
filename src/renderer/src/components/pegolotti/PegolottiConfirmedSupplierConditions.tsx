import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type {
  PegolottiCommercialContractSource,
  PegolottiConfirmedCommercialConditions,
  PegolottiDeclaredCommercialConditions
} from '../../../../shared/pegolotti-declared-commercial-conditions'
import { formatPegolottiDate, formatPegolottiDeclaredAnnualRebate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

export function ContractSource({ source }: { source: PegolottiCommercialContractSource }) {
  const t = useTranslate()
  return (
    <p className="text-xs text-muted-foreground wrap-anywhere">
      {source.fileName} {t('pegolotti.suppliers.d4ab17447052', '· Agreement imported on')}{' '}
      {formatPegolottiDate(source.importedAt)}
      {source.edited && t('pegolotti.suppliers.7d67648c13fd', ' · Reviewed text')}
      {source.pages !== undefined &&
        source.textPageCount !== undefined &&
        source.textPageCount < source.pages &&
        t(
          'pegolotti.suppliers.29129b7f9c70',
          ' · Text extracted from {{value0}} of {{value1}} pages. Check the remaining pages in the agreement.',
          { value0: source.textPageCount, value1: source.pages }
        )}
    </p>
  )
}

function ConfirmedRules({ version }: { version: PegolottiConfirmedCommercialConditions }) {
  const t = useTranslate()
  return (
    <>
      <p className="whitespace-pre-wrap wrap-anywhere">{version.summary}</p>
      <p className="text-sm text-muted-foreground">
        {formatPegolottiDeclaredAnnualRebate(version.annualRebate)}
      </p>
      {version.paymentDays !== undefined && (
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.suppliers.4c22b1e91d5a', 'Payment period ·')} {version.paymentDays}{' '}
          {t('pegolotti.suppliers.3d2058bb98de', 'day(s)')}
        </p>
      )}
      {version.source && <ContractSource source={version.source} />}
      {version.amendment && (
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.suppliers.d539fec1a04e', 'Partial amendment ·')}{' '}
          {version.amendment.retainedRuleIds.length}{' '}
          {t('pegolotti.suppliers.bc6ae22a1d7a', 'rule(s) preserved.')}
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
          {t('pegolotti.suppliers.09ecb016f782', 'Effective date ·')}{' '}
          {formatPegolottiDate(version.effectiveFrom)}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {t('pegolotti.suppliers.5ae1c4270805', 'Confirmed on')}{' '}
        {formatPegolottiDate(version.activatedAt)}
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
  const t = useTranslate()
  return (
    <Collapsible className="rounded-md border border-border">
      <CollapsibleTrigger variant="summary" className="justify-start">
        <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
        {label}
        {version.example && (
          <Badge variant="warning">{t('pegolotti.suppliers.0da02067b911', 'Test example')}</Badge>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 px-3 pb-3">
        <ConfirmedRules version={version} />
        <h4 className="text-sm font-medium">
          {t('pegolotti.suppliers.47dba33692cb', 'Confirmed text')}
        </h4>
        <p className="scrollbar-sleek max-h-64 overflow-y-auto whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground">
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
  const t = useTranslate()
  return (
    <>
      {active && (
        <div className="space-y-1 rounded-md border border-border px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">
              {t('pegolotti.suppliers.3cebbf1fb4d9', 'Current terms')}
            </h3>
            {active.example && (
              <Badge variant="warning">
                {t('pegolotti.suppliers.0da02067b911', 'Test example')}
              </Badge>
            )}
          </div>
          <ConfirmedRules version={active} />
        </div>
      )}
      {scheduled && scheduled.length > 0 && (
        <section className="space-y-2 rounded-md border border-border px-3 py-2">
          <h3 className="font-semibold">
            {t('pegolotti.suppliers.80787a7f5391', 'Upcoming terms')}
          </h3>
          {scheduled.map(
            (version) =>
              version.effectiveFrom && (
                <VersionDetails
                  key={version.versionId}
                  version={version}
                  label={t('pegolotti.suppliers.bfdfc4759af3', 'Scheduled for {{value0}}', {
                    value0: formatPegolottiDate(version.effectiveFrom)
                  })}
                />
              )
          )}
        </section>
      )}
      {history && history.length > 0 && (
        <Collapsible className="rounded-md border border-border">
          <CollapsibleTrigger variant="summary" className="justify-start">
            <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
            {t('pegolotti.suppliers.63380a49c5f0', 'Latest purchase terms versions')}
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-2 px-3 pb-3">
            {history.map((version) => (
              <VersionDetails
                key={version.versionId ?? version.sequence}
                version={version}
                label={t('pegolotti.suppliers.e943d82e2b85', 'Replaced on {{value0}}', {
                  value0: formatPegolottiDate(version.supersededAt)
                })}
              />
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </>
  )
}

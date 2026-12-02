import {
  Activity,
  Bot,
  BookOpen,
  Boxes,
  ChartColumn,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardList,
  FileText,
  FolderOpen,
  GraduationCap,
  Inbox,
  ListTodo,
  MessageCircle,
  PackageOpen,
  PanelsTopLeft,
  Plug2,
  Plus,
  Puzzle,
  Receipt,
  ReceiptText,
  ScrollText,
  Settings,
  ShoppingBasket,
  Smartphone,
  Store,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon
} from 'lucide-react'
import type { ReactElement } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useAppStore } from '@/store'
import {
  allowsPegolottiCommercialRoute,
  type PegolottiCommercialAccess
} from '@/app-shell/use-pegolotti-commercial-modules'
import {
  shouldShowAutomationsButton,
  shouldShowMobileButton
} from '@/app-shell/sidebar-shortcut-visibility'
import { PegolottiBrandMark } from './PegolottiBrandMark'
import { usePegolottiDiscoveryUnread } from './use-pegolotti-discovery-unread'
import {
  PEGOLOTTI_BUSINESS_PAGES,
  type PegolottiBusinessRoute
} from '../../../../../shared/pegolotti-business-modules'
import './pegolotti-shell.css'

export type PegolottiRoute =
  | PegolottiBusinessRoute
  | 'assistant'
  | 'agents'
  | 'workspaces'
  | 'automations'
  | 'tasks'
  | 'skills'
  | 'artifacts'
  | 'activity'
  | 'settings'
  | 'space'
  | 'mobile'
  | 'extensions'

type NavigationItem = { route: PegolottiRoute; label: string; Icon: LucideIcon }

const businessRouteIcons: Record<PegolottiBusinessRoute, LucideIcon> = {
  suppliers: Store,
  catalogue: PackageOpen,
  store: Boxes,
  preparation: ShoppingBasket,
  'supplier-discovery': Inbox,
  recipes: BookOpen,
  pos: Receipt,
  stocks: Boxes,
  treasury: Wallet,
  prices: ChartNoAxesCombined,
  orders: ClipboardList,
  invoices: ReceiptText,
  statistics: ChartColumn,
  logs: ScrollText,
  connections: Plug2,
  formation: GraduationCap
}

const businessRoutes = PEGOLOTTI_BUSINESS_PAGES.map(({ route, title }) => ({
  route,
  label: title,
  Icon: businessRouteIcons[route]
}))

const workspaceRoutes: NavigationItem[] = [
  { route: 'agents', label: 'Équipe', Icon: Bot },
  { route: 'workspaces', label: 'Espaces de travail', Icon: FolderOpen },
  { route: 'automations', label: 'Automatisations', Icon: Zap },
  { route: 'tasks', label: 'Tâches', Icon: ListTodo }
]

const toolsRoutes: NavigationItem[] = [
  { route: 'activity', label: 'Activité', Icon: Activity },
  { route: 'skills', label: 'Compétences', Icon: PackageOpen },
  { route: 'artifacts', label: 'Artefacts', Icon: FileText },
  { route: 'space', label: 'Espace partagé', Icon: PanelsTopLeft },
  { route: 'mobile', label: 'Appareils mobiles', Icon: Smartphone }
]

function CompactLabel({
  compact,
  label,
  children
}: {
  compact: boolean
  label: string
  children: ReactElement
}): ReactElement {
  if (!compact) {
    return children
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

export function PegolottiNavigation({
  active,
  expertMode,
  commercialAccess,
  onNavigate,
  onCreateAgent,
  onOpenSettings
}: {
  active: PegolottiRoute
  expertMode: boolean
  commercialAccess?: PegolottiCommercialAccess
  onNavigate: (route: PegolottiRoute) => void
  onCreateAgent: () => void
  onOpenSettings: () => void
}): React.JSX.Element {
  const compact = useMediaQuery('(max-width: 880px)')
  const discoveryUnread = usePegolottiDiscoveryUnread(
    commercialAccess?.['supplier-discovery'] === true
  )
  const showMobile = useAppStore((state) => shouldShowMobileButton(state.settings))
  const showAutomations = useAppStore((state) => shouldShowAutomationsButton(state.settings))
  const showPublishedReports = useAppStore((state) =>
    Boolean(state.orcaProfileAuthStatus?.cloudSharing)
  )
  const visibleToolsRoutes = toolsRoutes.filter(
    ({ route }) =>
      (route !== 'mobile' || showMobile) && (route !== 'artifacts' || showPublishedReports)
  )
  const toolActive = visibleToolsRoutes.some((item) => item.route === active)
  const visibleWorkspaceRoutes = workspaceRoutes.filter(
    ({ route }) => (route !== 'tasks' || expertMode) && (route !== 'automations' || showAutomations)
  )
  const createLabel = expertMode ? 'Nouvel agent' : 'Créer un assistant'

  function navigationItem({ route, label: name, Icon }: NavigationItem): React.JSX.Element {
    const label = !expertMode && route === 'workspaces' ? 'Missions' : name
    const unread = route === 'supplier-discovery' ? discoveryUnread : 0
    const selected = active === route
    return (
      <li key={route}>
        <CompactLabel compact={compact} label={label}>
          <Button
            type="button"
            variant="ghost"
            className="pegolotti-navigation-row"
            aria-label={unread ? `${label} · ${unread} non lues` : label}
            aria-current={selected ? 'page' : undefined}
            data-current={selected}
            onClick={() => onNavigate(route)}
          >
            <Icon aria-hidden="true" />
            <span className="pegolotti-navigation-label">{label}</span>
            {!compact && unread > 0 && (
              <span
                aria-hidden="true"
                className="ml-auto rounded-full bg-sidebar-accent px-1.5 text-xs tabular-nums text-sidebar-accent-foreground data-[current=true]:bg-background"
                data-current={selected}
              >
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </Button>
        </CompactLabel>
      </li>
    )
  }

  return (
    <nav aria-label="Navigation Pegolotti" className="pegolotti-navigation" data-compact={compact}>
      <div className="pegolotti-navigation-header">
        <div className="pegolotti-navigation-brand">
          <PegolottiBrandMark className="size-9" />
          <span className="sr-only">Pegolotti</span>
        </div>
        <CompactLabel compact={compact} label={createLabel}>
          <Button
            type="button"
            variant="outline"
            className="pegolotti-navigation-create"
            onClick={onCreateAgent}
            aria-label={createLabel}
          >
            <Plus aria-hidden="true" />
            <span className="pegolotti-navigation-label">{createLabel}</span>
          </Button>
        </CompactLabel>
      </div>
      <div className="pegolotti-navigation-scroll scrollbar-sleek">
        <ul className="pegolotti-navigation-list">
          {navigationItem({
            route: 'assistant',
            label: 'Assistant Pegolotti',
            Icon: MessageCircle
          })}
          {businessRoutes
            .filter(({ route }) => allowsPegolottiCommercialRoute(route, commercialAccess))
            .map(navigationItem)}
        </ul>
        <ul className="pegolotti-navigation-list">{visibleWorkspaceRoutes.map(navigationItem)}</ul>
      </div>
      <ul className="pegolotti-navigation-list pegolotti-navigation-footer">
        {navigationItem({ route: 'extensions', label: 'Extensions', Icon: Puzzle })}
        {expertMode && (
          <li>
            <DropdownMenu modal={false}>
              <CompactLabel compact={compact} label="Outils">
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="pegolotti-navigation-row"
                    aria-label="Outils"
                    data-current={toolActive}
                  >
                    <Wrench aria-hidden="true" />
                    <span className="pegolotti-navigation-label">Outils</span>
                    <ChevronRight
                      aria-hidden="true"
                      className="pegolotti-navigation-label ml-auto size-3"
                    />
                  </Button>
                </DropdownMenuTrigger>
              </CompactLabel>
              <DropdownMenuContent side="right" align="end" sideOffset={8}>
                {visibleToolsRoutes.map(({ route, label, Icon }) => (
                  <DropdownMenuItem
                    key={route}
                    aria-current={active === route ? 'page' : undefined}
                    onSelect={() => onNavigate(route)}
                  >
                    <Icon aria-hidden="true" />
                    {label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        )}
        <li>
          <CompactLabel compact={compact} label="Paramètres">
            <Button
              type="button"
              variant="ghost"
              className="pegolotti-navigation-row"
              aria-label="Paramètres"
              aria-current={active === 'settings' ? 'page' : undefined}
              data-current={active === 'settings'}
              onClick={onOpenSettings}
            >
              <Settings aria-hidden="true" />
              <span className="pegolotti-navigation-label">Paramètres</span>
            </Button>
          </CompactLabel>
        </li>
      </ul>
    </nav>
  )
}

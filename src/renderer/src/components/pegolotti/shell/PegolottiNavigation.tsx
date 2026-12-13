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
  LayoutDashboard,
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
import { usePegolottiOwnerAttentionCount } from '../use-pegolotti-owner-attention'
import {
  PEGOLOTTI_BUSINESS_PAGES,
  type PegolottiBusinessRoute
} from '../../../../../shared/pegolotti-business-modules'

import { useTranslate } from '@/i18n/use-translate'
import { pegolottiBusinessPageTitles } from '@/lib/pegolotti-business-page-titles'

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
  overview: LayoutDashboard,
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

const businessRoutes = PEGOLOTTI_BUSINESS_PAGES.map(({ route }) => ({
  route,
  Icon: businessRouteIcons[route]
}))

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
  const t = useTranslate()
  const pageTitles = pegolottiBusinessPageTitles(t)
  const toolsRoutes: NavigationItem[] = [
    {
      route: 'activity',
      label: t('pegolotti.desktop.f385bb37b99c', 'Activity'),
      Icon: Activity
    },
    {
      route: 'skills',
      label: t('pegolotti.desktop.91d280b75a18', 'Skills'),
      Icon: PackageOpen
    },
    {
      route: 'artifacts',
      label: t('pegolotti.desktop.cfcbee0f77bf', 'Artifacts'),
      Icon: FileText
    },
    {
      route: 'space',
      label: t('pegolotti.desktop.af8b37021c9b', 'Shared workspace'),
      Icon: PanelsTopLeft
    },
    {
      route: 'mobile',
      label: t('pegolotti.desktop.c6b54051c981', 'Mobile devices'),
      Icon: Smartphone
    }
  ]
  const workspaceRoutes: NavigationItem[] = [
    {
      route: 'agents',
      label: t('pegolotti.desktop.22dfb046293a', 'Team'),
      Icon: Bot
    },
    {
      route: 'workspaces',
      label: t('pegolotti.desktop.2d88d5e7a1c8', 'Workspaces'),
      Icon: FolderOpen
    },
    {
      route: 'automations',
      label: t('pegolotti.desktop.3c978a5bed52', 'Automations'),
      Icon: Zap
    },
    {
      route: 'tasks',
      label: t('pegolotti.desktop.d04f2bb8f99f', 'Tasks'),
      Icon: ListTodo
    }
  ]
  const compact = useMediaQuery('(max-width: 880px)')
  const discoveryUnread = usePegolottiDiscoveryUnread(
    commercialAccess?.['supplier-discovery'] === true
  )
  const ownerAttention = usePegolottiOwnerAttentionCount()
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
  const createLabel = expertMode
    ? t('pegolotti.navigation.newAgent', 'New agent')
    : t('pegolotti.navigation.createAssistant', 'Create an assistant')

  function navigationItem({ route, label: name, Icon }: NavigationItem): React.JSX.Element {
    const label = !expertMode && route === 'workspaces' ? 'Missions' : name
    const unread =
      route === 'supplier-discovery' ? discoveryUnread : route === 'overview' ? ownerAttention : 0
    const selected = active === route
    return (
      <li key={route}>
        <CompactLabel compact={compact} label={label}>
          <Button
            type="button"
            variant="ghost"
            className="pegolotti-navigation-row"
            aria-label={
              !unread
                ? label
                : route === 'overview'
                  ? t(
                      'pegolotti.overview.navigationWaiting',
                      '{{value0}} · {{value1}} waiting for you',
                      {
                        value0: label,
                        value1: unread
                      }
                    )
                  : t('pegolotti.desktop.28076547c14b', '{{value0}} · {{value1}} unread', {
                      value0: label,
                      value1: unread
                    })
            }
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
    <nav
      aria-label={t('pegolotti.desktop.360b21d2584e', 'Pegolotti navigation')}
      className="pegolotti-navigation"
      data-compact={compact}
    >
      <div className="pegolotti-navigation-header">
        <div className="pegolotti-navigation-brand">
          <PegolottiBrandMark className="size-9" />
          <span className="sr-only">{t('pegolotti.desktop.cabf8713d3db', 'Pegolotti')}</span>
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
            label: t('pegolotti.desktop.785f507ca89d', 'Pegolotti assistant'),
            Icon: MessageCircle
          })}
          {businessRoutes
            .filter(({ route }) => allowsPegolottiCommercialRoute(route, commercialAccess))
            .map((item) => ({ ...item, label: pageTitles[item.route] }))
            .map(navigationItem)}
        </ul>
        <ul className="pegolotti-navigation-list">{visibleWorkspaceRoutes.map(navigationItem)}</ul>
      </div>
      <ul className="pegolotti-navigation-list pegolotti-navigation-footer">
        {navigationItem({
          route: 'extensions',
          label: t('pegolotti.desktop.daadda85a189', 'Extensions'),
          Icon: Puzzle
        })}
        {expertMode && (
          <li>
            <DropdownMenu modal={false}>
              <CompactLabel compact={compact} label={t('pegolotti.desktop.f9e0313a8ee8', 'Tools')}>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="pegolotti-navigation-row"
                    aria-label={t('pegolotti.desktop.f9e0313a8ee8', 'Tools')}
                    data-current={toolActive}
                  >
                    <Wrench aria-hidden="true" />
                    <span className="pegolotti-navigation-label">
                      {t('pegolotti.desktop.f9e0313a8ee8', 'Tools')}
                    </span>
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
          <CompactLabel compact={compact} label={t('pegolotti.desktop.935a52e205a9', 'Settings')}>
            <Button
              type="button"
              variant="ghost"
              className="pegolotti-navigation-row"
              aria-label={t('pegolotti.desktop.935a52e205a9', 'Settings')}
              aria-current={active === 'settings' ? 'page' : undefined}
              data-current={active === 'settings'}
              onClick={onOpenSettings}
            >
              <Settings aria-hidden="true" />
              <span className="pegolotti-navigation-label">
                {t('pegolotti.desktop.935a52e205a9', 'Settings')}
              </span>
            </Button>
          </CompactLabel>
        </li>
      </ul>
    </nav>
  )
}

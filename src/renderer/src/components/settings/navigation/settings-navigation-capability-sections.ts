import { LinearIcon } from '@/components/icons/LinearIcon'
import {
  getAccountsCodexSearchEntries,
  getAccountsPaneSearchEntries
} from '@/components/settings/accounts/accounts-search'
import { getAgentsPaneSearchEntries } from '@/components/settings/agents/agents-search'
import { getComputerUsePaneSearchEntries } from '@/components/settings/computer-use/computer-use-search'
import { getGeneralPaneSearchEntries } from '@/components/settings/general/general-search'
import { getIntegrationsPaneSearchEntries } from '@/components/settings/integrations/integrations-search'
import { getLinearAgentSkillPaneSearchEntries } from '@/components/settings/skills/linear/linear-agent-skill-search'
import { getMobileSettingsPaneSearchEntries } from '@/components/settings/mobile/mobile-settings-search'
import { getOrcaAccountSettingsSearchEntries } from '@/components/settings/accounts/orca/orca-account-settings-search'
import { OrcaLogoSettingsIcon } from '@/components/settings/page/orca-logo-settings-icon'
import { getOrchestrationPaneSearchEntries } from '@/components/settings/orchestration/orchestration-search'
import { getVoicePaneSearchEntries } from '@/components/settings/voice/voice-pane-search'
import { getWorkspaceCleanupSettingsSearchEntries } from '@/components/settings/workspace-cleanup/workspace-cleanup-settings-search'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsNavSection } from '@/components/settings/navigation/settings-navigation-types'
import {
  Blocks,
  Bot,
  BrushCleaning,
  CircleUserRound,
  Mic,
  MousePointerClick,
  Network,
  SlidersHorizontal,
  Smartphone,
  UserCog
} from 'lucide-react'
import type { SettingsNavigationBuildOptions } from './settings-navigation-build-options'
import { isMacAppStoreBuild } from '../../../../../shared/mac-app-store'

export function buildCapabilitySettingsSections(
  {
    isLocalWindowsHost,
    isWebClient,
    isLinearConnected,
    pegolottiGuided
  }: SettingsNavigationBuildOptions,
  t: Translate = translate
): SettingsNavSection[] {
  const showDesktopOnlySettings = !isWebClient
  return [
    {
      id: 'agents',
      title: t('auto.hooks.useSettingsNavigationMetadata.b49abbd2f7', 'Agents'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.4121f7a0a2',
        'Manage AI agents, set a default, and customize commands.'
      ),
      icon: Bot,
      searchEntries: getAgentsPaneSearchEntries({
        includeAgentAwake: !isWebClient,
        includeAgentChatChoice: !isWebClient,
        includeAgentRuntime: isLocalWindowsHost,
        includeAgentWorkspaceTrust: !isWebClient,
        includeDeleteAgentHistory: !isWebClient,
        includeCodexTerminalServerIsolation: !isWebClient
      }),
      group: 'capabilities'
    },
    {
      id: 'accounts',
      title: pegolottiGuided
        ? t('settings.pegolotti.chatgpt.title', 'ChatGPT account')
        : t('auto.hooks.useSettingsNavigationMetadata.f70ac54d38', 'AI Provider Accounts'),
      description: pegolottiGuided
        ? t(
            'settings.pegolotti.chatgpt.description',
            'Manage the account used by the Pegolotti assistant. Data sharing permission is managed in the assistant.'
          )
        : t(
            'auto.hooks.useSettingsNavigationMetadata.b1c2f8b0ac',
            'Optional account switching and usage setup for Claude, Codex, Gemini, OpenCode Go, MiniMax, and Grok.'
          ),
      icon: UserCog,
      searchEntries: pegolottiGuided
        ? getAccountsCodexSearchEntries()
        : getAccountsPaneSearchEntries(),
      group: 'capabilities',
      badge: pegolottiGuided
        ? undefined
        : t('auto.hooks.useSettingsNavigationMetadata.7c79d3b7bf', 'Optional')
    },
    {
      id: 'orchestration',
      title: t('auto.hooks.useSettingsNavigationMetadata.58a868e8e4', 'Orchestration'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.cd50cec5d7',
        'Coordinate multiple coding agents through Orca.'
      ),
      icon: Network,
      searchEntries: getOrchestrationPaneSearchEntries({
        includeLocalRuntimeSettings: !isWebClient
      }),
      group: 'capabilities'
    },
    // Expose only with connected Linear; its skill needs linked provider capability.
    ...(isLinearConnected
      ? [
          {
            id: 'linear',
            title: t('auto.hooks.useSettingsNavigationMetadata.linearTitle', 'Linear'),
            description: t(
              'auto.hooks.useSettingsNavigationMetadata.linearDescription',
              'How Linear works in Orca, setup checklist, agent skill, and example prompts.'
            ),
            icon: LinearIcon,
            searchEntries: getLinearAgentSkillPaneSearchEntries(),
            group: 'capabilities'
          }
        ]
      : []),
    ...(showDesktopOnlySettings
      ? [
          ...(!isMacAppStoreBuild
            ? [
                {
                  id: 'computer-use',
                  title: t('auto.hooks.useSettingsNavigationMetadata.b35e92364b', 'Computer Use'),
                  description: t(
                    'auto.hooks.useSettingsNavigationMetadata.0059bd17f3',
                    'Enable agents to control any app on your computer.'
                  ),
                  icon: MousePointerClick,
                  searchEntries: getComputerUsePaneSearchEntries(),
                  group: 'capabilities'
                }
              ]
            : []),
          {
            id: 'voice',
            title: t('auto.hooks.useSettingsNavigationMetadata.6a50cdcd7c', 'Voice'),
            description: t(
              'auto.hooks.useSettingsNavigationMetadata.8ac3de82f5',
              'Local speech-to-text dictation with on-device models.'
            ),
            icon: Mic,
            searchEntries: getVoicePaneSearchEntries(),
            group: 'capabilities'
          }
        ]
      : [])
  ]
}

export function buildSetupSettingsSections(
  { isLocalWindowsHost, isWebClient, isPegolotti, pegolottiGuided }: SettingsNavigationBuildOptions,
  t: Translate = translate
): SettingsNavSection[] {
  const showDesktopOnlySettings = !isWebClient
  return [
    ...(showDesktopOnlySettings && !isPegolotti
      ? [
          {
            id: 'orca-account',
            title: t('auto.components.settings.orcaAccount.title', 'Orca Account'),
            description: t(
              'auto.components.settings.orcaAccount.description',
              'Share work instantly and reach your desktop from Orca Mobile wherever you are.'
            ),
            icon: CircleUserRound,
            searchEntries: getOrcaAccountSettingsSearchEntries(),
            group: 'setup'
          }
        ]
      : []),
    {
      id: 'setup-guide',
      title: t('auto.hooks.useSettingsNavigationMetadata.ded9e9032f', 'Onboarding checklist'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.5f32ac08f3',
        'Finish the onboarding checklist for core Orca workflows.'
      ),
      icon: OrcaLogoSettingsIcon,
      searchEntries: [
        {
          title: t('auto.hooks.useSettingsNavigationMetadata.ded9e9032f', 'Onboarding checklist'),
          description: t(
            'auto.hooks.useSettingsNavigationMetadata.17005c73d4',
            'Open the onboarding checklist for setup and milestone steps.'
          ),
          keywords: [
            t('auto.hooks.useSettingsNavigationMetadata.ea0b1bc7b8', 'setup guide'),
            t('auto.hooks.useSettingsNavigationMetadata.0505d0df29', 'get started with Orca'),
            t('auto.hooks.useSettingsNavigationMetadata.724c440e72', 'getting started')
          ]
        }
      ],
      group: 'setup'
    },
    {
      id: 'general',
      title: t('auto.hooks.useSettingsNavigationMetadata.13241992bd', 'General'),
      description: pegolottiGuided
        ? t(
            'settings.pegolotti.general.description',
            'App version, expert mode, and background collections.'
          )
        : t(
            'auto.hooks.useSettingsNavigationMetadata.2cd4ea75da',
            'Workspace defaults, app setup, and maintenance.'
          ),
      icon: SlidersHorizontal,
      searchEntries: getGeneralPaneSearchEntries({
        includeProjectRuntime: isLocalWindowsHost,
        isPegolotti,
        pegolottiGuided
      }),
      group: 'setup'
    },
    ...(showDesktopOnlySettings
      ? [
          {
            id: 'workspace-cleanup',
            title: t('components.settings.workspaceCleanup.title', 'Workspace Cleanup'),
            description: t(
              'components.settings.workspaceCleanup.description',
              "Remove workspaces you're done with. Before removing anything, Orca checks again for unsaved work."
            ),
            icon: BrushCleaning,
            searchEntries: getWorkspaceCleanupSettingsSearchEntries(),
            group: 'setup'
          }
        ]
      : []),
    {
      id: 'integrations',
      title: t('auto.hooks.useSettingsNavigationMetadata.2b043783ef', 'Integrations'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.33a5e1d597',
        'Connect GitHub, GitLab, Linear, and source-hosting services.'
      ),
      icon: Blocks,
      searchEntries: getIntegrationsPaneSearchEntries(),
      group: 'setup'
    },
    ...(showDesktopOnlySettings
      ? [
          {
            id: 'mobile',
            title: isPegolotti
              ? translate('pegolotti.settings.e472ddae317a', 'Web companion')
              : t('auto.hooks.useSettingsNavigationMetadata.1cd25673df', 'Mobile'),
            description: isPegolotti
              ? translate(
                  'pegolotti.settings.c0e6a4cde874',
                  'Pair or remove a device in Connections.'
                )
              : t(
                  'auto.hooks.useSettingsNavigationMetadata.95a1886d94',
                  'Control terminals and agents from your phone.'
                ),
            icon: Smartphone,
            searchEntries: isPegolotti
              ? [
                  {
                    title: translate('pegolotti.settings.70b76b47fb97', 'Pegolotti pairing'),
                    description: translate(
                      'pegolotti.settings.4fe798787972',
                      'Access Pegolotti from a browser on this computer.'
                    ),
                    keywords: [
                      translate('pegolotti.settings.f0e0e4d2ed8f', 'web'),
                      translate('pegolotti.settings.ca66eadbde81', 'browser'),
                      translate('pegolotti.settings.749717e3c282', 'pairing'),
                      translate('pegolotti.settings.7f7b9e928b7f', 'devices')
                    ]
                  }
                ]
              : getMobileSettingsPaneSearchEntries(),
            group: 'setup'
          }
        ]
      : [])
  ]
}

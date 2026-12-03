import { expect, it } from 'vitest'
import { buildTabCreateMenuOptions } from './tab-create-menu-options'

it.each([undefined, [{ label: 'Command Prompt', shell: 'cmd.exe' as const }]])(
  'retains document creation when interactive terminals are unavailable',
  (windowsShellEntries) => {
    const options = buildTabCreateMenuOptions({
      hasNewTerminal: false,
      hasNewBrowser: false,
      hasNewMarkdown: true,
      hasOpenMarkdown: false,
      hasSimulator: false,
      simulatorIsGoTo: false,
      terminalOnly: false,
      windowsShellEntries
    })
    expect(options.map((option) => option.kind)).toEqual(['new-markdown'])
  }
)

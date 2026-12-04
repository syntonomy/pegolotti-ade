import type { BrowserWindow, ContextMenuParams, MenuItemConstructorOptions } from 'electron'
import { translateMain } from '../../i18n/main-i18n'
import { createEditableContextMenuPopup } from './editable-context-menu-popup'

export function installNativeWebEditContextMenu(window: BrowserWindow): void {
  const contents = window.webContents
  const popup = createEditableContextMenuPopup(window, contents)
  contents.on('context-menu', (_event, params: ContextMenuParams) => {
    if (!params.isEditable || window.isDestroyed() || contents.isDestroyed()) {
      return
    }
    const flags = params.editFlags
    const template: MenuItemConstructorOptions[] = [
      { role: 'undo', label: translateMain('menu.undo', 'Undo'), enabled: flags.canUndo },
      { role: 'redo', label: translateMain('menu.redo', 'Redo'), enabled: flags.canRedo },
      { type: 'separator' },
      { role: 'cut', label: translateMain('menu.cut', 'Cut'), enabled: flags.canCut },
      { role: 'copy', label: translateMain('menu.copy', 'Copy'), enabled: flags.canCopy },
      { role: 'paste', label: translateMain('menu.paste', 'Paste'), enabled: flags.canPaste },
      { type: 'separator' },
      {
        role: 'selectAll',
        label: translateMain('menu.selectAll', 'Select All'),
        enabled: flags.canSelectAll
      }
    ]
    popup.open(template, params)
  })
  window.once('closed', () => popup.close())
}

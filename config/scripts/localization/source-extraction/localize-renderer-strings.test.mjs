import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createInstance } from 'i18next'
import ts from 'typescript-api'
import { expect, it } from 'vitest'
import { main } from './localize-renderer-strings.mjs'

it('preserves rendered token boundaries and distinct complete interpolated messages', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-localization-'))
  const file = join(root, 'src/renderer/src/Fixture.tsx')
  const catalog = join(root, 'src/renderer/src/i18n/locales/en.json')
  try {
    await mkdir(dirname(catalog), { recursive: true })
    await writeFile(catalog, '{}\n')
    await writeFile(
      file,
      [
        'export function Fixture({count}: {count:number}) { return <>',
        '<p>Alpha {count} Beta</p>',
        "<p>{' units'}{' '}{` units ${count}`}</p>",
        '<p>{`slot ${count} A`}/{`slot ${count} B`}</p>',
        '</> }'
      ].join('\n')
    )
    await main(root)
    const i18n = createInstance()
    await i18n.init({
      lng: 'en',
      resources: { en: { translation: JSON.parse(await readFile(catalog, 'utf8')) } },
      interpolation: { escapeValue: false },
      initAsync: false
    })
    const emitted = ts.transpileModule(await readFile(file, 'utf8'), {
      fileName: file,
      compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS }
    }).outputText
    const exports = {}
    runInNewContext(emitted, {
      exports,
      React,
      require: (specifier) => {
        if (specifier !== '@/i18n/i18n') {
          throw new Error(`Unexpected generated import: ${specifier}`)
        }
        return {
          translate: (key, fallback, options) => i18n.t(key, { defaultValue: fallback, ...options })
        }
      }
    })
    expect(renderToStaticMarkup(React.createElement(exports.Fixture, { count: 7 }))).toBe(
      '<p>Alpha 7 Beta</p><p> units  units 7</p><p>slot 7 A/slot 7 B</p>'
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile, mkdir, writeFile, copyFile, lstat } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { build } from 'esbuild'
import { zipSync, unzipSync } from 'fflate'
import { compile } from 'tailwindcss'

const root = resolve(import.meta.dirname, '../../..')
const source = join(root, 'extensions', 'pegolotti-browser')
const destination = resolve(
  process.argv[2] || join(root, '.build', 'pegolotti-browser-extension.noindex')
)
const sourceFromDestination = relative(destination, source)
if (!sourceFromDestination || !sourceFromDestination.startsWith('..')) {
  throw new Error('Choisissez un dossier de sortie distinct des sources.')
}
const unpacked = join(destination, 'unpacked')
await mkdir(unpacked, { recursive: true })

const sourceFiles = [
  'manifest.json',
  'background.js',
  'pairing.js',
  'supplier-tabs.js',
  'supplier-commands.js',
  'popup.html'
]
for (const name of sourceFiles) {
  await copyFile(join(source, name), join(unpacked, name))
}
const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'))
const keyFile = process.argv[3]
if (keyFile) {
  manifest.key = (await readFile(resolve(keyFile), 'utf8')).replace(/-----[^-]+-----|\s/g, '')
  if (!/^[A-Za-z0-9+/]+=*$/.test(manifest.key)) {
    throw new Error('Clé publique Chrome invalide.')
  }
  await writeFile(join(unpacked, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
}

await build({
  entryPoints: [join(source, 'popup.tsx')],
  outfile: join(unpacked, 'popup.js'),
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'chrome116',
  jsx: 'automatic',
  alias: { '@': join(root, 'src/renderer/src') },
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'eof'
})
await build({
  entryPoints: [join(root, 'src/shared/pegolotti-supplier-rendered-document-script.ts')],
  outfile: join(unpacked, 'rendered-document.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome116'
})

const canonical = await readFile(join(root, 'src/renderer/src/assets/main.css'), 'utf8')
function cssBlock(selector) {
  const start = canonical.indexOf(`${selector} {`)
  if (start === -1) {
    throw new Error(`Tokens canoniques absents : ${selector}`)
  }
  let end = canonical.indexOf('{', start) + 1
  let depth = 1
  while (depth && end < canonical.length) {
    if (canonical[end] === '{') {
      depth++
    } else if (canonical[end] === '}') {
      depth--
    }
    end++
  }
  return canonical.slice(start, end)
}
const input = `@import 'tailwindcss';
@custom-variant dark (&:where(.dark, .dark *));
${cssBlock('@theme')}
${cssBlock('@theme inline')}
${cssBlock(':root')}
${cssBlock('.dark')}
:root { --destructive: ${canonical.match(/--destructive:\s*([^;]+);/)[1]}; }
.dark { --destructive: ${[...canonical.matchAll(/--destructive:\s*([^;]+);/g)][1][1]}; }
@font-face { font-family: 'Geist'; src: url('./Geist-Variable.woff2') format('woff2'); font-weight: 100 900; font-display: swap; }
body { width: 380px; max-height: 600px; margin: 0; font-family: var(--app-font-family); font-size: 14px; color: var(--foreground); background: var(--background); }
:root { color-scheme: light; }
.dark { color-scheme: dark; }
${await readFile(join(root, 'src/shared/styles/scrollbar-sleek.css'), 'utf8')}`
const require = createRequire(import.meta.url)
const compiled = await compile(input, {
  base: source,
  loadStylesheet: async (id, base) => {
    const path =
      id === 'tailwindcss'
        ? require.resolve('tailwindcss/index.css')
        : id.startsWith('.')
          ? resolve(base, id)
          : require.resolve(id)
    return { path, base: dirname(path), content: await readFile(path, 'utf8') }
  }
})
const candidates = new Set()
for (const path of [
  'extensions/pegolotti-browser/popup.tsx',
  ...['button', 'input', 'badge'].map((name) => `src/renderer/src/components/ui/${name}.tsx`)
]) {
  const text = await readFile(join(root, path), 'utf8')
  for (const token of text.split(/[\s"'`]+/)) {
    candidates.add(token)
  }
}
await writeFile(join(unpacked, 'popup.css'), compiled.build([...candidates]))
await copyFile(
  join(root, 'src/renderer/src/assets/fonts/Geist-Variable.woff2'),
  join(unpacked, 'Geist-Variable.woff2')
)
await mkdir(join(unpacked, 'icons'), { recursive: true })
await copyFile(join(root, 'resources/pegolotti/icon.png'), join(unpacked, 'icons/pegolotti.png'))

const files = {}
for (const name of [
  ...sourceFiles,
  'popup.js',
  'popup.css',
  'rendered-document.js',
  'Geist-Variable.woff2',
  'icons/pegolotti.png'
].sort()) {
  const path = join(unpacked, name)
  const info = await lstat(path)
  if (info.isSymbolicLink()) {
    throw new Error('Les liens symboliques ne sont pas empaquetés.')
  }
  files[name] = [new Uint8Array(await readFile(path)), { mtime: new Date(2026, 0, 1, 0, 0, 0) }]
}
const archive = zipSync(files, { level: 9 })
const contents = unzipSync(archive)
if (!contents['manifest.json'] || !contents['background.js'] || !contents['popup.js']) {
  throw new Error('Le paquet Chrome est incomplet.')
}
const output = join(destination, 'pegolotti-browser.zip')
await writeFile(output, archive)
console.log(
  JSON.stringify(
    {
      output,
      unpacked,
      version: manifest.version,
      bytes: archive.length,
      sha256: createHash('sha256').update(archive).digest('hex')
    },
    null,
    2
  )
)

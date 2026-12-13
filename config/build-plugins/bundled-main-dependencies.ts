// Main-process dependencies compiled into the bundle instead of loaded from node_modules.
export const BUNDLED_MAIN_DEPENDENCIES = new Set([
  'stream-json',
  'stream-chain',
  '@xterm/headless',
  '@xterm/addon-serialize',
  'tldts',
  'smol-toml',
  'yaml',
  'fflate',
  'mime-types',
  'mime-db',
  // Linear save confirmation; bundled like orcad so packaging needs no extra node_modules.
  'unified',
  'remark-parse',
  'remark-gfm',
  'remark-cjk-friendly',
  'markdown-table',
  'hast-util-from-html-isomorphic',
  'hast-util-to-html',
  'quickjs-emscripten-core',
  '@jitl/quickjs-singlefile-cjs-release-asyncify',
  // Windows NSIS copies app.asar before external resources; bootstrap must not race resources/node_modules.
  'zod'
])

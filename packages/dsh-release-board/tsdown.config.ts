import { defineConfig } from 'tsdown'

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    format: ['esm'],
    platform: 'node',
    dts: false,
    clean: false,
    outDir: 'lib',
    outputOptions: { entryFileNames: 'index.js' },
    deps: { neverBundle: [/^node:/, /^@deepseek-ai\//, 'schemastery'] },
  },
  {
    entry: { client: 'src/client/index.ts' },
    format: ['cjs'],
    platform: 'browser',
    dts: false,
    clean: false,
    outDir: 'lib',
    outputOptions: { entryFileNames: 'client.js' },
    banner: `window.__ModuleLoader__.load({
  id: 'dsh-release-board',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports`,
    footer: `    return module.exports
  },
})`,
    deps: { neverBundle: [/^@deepseek-ai\//, 'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'] },
  },
])

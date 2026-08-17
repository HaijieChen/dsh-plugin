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
    format: ['esm'],
    platform: 'browser',
    dts: false,
    clean: false,
    outDir: 'lib',
    outputOptions: { entryFileNames: 'client.js' },
    deps: { neverBundle: [/^@deepseek-ai\//, 'react', 'react/jsx-runtime', 'react-dom'] },
  },
])

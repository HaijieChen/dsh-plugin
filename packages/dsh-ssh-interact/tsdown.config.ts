import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  platform: 'node',
  dts: false,
  clean: false,
  outDir: 'lib',
  outputOptions: { entryFileNames: 'index.js' },
  deps: { neverBundle: [/^node:/, /^@deepseek-ai\//, 'schemastery', 'ssh2'] },
})

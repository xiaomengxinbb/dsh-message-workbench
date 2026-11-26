import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
const css = await readFile(new URL('../src/style.css', import.meta.url), 'utf8');
const result = await build({
  entryPoints: ['src/client.jsx'],
  bundle: true,
  format: 'cjs',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
  write: false,
  define: { PLUGIN_STYLES: JSON.stringify(css) },
  target: 'es2022',
  legalComments: 'none',
});
await mkdir('lib', { recursive: true });
await writeFile(
  'lib/client.js',
  [
    'window.__ModuleLoader__.load({ id: "dsh-message-workbench", factory: (require) => {',
    'const module = { exports: {} }; const exports = module.exports;',
    result.outputFiles[0].text,
    'return module.exports;',
    '} });',
    '',
  ].join('\n'),
);

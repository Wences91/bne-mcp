// Empaqueta el servidor en un único archivo y prepara la carpeta del .mcpb

import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, readFileSync } from 'node:fs';

const raiz = new URL('../', import.meta.url);
const ruta = (p) => new URL(p, raiz).pathname;

const paquete = JSON.parse(readFileSync(ruta('package.json'), 'utf8'));
const manifiesto = JSON.parse(readFileSync(ruta('manifest.json'), 'utf8'));
if (paquete.version !== manifiesto.version) {
  throw new Error(`Versiones distintas: package.json ${paquete.version} y manifest.json ${manifiesto.version}`);
}

rmSync(ruta('dist/paquete'), { recursive: true, force: true });
mkdirSync(ruta('dist/paquete/server'), { recursive: true });

await build({
  entryPoints: [ruta('src/index.js')],
  outfile: ruta('dist/paquete/server/index.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  banner: { js: `// bne-mcp ${paquete.version}. Servidor MCP no oficial para la Biblioteca Nacional de España. GPL-3.0-or-later` },
  logLevel: 'warning'
});

for (const archivo of ['manifest.json', 'icon.png', 'README.md', 'LICENSE']) {
  cpSync(ruta(archivo), ruta(`dist/paquete/${archivo}`));
}
console.log('Paquete listo en dist/paquete');

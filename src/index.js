// Punto de entrada: servidor MCP por stdio

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { crearServidor } from './servidor.js';

async function main() {
  const servidor = crearServidor();
  await servidor.connect(new StdioServerTransport());
  // stdout es el canal MCP: los mensajes de diagnóstico van a stderr
  console.error('bne-mcp en marcha (stdio)');
}

main().catch((e) => {
  console.error('bne-mcp no pudo arrancar:', e);
  process.exit(1);
});

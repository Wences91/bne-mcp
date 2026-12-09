// Muestra las peticiones HTTP que hace cada herramienta, sin salir a la red.
// Sirve para probarlas después contra los servicios reales.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { crearServidor } from '../src/servidor.js';
import { usarFetch } from '../src/http.js';

const peticiones = [];
usarFetch(async (url, opciones) => {
  peticiones.push({ url, metodo: opciones.method, cuerpo: opciones.body ?? null });
  throw Object.assign(new Error('sin red'), { cause: { code: 'GRABANDO' } });
});

const [a, b] = InMemoryTransport.createLinkedPair();
await crearServidor().connect(a);
const cliente = new Client({ name: 'grabador', version: '1' });
await cliente.connect(b);

const escenarios = JSON.parse(process.argv[2] ?? '[]');
const salida = [];
for (const [nombre, args] of escenarios) {
  peticiones.length = 0;
  const r = await cliente.callTool({ name: nombre, arguments: args });
  salida.push({ herramienta: nombre, args, error: r.isError ? r.content[0].text.slice(0, 160) : null, peticiones: [...new Map(peticiones.map((p) => [p.url + p.cuerpo, p])).values()] });
}
console.log(JSON.stringify(salida, null, 1));
await cliente.close();

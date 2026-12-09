// Creación del servidor MCP con todas las herramientas

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registrarCatalogo } from './herramientas/catalogo.js';
import { registrarDatos } from './herramientas/datos.js';
import { ErrorBne } from './http.js';
import { aTexto } from './util.js';

export const VERSION = '1.0.0';

const INSTRUCCIONES = `Servidor no oficial para consultar los datos abiertos de la Biblioteca Nacional de España (BNE).

Dos fuentes:
- Catálogo bibliográfico (catalogo.bne.es, servidor SRU, actualizado al día): bne_buscar_catalogo, bne_obtener_registro, bne_contar_registros, bne_consulta_cql, bne_indices_cql. Los registros se identifican con el MMS ID de Alma (99...8606).
- datos.bne.es (datos enlazados, cargas periódicas): autoridades de personas y entidades con género, lugares, profesiones e identificadores VIAF/ISNI/Wikidata; obras FRBR con sus ediciones y traducciones. Herramientas: bne_buscar_autoridades, bne_obtener_autoridad, bne_buscar_obras, bne_ediciones_obra, bne_consulta_sparql. Las autoridades y obras se identifican con XX...

Consejos:
- Para un autor: bne_buscar_autoridades y después bne_obtener_autoridad. Para sus libros concretos, bne_buscar_catalogo con autor.
- Para cifras usa bne_contar_registros (con desglose por año, década, lengua o tipo) en lugar de paginar resultados.
- Cita siempre la fuente (catálogo de la BNE o datos.bne.es) y da el enlace al catálogo cuando presentes registros.`;

// Envuelve cada herramienta: convierte el resultado en texto y los errores en mensajes claros
export function responder(funcion) {
  return async (args) => {
    try {
      const r = await funcion(args ?? {});
      if (r && typeof r.texto === 'string') {
        const { texto, ...resto } = r;
        const contenido = [];
        if (Object.keys(resto).length) contenido.push({ type: 'text', text: aTexto(resto) });
        contenido.push({ type: 'text', text: texto });
        return { content: contenido };
      }
      return { content: [{ type: 'text', text: aTexto(r) }] };
    } catch (e) {
      const mensaje = e instanceof ErrorBne ? e.message : `Error inesperado: ${e?.message ?? e}`;
      return { isError: true, content: [{ type: 'text', text: mensaje }] };
    }
  };
}

export function crearServidor() {
  const servidor = new McpServer(
    { name: 'bne-mcp', title: 'Biblioteca Nacional de España (no oficial)', version: VERSION },
    { instructions: INSTRUCCIONES }
  );
  registrarCatalogo(servidor, responder);
  registrarDatos(servidor, responder);
  return servidor;
}

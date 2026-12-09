// Herramientas sobre datos.bne.es: autoridades, obras, ediciones y SPARQL

import { z } from 'zod';
import {
  buscarAutoridades, resolverIdAutoridad, obtenerAutoridad, obrasDeAutoridad, buscarObras,
  edicionesDeObra, contarPor, sparql, errorVirtuoso, PREFIJOS
} from '../datosbne.js';
import { ErrorBne } from '../http.js';
import { acotar } from '../util.js';

const ANOTACIONES = { readOnlyHint: true, openWorldHint: true, idempotentHint: true };

const AVISO = 'datos.bne.es se actualiza por cargas periódicas y puede no reflejar los últimos cambios del catálogo.';

export function registrarDatos(servidor, responder) {
  servidor.registerTool('bne_buscar_autoridades', {
    title: 'Buscar autores en datos.bne.es',
    description: 'Busca personas o entidades en el catálogo de autoridades de la BNE publicado en datos.bne.es. Busca también en las formas variantes del nombre (seudónimos, otras grafías). ' +
      'Devuelve el ID de autoridad (XX...), el nombre normalizado, las fechas y el número de obras, ordenados de más a menos obras. Con el ID usa bne_obtener_autoridad.',
    inputSchema: {
      nombre: z.string().min(2).describe('Nombre o parte del nombre, en cualquier orden (p. ej. "Pardo Bazán", "Clarín", "Universidad de Granada")'),
      tipo: z.enum(['persona', 'entidad']).optional().describe('persona (por defecto) o entidad (instituciones, empresas, grupos)'),
      limite: z.number().int().min(1).max(50).optional().describe('Número máximo de resultados (por defecto 10)')
    },
    annotations: ANOTACIONES
  }, responder(async ({ nombre, tipo = 'persona', limite = 10 }) => {
    const r = await buscarAutoridades({ nombre, tipo, limite });
    const resultados = r.resultados.map(({ uri, obras, ...resto }) =>
      (tipo === 'entidad' ? { ...resto, ediciones_como_autor: obras } : { ...resto, obras }));
    return {
      encontrados: r.total_candidatos,
      resultados,
      nota: r.total_candidatos ? null : 'Sin resultados. Prueba con menos palabras, solo los apellidos o la forma invertida (Apellido, Nombre).'
    };
  }));

  servidor.registerTool('bne_obtener_autoridad', {
    title: 'Ficha de autoridad de datos.bne.es',
    description: 'Devuelve la ficha de una persona o entidad de datos.bne.es: nombre normalizado, fechas, lugar de nacimiento y fallecimiento, género, profesiones, campos de actividad, afiliaciones, otras formas del nombre, ' +
      'identificadores externos (VIAF, ISNI, Wikidata...), fuentes consultadas por la BNE, recuentos de obras y sus obras principales ordenadas por número de ediciones. ' +
      'Acepta el ID de datos.bne.es (XX...), un ID de Wikidata (Q...), VIAF (viaf:123), ISNI o el número de autoridad de Alma (98...).',
    inputSchema: {
      id: z.string().describe('Identificador de la autoridad'),
      incluir_obras: z.boolean().optional().describe('Incluir la lista de obras (por defecto sí)'),
      limite_obras: z.number().int().min(1).max(500).optional().describe('Máximo de obras listadas (por defecto 20)')
    },
    annotations: ANOTACIONES
  }, responder(async ({ id, incluir_obras: incluir = true, limite_obras: limite = 20 }) => {
    const xx = await resolverIdAutoridad(id);
    const ficha = await obtenerAutoridad(xx);
    if (incluir && ['persona', 'entidad'].includes(ficha.tipo) && ficha.recuentos.obras_como_autor > 0) {
      ficha.obras_principales = await obrasDeAutoridad(xx, ficha.tipo, limite);
      ficha.nota_obras = 'ediciones = manifestaciones de la obra en datos.bne.es; lenguas = lenguas distintas de sus expresiones (original y traducciones).';
    }
    ficha.aviso = AVISO;
    return ficha;
  }));

  servidor.registerTool('bne_buscar_obras', {
    title: 'Buscar obras en datos.bne.es',
    description: 'Busca obras (en el sentido FRBR: la creación intelectual, con todas sus ediciones y traducciones) por título y, si se indica, por autor. ' +
      'Devuelve el ID de la obra (XX...) y su número de ediciones. Con el ID usa bne_ediciones_obra.',
    inputSchema: {
      titulo: z.string().min(2).describe('Palabras del título de la obra'),
      autor: z.string().optional().describe('Palabras del nombre del autor para filtrar'),
      limite: z.number().int().min(1).max(50).optional().describe('Número máximo de resultados (por defecto 10)')
    },
    annotations: ANOTACIONES
  }, responder(async ({ titulo, autor, limite = 10 }) => {
    const r = await buscarObras({ titulo, autor, limite });
    return { encontradas: r.total_candidatos, resultados: r.resultados };
  }));

  servidor.registerTool('bne_ediciones_obra', {
    title: 'Ediciones y traducciones de una obra',
    description: 'Lista las ediciones (manifestaciones) de una obra de datos.bne.es con editorial, lugar, año, lengua, MMS ID y enlace al catálogo. ' +
      'Incluye un resumen de todas las ediciones por lengua y por década, útil para estudiar la difusión y las traducciones de una obra.',
    inputSchema: {
      id: z.string().regex(/^XX\d+$/i).describe('ID de la obra en datos.bne.es (XX...)'),
      limite: z.number().int().min(1).max(500).optional().describe('Máximo de ediciones listadas (por defecto 50). El resumen siempre usa todas'),
      lengua: z.string().optional().describe('Listar solo las ediciones en esta lengua (tal como la nombra datos.bne.es, p. ej. "Inglés")'),
      orden: z.enum(['anio_asc', 'anio_desc']).optional().describe('Orden por año (por defecto, de la más antigua a la más reciente)')
    },
    annotations: ANOTACIONES
  }, responder(async ({ id, limite = 50, lengua, orden = 'anio_asc' }) => {
    const r = await edicionesDeObra(id.toUpperCase());
    const todas = r.ediciones;
    const decada = (e) => (e.anio ? `${Math.floor(e.anio / 10) * 10}s` : null);
    let lista = lengua ? todas.filter((e) => (e.lengua ?? '').toLowerCase() === lengua.toLowerCase()) : todas;
    const signo = orden === 'anio_desc' ? -1 : 1;
    lista = [...lista].sort((a, b) => ((a.anio ?? 9999) - (b.anio ?? 9999)) * signo);
    return {
      obra: { id: id.toUpperCase(), titulo: r.titulo, autor: r.autor },
      total_ediciones: todas.length,
      por_lengua: contarPor(todas, (e) => e.lengua),
      por_decada: Object.fromEntries(Object.entries(contarPor(todas, decada)).sort(([a], [b]) => a.localeCompare(b))),
      primera_edicion_registrada: todas.map((e) => e.anio).filter(Boolean).sort((a, b) => a - b)[0] ?? null,
      mostrando: Math.min(lista.length, limite),
      ediciones: lista.slice(0, limite),
      aviso: AVISO
    };
  }));

  servidor.registerTool('bne_consulta_sparql', {
    title: 'Consulta SPARQL a datos.bne.es',
    description: 'Ejecuta una consulta SPARQL (SELECT o ASK) en el punto SPARQL de datos.bne.es (Virtuoso). Prefijos ya declarados: bne: <https://datos.bne.es/def/> y rdfs:. ' +
      'Clases: bne:C1001 obra, bne:C1002 expresión, bne:C1003 manifestación (edición), bne:C1005 persona, bne:C1006 entidad, skos:Concept materia. ' +
      'Propiedades útiles: P5001 nombre de persona, P5002 fechas, P5010/P5011 años de nacimiento y muerte, P5012 otros nombres, P5024 enlaces externos (VIAF, ISNI, Wikidata como texto), ' +
      'OP5001 persona→obra, OP1001 obra→autor, P1001 título de la obra, OP1002 obra→expresión, P2001 lengua de la expresión, OP2001 expresión→manifestación, ' +
      'P3002 título, P3001 editorial, P3003 lugar, P3006 fecha, P3095 MMS ID, OP3001 copia digital. ' +
      'Las propiedades RDA de la persona usan <http://www.rdaregistry.info/Elements/a/...>: P50116 género, P50119 lugar de nacimiento, P50118 lugar de fallecimiento, P50104 profesión. ' +
      'Para buscar texto usa bif:contains ("\'palabra\'") y filtra después: el índice de texto devuelve a veces coincidencias falsas. Si la consulta no tiene LIMIT se añade uno.',
    inputSchema: {
      consulta: z.string().min(10).describe('Consulta SPARQL'),
      limite_por_defecto: z.number().int().min(1).max(5000).optional().describe('LIMIT que se añade si la consulta no lo trae (por defecto 200)')
    },
    annotations: ANOTACIONES
  }, responder(async ({ consulta, limite_por_defecto: limite = 200 }) => {
    const sinCadenas = consulta.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'(?:[^'\\]|\\.)*'/g, `''`);
    if (/\b(INSERT|DELETE|LOAD|CLEAR|DROP|CREATE|CONSTRUCT|DESCRIBE)\b/i.test(sinCadenas) || !/\b(SELECT|ASK)\b/i.test(sinCadenas)) {
      throw new ErrorBne('Solo se admiten consultas SELECT o ASK.');
    }
    let q = consulta.trim();
    if (!/\bPREFIX\s+bne:/i.test(q)) q = PREFIJOS + q;
    if (/\bSELECT\b/i.test(q) && !/\bLIMIT\s+\d+/i.test(q)) q = `${q}\nLIMIT ${acotar(limite, 1, 5000)}`;
    try {
      const r = await sparql(q, { timeout: 90000 });
      if ('booleano' in r) return { resultado: r.booleano };
      return { filas_devueltas: r.filas.length, variables: r.variables, filas: r.filas };
    } catch (e) {
      const detalle = errorVirtuoso(e);
      if (detalle) throw new ErrorBne(`datos.bne.es rechazó la consulta: ${detalle}`);
      throw e;
    }
  }));
}

// Cliente de datos.bne.es: punto SPARQL (Virtuoso) y recursos en JSON-LD

import { obtener, ErrorBne } from './http.js';
import { contieneTodo, normalizar, sinTildes, unicos, acotar } from './util.js';
import { enlaceCatalogo } from './marc.js';

export const SPARQL = 'https://datos.bne.es/sparql';
export const RECURSO = 'https://datos.bne.es/resource/';
const DEF = 'https://datos.bne.es/def/';
const RDA = 'http://www.rdaregistry.info/Elements/a/';
const SERVICIO = 'datos.bne.es';

export const PREFIJOS = 'PREFIX bne: <https://datos.bne.es/def/>\nPREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>\n';

// ---------- SPARQL ----------

export async function sparql(consulta, { timeout = 60000 } = {}) {
  const largo = consulta.length > 1800;
  const formato = encodeURIComponent('application/sparql-results+json');
  const opciones = { servicio: SERVICIO, timeout, accept: 'application/sparql-results+json' };
  const texto = largo
    ? await obtener(`${SPARQL}?format=${formato}`, {
      ...opciones, metodo: 'POST', cuerpo: `query=${encodeURIComponent(consulta)}`
    })
    : await obtener(`${SPARQL}?query=${encodeURIComponent(consulta)}&format=${formato}`, opciones);
  let json;
  try {
    json = JSON.parse(texto);
  } catch {
    throw new ErrorBne('datos.bne.es devolvió una respuesta que no es JSON. Revisa la consulta SPARQL.');
  }
  if (typeof json.boolean === 'boolean') return { booleano: json.boolean };
  const variables = json.head?.vars ?? [];
  const filas = (json.results?.bindings ?? []).map((b) =>
    Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
  return { variables, filas };
}

// Mensaje de error de Virtuoso (llega como texto con el código HTTP 400)
export function errorVirtuoso(error) {
  const cuerpo = String(error?.cuerpo ?? '');
  const linea = cuerpo.split('\n').find((l) => /Virtuoso|Error|SP\d{3}/.test(l));
  return linea ? linea.trim().slice(0, 400) : null;
}

// ---------- Búsqueda de texto con bif:contains ----------

const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'i', 'van', 'von', 'da', 'do', 'dos', 'di', 'le', 'du', 'der']);

export function terminosBusqueda(texto) {
  return unicos(String(texto ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u))
    .filter((t) => t.length >= 2 && !PARTICULAS.has(t));
}

// El índice de texto de Virtuoso distingue tildes: "jose" no encuentra "José".
// Si el término llega sin tildes se prueban las formas con una tilde, ñ o ü
const TILDES = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú' };

export function variantesTermino(termino) {
  const base = sinTildes(termino);
  if (base !== termino) return unicos([termino, base]);
  const formas = [termino];
  for (let i = 0; i < termino.length; i++) {
    const c = termino[i];
    const cambiar = (x) => formas.push(termino.slice(0, i) + x + termino.slice(i + 1));
    if (TILDES[c]) cambiar(TILDES[c]);
    if (c === 'n') cambiar('ñ');
    if (c === 'u') cambiar('ü');
  }
  return unicos(formas).slice(0, 14);
}

// Expresión para bif:contains: todos los términos, cada uno con sus variantes
export function expresionTexto(terminos) {
  return terminos.map((t) => {
    const formas = variantesTermino(t);
    return formas.length > 1 ? `(${formas.map((f) => `'${f}'`).join(' OR ')})` : `'${t}'`;
  }).join(' AND ');
}

// ---------- Autoridades ----------

export const TIPOS_AUTORIDAD = {
  persona: 'C1005',
  entidad: 'C1006'
};

// El índice de texto de Virtuoso devuelve a veces coincidencias falsas,
// por eso se piden más filas y se filtran después
export async function buscarAutoridades({ nombre, tipo = 'persona', limite = 10 }) {
  const terminos = terminosBusqueda(nombre);
  if (!terminos.length) throw new ErrorBne('Escribe al menos un término de dos o más letras en el nombre.');
  const expr = expresionTexto(terminos);
  const consulta = tipo === 'entidad' ? consultaEntidades(expr) : consultaPersonas(expr);
  const { filas } = await sparql(consulta);

  const vistos = new Map();
  for (const f of filas) {
    if (!contieneTodo(f.coincidencia, terminos)) continue;
    const id = f.r.replace(/^https?:\/\/datos\.bne\.es\/resource\//, '');
    const previo = vistos.get(id);
    const obras = Number(f.obras ?? 0);
    if (previo) {
      previo.obras = Math.max(previo.obras, obras);
      continue;
    }
    vistos.set(id, {
      id,
      nombre: f.nombre,
      fechas: f.fechas ?? null,
      obras,
      coincide_con: normalizar(f.coincidencia) !== normalizar(f.nombre) ? f.coincidencia : null,
      uri: f.r
    });
  }
  const buscado = normalizar(nombre);
  const lista = [...vistos.values()].sort((a, b) => {
    const ea = normalizar(a.nombre) === buscado ? 1 : 0;
    const eb = normalizar(b.nombre) === buscado ? 1 : 0;
    return eb - ea || b.obras - a.obras;
  });
  return { terminos, resultados: lista.slice(0, acotar(limite, 1, 50)), total_candidatos: lista.length };
}

function consultaPersonas(expr) {
  return `${PREFIJOS}SELECT ?r ?nombre ?fechas ?coincidencia (COUNT(DISTINCT ?w) AS ?obras) WHERE {
  { ?r bne:P5001 ?coincidencia . ?coincidencia bif:contains "${expr}" }
  UNION
  { ?r bne:P5012 ?coincidencia . ?coincidencia bif:contains "${expr}" }
  ?r a bne:C1005 ; bne:P5001 ?nombre .
  OPTIONAL { ?r bne:P5002 ?fechas }
  OPTIONAL { ?r bne:OP5001 ?w }
} GROUP BY ?r ?nombre ?fechas ?coincidencia ORDER BY DESC(?obras) LIMIT 300`;
}

function consultaEntidades(expr) {
  return `${PREFIJOS}SELECT ?r ?nombre ?coincidencia (COUNT(DISTINCT ?m) AS ?obras) WHERE {
  ?r a bne:C1006 ; rdfs:label ?coincidencia .
  ?coincidencia bif:contains "${expr}" .
  BIND(?coincidencia AS ?nombre)
  OPTIONAL { ?m bne:OP3004 ?r }
} GROUP BY ?r ?nombre ?coincidencia ORDER BY DESC(?obras) LIMIT 300`;
}

// Acepta XX..., una URI de datos.bne.es, un ID de Wikidata (Q...),
// VIAF, ISNI o el número de autoridad de Alma (98...)
export async function resolverIdAutoridad(entrada) {
  const id = String(entrada ?? '').trim();
  const uri = id.match(/datos\.bne\.es\/(?:resource|persona|entidad|autor)\/([A-Za-z]{2}\d+)/);
  if (uri) return uri[1];
  if (/^XX\d+$/i.test(id)) return id.toUpperCase();

  let literales = [];
  let porId = null;
  const qid = id.match(/(?:wikidata[^Q]*)?\b(Q\d+)\b/i);
  const viaf = id.match(/viaf(?:\.org\/viaf\/|:\s*|\s+)(\d+)/i);
  const isni = id.replace(/\s/g, '').match(/(?:isni[:/]*(?:isni\/)?)?(\d{15}[\dX])$/i);
  if (/^98\d{8,}$/.test(id)) porId = id;
  else if (viaf) {
    const n = viaf[1];
    literales = [`http://viaf.org/viaf/${n}/`, `http://viaf.org/viaf/${n}`, `https://viaf.org/viaf/${n}/`, `https://viaf.org/viaf/${n}`];
  } else if (qid) {
    const q = qid[1].toUpperCase();
    literales = [`http://www.wikidata.org/entity/${q}`, `https://www.wikidata.org/entity/${q}`, `http://www.wikidata.org/wiki/${q}`, `https://www.wikidata.org/wiki/${q}`];
  } else if (isni) {
    const n = isni[1].toUpperCase();
    literales = [`https://isni.org/isni/${n}`, `http://isni.org/isni/${n}`, `http://www.isni.org/isni/${n}`, `https://www.isni.org/isni/${n}`];
  } else {
    throw new ErrorBne(`No reconozco el identificador "${id}". Usa un ID de datos.bne.es (XX...), Wikidata (Q...), VIAF (viaf:123), ISNI o el número de autoridad de Alma (98...).`);
  }

  // P5024 guarda los enlaces externos de las personas y P6024 los de las entidades
  const consulta = porId
    ? `${PREFIJOS}SELECT ?r WHERE { ?r bne:id "${porId}" . FILTER(STRSTARTS(STR(?r), "https://datos.bne.es/resource/XX")) } LIMIT 5`
    : `${PREFIJOS}SELECT ?r WHERE { VALUES ?l { ${literales.map((l) => `"${l}"`).join(' ')} } { ?r bne:P5024 ?l } UNION { ?r bne:P6024 ?l } } LIMIT 5`;
  const { filas } = await sparql(consulta);
  if (!filas.length) throw new ErrorBne(`datos.bne.es no tiene ninguna autoridad enlazada con "${id}".`);
  return filas[0].r.split('/').pop();
}

const CAMPOS_PERSONA = [
  ['P5001', 'nombre', 1], ['P5002', 'fechas', 1], ['P5010', 'nacimiento', 1], ['P5011', 'fallecimiento', 1],
  [`${RDA}P50121`, 'fecha_nacimiento', 1], [`${RDA}P50120`, 'fecha_fallecimiento', 1],
  [`${RDA}P50119`, 'lugar_nacimiento'], [`${RDA}P50118`, 'lugar_fallecimiento'],
  [`${RDA}P50116`, 'genero', 1], [`${RDA}P50102`, 'lengua'], [`${RDA}P50104`, 'profesiones'],
  [`${RDA}P50100`, 'campos_actividad'], [`${RDA}P50101`, 'afiliaciones'],
  [`${RDA}P50108`, 'otras_designaciones'], ['P5012', 'otros_nombres']
];

const CAMPOS_ENTIDAD = [
  ['P6001', 'nombre', 1], [`${RDA}P50037`, 'fecha_fundacion', 1], [`${RDA}P50038`, 'fecha_extincion', 1],
  [`${RDA}P50031`, 'lugares'], [`${RDA}P50024`, 'lugar_congreso'], [`${RDA}P50022`, 'campos_actividad'],
  [`${RDA}P50023`, 'lengua'], [`${RDA}P50033`, 'otras_designaciones'], ['P6005', 'otros_nombres'],
  [`${RDA}P50025`, 'variantes_nombre'], ['P6007', 'entidades_relacionadas']
];

// Ficha de autoridad a partir del JSON-LD de datos.bne.es
export async function obtenerAutoridad(id) {
  const url = `${RECURSO}${id}.jsonld`;
  let texto;
  try {
    texto = await obtener(url, { servicio: SERVICIO, accept: 'application/ld+json', timeout: 45000 });
  } catch (e) {
    if (e.estado === 404) throw new ErrorBne(`datos.bne.es no tiene ningún recurso con el ID ${id}.`);
    throw e;
  }
  const json = JSON.parse(texto);
  return leerAutoridadJsonLd(json, id);
}

export function leerAutoridadJsonLd(json, id) {
  const contexto = json['@context'] ?? {};
  const nodos = json['@graph'] ?? [json];
  const nodo = nodos.find((n) => String(n['@id'] ?? '').endsWith(`/${id}`)) ?? nodos[0];
  if (!nodo) throw new ErrorBne(`El recurso ${id} de datos.bne.es está vacío.`);

  // Las claves del JSON-LD son abreviaturas que se resuelven con el @context
  const porUri = {};
  for (const [clave, valor] of Object.entries(nodo)) {
    const def = contexto[clave];
    const uri = typeof def === 'object' ? def['@id'] : (typeof def === 'string' ? def : clave);
    porUri[uri] = valor;
  }
  const lista = (v) => (v === undefined ? [] : (Array.isArray(v) ? v : [v])).map((x) => (typeof x === 'object' ? x['@id'] ?? x['@value'] : x));
  const valor = (uri) => lista(porUri[uri.startsWith('http') ? uri : `${DEF}${uri}`]);

  const tipoUri = lista(nodo['@type'])[0] ?? '';
  const tipo = tipoUri.endsWith('C1005') ? 'persona' : tipoUri.endsWith('C1006') ? 'entidad'
    : tipoUri.endsWith('C1001') ? 'obra' : tipoUri.split('/').pop();

  const ficha = { id, tipo, uri: `${RECURSO}${id}` };
  const campos = tipo === 'persona' ? CAMPOS_PERSONA : tipo === 'entidad' ? CAMPOS_ENTIDAD : [];
  for (const [uri, nombre, unico] of campos) {
    const v = unicos(valor(uri));
    ficha[nombre] = unico ? (v[0] ?? null) : v;
  }
  if (!ficha.nombre) ficha.nombre = lista(porUri['http://www.w3.org/2000/01/rdf-schema#label'])[0] ?? null;

  const enlaces = unicos([...valor('P5024'), ...valor('P6024')]);
  ficha.identificadores = identificadoresExternos(enlaces);
  ficha.enlaces_externos = enlaces;
  ficha.ver_tambien = unicos(lista(porUri['http://www.w3.org/2000/01/rdf-schema#seeAlso']));
  ficha.id_autoridad_alma = valor('id').find((x) => /^98\d+$/.test(x)) ?? null;
  ficha.fuentes = valor('P1100').map(leerFuente).filter(Boolean);
  ficha.recuentos = tipo === 'entidad'
    ? {
      obras_como_autor: valor('OP6001').length,
      entidades_subordinadas: valor('OP6003').length,
      ediciones_con_otra_responsabilidad: valor('OP3005').length
    }
    : {
      obras_como_autor: valor('OP5001').length,
      ediciones_como_autor_sin_obra: valor('OP5002').length,
      ediciones_con_otra_responsabilidad: valor('OP3005').length
    };
  return ficha;
}

// P1100: "#fuente#dato encontrado#url"
function leerFuente(texto) {
  const partes = String(texto).split('#');
  if (partes.length < 2 || !partes[1]) return null;
  return { fuente: partes[1], dato: partes[2] || null, url: partes[3] || null };
}

export function identificadoresExternos(enlaces) {
  const ids = {};
  for (const e of enlaces) {
    let m;
    if ((m = e.match(/viaf\.org\/viaf\/(\d+)/))) ids.viaf = m[1];
    else if ((m = e.match(/wikidata\.org\/(?:entity|wiki)\/(Q\d+)/))) ids.wikidata = m[1];
    else if ((m = e.match(/isni\.org\/isni\/([\dX]+)/i))) ids.isni = m[1];
    else if ((m = e.match(/cervantesvirtual\.com\/person\/(\d+)/))) ids.cervantes_virtual = m[1];
    else if ((m = e.match(/id\.loc\.gov\/authorities\/names\/(\w+)/))) ids.loc = m[1];
    else if ((m = e.match(/orcid\.org\/([\dX-]+)/i))) ids.orcid = m[1];
  }
  return ids;
}

// ---------- Obras y ediciones ----------

// Obras de una persona (OP5001) o de una entidad (OP6001), por número de ediciones
export async function obrasDeAutoridad(id, tipo = 'persona', limite = 20) {
  const propiedad = tipo === 'entidad' ? 'OP6001' : 'OP5001';
  const consulta = `${PREFIJOS}SELECT ?obra ?titulo (COUNT(DISTINCT ?m) AS ?ediciones) (COUNT(DISTINCT ?lengua) AS ?lenguas) WHERE {
  <${RECURSO}${id}> bne:${propiedad} ?obra .
  OPTIONAL { ?obra bne:P1001 ?titulo }
  OPTIONAL { ?obra bne:OP1002 ?e . ?e bne:OP2001 ?m . OPTIONAL { ?e bne:P2001 ?lengua } }
} GROUP BY ?obra ?titulo ORDER BY DESC(?ediciones) LIMIT ${acotar(limite, 1, 500)}`;
  const { filas } = await sparql(consulta);
  return filas.map((f) => ({
    id: f.obra.split('/').pop(),
    titulo: f.titulo ?? null,
    ediciones: Number(f.ediciones ?? 0),
    lenguas: Number(f.lenguas ?? 0)
  }));
}

export async function buscarObras({ titulo, autor, limite = 10 }) {
  const terminos = terminosBusqueda(titulo);
  if (!terminos.length) throw new ErrorBne('Escribe al menos un término de dos o más letras en el título.');
  const terminosAutor = autor ? terminosBusqueda(autor) : [];
  const consulta = `${PREFIJOS}SELECT ?obra ?titulo ?autor (COUNT(DISTINCT ?m) AS ?ediciones) WHERE {
  ?obra a bne:C1001 ; bne:P1001 ?titulo .
  ?titulo bif:contains "${expresionTexto(terminos)}" .
  OPTIONAL { ?obra bne:P1011 ?autor }
  OPTIONAL { ?obra bne:OP1002 ?e . ?e bne:OP2001 ?m }
} GROUP BY ?obra ?titulo ?autor ORDER BY DESC(?ediciones) LIMIT 400`;
  const { filas } = await sparql(consulta);
  const vistos = new Map();
  for (const f of filas) {
    if (!contieneTodo(f.titulo, terminos)) continue;
    if (terminosAutor.length && !contieneTodo(f.autor ?? '', terminosAutor)) continue;
    const id = f.obra.split('/').pop();
    if (!vistos.has(id)) vistos.set(id, { id, titulo: f.titulo, autor: f.autor ?? null, ediciones: Number(f.ediciones ?? 0) });
  }
  const lista = [...vistos.values()];
  return { resultados: lista.slice(0, acotar(limite, 1, 50)), total_candidatos: lista.length };
}

export async function edicionesDeObra(id, limite = 3000) {
  const obra = `<${RECURSO}${id}>`;
  const cabecera = `${PREFIJOS}SELECT ?titulo ?autor WHERE {
  ${obra} a bne:C1001 .
  OPTIONAL { ${obra} bne:P1001 ?titulo }
  OPTIONAL { ${obra} bne:P1011 ?autor }
} LIMIT 1`;
  const ediciones = `${PREFIJOS}SELECT ?m (SAMPLE(?l) AS ?lengua) (SAMPLE(?t) AS ?titulo)
  (GROUP_CONCAT(DISTINCT ?ed; separator=" ; ") AS ?editorial) (SAMPLE(?lu) AS ?lugar)
  (SAMPLE(?f) AS ?fecha) (SAMPLE(?mm) AS ?mms) (SAMPLE(?d) AS ?digital) WHERE {
  ${obra} bne:OP1002 ?e . ?e bne:OP2001 ?m .
  OPTIONAL { ?e bne:P2001 ?l }
  OPTIONAL { ?m bne:P3002 ?t }
  OPTIONAL { ?m bne:P3001 ?ed }
  OPTIONAL { ?m bne:P3003 ?lu }
  OPTIONAL { ?m bne:P3006 ?f }
  OPTIONAL { ?m bne:P3095 ?mm }
  OPTIONAL { ?m bne:OP3001 ?d }
} GROUP BY ?m LIMIT ${limite}`;
  const [cab, eds] = await Promise.all([sparql(cabecera), sparql(ediciones)]);
  if (!cab.filas.length) throw new ErrorBne(`${id} no es una obra de datos.bne.es. Busca la obra con bne_buscar_obras.`);
  const lista = eds.filas.map((f) => ({
    id: f.m.split('/').pop(),
    titulo: f.titulo || null,
    editorial: f.editorial || null,
    lugar: f.lugar || null,
    fecha: f.fecha || null,
    anio: anioDe(f.fecha),
    lengua: f.lengua || null,
    mms_id: f.mms || null,
    enlace_catalogo: f.mms ? enlaceCatalogo(f.mms) : null,
    digital: f.digital || null
  }));
  return { titulo: cab.filas[0].titulo ?? null, autor: cab.filas[0].autor ?? null, ediciones: lista };
}

function anioDe(fecha) {
  const m = String(fecha ?? '').match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return m ? Number(m[1]) : null;
}

export function contarPor(lista, clave) {
  const recuento = {};
  for (const x of lista) {
    const k = clave(x) ?? 'sin dato';
    recuento[k] = (recuento[k] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(recuento).sort((a, b) => b[1] - a[1]));
}

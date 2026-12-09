// Cliente del servidor SRU del catálogo de la BNE (Alma, institución 34BNE_INST)

import { XMLParser } from 'fast-xml-parser';
import { obtener, ErrorBne } from './http.js';
import { leerRegistro } from './marc.js';
import { escaparCql, limpiarIsbn, codigoLengua, normalizar } from './util.js';
import INDICES from './datos/indices_sru.json' with { type: 'json' };

export const SRU = 'https://catalogo.bne.es/view/sru/34BNE_INST';
export const MAX_REGISTROS = 50;
export const ESQUEMAS = ['marcxml', 'dc', 'mods'];

const lector = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  htmlEntities: true,
  isArray: (nombre) => ['record', 'controlfield', 'datafield', 'subfield', 'diagnostic'].includes(nombre)
});

export function urlSru({ cql, limite = 10, inicio = 1, esquema = 'marcxml' }) {
  const p = [
    'version=1.2',
    'operation=searchRetrieve',
    `recordSchema=${esquema}`,
    `maximumRecords=${limite}`,
    `startRecord=${inicio}`,
    `query=${encodeURIComponent(cql)}`
  ];
  return `${SRU}?${p.join('&')}`;
}

const DIAGNOSTICOS = {
  200812: 'La consulta CQL no es válida. Revisa la sintaxis: índice, relación (=, ==, all, adj, <, >, <=, >=) y comillas. El servidor no admite la relación any: usa or entre términos.',
  200805: 'El formato de registro solicitado no está disponible.'
};

// Lee una respuesta searchRetrieve. Devuelve el total y los registros
export function leerRespuestaSru(xml, esquema = 'marcxml') {
  let objeto;
  try {
    objeto = lector.parse(xml);
  } catch (e) {
    throw new ErrorBne(`El catálogo devolvió una respuesta que no es XML válido (${e.message}).`);
  }
  const respuesta = objeto.searchRetrieveResponse;
  if (!respuesta) throw new ErrorBne('El catálogo devolvió una respuesta inesperada (no es una respuesta SRU).');
  const diagnostico = respuesta.diagnostics?.diagnostic?.[0];
  if (diagnostico) {
    const codigo = String(diagnostico.uri ?? '').split('/').pop();
    const mensaje = DIAGNOSTICOS[codigo] ?? `El catálogo devolvió el diagnóstico ${codigo}: ${diagnostico.message ?? ''} ${diagnostico.details ?? ''}`.trim();
    throw new ErrorBne(mensaje);
  }
  const total = Number(respuesta.numberOfRecords ?? 0);
  const brutos = extraerRecordData(xml);
  const registros = (respuesta.records?.record ?? []).map((r, i) => {
    const datos = r.recordData ?? {};
    const base = { posicion: Number(r.recordPosition ?? i + 1), id: r.recordIdentifier ?? null, xml: brutos[i] ?? null };
    if (esquema === 'marcxml') {
      const nodo = datos.record?.[0];
      return { ...base, marc: nodo ? leerRegistro(nodo) : null };
    }
    if (esquema === 'dc') return { ...base, dc: leerDc(datos.dc ?? datos) };
    return base;
  });
  return { total, registros };
}

// Contenido XML de cada <recordData>, tal cual llega
function extraerRecordData(xml) {
  return [...xml.matchAll(/<recordData>([\s\S]*?)<\/recordData>/g)].map((m) => m[1].trim());
}

function leerDc(nodo) {
  const salida = {};
  for (const [clave, valor] of Object.entries(nodo ?? {})) {
    if (clave.startsWith('@')) continue;
    const lista = (Array.isArray(valor) ? valor : [valor])
      .map((v) => (typeof v === 'object' ? v['#text'] : v))
      .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
      .map(String);
    if (lista.length) salida[clave] = lista;
  }
  return salida;
}

export async function buscar({ cql, limite = 10, inicio = 1, esquema = 'marcxml' }) {
  const url = urlSru({ cql, limite, inicio, esquema });
  const xml = await obtener(url, { servicio: 'El catálogo de la BNE (catalogo.bne.es)', timeout: 45000, accept: 'text/xml' });
  return { url, ...leerRespuestaSru(xml, esquema) };
}

export async function contar(cql) {
  const { total } = await buscar({ cql, limite: 0, esquema: 'marcxml' });
  return total;
}

// ---------- Índices CQL ----------

const NOMBRES_INDICES = new Set(INDICES.map(([nombre]) => nombre.toLowerCase()));

export function listaIndices() {
  return INDICES.map(([nombre, titulo, ordenable]) => ({ nombre, titulo, ordenable: !!ordenable }));
}

// El servidor ignora en silencio los índices que no existen y devuelve
// todo el catálogo, así que conviene comprobarlos antes de consultar
export function indicesDesconocidos(cql) {
  const sinCadenas = cql.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  const usados = [...sinCadenas.matchAll(/\b(alma|rec|norzig)\.([A-Za-z0-9_]+)/g)].map((m) => `${m[1]}.${m[2]}`);
  return [...new Set(usados)].filter((i) => !NOMBRES_INDICES.has(i.toLowerCase()));
}

// Nombres en español que se suelen probar por error
const ALIAS_INDICES = {
  autor: 'alma.creator', titulo: 'alma.title', materia: 'alma.subjects', tema: 'alma.subjects',
  fecha: 'alma.main_pub_date', anio: 'alma.main_pub_date', ano: 'alma.main_pub_date', editorial: 'alma.publisher',
  editor: 'alma.publisher', lengua: 'alma.language', idioma: 'alma.language', serie: 'alma.series',
  coleccion: 'alma.series', lugar: 'alma.publisher_location', notas: 'alma.notes', nota: 'alma.notes',
  genero: 'alma.genre_form', clasificacion: 'alma.universal_decimal_class_number', cdu: 'alma.universal_decimal_class_number',
  signatura: 'alma.PermanentCallNumber', todo: 'alma.all_for_ui', palabras: 'alma.all_for_ui', nombre: 'alma.name'
};

export function sugerirIndices(nombre, n = 5) {
  const alias = ALIAS_INDICES[normalizar(nombre.split('.').pop()).replace(/ /g, '_')];
  if (alias) return [alias];
  const [conjunto] = nombre.split('.');
  const buscado = normalizar(nombre.split('.').pop());
  const umbral = Math.max(2, Math.ceil(buscado.length / 3));
  return [...new Set(INDICES.map(([i]) => i))]
    .map((i) => {
      const final = normalizar(i.split('.').pop());
      const d = final.includes(buscado) || buscado.includes(final) ? 1 : distancia(buscado, final);
      return { i, d: d + (i.startsWith(`${conjunto}.`) ? 0 : 0.5) };
    })
    .filter((x) => x.d <= umbral + 0.5)
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map((x) => x.i);
}

function distancia(a, b) {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return m[a.length][b.length];
}

// ---------- Construcción de consultas a partir de filtros ----------

export const TIPOS = {
  texto: 'a', texto_manuscrito: 't', musica_impresa: 'c', musica_manuscrita: 'd',
  mapa: 'e', mapa_manuscrito: 'f', video: 'g', sonido_no_musical: 'i', grabacion_musical: 'j',
  imagen: 'k', recurso_electronico: 'm', kit: 'o', materiales_mixtos: 'p', objeto: 'r'
};

export const NIVELES_BIB = { monografia: 'm', publicacion_seriada: 's', coleccion: 'c', parte: 'a' };

export const ORDEN = {
  relevancia: null,
  fecha_desc: 'alma.main_pub_date/sort.descending',
  fecha_asc: 'alma.main_pub_date/sort.ascending',
  titulo: 'alma.title/sort.ascending',
  autor: 'alma.creator/sort.ascending'
};

const TEXTO = {
  consulta: 'alma.all_for_ui',
  titulo: 'alma.title',
  autor: 'alma.creator',
  materia: 'alma.subjects',
  editorial: 'alma.publisher',
  lugar_publicacion: 'alma.publisher_location',
  serie: 'alma.series',
  genero_forma: 'alma.genre_form',
  notas: 'alma.notes'
};

// Convierte los filtros de las herramientas en una consulta CQL.
// El servidor de la BNE solo acepta "not" al final de la consulta, por eso
// las negaciones se añaden siempre después del resto de condiciones
export function construirCql(filtros, { sinFechas = false, extra = [], negaciones = [] } = {}) {
  const partes = [];
  const negar = [...negaciones];
  for (const [clave, indice] of Object.entries(TEXTO)) {
    const valor = filtros[clave];
    if (valor && String(valor).trim()) partes.push(`${indice} all "${escaparCql(valor)}"`);
  }
  if (filtros.isbn) {
    const isbn = limpiarIsbn(filtros.isbn);
    if (isbn.length < 10) throw new ErrorBne(`El ISBN "${filtros.isbn}" no parece válido.`);
    partes.push(`alma.isbn=${isbn}`);
  }
  if (filtros.issn) partes.push(`alma.issn="${escaparCql(filtros.issn)}"`);
  if (filtros.deposito_legal) partes.push(`alma.standard_number="${escaparCql(filtros.deposito_legal)}"`);
  if (filtros.cdu) partes.push(`alma.universal_decimal_class_number="${escaparCql(filtros.cdu)}"`);
  if (filtros.lengua) {
    const codigo = codigoLengua(filtros.lengua);
    if (!codigo) throw new ErrorBne(`No reconozco la lengua "${filtros.lengua}". Usa un código MARC de tres letras (spa, cat, eng, fre...).`);
    partes.push(`alma.language=${codigo}`);
  }
  if (filtros.tipo) partes.push(`alma.type_of_record=${TIPOS[filtros.tipo]}`);
  if (filtros.nivel) partes.push(`alma.bib_level=${NIVELES_BIB[filtros.nivel]}`);
  if (filtros.digitalizado === 'si' || filtros.digitalizado === 'acceso_libre') partes.push('alma.elocation="bnedigital"');
  if (filtros.digitalizado === 'acceso_libre') negar.push('alma.elocation="restringido"');
  if (!sinFechas) {
    const { anio_desde: desde, anio_hasta: hasta } = filtros;
    if (desde && hasta && desde > hasta) throw new ErrorBne('anio_desde no puede ser posterior a anio_hasta.');
    if (desde && hasta && desde === hasta) partes.push(`alma.main_pub_date=${desde}`);
    else {
      if (desde) partes.push(`alma.main_pub_date>=${desde}`);
      if (hasta) partes.push(`alma.main_pub_date<=${hasta}`);
    }
  }
  partes.push(...extra);
  if (!partes.length) return '';
  return partes.join(' and ') + [...new Set(negar)].map((n) => ` not ${n}`).join('');
}

export function conOrden(cql, orden) {
  const clave = ORDEN[orden ?? 'relevancia'];
  return clave ? `${cql} sortBy ${clave}` : cql;
}

// Identificador de un registro: MMS ID de Alma o número antiguo de la BNE
export function cqlParaId(id) {
  const limpio = String(id).trim();
  if (/^99\d{8,}$/.test(limpio)) return `rec.id=${limpio}`;
  const docid = limpio.match(/alma(99\d{8,})/);
  if (docid) return `rec.id=${docid[1]}`;
  if (/^[a-z]{1,6}\d{5,}$/i.test(limpio)) return `alma.other_system_number="${escaparCql(limpio)}"`;
  if (/^\(?OCoLC\)?\s*\d+$/i.test(limpio)) return `alma.oclc_control_number_035_a="${limpio.replace(/\D/g, '')}"`;
  return null;
}

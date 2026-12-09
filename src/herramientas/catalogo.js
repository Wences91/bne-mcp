// Herramientas sobre el catálogo bibliográfico de la BNE (servidor SRU)

import { z } from 'zod';
import {
  buscar, contar, construirCql, conOrden, cqlParaId, indicesDesconocidos, sugerirIndices,
  listaIndices, TIPOS, NIVELES_BIB, ORDEN, MAX_REGISTROS, urlSru
} from '../catalogo.js';
import { resumir, aMarcTexto } from '../marc.js';
import { ErrorBne } from '../http.js';
import { enParalelo, normalizar, codigoLengua, nombreLengua } from '../util.js';

const texto = (d) => z.string().optional().describe(d);

export const FILTROS = {
  consulta: texto('Palabras clave buscadas en todos los campos del registro'),
  titulo: texto('Palabras del título. Deben aparecer todas, en cualquier orden'),
  autor: texto('Autor o responsable (apellidos y nombre, en cualquier orden)'),
  materia: texto('Materia o tema, según los encabezamientos de materia de la BNE (p. ej. "Bibliometría")'),
  editorial: texto('Editorial'),
  lugar_publicacion: texto('Lugar de publicación'),
  serie: texto('Colección o serie editorial'),
  genero_forma: texto('Género o forma (p. ej. "Novelas", "Tesis doctorales")'),
  notas: texto('Texto de las notas del registro (p. ej. el nombre de un premio literario)'),
  isbn: texto('ISBN de 10 o 13 cifras, con o sin guiones. Encuentra las dos formas'),
  issn: texto('ISSN'),
  deposito_legal: texto('Número de depósito legal tal como aparece en el libro (p. ej. "M 19691-1992")'),
  cdu: texto('Notación de la Clasificación Decimal Universal (p. ej. "821.134.2-31")'),
  lengua: texto('Lengua del documento: código MARC de tres letras (spa, cat, glg, baq, eng, fre, ger...) o su nombre en español'),
  anio_desde: z.number().int().min(0).max(2100).optional().describe('Primer año de publicación (incluido)'),
  anio_hasta: z.number().int().min(0).max(2100).optional().describe('Último año de publicación (incluido)'),
  tipo: z.enum(Object.keys(TIPOS)).optional().describe('Tipo de material según el registro MARC'),
  nivel: z.enum(Object.keys(NIVELES_BIB)).optional().describe('monografia (libros, folletos...) o publicacion_seriada (revistas, periódicos, anuarios)'),
  digitalizado: z.enum(['si', 'acceso_libre']).optional().describe('si: tiene copia digital en BNE Digital (también la de acceso restringido a las sedes de la BNE). acceso_libre: la copia digital se consulta en abierto')
};

const ANOTACIONES = { readOnlyHint: true, openWorldHint: true, idempotentHint: true };

function cqlDeFiltros(args, opciones) {
  const cql = construirCql(args, opciones);
  if (!cql) throw new ErrorBne('Indica al menos un criterio de búsqueda.');
  return cql;
}

function paginacion(total, inicio, n) {
  const hasta = n ? inicio + n - 1 : null;
  return {
    total,
    desde: n ? inicio : null,
    hasta,
    siguiente_inicio: hasta && hasta < total ? hasta + 1 : null
  };
}

export function registrarCatalogo(servidor, responder) {
  servidor.registerTool('bne_buscar_catalogo', {
    title: 'Buscar en el catálogo de la BNE',
    description: 'Busca registros bibliográficos en el catálogo de la Biblioteca Nacional de España (más de 6 millones: libros, revistas, manuscritos, mapas, grabados, música, grabaciones...). ' +
      'Combina los filtros con AND. Devuelve fichas breves con MMS ID, título, autores, publicación, año, lengua, ISBN, materias, enlace al catálogo y copia digital si la hay. ' +
      'Para la ficha completa usa bne_obtener_registro; para recuentos usa bne_contar_registros.',
    inputSchema: {
      ...FILTROS,
      orden: z.enum(Object.keys(ORDEN)).optional().describe('Orden de los resultados. Por defecto, relevancia'),
      limite: z.number().int().min(1).max(MAX_REGISTROS).optional().describe(`Registros por página (1-${MAX_REGISTROS}, por defecto 10)`),
      inicio: z.number().int().min(1).optional().describe('Posición del primer registro (para paginar, por defecto 1)')
    },
    annotations: ANOTACIONES
  }, responder(async (args) => {
    const limite = args.limite ?? 10;
    const inicio = args.inicio ?? 1;
    const cql = conOrden(cqlDeFiltros(args), args.orden);
    const { total, registros } = await buscar({ cql, limite, inicio });
    return {
      ...paginacion(total, inicio, registros.length),
      consulta_cql: cql,
      registros: registros.map((r) => (r.marc ? resumir(r.marc) : { id: r.id }))
    };
  }));

  servidor.registerTool('bne_obtener_registro', {
    title: 'Obtener un registro del catálogo de la BNE',
    description: 'Devuelve uno o varios registros completos del catálogo de la BNE a partir de su identificador: MMS ID de Alma (99...8606), número antiguo de la BNE (bimo..., a...), número OCLC o enlace del catálogo. ' +
      'El formato completo incluye notas, materias, CDU, identificadores y ejemplares con su signatura y sede. También puede devolver MARC legible, MARCXML, Dublin Core o MODS.',
    inputSchema: {
      id: z.string().describe('Uno o varios identificadores separados por comas o espacios (máximo 20)'),
      formato: z.enum(['completo', 'breve', 'marc', 'marcxml', 'dc', 'mods']).optional()
        .describe('completo (por defecto): ficha detallada. marc: MARC21 legible línea a línea. marcxml, dc, mods: el XML que entrega el servidor')
    },
    annotations: ANOTACIONES
  }, responder(async ({ id, formato = 'completo' }) => {
    const ids = [...new Set(String(id).split(/[\s,;]+/).filter(Boolean))];
    if (!ids.length) throw new ErrorBne('Indica al menos un identificador.');
    if (ids.length > 20) throw new ErrorBne('Pide como máximo 20 registros a la vez.');
    const partes = ids.map((x) => {
      const cql = cqlParaId(x);
      if (!cql) throw new ErrorBne(`No reconozco el identificador "${x}". Usa el MMS ID (99...8606), el número antiguo de la BNE (bimo...) o un número OCLC.`);
      return cql;
    });
    const esquema = ['dc', 'mods', 'marcxml'].includes(formato) ? formato : 'marcxml';
    const { total, registros } = await buscar({ cql: partes.join(' or '), limite: Math.min(MAX_REGISTROS, ids.length * 2), esquema });
    if (!total) throw new ErrorBne(`No hay ningún registro con el identificador ${ids.join(', ')} en el catálogo de la BNE.`);

    if (formato === 'marcxml' || formato === 'mods') {
      return { texto: registros.map((r) => r.xml).join('\n\n') };
    }
    if (formato === 'dc') return { registros: registros.map((r) => ({ id: r.id, ...r.dc })) };
    if (formato === 'marc') return { texto: registros.map((r) => aMarcTexto(r.marc)).join('\n\n') };
    const fichas = registros.map((r) => resumir(r.marc, { completo: formato === 'completo' }));
    return fichas.length === 1 ? fichas[0] : { registros: fichas };
  }));

  servidor.registerTool('bne_contar_registros', {
    title: 'Contar registros del catálogo de la BNE',
    description: 'Cuenta cuántos registros del catálogo de la BNE cumplen unos filtros, sin descargarlos. Puede desglosar el recuento por año, década, lengua, tipo de material, nivel bibliográfico o disponibilidad digital. ' +
      'Útil para análisis bibliométricos: producción editorial por año, evolución de un tema, peso de cada lengua... ' +
      'Cada valor del desglose es una consulta al servidor, así que los rangos amplios tardan algo más.',
    inputSchema: {
      ...FILTROS,
      desglose: z.enum(['anio', 'decada', 'lengua', 'tipo', 'nivel', 'digital']).optional()
        .describe('Variable por la que desglosar. anio y decada necesitan anio_desde y anio_hasta'),
      valores: z.array(z.string()).max(40).optional()
        .describe('Solo para desglose por lengua: códigos o nombres de las lenguas a contar. Por defecto, las 16 más frecuentes')
    },
    annotations: ANOTACIONES
  }, responder(async (args) => {
    const { desglose } = args;
    if (!desglose) {
      const cql = cqlDeFiltros(args);
      return { consulta_cql: cql, total: await contar(cql) };
    }

    // Cada grupo añade sus condiciones a los filtros comunes
    let grupos;
    const porFechas = desglose === 'anio' || desglose === 'decada';
    if (porFechas) {
      const { anio_desde: desde, anio_hasta: hasta } = args;
      if (!desde || !hasta) throw new ErrorBne('El desglose por año o década necesita anio_desde y anio_hasta.');
      if (desde > hasta) throw new ErrorBne('anio_desde no puede ser posterior a anio_hasta.');
      grupos = [];
      if (desglose === 'anio') {
        if (hasta - desde > 99) throw new ErrorBne('El desglose por año admite como máximo 100 años. Usa el desglose por década para periodos más largos.');
        for (let a = desde; a <= hasta; a++) grupos.push({ valor: String(a), extra: [`alma.main_pub_date=${a}`] });
      } else {
        for (let d = Math.floor(desde / 10) * 10; d <= hasta; d += 10) {
          const ini = Math.max(d, desde);
          const fin = Math.min(d + 9, hasta);
          grupos.push({ valor: `${ini}-${fin}`, extra: [`alma.main_pub_date>=${ini}`, `alma.main_pub_date<=${fin}`] });
        }
        if (grupos.length > 100) throw new ErrorBne('El desglose por década admite como máximo 100 décadas.');
      }
    } else if (desglose === 'lengua') {
      const lista = args.valores?.length ? args.valores
        : ['spa', 'cat', 'glg', 'baq', 'eng', 'fre', 'ger', 'ita', 'por', 'lat', 'ara', 'rus', 'chi', 'jpn', 'heb', 'ast'];
      grupos = lista.map((v) => {
        const codigo = codigoLengua(v);
        if (!codigo) throw new ErrorBne(`No reconozco la lengua "${v}".`);
        return { valor: nombreLengua(codigo), extra: [`alma.language=${codigo}`] };
      });
    } else if (desglose === 'tipo') {
      grupos = Object.entries(TIPOS).map(([nombre, codigo]) => ({ valor: nombre, extra: [`alma.type_of_record=${codigo}`] }));
    } else if (desglose === 'nivel') {
      grupos = Object.entries(NIVELES_BIB).map(([nombre, codigo]) => ({ valor: nombre, extra: [`alma.bib_level=${codigo}`] }));
    } else {
      grupos = [
        { valor: 'con copia digital', extra: ['alma.elocation="bnedigital"'] },
        { valor: 'copia digital de acceso libre', extra: ['alma.elocation="bnedigital"'], negaciones: ['alma.elocation="restringido"'] },
        { valor: 'copia digital de acceso restringido', extra: ['alma.elocation="bnedigital"', 'alma.elocation="restringido"'] }
      ];
    }
    const base = construirCql(args, { sinFechas: porFechas });
    const consultas = grupos.map((g) => construirCql(args, { sinFechas: porFechas, extra: g.extra, negaciones: g.negaciones }));
    const [total, recuentos] = await Promise.all([
      base ? contar(base) : Promise.resolve(null),
      enParalelo(consultas, 4, (cql) => contar(cql))
    ]);
    const filas = grupos.map((g, i) => ({ valor: g.valor, registros: recuentos[i] }));
    const nota = desglose === 'lengua'
      ? 'Un registro puede contar en varias lenguas si tiene más de una (campo 041).'
      : (desglose === 'anio' || desglose === 'decada')
        ? 'El año es el de publicación principal del registro (alma.main_pub_date). Los registros sin año legible no entran en el desglose.'
        : null;
    return {
      consulta_cql_base: base || null,
      total_sin_desglose: total,
      suma_desglose: filas.reduce((s, f) => s + f.registros, 0),
      desglose: filas,
      nota
    };
  }));

  servidor.registerTool('bne_consulta_cql', {
    title: 'Consulta CQL avanzada al catálogo de la BNE',
    description: 'Lanza una consulta CQL directamente contra el servidor SRU del catálogo de la BNE. Admite cualquiera de sus 444 índices (alma.*), los operadores and, or, not y paréntesis ' +
      '(el servidor solo acepta not como última condición: "a and b not c"), ' +
      'las relaciones =, ==, all, adj, <, >, <=, >= y la ordenación con sortBy (alma.title, alma.creator, alma.main_pub_date). ' +
      'Ejemplo: alma.creator all "pardo bazán" and alma.main_pub_date<1900 sortBy alma.main_pub_date/sort.ascending. ' +
      'Consulta bne_indices_cql para ver los índices. Los índices inexistentes se rechazan, porque el servidor los ignora y devolvería todo el catálogo.',
    inputSchema: {
      cql: z.string().min(3).describe('Consulta en CQL'),
      formato: z.enum(['breve', 'completo', 'marc', 'dc', 'solo_total']).optional().describe('breve (por defecto), completo, marc, dc o solo_total'),
      limite: z.number().int().min(1).max(MAX_REGISTROS).optional().describe('Registros por página (1-50, por defecto 10)'),
      inicio: z.number().int().min(1).optional().describe('Posición del primer registro')
    },
    annotations: ANOTACIONES
  }, responder(async ({ cql, formato = 'breve', limite = 10, inicio = 1 }) => {
    const desconocidos = indicesDesconocidos(cql);
    if (desconocidos.length) {
      const pistas = desconocidos.map((i) => {
        const parecidos = sugerirIndices(i, 3);
        return parecidos.length ? `${i} (¿quizá ${parecidos.join(', ')}?)` : i;
      }).join('; ');
      throw new ErrorBne(`Índices que no existen en el catálogo: ${pistas}.`);
    }
    if (/\bany\b\s*"/i.test(cql)) throw new ErrorBne('El servidor de la BNE no admite la relación any. Une los términos con or: (alma.title="a" or alma.title="b").');
    if (formato === 'solo_total') return { consulta_cql: cql, total: await contar(cql) };
    const esquema = formato === 'dc' ? 'dc' : 'marcxml';
    const { total, registros } = await buscar({ cql, limite, inicio, esquema });
    const base = { ...paginacion(total, inicio, registros.length), consulta_cql: cql };
    if (formato === 'dc') return { ...base, registros: registros.map((r) => ({ id: r.id, ...r.dc })) };
    if (formato === 'marc') return { ...base, texto: registros.map((r) => aMarcTexto(r.marc)).join('\n\n') };
    return { ...base, registros: registros.map((r) => resumir(r.marc, { completo: formato === 'completo' })) };
  }));

  servidor.registerTool('bne_indices_cql', {
    title: 'Índices CQL del catálogo de la BNE',
    description: 'Lista los índices de búsqueda del servidor SRU de la BNE. Sin filtro devuelve los más útiles con su explicación; con filtro busca entre los 444 índices por nombre o descripción.',
    inputSchema: {
      filtro: z.string().optional().describe('Texto que buscar en el nombre o la descripción del índice (p. ej. "date", "isbn", "notes")')
    },
    annotations: ANOTACIONES
  }, responder(async ({ filtro }) => {
    if (!filtro) {
      return {
        indices_principales: INDICES_PRINCIPALES,
        relaciones: '= (palabras o frase según el índice), == (valor exacto), all "a b" (todas las palabras), adj "a b" (frase), <, >, <=, >= (fechas y números). No se admite any',
        ordenacion: 'sortBy alma.main_pub_date/sort.descending | alma.title/sort.ascending | alma.creator/sort.ascending',
        aviso: 'Si un índice no existe, el servidor lo ignora y devuelve todo el catálogo. bne_consulta_cql lo comprueba antes de consultar.',
        url_explain: `${urlSru({ cql: 'x' }).split('?')[0]}?version=1.2&operation=explain`
      };
    }
    const f = normalizar(filtro);
    const lista = listaIndices().filter((i) => normalizar(`${i.nombre} ${i.titulo}`).includes(f));
    return { filtro, encontrados: lista.length, indices: lista.slice(0, 100) };
  }));
}

const INDICES_PRINCIPALES = [
  ['alma.all_for_ui', 'Palabras clave en todo el registro'],
  ['alma.title', 'Título (ordenable)'],
  ['alma.creator', 'Autor (ordenable)'],
  ['alma.name', 'Cualquier nombre de persona o entidad'],
  ['alma.subjects', 'Materias'],
  ['alma.genre_form', 'Género o forma'],
  ['alma.publisher', 'Editorial'],
  ['alma.publisher_location', 'Lugar de publicación'],
  ['alma.main_pub_date', 'Año de publicación (ordenable; admite <, >, <=, >=)'],
  ['alma.language', 'Lengua (código MARC: spa, cat, eng...)'],
  ['alma.isbn', 'ISBN (encuentra las formas de 10 y 13 cifras)'],
  ['alma.issn', 'ISSN'],
  ['alma.standard_number', 'Números normalizados, incluido el depósito legal'],
  ['alma.universal_decimal_class_number', 'CDU'],
  ['alma.series', 'Serie o colección'],
  ['alma.notes', 'Notas (5XX)'],
  ['alma.type_of_record', 'Tipo de registro (posición 06 de la cabecera: a, c, e, g, j, k, m, t...)'],
  ['alma.bib_level', 'Nivel bibliográfico (m monografía, s publicación seriada)'],
  ['alma.elocation', 'Enlaces electrónicos (856). "bnedigital" marca las obras digitalizadas; "restringido", las de acceso solo en sala'],
  ['alma.mms_id', 'MMS ID del registro (también rec.id)'],
  ['alma.other_system_number', 'Números de otros sistemas (035): antiguos de la BNE (bimo...) y OCLC'],
  ['alma.uniform_title', 'Título uniforme'],
  ['alma.country_of_publication_new', 'País de publicación'],
  ['alma.mms_createDate', 'Fecha de creación del registro en Alma'],
  ['alma.digital_object_identifier', 'DOI'],
  ['alma.orcid_identifier', 'ORCID de un autor'],
  ['alma.isni_identifier', 'ISNI de un autor'],
  ['alma.PermanentCallNumber', 'Signatura topográfica']
].map(([nombre, descripcion]) => ({ nombre, descripcion }));

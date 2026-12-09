// Lectura de registros MARC21 (MARCXML) y resúmenes legibles

import { limpiarIsbd, signoFinal, unicos, nombreLengua } from './util.js';

export const TIPOS_REGISTRO = {
  a: 'Texto', c: 'Música impresa', d: 'Música manuscrita', e: 'Material cartográfico',
  f: 'Material cartográfico manuscrito', g: 'Material proyectable o vídeo',
  i: 'Grabación sonora no musical', j: 'Grabación sonora musical', k: 'Material gráfico',
  m: 'Recurso electrónico', o: 'Kit', p: 'Materiales mixtos', r: 'Objeto tridimensional',
  t: 'Texto manuscrito'
};

export const NIVELES = {
  a: 'parte de monografía', b: 'parte de publicación seriada', c: 'colección', d: 'subunidad',
  i: 'recurso integrable', m: 'monografía', s: 'publicación seriada'
};

const ESTADOS = { available: 'disponible', unavailable: 'no disponible', check_holdings: 'consultar ejemplares' };

// Códigos de relación MARC ($4) más frecuentes
const RELACIONES = {
  aut: 'autor', trl: 'traductor', ill: 'ilustrador', edt: 'editor literario', pbl: 'editorial',
  nrt: 'narrador', prf: 'intérprete', cmp: 'compositor', lyr: 'letrista', ctb: 'colaborador',
  aui: 'autor de la introducción', aft: 'autor del epílogo', pht: 'fotógrafo', drt: 'director',
  act: 'actor', cnd: 'director de orquesta', com: 'compilador', prt: 'impresor', ths: 'director de tesis',
  dgs: 'director de tesis', dgg: 'institución que otorga el título', sng: 'cantante', arr: 'arreglista',
  ive: 'entrevistado', ivr: 'entrevistador', adp: 'adaptador', ann: 'anotador', art: 'artista'
};

// Convierte el objeto que devuelve fast-xml-parser en un registro sencillo
export function leerRegistro(nodo) {
  const control = {};
  for (const c of nodo.controlfield ?? []) {
    const etiqueta = c['@tag'];
    const valor = typeof c === 'object' ? (c['#text'] ?? '') : String(c);
    control[etiqueta] = String(valor);
  }
  const campos = (nodo.datafield ?? []).map((d) => ({
    tag: String(d['@tag']),
    ind1: d['@ind1'] || ' ',
    ind2: d['@ind2'] || ' ',
    sub: (d.subfield ?? []).map((s) => [
      String(typeof s === 'object' ? s['@code'] : ''),
      String(typeof s === 'object' ? (s['#text'] ?? '') : s).trim()
    ])
  }));
  const lider = typeof nodo.leader === 'object' ? (nodo.leader?.['#text'] ?? '') : String(nodo.leader ?? '');
  return { lider, control, campos };
}

function delTag(reg, ...tags) {
  return reg.campos.filter((c) => tags.includes(c.tag));
}

function valores(campo, codigos) {
  return campo.sub.filter(([c]) => codigos.includes(c)).map(([, v]) => v).filter(Boolean);
}

function primero(campo, codigo) {
  return valores(campo, [codigo])[0] ?? null;
}

// Título propiamente dicho, resto del título y partes (245 $a $b $n $p)
function titulo245(campo) {
  let texto = '';
  let signo = null;
  for (const [codigo, valor] of campo.sub) {
    if (codigo === 'h') {
      signo = signoFinal(valor) ?? signo;
      continue;
    }
    if (!['a', 'b', 'n', 'p'].includes(codigo)) continue;
    const limpio = limpiarIsbd(valor);
    if (!limpio) continue;
    if (!texto) texto = limpio;
    else if (codigo === 'b') texto += ` ${signo ?? ':'} ${limpio}`;
    else texto += (signo ? ` ${signo} ` : (texto.endsWith('.') ? ' ' : '. ')) + limpio;
    signo = signoFinal(valor);
  }
  return texto || null;
}

function soporte245(campo) {
  const h = primero(campo, 'h');
  return h ? limpiarIsbd(h).replace(/^\[|\]$/g, '') : null;
}

// Puntos de acceso de nombre (100/110/111/700/710/711)
function nombre(campo) {
  const tipo = { '0': 'persona', '1': 'entidad', '2': 'congreso' }[campo.tag[1]] ?? 'persona';
  let texto;
  if (tipo === 'persona') texto = valores(campo, ['a', 'b', 'c']).map(limpiarIsbd).join(' ');
  else if (tipo === 'entidad') texto = valores(campo, ['a', 'b']).map(limpiarIsbd).join('. ');
  else texto = valores(campo, ['a', 'n', 'd', 'c']).map(limpiarIsbd).join(' ');
  const fechas = tipo === 'persona' ? primero(campo, 'd') : null;
  // Función: el término de $e o, si falta, el código de relación de $4
  const terminos = valores(campo, ['e']).map(limpiarIsbd);
  const codigos = valores(campo, ['4']).map((c) => RELACIONES[c.trim()] ?? c.trim());
  const funcion = unicos(terminos.length ? terminos : codigos);
  // $0 enlaza a veces con la autoridad de datos.bne.es (http://datos.bne.es/resource/XX...)
  const enlace = valores(campo, ['0']).map((v) => v.match(/datos\.bne\.es\/resource\/(XX\d+)/)?.[1]).find(Boolean);
  return {
    nombre: quitarPunto(limpiarIsbd(texto)),
    fechas: fechas ? quitarPunto(limpiarIsbd(fechas)) : null,
    funcion: funcion.length ? funcion.join(', ') : null,
    tipo,
    id_datos_bne: enlace ?? null
  };
}

// Quita el punto final salvo si cierra una inicial o abreviatura corta (J.)
function quitarPunto(texto) {
  const s = texto.replace(/,$/, '');
  const ultima = s.split(/[\s,]+/).pop() ?? '';
  return s.endsWith('.') && ultima.length > 2 ? s.slice(0, -1) : s;
}

function nombreComoTexto(n) {
  let s = n.nombre;
  if (n.fechas) s += ` (${n.fechas})`;
  if (n.funcion && n.funcion !== 'autor') s += ` [${n.funcion}]`;
  return s;
}

function publicacion(reg) {
  const candidatos = [
    ...delTag(reg, '264').filter((c) => c.ind2 === '1'),
    ...delTag(reg, '260'),
    ...delTag(reg, '264')
  ];
  const campo = candidatos[0];
  if (!campo) return null;
  const lugares = valores(campo, ['a']).map(limpiarIsbd).filter(Boolean);
  const editoriales = valores(campo, ['b']).map(limpiarIsbd).filter(Boolean);
  const fechas = valores(campo, ['c']).map(limpiarIsbd).filter(Boolean);
  let texto = lugares.join(' ; ');
  if (editoriales.length) texto += (texto ? ' : ' : '') + editoriales.join(' : ');
  if (fechas.length) texto += (texto ? ', ' : '') + fechas.join(', ');
  return {
    texto: texto || null,
    lugar: lugares.join(' ; ') || null,
    editorial: editoriales.join(' ; ') || null,
    fecha: fechas.join(', ') || null
  };
}

function anio(reg, pub) {
  const f008 = reg.control['008'] ?? '';
  const fecha1 = f008.slice(7, 11);
  if (/^\d{4}$/.test(fecha1)) return Number(fecha1);
  const m = (pub?.fecha ?? '').match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return m ? Number(m[1]) : null;
}

function descripcionFisica(reg) {
  return delTag(reg, '300').map((c) => {
    const a = limpiarIsbd(primero(c, 'a') ?? '');
    const b = limpiarIsbd(primero(c, 'b') ?? '');
    const d = limpiarIsbd(primero(c, 'c') ?? '');
    const e = limpiarIsbd(primero(c, 'e') ?? '');
    let s = a;
    if (b) s += (s ? ' : ' : '') + b;
    if (d) s += (s ? ' ; ' : '') + d;
    if (e) s += (s ? ' + ' : '') + e;
    return s;
  }).filter(Boolean).join(' / ') || null;
}

function series(reg) {
  const lista = delTag(reg, '490', '440', '830').map((c) => {
    const a = valores(c, ['a', 'n', 'p']).map(limpiarIsbd).join('. ');
    const v = limpiarIsbd(primero(c, 'v') ?? '');
    return v ? `${a} ; ${v}` : a;
  });
  return unicos(lista.filter(Boolean));
}

// Encabezamientos de materia (6XX) con sus subdivisiones
function encabezamiento(campo) {
  const limpios = (codigos) => valores(campo, codigos).map((v) => quitarPunto(limpiarIsbd(v))).filter(Boolean);
  let principal;
  if (['600', '610', '611'].includes(campo.tag)) {
    // Nombre, fechas entre paréntesis y, si lo hay, el título de la obra
    principal = limpios(campo.tag === '600' ? ['a', 'b', 'c', 'q'] : ['a', 'b', 'n', 'c']).join(campo.tag === '610' ? '. ' : ' ');
    const fechas = limpios(['d']).join(' ');
    if (fechas) principal += ` (${fechas.replace(/^\(|\)$/g, '')})`;
    const titulo = limpios(['t', 'n', 'p', 'l']).join('. ');
    if (titulo) principal += `. ${titulo}`;
  } else {
    principal = limpios(['a', 'b', 'c', 'd', 'p', 'l']).join(' ');
  }
  const subdiv = limpios(['v', 'x', 'y', 'z']);
  return [principal, ...subdiv].filter(Boolean).join(' -- ');
}

function enlacesDigitales(reg) {
  return delTag(reg, '856').map((c) => {
    const url = primero(c, 'u');
    if (!url) return null;
    const nota = valores(c, ['z']).join(' ');
    const restringido = /restringid|solo desde|sólo desde/i.test(nota);
    return {
      url,
      fuente: primero(c, 'y') ?? (url.includes('bnedigital') ? 'BNE Digital' : null),
      acceso: restringido ? 'restringido (solo en las sedes de la BNE)' : 'libre',
      nota: nota || null,
      parte: primero(c, '3')
    };
  }).filter(Boolean);
}

function ejemplares(reg) {
  return delTag(reg, 'AVA').map((c) => ({
    sede: primero(c, 'q') ?? primero(c, 'b'),
    ubicacion: primero(c, 'c'),
    signatura: primero(c, 'd'),
    estado: ESTADOS[primero(c, 'e')] ?? primero(c, 'e'),
    ejemplares: primero(c, 'f') ? Number(primero(c, 'f')) : null
  }));
}

function identificadores(reg) {
  const ids = { oclc: [], bne_antiguo: [], otros: [] };
  for (const c of delTag(reg, '035')) {
    for (const v of valores(c, ['a'])) {
      const m = v.match(/^\((.+?)\)\s*(.+)$/);
      if (!m) ids.otros.push(v);
      else if (m[1] === 'OCoLC') ids.oclc.push(m[2]);
      else if (m[1] === 'SpMaBN') ids.bne_antiguo.push(m[2]);
      else ids.otros.push(v);
    }
  }
  for (const c of delTag(reg, '024')) {
    const fuente = primero(c, '2');
    const valor = primero(c, 'a');
    if (valor) ids.otros.push(fuente ? `${fuente}: ${valor}` : valor);
  }
  const n016 = delTag(reg, '016').map((c) => primero(c, 'a')).filter(Boolean);
  ids.numero_bne = n016;
  return ids;
}

const NOTAS = {
  500: 'nota', 501: 'con', 502: 'tesis', 504: 'bibliografía', 505: 'contenido', 506: 'acceso',
  508: 'créditos', 510: 'referencias', 511: 'intérpretes', 515: 'numeración', 518: 'fecha y lugar',
  520: 'resumen', 521: 'público', 530: 'otros soportes', 533: 'reproducción', 534: 'original',
  538: 'requisitos técnicos', 540: 'condiciones de uso', 545: 'datos biográficos o históricos',
  546: 'lengua', 550: 'entidad emisora', 555: 'índices', 561: 'procedencia', 563: 'encuadernación',
  580: 'relación', 586: 'premios', 588: 'fuente de la descripción', 594: 'nota local', 595: 'nota local',
  597: 'nota local'
};

function notas(reg) {
  const salida = [];
  for (const c of reg.campos) {
    const n = Number(c.tag);
    if (!(n >= 500 && n < 600)) continue;
    const texto = c.sub.filter(([k]) => !['5', '6', '8', '9', '2', 'u'].includes(k))
      .map(([, v]) => v).filter(Boolean).join(' ').trim();
    if (texto) salida.push({ tipo: NOTAS[n] ?? `nota ${c.tag}`, texto });
  }
  return salida;
}

export function enlaceCatalogo(mms) {
  return `https://catalogo.bne.es/discovery/fulldisplay?docid=alma${mms}&context=L&vid=34BNE_INST:CATALOGO&lang=es`;
}

// Resumen de un registro: breve para listas de resultados, completo para la ficha
export function resumir(reg, { completo = false } = {}) {
  const mms = reg.control['001'] ?? null;
  const tipoCodigo = reg.lider[6];
  const nivelCodigo = reg.lider[7];
  const tipo = [TIPOS_REGISTRO[tipoCodigo] ?? tipoCodigo, NIVELES[nivelCodigo]].filter(Boolean).join(', ');
  const f245 = delTag(reg, '245')[0];
  const pub = publicacion(reg);
  const principales = delTag(reg, '100', '110', '111').map(nombre);
  const secundarios = delTag(reg, '700', '710', '711').filter((c) => !primero(c, 't')).map(nombre);
  const autores = [...principales, ...secundarios];
  const f008 = reg.control['008'] ?? '';
  const lengua = f008.slice(35, 38).replace(/[^a-z]/g, '') || null;
  const isbn = delTag(reg, '020').flatMap((c) => {
    const a = primero(c, 'a');
    const q = valores(c, ['q']).map(limpiarIsbd).join(', ');
    return a ? [q ? `${limpiarIsbd(a)} (${q})` : limpiarIsbd(a)] : [];
  });
  const materias = unicos(delTag(reg, '600', '610', '611', '630', '647', '648', '650', '651').map(encabezamiento));
  const generos = unicos(delTag(reg, '655').map(encabezamiento));
  const digital = enlacesDigitales(reg);
  const edicion = delTag(reg, '250').map((c) => valores(c, ['a', 'b']).map(limpiarIsbd).join(' / ')).filter(Boolean);

  const breve = {
    mms_id: mms,
    tipo,
    titulo: f245 ? titulo245(f245) : null,
    autores: autores.slice(0, completo ? 50 : 5).map(nombreComoTexto),
    edicion: edicion[0] ?? null,
    publicacion: pub?.texto ?? null,
    anio: anio(reg, pub),
    lengua: nombreLengua(lengua),
    isbn: completo ? isbn : isbn.slice(0, 2),
    materias: completo ? materias : materias.slice(0, 4),
    en_linea: digital.length ? (completo ? digital : digital.slice(0, 1).map(({ url, fuente, acceso }) => ({ url, fuente, acceso }))) : null,
    enlace_catalogo: mms ? enlaceCatalogo(mms) : null
  };
  if (!completo) return breve;

  const f041 = delTag(reg, '041')[0];
  return {
    ...breve,
    soporte: f245 ? soporte245(f245) : null,
    mencion_responsabilidad: f245 ? limpiarIsbd(primero(f245, 'c') ?? '') || null : null,
    titulo_uniforme: delTag(reg, '130', '240').map((c) => valores(c, ['a', 'l', 'n', 'p', 'f']).map(limpiarIsbd).join('. ')).filter(Boolean),
    otros_titulos: delTag(reg, '246', '740').map((c) => valores(c, ['a', 'b', 'n', 'p']).map(limpiarIsbd).join(' : ')).filter(Boolean),
    autores_detalle: autores,
    obras_relacionadas: delTag(reg, '700', '710', '711', '730').filter((c) => primero(c, 't') || c.tag === '730')
      .map((c) => valores(c, ['a', 'b', 'c', 'd', 't', 'l']).map(limpiarIsbd).join(' ')),
    lugar_publicacion: pub?.lugar ?? null,
    editorial: pub?.editorial ?? null,
    fecha_publicacion: pub?.fecha ?? null,
    descripcion_fisica: descripcionFisica(reg),
    series: series(reg),
    lenguas: f041 ? valores(f041, ['a']).map(nombreLengua) : [],
    lengua_original: f041 ? valores(f041, ['h']).map(nombreLengua) : [],
    issn: delTag(reg, '022').map((c) => primero(c, 'a')).filter(Boolean),
    deposito_legal: delTag(reg, '017').map((c) => primero(c, 'a')).filter(Boolean),
    cdu: delTag(reg, '080').map((c) => valores(c, ['a', 'b']).join(' ')).filter(Boolean),
    generos_formas: generos,
    palabras_clave: unicos(delTag(reg, '653').flatMap((c) => valores(c, ['a']))),
    periodicidad: delTag(reg, '310').map((c) => primero(c, 'a')).filter(Boolean)[0] ?? null,
    numeracion: delTag(reg, '362').map((c) => primero(c, 'a')).filter(Boolean),
    notas: notas(reg),
    identificadores: identificadores(reg),
    ejemplares: ejemplares(reg),
    fecha_actualizacion: formatearFecha005(reg.control['005'])
  };
}

function formatearFecha005(valor) {
  const m = String(valor ?? '').match(/^(\d{4})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

// Vista MARC legible, una línea por campo
export function aMarcTexto(reg) {
  const lineas = [`LDR    ${reg.lider}`];
  for (const [tag, valor] of Object.entries(reg.control)) lineas.push(`${tag}    ${valor}`);
  for (const c of reg.campos) {
    const ind = `${c.ind1 === ' ' ? '#' : c.ind1}${c.ind2 === ' ' ? '#' : c.ind2}`;
    lineas.push(`${c.tag} ${ind} ${c.sub.map(([k, v]) => `$${k} ${v}`).join(' ')}`);
  }
  return lineas.join('\n');
}

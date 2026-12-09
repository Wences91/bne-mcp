// Utilidades comunes

export function sinTildes(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Minúsculas, sin tildes y sin signos: para comparar cadenas
export function normalizar(texto) {
  return sinTildes(texto).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function contieneTodo(texto, terminos) {
  const t = ' ' + normalizar(texto) + ' ';
  return terminos.every((x) => t.includes(normalizar(x)));
}

// Quita la puntuación ISBD que cierra un elemento (/ : ; = ,)
export function limpiarIsbd(texto) {
  let s = String(texto ?? '').replace(/\s+/g, ' ').trim();
  let previo;
  do {
    previo = s;
    s = s.replace(/\s*[/:;=,]\s*$/, '').trim();
  } while (s !== previo);
  return s;
}

// Signo ISBD con el que termina un elemento, si lo hay
export function signoFinal(texto) {
  const m = String(texto ?? '').trim().match(/\s([/:;=])$/);
  return m ? m[1] : null;
}

// Elimina claves vacías (null, '', [], {}) de forma recursiva
export function compactar(valor) {
  if (Array.isArray(valor)) {
    const lista = valor.map(compactar).filter((v) => !vacio(v));
    return lista;
  }
  if (valor && typeof valor === 'object') {
    const salida = {};
    for (const [k, v] of Object.entries(valor)) {
      const c = compactar(v);
      if (!vacio(c)) salida[k] = c;
    }
    return salida;
  }
  return valor;
}

function vacio(v) {
  if (v === null || v === undefined || v === '') return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v).length === 0;
  return false;
}

export function aTexto(objeto) {
  return JSON.stringify(compactar(objeto), null, 2);
}

export function unicos(lista) {
  return [...new Set(lista.filter((x) => x !== null && x !== undefined && x !== ''))];
}

export function acotar(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

// Escapa un término para usarlo entre comillas en CQL
export function escaparCql(termino) {
  return String(termino).replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
}

export function limpiarIsbn(isbn) {
  return String(isbn ?? '').toUpperCase().replace(/[^0-9X]/g, '');
}

// Ejecuta tareas con un máximo de promesas en paralelo
export async function enParalelo(elementos, max, tarea) {
  const resultados = new Array(elementos.length);
  let siguiente = 0;
  async function trabajador() {
    while (siguiente < elementos.length) {
      const i = siguiente++;
      resultados[i] = await tarea(elementos[i], i);
    }
  }
  const n = Math.min(max, elementos.length);
  await Promise.all(Array.from({ length: n }, trabajador));
  return resultados;
}

// Nombres de las lenguas más frecuentes (códigos MARC / ISO 639-2)
export const LENGUAS = {
  spa: 'español', cat: 'catalán', glg: 'gallego', baq: 'euskera', eus: 'euskera', ast: 'asturiano',
  arg: 'aragonés', oci: 'occitano', eng: 'inglés', fre: 'francés', fra: 'francés', ger: 'alemán',
  deu: 'alemán', ita: 'italiano', por: 'portugués', lat: 'latín', grc: 'griego antiguo', gre: 'griego',
  ara: 'árabe', heb: 'hebreo', lad: 'judeoespañol', rus: 'ruso', pol: 'polaco', cze: 'checo',
  rum: 'rumano', dut: 'neerlandés', swe: 'sueco', dan: 'danés', nor: 'noruego', fin: 'finés',
  hun: 'húngaro', tur: 'turco', chi: 'chino', jpn: 'japonés', kor: 'coreano', per: 'persa',
  hin: 'hindi', que: 'quechua', grn: 'guaraní', nah: 'náhuatl', mul: 'varias lenguas',
  und: 'indeterminada', zxx: 'sin contenido lingüístico'
};

// MARC usa los códigos bibliográficos de ISO 639-2 (fre, ger, baq...)
const CODIGOS_T = {
  fra: 'fre', deu: 'ger', eus: 'baq', zho: 'chi', nld: 'dut', ces: 'cze', ron: 'rum', fas: 'per',
  ell: 'gre', sqi: 'alb', hye: 'arm', mya: 'bur', kat: 'geo', isl: 'ice', mkd: 'mac', mri: 'mao',
  msa: 'may', slk: 'slo', bod: 'tib', cym: 'wel'
};

// Acepta un código (spa) o un nombre (español, castellano, inglés...)
export function codigoLengua(valor) {
  const v = normalizar(valor);
  if (/^[a-z]{3}$/.test(v)) return CODIGOS_T[v] ?? v;
  const alias = { castellano: 'spa', valenciano: 'cat', vasco: 'baq', euskera: 'baq' };
  if (alias[v]) return alias[v];
  for (const [codigo, nombre] of Object.entries(LENGUAS)) {
    if (normalizar(nombre) === v) return codigo;
  }
  return null;
}

export function nombreLengua(codigo) {
  if (!codigo) return null;
  const c = String(codigo).trim().toLowerCase();
  return LENGUAS[c] ? `${c} (${LENGUAS[c]})` : c;
}

// Peticiones HTTP a los servicios de la BNE: límite de concurrencia,
// tiempo máximo, un reintento ante fallos de red o errores 5xx y caché breve

const AGENTE = 'bne-mcp/1.0 (servidor MCP no oficial; consultas de investigación)';
const MAX_SIMULTANEAS = 4;
const CACHE_MAX = 300;
const CACHE_MS = 10 * 60 * 1000;

let fetchImpl = (...args) => globalThis.fetch(...args);
const cache = new Map();
let activas = 0;
const cola = [];

export class ErrorBne extends Error {
  constructor(mensaje, { url, estado, cuerpo } = {}) {
    super(mensaje);
    this.name = 'ErrorBne';
    this.url = url;
    this.estado = estado;
    this.cuerpo = cuerpo;
  }
}

// Para los tests: sustituye fetch por una función propia
export function usarFetch(funcion) {
  fetchImpl = funcion;
  cache.clear();
}

async function turno() {
  if (activas >= MAX_SIMULTANEAS) await new Promise((resolver) => cola.push(resolver));
  activas++;
}

function liberar() {
  activas--;
  const siguiente = cola.shift();
  if (siguiente) siguiente();
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

export async function obtener(url, opciones = {}) {
  const {
    servicio = new URL(url).hostname,
    timeout = 30000,
    accept = '*/*',
    metodo = 'GET',
    cuerpo = null,
    tipoCuerpo = 'application/x-www-form-urlencoded',
    reintentos = 1,
    cachear = true
  } = opciones;

  const clave = `${metodo} ${url} ${accept} ${cuerpo ?? ''}`;
  const enCache = cache.get(clave);
  if (cachear && enCache && enCache.expira > Date.now()) return enCache.texto;

  await turno();
  try {
    for (let intento = 0; ; intento++) {
      let respuesta;
      try {
        const cabeceras = { 'User-Agent': AGENTE, Accept: accept };
        if (cuerpo) cabeceras['Content-Type'] = tipoCuerpo;
        respuesta = await fetchImpl(url, {
          method: metodo,
          headers: cabeceras,
          body: cuerpo ?? undefined,
          signal: AbortSignal.timeout(timeout)
        });
      } catch (e) {
        if (intento < reintentos) {
          await espera(1000 * (intento + 1));
          continue;
        }
        const motivo = e?.name === 'TimeoutError' || e?.name === 'AbortError'
          ? `no respondió en ${Math.round(timeout / 1000)} s`
          : `no está accesible (${e?.cause?.code || e?.message || 'error de red'})`;
        throw new ErrorBne(`${servicio} ${motivo}. Puede estar caído o lento; prueba de nuevo en unos minutos.`, { url });
      }

      const texto = await respuesta.text();
      if (respuesta.status >= 500 && intento < reintentos) {
        await espera(1500 * (intento + 1));
        continue;
      }
      if (!respuesta.ok) {
        throw new ErrorBne(`${servicio} respondió con el error HTTP ${respuesta.status}.`, {
          url, estado: respuesta.status, cuerpo: texto.slice(0, 2000)
        });
      }
      if (cachear) guardar(clave, texto);
      return texto;
    }
  } finally {
    liberar();
  }
}

function guardar(clave, texto) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(clave, { texto, expira: Date.now() + CACHE_MS });
}

// Pruebas de extremo a extremo: un cliente MCP llama a las herramientas
// y los servicios de la BNE se simulan con respuestas reales capturadas

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { crearServidor } from '../src/servidor.js';
import { usarFetch } from '../src/http.js';
import {
  REGISTROS, porId, JSONLD, leer, respuestaSru, respuestaDiagnostico, sparqlJson, respuesta,
  parametrosSru, consultaSparql
} from './ayuda.js';

let cliente;
let peticiones = [];
let simulador = async () => respuesta('sin simular', 500);

before(async () => {
  usarFetch(async (url, opciones) => {
    peticiones.push({ url, opciones });
    return simulador(url, opciones);
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await crearServidor().connect(a);
  cliente = new Client({ name: 'pruebas', version: '1.0.0' });
  await cliente.connect(b);
});

after(async () => cliente.close());

async function llamar(nombre, args) {
  peticiones = [];
  const r = await cliente.callTool({ name: nombre, arguments: args });
  const texto = r.content.map((c) => c.text).join('\n');
  let json = null;
  try { json = JSON.parse(r.content[0].text); } catch { /* texto plano */ }
  return { error: !!r.isError, texto, json };
}

test('lista las diez herramientas, todas de solo lectura', async () => {
  const { tools } = await cliente.listTools();
  assert.equal(tools.length, 10);
  assert.ok(tools.every((t) => t.name.startsWith('bne_') && t.annotations?.readOnlyHint === true));
});

test('bne_buscar_catalogo: consulta, paginación y fichas breves', async () => {
  simulador = async (url) => respuesta(respuestaSru([porId('991015550559708606'), porId('991009841089708606')], 107));
  const r = await llamar('bne_buscar_catalogo', { titulo: 'familia de pascual duarte', autor: 'cela', limite: 2, orden: 'fecha_desc' });
  assert.equal(r.error, false);
  const p = parametrosSru(peticiones[0].url);
  assert.equal(p.query, 'alma.title all "familia de pascual duarte" and alma.creator all "cela" sortBy alma.main_pub_date/sort.descending');
  assert.equal(p.max, 2);
  assert.equal(p.esquema, 'marcxml');
  assert.equal(r.json.total, 107);
  assert.equal(r.json.siguiente_inicio, 3);
  assert.equal(r.json.registros.length, 2);
  assert.equal(r.json.registros[1].titulo, "`A'ilat Baskuwal Duwart");
  assert.equal(r.json.registros[1].lengua, 'ara (árabe)');
});

test('bne_buscar_catalogo: sin criterios devuelve un error claro', async () => {
  const r = await llamar('bne_buscar_catalogo', { orden: 'titulo' });
  assert.equal(r.error, true);
  assert.match(r.texto, /al menos un criterio/);
  assert.equal(peticiones.length, 0);
});

test('bne_obtener_registro: varios identificadores, ficha completa', async () => {
  simulador = async () => respuesta(respuestaSru([porId('991002673199708606'), porId('991045904669708606')]));
  const r = await llamar('bne_obtener_registro', { id: '991002673199708606, bima0000007173' });
  assert.equal(parametrosSru(peticiones[0].url).query, 'rec.id=991002673199708606 or alma.other_system_number="bima0000007173"');
  assert.equal(r.json.registros.length, 2);
  assert.equal(r.json.registros[0].ejemplares.length, 2);
  assert.equal(r.json.registros[1].en_linea[0].acceso, 'restringido (solo en las sedes de la BNE)');
});

test('bne_obtener_registro: MARC legible, Dublin Core y errores', async () => {
  simulador = async () => respuesta(respuestaSru([porId('991009841089708606')]));
  const marc = await llamar('bne_obtener_registro', { id: '991009841089708606', formato: 'marc' });
  assert.match(marc.texto, /^LDR/);
  assert.match(marc.texto, /\n100 1# \$a Cela, Camilo José \$d 1916-2002/);

  simulador = async () => respuesta(leer('sru_dc.xml'));
  const dc = await llamar('bne_obtener_registro', { id: '991015550559708606', formato: 'dc' });
  assert.equal(parametrosSru(peticiones[0].url).esquema, 'dc');
  assert.equal(dc.json.registros[0].language[0], 'spa');

  const malo = await llamar('bne_obtener_registro', { id: 'hola' });
  assert.equal(malo.error, true);
  assert.match(malo.texto, /No reconozco el identificador "hola"/);

  simulador = async () => respuesta(respuestaSru([], 0));
  const nada = await llamar('bne_obtener_registro', { id: '991000000000008606' });
  assert.equal(nada.error, true);
  assert.match(nada.texto, /No hay ningún registro/);
});

test('bne_contar_registros: desglose por década con sus consultas', async () => {
  simulador = async (url) => {
    const q = parametrosSru(url).query;
    const desde = q.match(/main_pub_date>=(\d+)/)?.[1];
    return respuesta(respuestaSru([], desde ? Number(desde) - 1900 : 500));
  };
  const r = await llamar('bne_contar_registros', { materia: 'bibliometría', anio_desde: 1975, anio_hasta: 2004, desglose: 'decada' });
  assert.equal(r.error, false);
  assert.deepEqual(r.json.desglose, [
    { valor: '1975-1979', registros: 75 },
    { valor: '1980-1989', registros: 80 },
    { valor: '1990-1999', registros: 90 },
    { valor: '2000-2004', registros: 100 }
  ]);
  assert.equal(r.json.total_sin_desglose, 500);
  assert.equal(r.json.suma_desglose, 345);
  assert.equal(r.json.consulta_cql_base, 'alma.subjects all "bibliometría"');
  const consultas = peticiones.map((p) => parametrosSru(p.url).query);
  assert.ok(consultas.includes('alma.subjects all "bibliometría" and alma.main_pub_date>=1980 and alma.main_pub_date<=1989'));
  assert.ok(peticiones.every((p) => parametrosSru(p.url).max === 0));
});

test('bne_contar_registros: desglose digital y límites', async () => {
  simulador = async () => respuesta(respuestaSru([], 7));
  const r = await llamar('bne_contar_registros', { autor: 'pardo bazán', desglose: 'digital' });
  assert.equal(r.json.desglose.length, 3);
  const consultas = peticiones.map((p) => parametrosSru(p.url).query);
  assert.ok(consultas.includes('alma.creator all "pardo bazán" and alma.elocation="bnedigital" not alma.elocation="restringido"'));

  const largo = await llamar('bne_contar_registros', { autor: 'x', anio_desde: 1800, anio_hasta: 2000, desglose: 'anio' });
  assert.equal(largo.error, true);
  assert.match(largo.texto, /como máximo 100 años/);
});

test('bne_consulta_cql: valida índices y relaciones antes de consultar', async () => {
  const r1 = await llamar('bne_consulta_cql', { cql: 'alma.autor="cela"' });
  assert.equal(r1.error, true);
  assert.match(r1.texto, /alma\.autor/);
  const r2 = await llamar('bne_consulta_cql', { cql: 'alma.title any "quijote sancho"' });
  assert.equal(r2.error, true);
  assert.match(r2.texto, /no admite la relación any/);
  assert.equal(peticiones.length, 0);

  simulador = async () => respuesta(respuestaSru([], 85));
  const r3 = await llamar('bne_consulta_cql', { cql: 'alma.creator all "pardo bazán" and alma.main_pub_date<1900', formato: 'solo_total' });
  assert.equal(r3.json.total, 85);

  simulador = async () => respuesta(respuestaDiagnostico());
  const r4 = await llamar('bne_consulta_cql', { cql: 'alma.title="quijote" and' });
  assert.equal(r4.error, true);
  assert.match(r4.texto, /no es válida/);
});

test('bne_indices_cql', async () => {
  const r = await llamar('bne_indices_cql', {});
  assert.ok(r.json.indices_principales.length > 20);
  const f = await llamar('bne_indices_cql', { filtro: 'orcid' });
  assert.ok(f.json.indices.some((i) => i.nombre === 'alma.orcid_identifier'));
});

test('bne_buscar_autoridades: descarta las coincidencias falsas del índice de texto', async () => {
  simulador = async () => respuesta(sparqlJson([
    { r: 'https://datos.bne.es/resource/XX922976', nombre: 'Alas, Leopoldo', fechas: '1852-1901', coincidencia: 'Clarín', obras: 59 },
    { r: 'https://datos.bne.es/resource/XX847293', nombre: 'Barrantes, Vicente', fechas: '1829-1898', coincidencia: 'Brocado, Clarín,', obras: 35 },
    { r: 'https://datos.bne.es/resource/XX918549', nombre: 'Terrés, Antonio', coincidencia: 'Terrés, Antonio', obras: 24 },
    { r: 'https://datos.bne.es/resource/XX877138', nombre: 'Franklin, Benjamin', coincidencia: 'Franklin, Bendzhamin', obras: 14 }
  ]), 200, 'application/sparql-results+json');
  const r = await llamar('bne_buscar_autoridades', { nombre: 'clarin' });
  const q = consultaSparql(peticiones[0].url, peticiones[0].opciones);
  assert.match(q, /bif:contains "\('clarin' OR 'clárin' OR 'clarín' OR 'clariñ'\)"/);
  assert.equal(r.json.encontrados, 2);
  assert.deepEqual(r.json.resultados.map((x) => x.id), ['XX922976', 'XX847293']);
  assert.equal(r.json.resultados[0].coincide_con, 'Clarín');
  assert.equal(r.json.resultados[0].obras, 59);
});

test('bne_obtener_autoridad: resuelve VIAF, lee el JSON-LD y lista obras', async () => {
  simulador = async (url, opciones) => {
    if (url.endsWith('.jsonld')) return respuesta(JSON.stringify(JSONLD.persona), 200, 'application/ld+json');
    const q = consultaSparql(url, opciones);
    if (q.includes('VALUES ?l')) return respuesta(sparqlJson([{ r: 'https://datos.bne.es/resource/XX829232' }]));
    if (q.includes('bne:OP5001 ?obra')) {
      return respuesta(sparqlJson([
        { obra: 'https://datos.bne.es/resource/XX3383721', titulo: 'La colmena', ediciones: 111, lenguas: 7 },
        { obra: 'https://datos.bne.es/resource/XX1881900', titulo: 'La familia de Pascual Duarte', ediciones: 95, lenguas: 12 }
      ]));
    }
    return respuesta('?', 500);
  };
  const r = await llamar('bne_obtener_autoridad', { id: 'viaf:14767431', limite_obras: 2 });
  assert.equal(r.error, false);
  const resolver = consultaSparql(peticiones[0].url, peticiones[0].opciones);
  assert.match(resolver, /"http:\/\/viaf\.org\/viaf\/14767431\/"/);
  assert.match(resolver, /bne:P6024/);
  assert.equal(r.json.id, 'XX829232');
  assert.equal(r.json.nombre, 'Cela, Camilo José');
  assert.equal(r.json.genero, 'Masculino');
  assert.deepEqual(r.json.obras_principales[1], { id: 'XX1881900', titulo: 'La familia de Pascual Duarte', ediciones: 95, lenguas: 12 });
  assert.match(r.json.aviso, /cargas periódicas/);
});

test('bne_obtener_autoridad: identificador no reconocido o sin resultados', async () => {
  const r = await llamar('bne_obtener_autoridad', { id: 'cela' });
  assert.equal(r.error, true);
  assert.match(r.texto, /No reconozco el identificador/);

  simulador = async () => respuesta(sparqlJson([]));
  const r2 = await llamar('bne_obtener_autoridad', { id: 'Q123456789' });
  assert.equal(r2.error, true);
  assert.match(r2.texto, /ninguna autoridad enlazada/);
});

test('bne_ediciones_obra: resúmenes por lengua y década', async () => {
  simulador = async (url, opciones) => {
    const q = consultaSparql(url, opciones);
    if (q.includes('LIMIT 1')) return respuesta(sparqlJson([{ titulo: 'La familia de Pascual Duarte', autor: 'Cela, Camilo José' }]));
    return respuesta(sparqlJson([
      { m: 'https://datos.bne.es/resource/bimo0001843046', lengua: 'Español', titulo: 'La familia de Pascual Duarte', editorial: 'El País', lugar: 'Madrid', fecha: '[2002]', mms: '991012178129708606' },
      { m: 'https://datos.bne.es/resource/bimo0000655318', lengua: 'Español', titulo: 'La familia de Pascual Duarte', editorial: 'Destino', lugar: 'Barcelona', fecha: '[1965]', mms: '991029734919708606' },
      { m: 'https://datos.bne.es/resource/bimo0001309931', lengua: 'Alemán', titulo: 'Pascual Duartes Familie', editorial: 'J.P. Toth', lugar: 'Hamburg', fecha: '1949', mms: '991053443369708606' }
    ]));
  };
  const r = await llamar('bne_ediciones_obra', { id: 'xx1881900' });
  assert.equal(r.json.total_ediciones, 3);
  assert.deepEqual(r.json.por_lengua, { Español: 2, Alemán: 1 });
  assert.deepEqual(r.json.por_decada, { '1940s': 1, '1960s': 1, '2000s': 1 });
  assert.equal(r.json.primera_edicion_registrada, 1949);
  assert.deepEqual(r.json.ediciones.map((e) => e.anio), [1949, 1965, 2002]);
  assert.match(r.json.ediciones[0].enlace_catalogo, /alma991053443369708606/);

  const aleman = await llamar('bne_ediciones_obra', { id: 'XX1881900', lengua: 'alemán' });
  assert.equal(aleman.json.mostrando, 1);
});

test('bne_consulta_sparql: añade LIMIT, rechaza escrituras y muestra los errores de Virtuoso', async () => {
  simulador = async () => respuesta(sparqlJson([{ n: 5 }]));
  const r = await llamar('bne_consulta_sparql', { consulta: 'SELECT (COUNT(?s) AS ?n) WHERE { ?s a bne:C1005 }' });
  const q = consultaSparql(peticiones[0].url, peticiones[0].opciones);
  assert.match(q, /^PREFIX bne:/);
  assert.match(q, /LIMIT 200$/);
  assert.deepEqual(r.json.filas, [{ n: '5' }]);

  const w = await llamar('bne_consulta_sparql', { consulta: 'INSERT DATA { <a> <b> <c> }' });
  assert.equal(w.error, true);

  simulador = async () => respuesta('Virtuoso 37000 Error SP030: SPARQL compiler, line 3: syntax error at \'}\'', 400, 'text/plain');
  const e = await llamar('bne_consulta_sparql', { consulta: 'SELECT ?s WHERE { ?s ?p }' });
  assert.equal(e.error, true);
  assert.match(e.texto, /rechazó la consulta: Virtuoso 37000 Error SP030/);
});

test('consultas SPARQL largas se envían por POST', async () => {
  simulador = async () => respuesta(sparqlJson([]));
  const larga = `SELECT ?s WHERE { VALUES ?s { ${Array.from({ length: 80 }, (_, i) => `<https://datos.bne.es/resource/XX${100000 + i}>`).join(' ')} } }`;
  await llamar('bne_consulta_sparql', { consulta: larga });
  assert.equal(peticiones[0].opciones.method, 'POST');
  assert.match(consultaSparql(peticiones[0].url, peticiones[0].opciones), /XX100079/);
});

test('fallo de red: reintenta una vez y explica el problema', async () => {
  simulador = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
  const r = await llamar('bne_contar_registros', { titulo: 'quijote' });
  assert.equal(r.error, true);
  assert.equal(peticiones.length, 2);
  assert.match(r.texto, /catalogo\.bne\.es\) no está accesible \(ECONNREFUSED\)/);
});

test('manifest.json y package.json coinciden con el servidor', async () => {
  const manifiesto = JSON.parse(leer('../../manifest.json'));
  const paquete = JSON.parse(leer('../../package.json'));
  const { tools } = await cliente.listTools();
  assert.deepEqual(manifiesto.tools.map((t) => t.name).sort(), tools.map((t) => t.name).sort());
  assert.equal(manifiesto.version, paquete.version);
  assert.equal(cliente.getServerVersion().version, paquete.version);
});

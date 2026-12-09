// Construcción de consultas CQL y SPARQL, y lectura de respuestas

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  construirCql, conOrden, cqlParaId, indicesDesconocidos, sugerirIndices, leerRespuestaSru, listaIndices
} from '../src/catalogo.js';
import {
  terminosBusqueda, variantesTermino, expresionTexto, leerAutoridadJsonLd, identificadoresExternos
} from '../src/datosbne.js';
import { codigoLengua, limpiarIsbd, compactar } from '../src/util.js';
import { leer, respuestaDiagnostico, JSONLD } from './ayuda.js';

test('CQL: filtros de texto con all, identificadores y fechas', () => {
  assert.equal(
    construirCql({ titulo: 'cien años de soledad', autor: 'García Márquez', anio_desde: 1967, anio_hasta: 1970 }),
    'alma.title all "cien años de soledad" and alma.creator all "García Márquez" and alma.main_pub_date>=1967 and alma.main_pub_date<=1970'
  );
  assert.equal(construirCql({ isbn: '978-84-376-0494-7' }), 'alma.isbn=9788437604947');
  assert.equal(construirCql({ anio_desde: 2020, anio_hasta: 2020 }), 'alma.main_pub_date=2020');
  assert.equal(construirCql({ lengua: 'catalán', tipo: 'mapa', nivel: 'monografia' }), 'alma.language=cat and alma.type_of_record=e and alma.bib_level=m');
  assert.equal(construirCql({ deposito_legal: 'M 19691-1992' }), 'alma.standard_number="M 19691-1992"');
  assert.equal(construirCql({ titulo: 'el "otro" libro' }), 'alma.title all "el \\"otro\\" libro"');
  assert.equal(construirCql({}), '');
});

test('CQL: el filtro de acceso libre deja el not al final, como exige el servidor', () => {
  const cql = construirCql({ titulo: 'quijote', digitalizado: 'acceso_libre', anio_hasta: 1700 });
  assert.equal(cql, 'alma.title all "quijote" and alma.elocation="bnedigital" and alma.main_pub_date<=1700 not alma.elocation="restringido"');
  const conExtra = construirCql({ titulo: 'quijote', digitalizado: 'acceso_libre' }, { extra: ['alma.main_pub_date=1605'] });
  assert.ok(conExtra.endsWith('and alma.main_pub_date=1605 not alma.elocation="restringido"'));
  assert.equal(conOrden(cql, 'fecha_desc'), `${cql} sortBy alma.main_pub_date/sort.descending`);
  assert.equal(conOrden(cql, 'relevancia'), cql);
});

test('CQL: errores de filtros', () => {
  assert.throws(() => construirCql({ isbn: '123' }), /ISBN/);
  assert.throws(() => construirCql({ lengua: 'élfico' }), /lengua/);
  assert.throws(() => construirCql({ anio_desde: 2000, anio_hasta: 1990 }), /anio_desde/);
});

test('identificadores de registro', () => {
  assert.equal(cqlParaId('991015550559708606'), 'rec.id=991015550559708606');
  assert.equal(cqlParaId('https://catalogo.bne.es/discovery/fulldisplay?docid=alma991015550559708606&vid=34BNE_INST:CATALOGO'), 'rec.id=991015550559708606');
  assert.equal(cqlParaId('bimo0000658969'), 'alma.other_system_number="bimo0000658969"');
  assert.equal(cqlParaId('a5534507'), 'alma.other_system_number="a5534507"');
  assert.equal(cqlParaId('(OCoLC)1201136404'), 'alma.oclc_control_number_035_a="1201136404"');
  assert.equal(cqlParaId('hola'), null);
});

test('índices: detecta los que no existen e ignora el texto entre comillas', () => {
  assert.equal(listaIndices().length, 444);
  assert.deepEqual(indicesDesconocidos('alma.title all "alma.falso" and rec.id=1 and alma.PermanentCallNumber="x"'), []);
  assert.deepEqual(indicesDesconocidos('alma.titel="x" and alma.creator="y"'), ['alma.titel']);
  assert.equal(sugerirIndices('alma.titel')[0], 'alma.title');
});

test('respuesta SRU con diagnóstico de consulta no válida', () => {
  assert.throws(() => leerRespuestaSru(respuestaDiagnostico()), /consulta CQL no es válida/);
  assert.throws(() => leerRespuestaSru('<html>error</html>'), /respuesta inesperada/);
});

test('respuesta SRU en Dublin Core (real)', () => {
  const { total, registros } = leerRespuestaSru(leer('sru_dc.xml'), 'dc');
  assert.equal(total, 1);
  assert.equal(registros[0].id, '991015550559708606');
  assert.equal(registros[0].dc.contributor.length, 4);
  assert.deepEqual(registros[0].dc.date, ['D.L. 1992', '1992']);
  assert.ok(registros[0].dc.identifier.includes('84-7483-844-4'));
});

test('búsqueda de texto en datos.bne.es: términos y variantes con tilde', () => {
  assert.deepEqual(terminosBusqueda('Cervantes Saavedra, Miguel de'), ['cervantes', 'saavedra', 'miguel']);
  assert.deepEqual(variantesTermino('josé'), ['josé', 'jose']);
  assert.ok(variantesTermino('jose').includes('josé'));
  assert.ok(variantesTermino('nunez').includes('nuñez'));
  assert.ok(variantesTermino('marquez').includes('márquez'));
  assert.equal(expresionTexto(['cela']), "('cela' OR 'céla' OR 'celá')");
});

test('ficha de persona desde el JSON-LD real de datos.bne.es', () => {
  const f = leerAutoridadJsonLd(JSONLD.persona, 'XX829232');
  assert.equal(f.tipo, 'persona');
  assert.equal(f.nombre, 'Cela, Camilo José');
  assert.equal(f.fechas, '1916-2002');
  assert.equal(f.nacimiento, '1916');
  assert.equal(f.fallecimiento, '2002');
  assert.equal(f.genero, 'Masculino');
  assert.deepEqual(f.lugar_nacimiento, ['España, Madrid (Comunidad Autónoma), Madrid', 'España, Galicia']);
  assert.deepEqual(f.profesiones, ['Escritores', 'Periodistas', 'Editores']);
  assert.deepEqual(f.afiliaciones, ['Colegio de Patafísica', 'Real Academia Gallega', 'Real Academia Española']);
  assert.deepEqual(f.otros_nombres, ['Tila, Kamilu Jusi', 'Cela Trulock, Camilo José']);
  assert.deepEqual(f.identificadores, { wikidata: 'Q132589', isni: '0000000121213855', cervantes_virtual: '2949' });
  assert.equal(f.id_autoridad_alma, '981060857535508606');
  assert.deepEqual(f.ver_tambien, ['http://es.wikipedia.org/wiki/Camilo_José_Cela']);
  assert.deepEqual(f.fuentes[1], { fuente: 'WWW El Mundo, 17-1-2002', dato: '(Camilo José Cela; n. mayo 1916, Iria Flavia, m. 17-1-2002, Madrid)', url: null });
  assert.deepEqual(f.recuentos, { obras_como_autor: 3, ediciones_como_autor_sin_obra: 0, ediciones_con_otra_responsabilidad: 3 });
});

test('ficha de entidad desde el JSON-LD real de datos.bne.es', () => {
  const f = leerAutoridadJsonLd(JSONLD.entidad, 'XX131303');
  assert.equal(f.tipo, 'entidad');
  assert.equal(f.nombre, 'Universidad de Granada');
  assert.equal(f.fecha_fundacion, '1531');
  assert.deepEqual(f.otros_nombres, ['Universidad Literaria de Granada']);
  assert.deepEqual(f.campos_actividad, ['Enseñanza superior']);
  assert.deepEqual(f.identificadores, { viaf: '138353354', wikidata: 'Q1232180', isni: '0000000121678994' });
  assert.deepEqual(f.recuentos, { obras_como_autor: 3, entidades_subordinadas: 3, ediciones_con_otra_responsabilidad: 3 });
  assert.equal(f.fuentes[0].fuente, 'Estatutos de la Universidad de Granada, D.L. 1985');
});

test('identificadores externos', () => {
  assert.deepEqual(identificadoresExternos(['http://viaf.org/viaf/17220427/', 'https://www.wikidata.org/wiki/Q5682', 'https://orcid.org/0000-0002-1825-0097']),
    { viaf: '17220427', wikidata: 'Q5682', orcid: '0000-0002-1825-0097' });
});

test('utilidades', () => {
  assert.equal(codigoLengua('eus'), 'baq');
  assert.equal(codigoLengua('Inglés'), 'eng');
  assert.equal(codigoLengua('castellano'), 'spa');
  assert.equal(limpiarIsbd('Aquitania :'), 'Aquitania');
  assert.equal(limpiarIsbd('Madrid ; Barcelona /'), 'Madrid ; Barcelona');
  assert.deepEqual(compactar({ a: null, b: [], c: { d: '' }, e: 0, f: [1, null] }), { e: 0, f: [1] });
});

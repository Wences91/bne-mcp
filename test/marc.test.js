// Lectura y resumen de registros MARC21 reales del catálogo de la BNE

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerRespuestaSru } from '../src/catalogo.js';
import { resumir, aMarcTexto } from '../src/marc.js';
import { REGISTROS, respuestaSru } from './ayuda.js';

const { total, registros } = leerRespuestaSru(respuestaSru(REGISTROS, 5));
const ficha = (id, completo = true) => resumir(registros.find((r) => r.marc.control['001'] === id).marc, { completo });

test('lee la respuesta SRU completa', () => {
  assert.equal(total, 5);
  assert.equal(registros.length, 5);
  assert.ok(registros.every((r) => r.marc && r.xml.startsWith('<record')));
});

test('traducción al árabe: lenguas, título uniforme, serie y ejemplares', () => {
  const f = ficha('991009841089708606');
  assert.equal(f.tipo, 'Texto, monografía');
  assert.equal(f.titulo, "`A'ilat Baskuwal Duwart");
  assert.equal(f.soporte, 'Texto impreso');
  assert.deepEqual(f.autores, ['Cela, Camilo José (1916-2002)', 'Atfe, Rifaat']);
  assert.equal(f.publicacion, 'Dimashq : Al-Mada, 2000');
  assert.equal(f.anio, 2000);
  assert.equal(f.lengua, 'ara (árabe)');
  assert.deepEqual(f.lengua_original, ['spa (español)']);
  assert.deepEqual(f.titulo_uniforme, ['La familia de Pascual Duarte. Árabe']);
  assert.deepEqual(f.series, ['Maktabat Nubil ; 1989']);
  assert.deepEqual(f.cdu, ['821.134.2-31"19"']);
  assert.deepEqual(f.identificadores.oclc, ['1201136404']);
  assert.deepEqual(f.identificadores.bne_antiguo, ['bimo0001776148']);
  assert.ok(f.notas.some((n) => n.texto === 'Traducción de: La familia de Pascual Duarte'));
  assert.equal(f.ejemplares.length, 2);
  assert.deepEqual(f.ejemplares[0], {
    sede: 'Sede Central (Paseo de Recoletos)', ubicacion: 'Salón General', signatura: '9/226120', estado: 'disponible', ejemplares: 1
  });
  assert.equal(f.enlace_catalogo, 'https://catalogo.bne.es/discovery/fulldisplay?docid=alma991009841089708606&context=L&vid=34BNE_INST:CATALOGO&lang=es');
});

test('catálogo de exposición: subtítulo tras el $h, depósito legal, materia con título', () => {
  const f = ficha('991015550559708606');
  assert.equal(f.titulo, '50 años de La familia de Pascual Duarte, de Camilo José Cela : [exposición');
  assert.deepEqual(f.autores, [
    'Huarte Morton, Fernando (1921-2011)', 'Centro de las Letras Españolas', 'Fundación Camilo José Cela', 'Biblioteca Nacional (España)'
  ]);
  assert.equal(f.publicacion, '[Madrid] : Centro de las Letras Españolas, D.L. 1992');
  assert.deepEqual(f.deposito_legal, ['M 19691-1992']);
  assert.deepEqual(f.materias, ['Cela, Camilo José (1916-2002). La familia de Pascual Duarte -- Exposiciones']);
  assert.deepEqual(f.identificadores.otros, ['nipo: 301-92-048-6']);
  assert.ok(f.mencion_responsabilidad.startsWith('organizada por el Ministerio de Cultura'));
  assert.equal(f.ejemplares[0].ejemplares, 2);
});

test('revista electrónica: nivel seriado, ISSN, periodicidad y enlaces sin URL', () => {
  const f = ficha('991012772719708606');
  assert.equal(f.tipo, 'Texto, publicación seriada');
  assert.equal(f.publicacion, 'Graus, [Huesca] : Pascual Izquierdo-Egea, 2018-');
  assert.equal(f.anio, 2018);
  assert.equal(f.lengua, 'mul (varias lenguas)');
  assert.deepEqual(f.issn, ['2605-244X']);
  assert.equal(f.periodicidad, 'Anual');
  assert.deepEqual(f.numeracion, ['Vol. 1 (2018)-']);
  assert.deepEqual(f.materias, ['Bibliometría']);
  assert.deepEqual(f.generos_formas, ['Páginas Web']);
  assert.equal(f.en_linea.length, 1);
  assert.equal(f.en_linea[0].acceso, 'libre');
  assert.equal(f.en_linea[0].fuente, 'Acceso electrónico');
});

test('audiolibro: tipo sonoro, 264 sin lugar, narradores y acceso restringido', () => {
  const f = ficha('991045904669708606');
  assert.equal(f.tipo, 'Grabación sonora no musical, monografía');
  assert.equal(f.titulo, 'Aquitania : Premio Planeta 2020');
  assert.equal(f.publicacion, 'Planeta Audio, 2020');
  assert.equal(f.autores[0], 'García Sáenz, Eva (1972-)');
  assert.equal(f.autores[1], 'Sendra, Neus [narrador]');
  assert.equal(f.en_linea[0].acceso, 'restringido (solo en las sedes de la BNE)');
  assert.deepEqual(f.generos_formas, ['Audiolibros']);
  assert.ok(f.palabras_clave.includes('Thriller/suspense'));
  assert.deepEqual(f.isbn, ['9788408237778']);
});

test('Quijote de 1605: enlace a la autoridad de datos.bne.es y copia digital libre', () => {
  const f = ficha('991002673199708606');
  assert.equal(f.titulo, 'El ingenioso hidalgo don Quixote de la Mancha');
  assert.deepEqual(f.autores, ['Cervantes Saavedra, Miguel de (1547-1616)', 'Rodrigues, Jorge [imp.]']);
  assert.equal(f.autores_detalle[1].id_datos_bne, 'XX1092662');
  assert.equal(f.publicacion, 'Em Lisboa : impresso com lisença do Santo Officio por Iorge Rodriguez, 1605');
  assert.equal(f.anio, 1605);
  assert.equal(f.en_linea[0].url, 'https://bnedigital.bne.es/bd/card?id=0b9fccf2-6282-4897-8585-a9f59f085766');
  assert.equal(f.en_linea[0].acceso, 'libre');
  assert.equal(f.notas.filter((n) => n.tipo === 'nota local').length, 6);
  assert.deepEqual(f.ejemplares.map((e) => e.signatura), ['CERV/1820', 'R.MICRO/20620']);
});

test('la ficha breve es compacta y conserva lo esencial', () => {
  const f = ficha('991045904669708606', false);
  assert.deepEqual(Object.keys(f).sort(), ['anio', 'autores', 'edicion', 'en_linea', 'enlace_catalogo', 'isbn', 'lengua', 'materias', 'mms_id', 'publicacion', 'tipo', 'titulo'].sort());
  assert.deepEqual(f.en_linea, [{ url: 'https://bnedigital.bne.es/bd/card?id=ec59757b-90e6-4025-b820-a22e4571a51a', fuente: 'BNE Digital', acceso: 'restringido (solo en las sedes de la BNE)' }]);
});

test('vista MARC legible', () => {
  const texto = aMarcTexto(registros[0].marc);
  assert.match(texto, /^LDR {4}01272nam a2200349 {3}4500/);
  assert.match(texto, /\n245 10 \$a `A'ilat Baskuwal Duwart \$h \[Texto impreso\] \$c Kamilu/);
  assert.match(texto, /\n440 #0 \$a Maktabat Nubil \$v 1989/);
});

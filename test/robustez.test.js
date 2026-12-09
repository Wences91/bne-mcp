// Registros incompletos o raros: el resumen no debe fallar

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerRespuestaSru } from '../src/catalogo.js';
import { resumir, aMarcTexto } from '../src/marc.js';
import { respuestaSru } from './ayuda.js';

const envolver = (marc) => `<searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/"><numberOfRecords>1</numberOfRecords><records><record><recordData>${marc}</recordData></record></records></searchRetrieveResponse>`;

test('decodifica entidades XML numéricas y con nombre', () => {
  const xml = envolver('<record xmlns="http://www.loc.gov/MARC21/slim"><leader>00000nam a2200000 i 4500</leader><datafield tag="245" ind1="0" ind2="0"><subfield code="a">Caf&#233; &amp; t&#xE9; &lt;3</subfield></datafield></record>');
  const { registros } = leerRespuestaSru(xml);
  assert.equal(resumir(registros[0].marc).titulo, 'Café & té <3');
});

test('registro casi vacío', () => {
  const { registros } = leerRespuestaSru(envolver('<record xmlns="http://www.loc.gov/MARC21/slim"><leader></leader></record>'));
  const f = resumir(registros[0].marc, { completo: true });
  assert.equal(f.titulo, null);
  assert.equal(f.anio, null);
  assert.deepEqual(f.autores, []);
  assert.equal(f.enlace_catalogo, null);
  assert.match(aMarcTexto(registros[0].marc), /^LDR/);
});

test('campos sin subcampos, subcampos vacíos y fechas solo en 260', () => {
  const r = {
    leader: '00000ckm a2200000 i 4500',
    cf: { '001': '991000000000108606', '008': '' },
    df: [
      ['100', '1', ' ', [['d', '1900-']]],
      ['245', '1', '0', [['a', ''], ['b', 'Solo subtítulo /'], ['c', 'Fulano']]],
      ['260', ' ', ' ', [['c', 'ca. 1890']]],
      ['500', ' ', ' ', []],
      ['650', ' ', '4', [['x', 'Historia']]],
      ['856', '4', '0', [['z', 'Sin URL']]],
      ['AVA', ' ', ' ', [['b', 'BNMADRID'], ['e', 'check_holdings']]]
    ]
  };
  const { registros } = leerRespuestaSru(respuestaSru([r]));
  const f = resumir(registros[0].marc, { completo: true });
  assert.equal(f.tipo, 'Material gráfico, monografía');
  assert.equal(f.titulo, 'Solo subtítulo');
  assert.equal(f.anio, 1890);
  assert.equal(f.publicacion, 'ca. 1890');
  assert.deepEqual(f.materias, ['Historia']);
  assert.equal(f.en_linea, null);
  assert.deepEqual(f.ejemplares, [{ sede: 'BNMADRID', ubicacion: null, signatura: null, estado: 'consultar ejemplares', ejemplares: null }]);
});

test('respuesta de recuento sin registros', () => {
  const { total, registros } = leerRespuestaSru(respuestaSru([], 6336261));
  assert.equal(total, 6336261);
  assert.deepEqual(registros, []);
});

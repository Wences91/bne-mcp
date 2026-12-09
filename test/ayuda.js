// Utilidades para los tests: fixtures reales y respuestas simuladas

import { readFileSync } from 'node:fs';

const carpeta = new URL('./fixtures/', import.meta.url);
export const leer = (nombre) => readFileSync(new URL(nombre, carpeta), 'utf8');

// Registros reales del catálogo de la BNE (capturados el 9-12-2026)
export const REGISTROS = JSON.parse(leer('registros_reales.json')).recs;
export const porId = (id) => REGISTROS.find((r) => r.cf['001'] === id);
export const JSONLD = JSON.parse(leer('jsonld_autoridades.json'));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function marcXml(r) {
  const cf = Object.entries(r.cf).map(([t, v]) => `<controlfield tag="${t}">${esc(v)}</controlfield>`).join('\n');
  const df = r.df.map(([t, i1, i2, subs]) =>
    `<datafield ind1="${i1}" ind2="${i2}" tag="${t}">${subs.map(([c, v]) => `<subfield code="${esc(c)}">${esc(v)}</subfield>`).join('')}</datafield>`).join('\n');
  return `<record xmlns="http://www.loc.gov/MARC21/slim"><leader>${r.leader}</leader>\n${cf}\n${df}</record>`;
}

export function respuestaSru(registros, total = registros.length) {
  const recs = registros.map((r, i) => `<record><recordSchema>marcxml</recordSchema><recordPacking>xml</recordPacking><recordData>${marcXml(r)}</recordData><recordIdentifier>${r.cf['001']}</recordIdentifier><recordPosition>${i + 1}</recordPosition></record>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?><searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/">
  <version>1.2</version>
  <numberOfRecords>${total}</numberOfRecords>
  <records>${recs}</records>
</searchRetrieveResponse>`;
}

export function respuestaDiagnostico(codigo = '200812', mensaje = 'Invalid query') {
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?><searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/">
  <version>1.2</version>
  <diagnostics><diag:diagnostic xmlns:diag="http://www.loc.gov/zing/srw/diagnostic/"><diag:uri>${codigo}</diag:uri><diag:message>${mensaje}</diag:message></diag:diagnostic></diagnostics>
</searchRetrieveResponse>`;
}

export function sparqlJson(filas) {
  const vars = [...new Set(filas.flatMap((f) => Object.keys(f)))];
  const bindings = filas.map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [
    k, { type: String(v).startsWith('http') ? 'uri' : 'literal', value: String(v) }
  ])));
  return JSON.stringify({ head: { link: [], vars }, results: { distinct: false, ordered: true, bindings } });
}

export function respuesta(texto, estado = 200, tipo = 'text/xml;charset=UTF-8') {
  return new Response(texto, { status: estado, headers: { 'content-type': tipo } });
}

// Parámetros de una URL del SRU
export function parametrosSru(url) {
  const p = new URL(url).searchParams;
  return { query: p.get('query'), max: Number(p.get('maximumRecords')), inicio: Number(p.get('startRecord')), esquema: p.get('recordSchema') };
}

export function consultaSparql(url, opciones = {}) {
  if (opciones.body) return new URLSearchParams(opciones.body).get('query');
  return new URL(url).searchParams.get('query');
}

# bne-mcp

Unofficial MCP server for the open data services of the Biblioteca Nacional de España (BNE).

## Authors

- [Wenceslao Arroyo-Machado](https://orcid.org/0000-0001-9437-8757)

## Description

`bne-mcp` connects Claude, or any other MCP client, to two public services of the BNE. It needs no API key and no configuration.

- **Catálogo bibliográfico** ([catalogo.bne.es](https://catalogo.bne.es)). More than 6 million records (books, journals, manuscripts, maps, prints, scores, sound recordings...) served live by the SRU server of the Alma catalogue.
- **datos.bne.es** ([datos.bne.es](https://datos.bne.es)). Linked open data with authority records for persons and corporate bodies, FRBR works, expressions and editions, queried through its SPARQL endpoint.

The project is not developed, endorsed or supported by the BNE.

## Tools

| Tool | Source | What it does |
|---|---|---|
| `bne_buscar_catalogo` | Catalogue | Search with filters for title, author, subject, publisher, ISBN, legal deposit, UDC, language, years, material type and digital availability |
| `bne_obtener_registro` | Catalogue | Full record by MMS ID, old BNE number or OCLC number, with holdings, call numbers and notes. Also readable MARC, MARCXML, Dublin Core or MODS |
| `bne_contar_registros` | Catalogue | Record counts, optionally broken down by year, decade, language, material type, bibliographic level or digital access |
| `bne_consulta_cql` | Catalogue | Raw CQL queries with any of the 444 SRU indexes, with index validation |
| `bne_indices_cql` | Catalogue | Lists and searches the CQL indexes |
| `bne_buscar_autoridades` | datos.bne.es | Finds persons or corporate bodies, also by pseudonyms and variant names |
| `bne_obtener_autoridad` | datos.bne.es | Authority profile with dates, places, gender, occupations, VIAF/ISNI/Wikidata identifiers, sources and main works. Accepts BNE, Wikidata, VIAF, ISNI or Alma IDs |
| `bne_buscar_obras` | datos.bne.es | Finds works by title and author |
| `bne_ediciones_obra` | datos.bne.es | Editions and translations of a work, summarised by language and decade |
| `bne_consulta_sparql` | datos.bne.es | Read-only SPARQL queries (SELECT and ASK) |

Tool descriptions and outputs are in Spanish.

## How to Use

### Claude Desktop

1. Download `bne-mcp.mcpb` from the [latest release](https://github.com/Wences91/bne-mcp/releases/latest).
2. Double-click it, drag it into the Claude Desktop window, or go to **Settings > Extensions > Advanced settings > Install Extension…** and select it.
3. Review the details and confirm the installation.

Claude Desktop includes Node.js, so nothing else has to be installed.

### Other MCP clients

Build the server (see Development) and point the client to `dist/paquete/server/index.cjs` with Node.js 18 or later.

```json
{
  "mcpServers": {
    "bne": {
      "command": "node",
      "args": ["/path/to/bne-mcp/dist/paquete/server/index.cjs"]
    }
  }
}
```

### Example prompts

- ¿Cuántos libros sobre bibliometría tiene la BNE por década desde 1970?
- Busca en la BNE las ediciones del Premio Planeta entre 2015 y 2020.
- Dame la ficha de autoridad de Emilia Pardo Bazán y sus obras más editadas.
- ¿En cuántas lenguas tiene la BNE ediciones de La familia de Pascual Duarte?
- Busca en datos.bne.es la autoridad enlazada con el Wikidata Q5682.

## Repository Structure

| Path | Content |
|---|---|
| `src/index.js` | Entry point (stdio transport) |
| `src/servidor.js` | MCP server, instructions and error handling |
| `src/herramientas/` | Tool definitions for the catalogue and datos.bne.es |
| `src/catalogo.js` | SRU client, CQL builder and index validation |
| `src/marc.js` | MARC21 parser and record summaries |
| `src/datosbne.js` | SPARQL and JSON-LD client for datos.bne.es |
| `src/http.js` | HTTP layer with timeouts, one retry, 4 parallel requests and a 10-minute cache |
| `src/datos/indices_sru.json` | The 444 CQL indexes of the SRU explain record |
| `test/` | Tests with real records and responses captured from the BNE services |
| `scripts/build.mjs` | Bundles the server into one file and prepares the `.mcpb` folder |
| `manifest.json` | MCP Bundle manifest |
| `.github/workflows/` | Tests on every push, and the `.mcpb` built and attached to every release |

## Notes on the BNE services

- The SRU server returns at most 50 records per request.
- Unknown CQL indexes are silently ignored by the server, which then returns the whole catalogue. `bne_consulta_cql` rejects them before querying.
- The server only accepts `not` as the last condition (`a and b not c`) and does not support the `any` relation.
- Records with a copy in BNE Digital carry a link and its access condition. Restricted copies can only be read at the BNE premises.
- datos.bne.es is loaded periodically and may lag behind the catalogue.
- Its full-text index is accent sensitive and sometimes returns false matches. Searches try accent variants and filter the results.

## Development

```bash
git clone https://github.com/Wences91/bne-mcp.git
cd bne-mcp
npm install
npm test        # 41 tests, no network needed
npm run pack    # builds dist/bne-mcp.mcpb
```

To publish a new version, update `version` in `package.json` and `manifest.json` and publish a release on GitHub with the same number as its tag (`v1.0.1`). GitHub Actions runs the tests, builds the bundle and attaches it to the release.

## How to cite

> Arroyo-Machado, W. (2026). *bne-mcp* (Version 1.0.0) [Computer software]. https://github.com/Wences91/bne-mcp

## Authorship and use of AI

bne-mcp was **conceived by Wenceslao Arroyo-Machado** and **built by Claude (Opus 5.5 model, by Anthropic)** at his request. Claude designed the tools, wrote the code, the tests and this documentation, and checked the queries against the live BNE services.

## License

Code released under the GNU General Public License v3.0 or later. The data belongs to the Biblioteca Nacional de España and is subject to its reuse conditions.

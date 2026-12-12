// Genera el catálogo de locales por países a partir de Overture Maps (specs/007, contracts/catalogo).
//   node generar.mjs                 descarga la última versión publicada
//   node generar.mjs --parquet f     usa un extracto ya descargado (para probar)
// Necesita Node 24 (o 22 con --experimental-strip-types) y @duckdb/node-api.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { DuckDBInstance } from "@duckdb/node-api";
import { clavesDe, FORMATO } from "./clave.ts";

const { values } = parseArgs({ options: { parquet: { type: "string" }, salida: { type: "string", default: "salida" } } });
const PAISES = JSON.parse(readFileSync(new URL("./paises.json", import.meta.url), "utf8"));
const CUBO = "https://overturemaps-us-west-2.s3.amazonaws.com";
const MINIMA_CONFIANZA = 0.3;

async function ultimaVersion() {
  const xml = await (await fetch(`${CUBO}/?list-type=2&prefix=release/&delimiter=/`)).text();
  const versiones = [...xml.matchAll(/<Prefix>release\/([^/<]+)\/<\/Prefix>/g)].map((m) => m[1]).sort();
  if (versiones.length === 0) throw new Error("No se encuentra ninguna versión de Overture");
  return versiones.at(-1);
}

// Si cambian las reglas con la misma versión de Overture, los archivos no pueden llamarse igual
const huella = createHash("sha1");
for (const f of ["./generar.mjs", "./clave.ts"]) huella.update(readFileSync(new URL(f, import.meta.url), "utf8"));
const overture = values.parquet ? "local" : await ultimaVersion();
const version = `${overture}-${huella.digest("hex").slice(0, 6)}`;
const db = await (await DuckDBInstance.create("trabajo.duckdb")).connect();
const codigos = Object.keys(PAISES).map((c) => `'${c}'`).join(",");

if (values.parquet) {
  await db.run(`CREATE OR REPLACE TABLE locales AS SELECT * FROM '${values.parquet}'`);
} else {
  console.log(`Descargando la versión ${overture}…`);
  await db.run("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'");
  // Una sola pasada para todos los países; el recuadro de Europa evita leer el resto del mundo
  await db.run(`CREATE OR REPLACE TABLE locales AS
    SELECT id, names.primary AS nombre, basic_category AS basica, taxonomy.primary AS cat, confidence,
      operating_status, addresses[1].freeform AS dir, addresses[1].locality AS loc,
      addresses[1].country AS pais, phones[1] AS tel, websites[1] AS web, bbox.ymin AS lat, bbox.xmin AS lng
    FROM read_parquet('s3://overturemaps-us-west-2/release/${overture}/theme=places/type=place/*')
    WHERE bbox.xmin BETWEEN -32 AND 45 AND bbox.ymin BETWEEN 27 AND 72
      AND addresses[1].country IN (${codigos})
      AND (basic_category IN ('restaurant','bar','casual_eatery','cafe','coffee_shop','bakery','pub','fast_food_restaurant')
        OR regexp_matches(taxonomy.primary, 'restaurant|(^|_)bar$|cafe|pub$|bakery|pizz|tapas'))`);
}

const texto = (v, max) => String(v ?? "").trim().slice(0, max);
const web = (v) => (/^https?:\/\//i.test(String(v ?? "")) ? texto(v, 300) : "");
// El id de Overture es largo y no comprime; con 60 bits de su huella sobra para reconocer el local
const corto = (id) => createHash("sha1").update(String(id)).digest("base64url").slice(0, 10);
const redondo = (n, d) => Math.round(Number(n) * 10 ** d) / 10 ** d;

mkdirSync(values.salida, { recursive: true });
const paises = [];
for (const [codigo, nombre] of Object.entries(PAISES)) {
  const resultado = await db.stream(
    `SELECT id, nombre, coalesce(cat, basica), dir, loc, tel, web, lat, lng, confidence, operating_status
     FROM locales WHERE pais = '${codigo}' AND nombre IS NOT NULL AND confidence >= ${MINIMA_CONFIANZA}
     ORDER BY id`
  );
  const trozos = new Map();
  let locales = 0;
  for await (const filas of resultado.yieldRows()) {
    for (const f of filas) {
      const registro = JSON.stringify([
        corto(f[0]), texto(f[1], 120), texto(f[2], 60), texto(f[3], 300), texto(f[4], 80), texto(f[5], 30), web(f[6]),
        redondo(f[7], 6), redondo(f[8], 6), redondo(f[9], 2), f[10] === "permanently_closed" ? 1 : 0,
      ]);
      const claves = clavesDe(texto(f[1], 120));
      if (claves.length === 0) continue;
      locales++;
      for (const clave of claves) {
        const trozo = trozos.get(clave);
        if (trozo) trozo.push(registro);
        else trozos.set(clave, [registro]);
      }
    }
  }
  if (locales === 0) continue;

  const partes = [];
  const indice = [];
  let bytes = 0;
  for (const [clave, registros] of [...trozos].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const comprimido = gzipSync(`[${registros.join(",")}]`);
    indice.push([clave, bytes, comprimido.length]);
    partes.push(comprimido);
    bytes += comprimido.length;
    trozos.delete(clave);
  }
  const archivo = `${codigo}-${version}.bin`;
  writeFileSync(`${values.salida}/${archivo}`, Buffer.concat(partes));
  writeFileSync(`${values.salida}/${codigo}-${version}.json`, JSON.stringify(indice));
  paises.push({ codigo, nombre, archivo, indice: `${codigo}-${version}.json`, bytes, locales });
  console.log(`${nombre}: ${locales} locales, ${(bytes / 1e6).toFixed(1)} MB`);
}

if (paises.length === 0) throw new Error("No ha salido ningún país: no se publica nada");
const manifiesto = { formato: FORMATO, version, generado: new Date().toISOString().slice(0, 10), paises };
writeFileSync(`${values.salida}/manifest.json`, JSON.stringify(manifiesto));
writeFileSync("version.json", JSON.stringify({ version, generado: manifiesto.generado }) + "\n");
console.log(`Total: ${(paises.reduce((s, p) => s + p.bytes, 0) / 1e6).toFixed(0)} MB en ${paises.length} países`);

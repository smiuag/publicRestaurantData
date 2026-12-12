/**
 * Reglas que comparten la app y el script que genera el catálogo (specs/007, contracts/catalogo).
 * Sin importaciones: el script carga este mismo archivo con Node.
 */

/** Versión del formato publicado; la app rechaza otra. */
export const FORMATO = 1;

/** Palabras que sobran o faltan sin cambiar de local («Casa Richard» es «Bar Richard»). */
const GENERICAS = new Set([
  "bar", "casa", "restaurante", "restaurant", "cafe", "cafeteria", "el", "la", "los", "las", "de", "del", "y", "en",
  // Italia y Portugal: sin esto, algunos trozos pasan de varios megas
  "ristorante", "pizzeria", "trattoria", "osteria", "caffe", "pasticceria", "gelateria", "pastelaria",
  "il", "lo", "le", "da", "di", "do", "das", "dos",
]);

/** Sin tildes ni mayúsculas, y solo letras y números. */
export function palabras(texto: string): string[] {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Las que distinguen; si el texto solo tiene genéricas, valen todas. */
export function significativas(texto: string): string[] {
  const todas = palabras(texto);
  const propias = todas.filter((p) => !GENERICAS.has(p));
  return propias.length > 0 ? propias : todas;
}

/** Trozo en el que se guarda una palabra: sus dos primeras letras. */
export const claveDe = (palabra: string): string => [...palabra].slice(0, 2).join("");

export const clavesDe = (nombre: string): string[] => [...new Set(significativas(nombre).map(claveDe))];

/** `[id, nombre, tipo, direccion, ciudad, telefono, web, lat, lng, confianza, cerrado]` */
export type Registro = [string, string, string, string, string, string, string, number, number, number, 0 | 1];

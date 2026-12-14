// Tests de la lecture universelle des fichiers Excel des parcs (données fictives uniquement).
// Lancer : npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const XLSX = require("xlsx");
globalThis.XLSX = XLSX;
const { stkParseWorkbook, stkNormChassis, stkParseDate } = new Function(
  readFileSync(new URL("../stock-src/parser.js", import.meta.url), "utf8") + "\nreturn { stkParseWorkbook, stkNormChassis, stkParseDate };"
)();

// Fabrique un classeur à partir de feuilles { nom: [[ligne], ...] }
function book(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, aoa] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa, { cellDates: true }), name);
  return XLSX.read(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), { cellDates: true });
}
const VIN = ["JTDBR32E720123456", "VF1RFB00X51234567", "WVWZZZ1KZ6W123456", "KMHCT41BAEU123456", "SALLAAA146A123456"];

test("en-tête trouvé sous un titre, colonnes reconnues, dates lues", () => {
  const r = stkParseWorkbook(book({ Stock: [
    ["PARC FICTIF — ÉTAT DU STOCK"], [],
    ["N°", "N° CHASSIS", "MARQUE", "MODELE", "NAVIRE", "DATE D'ARRIVEE"],
    [1, VIN[0], "TOYOTA", "COROLLA", "MSC TEST", new Date(Date.UTC(2026, 0, 15))],
    [2, VIN[1], "RENAULT", "CLIO", "MSC TEST", "15/02/2026"],
  ] }));
  assert.equal(r.unique, 2);
  assert.equal(r.rows[0].chassis, VIN[0]);
  assert.equal(r.rows[0].marque, "TOYOTA");
  assert.equal(r.rows[0].date_arrivee, "2026-01-15");
  assert.equal(r.rows[1].date_arrivee, "2026-02-15");
  assert.equal(r.headerRow, 2);
});

test("colonne « marque / modèle » avec année en tête et marques en plusieurs mots", () => {
  const r = stkParseWorkbook(book({ Feuil1: [
    ["CHASSIS", "MARQUE MODELE", "DATE ARRIVEE"],
    [VIN[2], "2002 NISSAN MICRA", "01/03/2026"],
    [VIN[3], "MASSEY FERGUSON 375", "01/03/2026"],
    [VIN[4], "LAND ROVER DEFENDER 2015", "01/03/2026"],
  ] }));
  const byC = Object.fromEntries(r.rows.map((x) => [x.chassis, x]));
  assert.equal(byC[VIN[2]].marque, "NISSAN");
  assert.equal(byC[VIN[2]].annee, "2002");
  assert.equal(byC[VIN[3]].marque, "MASSEY FERGUSON");
  assert.equal(byC[VIN[4]].marque, "LAND ROVER");
});

test("châssis illisible : ligne signalée, pas importée", () => {
  const r = stkParseWorkbook(book({ Stock: [
    ["CHASSIS", "MARQUE", "NAVIRE", "DATE ARRIVEE"],
    [VIN[0], "TOYOTA", "NAVIRE A", "01/04/2026"],
    ["ILLISIBLE", "KIA", "NAVIRE A", "01/04/2026"],
  ] }));
  assert.equal(r.unique, 1);
  assert.equal(r.skipped.length, 1);
  assert.ok(r.anomalies.some((a) => a.code === "ligne_ignoree"));
});

test("doublons et date manquante signalés", () => {
  const r = stkParseWorkbook(book({ Stock: [
    ["CHASSIS", "MARQUE", "DATE ARRIVEE"],
    [VIN[0], "TOYOTA", "01/04/2026"],
    [VIN[0], "TOYOTA", "01/04/2026"],
    [VIN[1], "RENAULT", ""],
  ] }));
  assert.equal(r.unique, 2);
  assert.ok(r.anomalies.some((a) => a.code === "doublon"));
  assert.ok(r.anomalies.some((a) => a.code === "date_manquante"));
});

test("onglet des sorties distingué de l'onglet du stock", () => {
  const r = stkParseWorkbook(book({
    "STOCK": [["CHASSIS", "MARQUE", "DATE ARRIVEE"], [VIN[0], "TOYOTA", "01/04/2026"], [VIN[1], "RENAULT", "01/04/2026"]],
    "SORTIES": [["CHASSIS", "MARQUE", "DATE ARRIVEE"], [VIN[2], "VOLKSWAGEN", "01/03/2026"]],
  }));
  assert.equal(r.unique, 2);
  assert.deepEqual(r.declSorties, [VIN[2]]);
});

test("normalisation du châssis et des dates", () => {
  assert.equal(stkNormChassis(" jtd-br32 e72/0123456 "), "JTDBR32E720123456");
  assert.equal(stkParseDate("15/02/2026").iso, "2026-02-15");
  assert.equal(stkParseDate("2026-02-15").iso, "2026-02-15");
});

// Une seule feuille avec plusieurs tableaux (stock, entrées, sorties) l'un sous l'autre (ex. parc MICHA)
const HB = ["N° Manifeste", "Nom Navire", "Arrivée", "BL", "Marque / Model / Année", "Chassis"];
const ligne = (v) => ["M1", "NAVIRE", new Date(2026, 10, 2), "BL1", "TOYOTA COROLLA 2010", v];
test("feuille unique : stock, entrées et sorties découpés en blocs", () => {
  const p = stkParseWorkbook(book({ Sheet1: [
    ["STOCK DE VEHICULES DU PARC", null, "Date Début :"], [], ["STOCK VEHICULES EXISTANT AU 13/12/2026", null, null, "Nbre Total :", 3], [], HB,
    ligne(VIN[0]), ligne(VIN[1]), ligne(VIN[2]), [], [],
    ["ENTREES VEHICULES DU 07/12/2026 AU 13/12/2026", null, null, "Nbre Total :", 1], [], HB, ligne(VIN[2]), [], [],
    ["SORTIES VEHICULES 07/12/2026 AU 13/12/2026", null, null, "Nbre Total :", 1], [], HB, ligne(VIN[3])
  ] }));
  assert.deepEqual(p.sheets.map((s) => [s.name, s.role, s.rows.length]), [["Sheet1 · Stock", "stock", 3], ["Sheet1 · Entrées", "entrees", 1], ["Sheet1 · Sorties", "sorties", 1]]);
  assert.equal(p.duplicates.length, 0);
  assert.deepEqual(p.declSorties, [VIN[3]]);
  assert.equal(p.sheets[2].declared.total, 1);
});
test("feuille unique : entrées et sorties seulement (sans stock)", () => {
  const p = stkParseWorkbook(book({ F: [
    ["ENTREES VEHICULES DU 07/12/2026"], HB, ligne(VIN[0]), ligne(VIN[1]), [],
    ["SORTIES VEHICULES DU 07/12/2026"], HB, ligne(VIN[2])
  ] }));
  assert.deepEqual(p.sheets.map((s) => [s.role, s.rows.length]), [["entrees", 2], ["sorties", 1]]);
  assert.equal(p.sheets.filter((s) => s.role === "stock").length, 0);
});
test("en-tête répété sans titre (pages) : pas de découpage", () => {
  const p = stkParseWorkbook(book({ Stock: [HB, ligne(VIN[0]), ligne(VIN[1]), [], HB, ligne(VIN[2])] }));
  assert.deepEqual(p.sheets.map((s) => [s.name, s.role, s.rows.length]), [["Stock", "stock", 3]]);
});
test("feuille unique : un seul en-tête en haut, titres intercalés (stock / entrées / sorties)", () => {
  const p = stkParseWorkbook(book({ Sheet1: [
    [], HB, ["STOCK VEHICULES EXISTANT AU 13/12/2026: 2"], ligne(VIN[0]), ligne(VIN[1]),
    ["ENTREES VEHICULES DU 07/12/2026 AU 13/12/2026: 1"], ligne(VIN[1]),
    ["SORTIES VEHICULES 07/12/2026 AU 13/12/2026: 2"], ligne(VIN[2]), ligne(VIN[3])
  ] }));
  assert.deepEqual(p.sheets.map((s) => [s.name, s.role, s.rows.length, s.declared.total]),
    [["Sheet1 · Stock", "stock", 2, 2], ["Sheet1 · Entrées", "entrees", 1, 1], ["Sheet1 · Sorties", "sorties", 2, 2]]);
  assert.equal(p.sheets[1].rows[0].line, 7);
  assert.deepEqual(p.declSorties, [VIN[2], VIN[3]]);
});
test("stock seul avec ligne de résumé en bas : pas de découpage", () => {
  const p = stkParseWorkbook(book({ Stock: [HB, ligne(VIN[0]), ligne(VIN[1]), [], ["STOCK FINAL : 2"]] }));
  assert.deepEqual(p.sheets.map((s) => [s.name, s.role, s.rows.length]), [["Stock", "stock", 2]]);
});

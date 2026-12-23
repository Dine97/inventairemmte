// Construction de l'application INVENTAIRE MMTE & Suivi des stocks.
//
//   npm ci           (une seule fois)
//   node build.mjs   → index.html, lib/stock.js, lib/app.css
//   node build.mjs --check  → vérifie que les fichiers publiés correspondent aux sources (utilisé par GitHub Actions)
//
// Sources :
//   src/index.template.html  page HTML (en-tête, bibliothèques)
//   src/inventaire.js        application Inventaire (JavaScript lisible)
//   stock-src/stock_boot.jsx partie légère du suivi des stocks (chargée avec la page)
//   stock-src/*.jsx          reste du module, chargé à la demande (lib/stock.js)
import { readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync, mkdirSync } from "node:fs";
import { deflateRawSync, crc32 as zcrc } from "node:zlib";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transformSync } from "esbuild";

const root = new URL(".", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");
const check = process.argv.includes("--check");
const JSX = { loader: "jsx", jsxFactory: "React.createElement", jsxFragment: "React.Fragment", target: "es2019", charset: "utf8" };

// 1. Partie légère du module stock, insérée dans l'application
const boot = transformSync(read("stock-src/stock_boot.jsx"), JSX).code;
let app = read("src/inventaire.js");
const A = "/* STOCK-MODULE-DEBUT (généré depuis stock-src, ne pas modifier ici) */\n", B = "\n/* STOCK-MODULE-FIN */";
const i = app.indexOf(A), j = app.indexOf(B);
if (i < 0 || j < 0) throw new Error("Marqueurs du module introuvables dans src/inventaire.js");
app = app.slice(0, i + A.length) + boot + app.slice(j);
const version = (/const APP_VERSION = "([^"]+)"/.exec(app) || [])[1];
if (!version) throw new Error("APP_VERSION introuvable");

const sw = read("service-worker.js");
if (!sw.includes(`lib/app.css?v=${version}`) || !sw.includes(`lib/stock.js?v=${version}`))
  throw new Error(`service-worker.js : mettez la liste APP_SHELL à la version ${version} (lib/app.css?v=… et lib/stock.js?v=…) et changez CACHE_NAME`);

// 2. Module complet, isolé dans sa propre portée et chargé à la demande
const MODULE_FILES = ["parser.js", "stock_core.jsx", "stock_views.jsx", "stock_import_admin.jsx", "stock_v2.jsx", "stock_v3.jsx", "stock_v4.jsx", "stock_v5.jsx", "stock_v6.jsx", "stock_v7.jsx", "stock_v8.jsx", "stock_v9.jsx", "stock_v10.jsx", "stock_v11.jsx", "stock_v12.jsx", "stock_v13.jsx", "stock_v14.jsx", "stock_v15.jsx", "stock_v16.jsx", "stock_v17.jsx", "stock_v18.jsx", "stock_v19.jsx", "stock_v20.jsx", "stock_v21.jsx", "stock_v22.jsx", "stock_v23.jsx", "stock_v24.jsx", "stock_v25.jsx"];
// version de l'extension Chrome (dossier extension-chrome), affichée par l'assistant d'installation
const extVersion = JSON.parse(read("extension-chrome/manifest.json")).version;
const modSrc = MODULE_FILES.map((f) => read("stock-src/" + f)).join("\n").replaceAll("@@EXT_VERSION@@", extVersion);
const mod = transformSync(
  `(function () {\n"use strict";\n${modSrc}\nwindow.STK = { StkApp, StkInvStockSource, StkAccountTools, stkMergeInventoryLists };\n})();\n`,
  { ...JSX, minify: true, legalComments: "none" }
).code;
const stockJs = `/* Suivi des stocks MMTE ${version} — fichier généré depuis stock-src/, ne pas modifier */\n` + mod;

// 2 bis. Lecteur de fichiers Excel en arrière-plan (Web Worker)
const workerJs = `/* Suivi des stocks MMTE ${version} — lecteur en arrière-plan, généré depuis stock-src/, ne pas modifier */\n` +
  transformSync(read("stock-src/stock_worker.js").replace("/*@@PARSER@@*/", () => read("stock-src/parser.js")), { loader: "js", target: "es2019", charset: "utf8", minify: true, legalComments: "none" }).code;
if (!sw.includes(`lib/stock-worker.js?v=${version}`)) throw new Error(`service-worker.js : ajoutez "./lib/stock-worker.js?v=${version}" à APP_SHELL`);

// 3. Page
const html = read("src/index.template.html").replace("/*@@APP@@*/", () => app).replaceAll("@@VERSION@@", version);

// 4. Styles Tailwind générés une fois pour toutes (au lieu du script Tailwind en ligne)
const tmp = mkdtempSync(join(tmpdir(), "mmte-"));
writeFileSync(join(tmp, "app.js"), app);
writeFileSync(join(tmp, "stock.js"), modSrc);
writeFileSync(join(tmp, "page.html"), html);
writeFileSync(join(tmp, "in.css"), "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n");
writeFileSync(join(tmp, "tailwind.config.cjs"), `module.exports = { content: [${JSON.stringify(join(tmp, "*.{js,html}"))}], theme: { extend: {} } };\n`);
execFileSync(join(root, "node_modules/.bin/tailwindcss"), ["-c", join(tmp, "tailwind.config.cjs"), "-i", join(tmp, "in.css"), "-o", join(tmp, "app.css"), "--minify"], { stdio: "pipe" });
const css = `/* INVENTAIRE MMTE ${version} — styles générés (Tailwind CSS 3), ne pas modifier */\n` + readFileSync(join(tmp, "app.css"), "utf8");
rmSync(tmp, { recursive: true, force: true });

// 5. Extension Chrome à télécharger depuis l'application (zip reproductible : dates fixes, ordre alphabétique)
function crc(buf) { if (zcrc) return zcrc(buf) >>> 0; let c, r = 0xffffffff; for (const b of buf) { c = (r ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; r = (r >>> 8) ^ c; } return (r ^ 0xffffffff) >>> 0; }
function zip(files) {
  const parts = [], central = []; let off = 0;
  const DOS_T = 0, DOS_D = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const [name, data] of files) {
    const nb = Buffer.from(name, "utf8"), comp = deflateRawSync(data, { level: 9 }), c = crc(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(DOS_T, 10); h.writeUInt16LE(DOS_D, 12);
    h.writeUInt32LE(c, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26); h.writeUInt16LE(0, 28);
    const ce = Buffer.alloc(46); ce.writeUInt32LE(0x02014b50, 0); ce.writeUInt16LE(20, 4); ce.writeUInt16LE(20, 6); ce.writeUInt16LE(0x0800, 8); ce.writeUInt16LE(8, 10); ce.writeUInt16LE(DOS_T, 12); ce.writeUInt16LE(DOS_D, 14);
    ce.writeUInt32LE(c, 16); ce.writeUInt32LE(comp.length, 20); ce.writeUInt32LE(data.length, 24); ce.writeUInt16LE(nb.length, 28); ce.writeUInt32LE(off, 42);
    parts.push(h, nb, comp); central.push(ce, nb); off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
const extDir = join(root, "extension-chrome");
const extZip = zip(readdirSync(extDir).filter((f) => !f.startsWith(".")).sort().map((f) => [f, readFileSync(join(extDir, f))]));

// 6.26 : fichiers Windows du poste synchroniseur (VPN, réveil, Chrome)
const winDir = join(root, "synchro-windows");
const winZip = zip(readdirSync(winDir).filter((f) => !f.startsWith(".")).sort().map((f) => [f, readFileSync(join(winDir, f))]));
const outputs = { "index.html": html, "lib/stock.js": stockJs, "lib/stock-worker.js": workerJs, "lib/app.css": css };
if (check) {
  const diff = Object.entries(outputs).filter(([p, c]) => { try { return read(p) !== c; } catch { return true; } }).map(([p]) => p);
  try { if (!readFileSync(join(root, "extension/recherche-mmte-guce.zip")).equals(extZip)) diff.push("extension/recherche-mmte-guce.zip"); } catch { diff.push("extension/recherche-mmte-guce.zip"); }
  try { if (!readFileSync(join(root, "extension/synchro-windows.zip")).equals(winZip)) diff.push("extension/synchro-windows.zip"); } catch { diff.push("extension/synchro-windows.zip"); }
  if (diff.length) { console.error("Fichiers publiés différents des sources : " + diff.join(", ") + "\nLancez « node build.mjs » puis validez le résultat."); process.exit(1); }
  console.log("OK : les fichiers publiés correspondent aux sources (version " + version + ").");
} else {
  for (const [p, c] of Object.entries(outputs)) writeFileSync(join(root, p), c);
  mkdirSync(join(root, "extension"), { recursive: true });
  writeFileSync(join(root, "extension/recherche-mmte-guce.zip"), extZip);
  writeFileSync(join(root, "extension/synchro-windows.zip"), winZip);
  console.log(`Version ${version} : index.html ${(html.length / 1024).toFixed(0)} Ko, lib/stock.js ${(stockJs.length / 1024).toFixed(0)} Ko, lib/stock-worker.js ${(workerJs.length / 1024).toFixed(0)} Ko, lib/app.css ${(css.length / 1024).toFixed(0)} Ko, extension ${extVersion} ${(extZip.length / 1024).toFixed(0)} Ko`);
}

// ============================================================
// STOCK MMTE — 6.55 : visionneuse de fichiers (imports avant et après validation, aperçu des exports)
// ============================================================

// Ouvre la visionneuse depuis n'importe quel écran : stkVoir({ titre, sous, feuilles: [{ nom, rows, offset, marks }], html, onTelecharger, onPdf, onImprimer, pdfUrl })
function stkVoir(detail) { window.dispatchEvent(new CustomEvent("stk-voir", { detail })); }
// Aperçu d'un export : le bouton « Aperçu » arme cette demande, la fonction d'export l'utilise au lieu de télécharger
let stkApercuDemande = null;
function stkApercu(onXlsx, onPdf) {
  stkApercuDemande = { onXlsx, onPdf, at: Date.now() };
  setTimeout(() => { if (stkApercuDemande && Date.now() - stkApercuDemande.at >= 4000) stkApercuDemande = null; }, 4500);
  (onXlsx || onPdf)();
}
function stkApercuPris() { const d = stkApercuDemande; stkApercuDemande = null; return d && Date.now() - d.at < 4000 ? d : null; }
// classeur XLSX → feuilles de la visionneuse
function stkFeuillesDuClasseur(wb) {
  return wb.SheetNames.map((n) => {
    const ws = wb.Sheets[n];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" });
    let offset = 0;
    try { if (ws["!ref"]) offset = XLSX.utils.decode_range(ws["!ref"]).s.r; } catch (e) {}
    return { nom: n, rows, offset, colVin: stkColVin(rows) };
  });
}
// colonne « Châssis » d'une feuille (en-tête dans les 15 premières lignes)
function stkColVin(rows) {
  for (const r of (rows || []).slice(0, 15)) { const j = (r || []).findIndex((c) => /^(n°\s*)?ch[aâ]ss?is\b/i.test(String(c || "").trim()) || /^vin$/i.test(String(c || "").trim())); if (j >= 0) return j; }
  return null;
}
// Feuilles de l'écran d'import (fichiers déposés), colorées selon la lecture faite par l'outil
function stkFeuillesImport(book, parsed) {
  if (!book) return [];
  const parts = (parsed && parsed.sheets) || [];
  return book.SheetNames.map((n) => {
    const rows = stkSheetRows(book.Sheets[n]);
    const offset = rows.offset || 0;
    const marks = {}, roles = [];
    let colVin = null;
    parts.filter((s) => s.name === n || s.name.startsWith(n + " · ")).forEach((s) => {
      if (colVin == null && s.mapping && s.mapping.chassis != null) colVin = Number(s.mapping.chassis);
      roles.push(STK_ROLE_LABEL[s.role] || s.role);
      if (s.headerLine) marks[s.headerLine] = "entete";
      (s.rows || []).forEach((r) => { if (r.line && !marks[r.line]) marks[r.line] = (r.flags || []).includes("doublon") ? "doublon" : "lu"; });
      (s.skipped || []).forEach((k) => { if (k.line && !marks[k.line]) marks[k.line] = "ignore"; });
    });
    return { nom: n, rows, offset, marks, role: roles.join(" + "), colVin: colVin != null ? colVin : stkColVin(rows) };
  });
}
const STK_VOIR_MARK = { entete: "bg-sky-100 text-sky-900 font-bold", lu: "", doublon: "bg-amber-100 text-amber-900", ignore: "text-slate-400 bg-slate-50" };
function stkColLettre(i) { let s = ""; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
function stkCelluleTxt(c) { if (c == null) return ""; if (c instanceof Date) return stkFmt(c.toISOString().slice(0, 10)); return String(c); }
const STK_VOIR_PAGE = 200;

function StkVisionneuseHost() {
  const { openVehicle } = React.useContext(StkCtx);
  const [d, setD] = useState(null);
  useEffect(() => { const h = (e) => setD(e.detail || null); window.addEventListener("stk-voir", h); return () => window.removeEventListener("stk-voir", h); }, []);
  if (!d) return null;
  return <StkVisionneuse d={d} onClose={() => setD(null)} onChassis={(c) => openVehicle({ chassis: c, horsStock: true })} />;
}

function StkVisionneuse({ d, onClose, onChassis }) {
  const feuilles = d.feuilles || [];
  const [fi, setFi] = useState(0);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [fi, q]);
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
  const f = feuilles[fi] || { rows: [], offset: 0, marks: {} };
  const lignes = useMemo(() => {
    const all = (f.rows || []).map((r, i) => ({ r: r || [], n: (f.offset || 0) + i + 1 }));
    const t = q.trim().toUpperCase();
    return t ? all.filter((x) => x.r.some((c) => stkCelluleTxt(c).toUpperCase().includes(t))) : all;
  }, [f, q]);
  const nCol = useMemo(() => Math.min(40, Math.max(1, ...(f.rows || []).slice(0, 3000).map((r) => (r || []).length))), [f]);
  const pages = Math.max(1, Math.ceil(lignes.length / STK_VOIR_PAGE));
  const vue = lignes.slice(page * STK_VOIR_PAGE, (page + 1) * STK_VOIR_PAGE);
  // cliquable : la colonne Châssis (connue), sinon un numéro de 17 caractères sans espace
  const estVin = (t, j) => (f.colVin != null ? j === f.colVin && /^[A-Z0-9-]{6,20}$/i.test(t.trim()) : /^[A-HJ-NPR-Z0-9]{17}$/i.test(t.trim()));
  return <div className="fixed inset-0 z-[60] bg-[#0B1F38]/50 flex items-center justify-center p-2 md:p-6" data-testid="visionneuse" onClick={onClose}>
    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-7xl h-full max-h-[94vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-slate-200">
        <FileSpreadsheet size={20} />
        <div className="flex-1 min-w-[180px]"><div className="font-bold text-[#0B1F38] text-sm break-all">{d.titre}</div>{d.sous && <div className="text-xs text-slate-500">{d.sous}</div>}</div>
        {!d.html && !d.pdfUrl && <div className="w-56 max-w-full"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher dans le fichier" className={stkInput} data-testid="visionneuse-recherche" /></div>}
        {d.onTelecharger && <StkBtn small onClick={d.onTelecharger}><Download size={15} /> {d.libTelecharger || "Télécharger"}</StkBtn>}
        {d.onPdf && <StkBtn small onClick={() => { stkApercuDemande = { onPdf: d.onPdf, at: Date.now() }; d.onPdf(); }}><Eye size={15} /> Aperçu PDF</StkBtn>}
        {d.onImprimer && <StkBtn small kind="primary" onClick={() => { onClose(); setTimeout(d.onImprimer, 50); }}><Printer size={15} /> Imprimer / enregistrer en PDF</StkBtn>}
        <button type="button" className="text-2xl leading-none text-slate-500 hover:text-slate-900 px-2" onClick={onClose} aria-label="Fermer">×</button>
      </div>
      {d.note && <div className="px-4 py-2 text-xs bg-amber-50 text-amber-900 border-b border-amber-200">{d.note}</div>}
      {d.html ? <iframe title="Aperçu" className="flex-1 w-full bg-slate-100" srcDoc={d.html} data-testid="visionneuse-pdf" />
        : d.pdfUrl ? <iframe title="Fichier PDF" className="flex-1 w-full" src={d.pdfUrl} />
        : <>
          {feuilles.length > 1 && <div className="flex gap-1 px-3 pt-2 border-b border-slate-200 overflow-x-auto" data-testid="visionneuse-onglets">{feuilles.map((x, i) =>
            <button key={i} type="button" onClick={() => setFi(i)} className={`px-3 py-1.5 text-xs whitespace-nowrap rounded-t-lg border border-b-0 ${i === fi ? "bg-white border-slate-300 font-bold text-[#0B1F38]" : "bg-slate-50 border-transparent text-slate-500"}`}>{x.nom}{x.role ? ` · ${x.role}` : ""}</button>)}</div>}
          <div className="flex-1 overflow-auto">
            <table className="text-[12px] font-plex-mono border-collapse min-w-full">
              <thead className="sticky top-0 z-10"><tr className="bg-slate-100 text-slate-500"><th className="px-2 py-1 border border-slate-200 w-12"></th>{Array.from({ length: nCol }, (_, j) => <th key={j} className="px-2 py-1 border border-slate-200 font-normal">{stkColLettre(j)}</th>)}</tr></thead>
              <tbody>{vue.map((x) => { const m = (f.marks || {})[x.n]; return <tr key={x.n} className={STK_VOIR_MARK[m] || ""} title={m === "doublon" ? "Châssis en double dans le fichier" : m === "ignore" ? "Ligne non lue (pas de châssis reconnu)" : m === "entete" ? "En-tête reconnu" : undefined}>
                <td className="px-2 py-0.5 border border-slate-200 text-slate-400 text-right bg-slate-50 sticky left-0">{x.n}</td>
                {Array.from({ length: nCol }, (_, j) => { const t = stkCelluleTxt(x.r[j]); return <td key={j} className="px-2 py-0.5 border border-slate-100 whitespace-nowrap max-w-[260px] overflow-hidden text-ellipsis">
                  {t && onChassis && m !== "entete" && estVin(t, j) ? <button type="button" className="text-[#1B4F8C] underline font-bold" onClick={() => onChassis(t.replace(/[\s-]/g, "").toUpperCase())}>{t}</button> : t}</td>; })}
              </tr>; })}</tbody>
            </table>
            {!vue.length && <div className="p-6 text-sm text-slate-500">{q ? "Aucune ligne ne contient ce texte." : "Feuille vide."}</div>}
          </div>
          <div className="flex flex-wrap items-center gap-3 px-4 py-2 border-t border-slate-200 text-xs text-slate-500">
            {f.marks && Object.keys(f.marks).length > 0 && <><span><span className="inline-block w-3 h-3 rounded-sm bg-sky-100 align-middle" /> en-tête reconnu</span><span><span className="inline-block w-3 h-3 rounded-sm bg-amber-100 align-middle" /> doublon</span><span className="text-slate-400">gris : ligne non lue</span></>}
            <span className="flex-1" />
            <span>{q ? `${lignes.length} ligne(s) trouvée(s) · ` : ""}lignes {lignes.length ? (vue[0] || {}).n : 0}–{lignes.length ? (vue[vue.length - 1] || {}).n : 0} · {(f.rows || []).length} au total</span>
            <StkBtn small disabled={page === 0} onClick={() => setPage(page - 1)}>‹</StkBtn><span>page {page + 1} / {pages}</span><StkBtn small disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>›</StkBtn>
          </div>
        </>}
    </div>
  </div>;
}

// Historique : rouvrir les fichiers d'un import (administrateurs)
async function stkOuvrirImport(imp) {
  const titre = imp.file_name || `Import du ${stkFmt(imp.stock_date)}`;
  const sous = `${(imp.parcs && imp.parcs.name) || ""} · stock du ${stkFmt(imp.stock_date)}${imp.created_by_name ? ` · importé par ${imp.created_by_name}` : ""}`;
  const r = await stkCall("import_files", { id: imp.id }, false, 90e3);
  if (r.files && r.files.length) {
    const feuilles = [];
    let pdf = null;
    for (const f of r.files) {
      if (!f.url) continue;
      if (/\.pdf$/i.test(f.name)) { pdf = pdf || f.url; continue; }
      const buf = await (await fetch(f.url)).arrayBuffer();
      const wb = XLSX.read(buf, { type: "array", cellDates: true });
      stkFeuillesDuClasseur(wb).forEach((x) => feuilles.push({ ...x, nom: r.files.length > 1 ? `${stkFileLabel(f.name)} › ${x.nom}` : x.nom }));
    }
    if (!feuilles.length && pdf) return stkVoir({ titre, sous, pdfUrl: pdf });
    return stkVoir({ titre, sous, feuilles, note: pdf ? "Cet import comprend aussi un PDF : ouvrez-le depuis la liste des fichiers." : "",
      onTelecharger: () => r.files.forEach((f) => f.url && window.open(f.url, "_blank")), libTelecharger: r.files.length > 1 ? `Originaux (${r.files.length})` : "Original" });
  }
  const rows = r.rows || [];
  const cles = Array.from(new Set(rows.flatMap((x) => Object.keys(x || {})).filter((k) => !["flags", "line", "raw"].includes(k))));
  const lignes = [cles].concat(rows.map((x) => cles.map((k) => (x[k] == null ? "" : typeof x[k] === "object" ? JSON.stringify(x[k]) : x[k]))));
  stkVoir({ titre, sous, note: "Fichier d'origine non conservé (import antérieur à la version 6.55) : voici les lignes reconnues par l'outil pour chaque véhicule.", feuilles: [{ nom: "Lignes reconnues", rows: lignes, offset: 0, marks: { 1: "entete" } }] });
}

// Après l'enregistrement d'un import : conservation des fichiers d'origine (sans bloquer l'import)
async function stkGarderOriginaux(importId, files) {
  for (const f of files || []) {
    if (!f || f.size > 8 * 1024 * 1024) continue;
    try {
      const b64 = await new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1] || ""); fr.onerror = ko; fr.readAsDataURL(f); });
      await stkCall("import_file_save", { import_id: importId, name: f.name, b64 }, false, 120e3);
    } catch (e) { /* l'import reste valable sans l'original */ }
  }
}

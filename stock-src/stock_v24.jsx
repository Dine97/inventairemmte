// STOCK MMTE — 6.50 : contrôle à l'import d'après MMTE et le GUCE, et page Alertes (lecture seule : rien n'est modifié)

// ---------- 7 · Import : ce que disent MMTE et le GUCE ----------
function stkCtrlResume(r) {
  if (!r) return "";
  const n = (x) => (x || []).length, E = r.entrees || {}, A = r.absents || {};
  return `Contrôle MMTE — entrées : ${n(E.recu_ici)} reçues au parc, ${n(E.recu_ailleurs)} reçues dans un autre parc, ${n(E.sans_reception)} sans constat de réception, ${n(E.non_lu)} pas encore lues · absents : ${n(A.declare)} sortis avec déclaration, ${n(A.transfere)} transférés, ${n(A.enleve)} enlevés du parc sans réception ailleurs, ${n(A.aucune)} sans trace, ${n(A.non_lu)} pas encore lus`;
}
function StkImportControle({ parc, entrees, absents, onResult }) {
  const C = React.useContext(StkCtx);
  const [r, setR] = useState(null), [err, setErr] = useState(""), [liste, setListe] = useState(null);
  const cle = JSON.stringify([parc, (entrees || []).length, (absents || []).length, (entrees || [])[0], (absents || [])[0]]);
  useEffect(() => {
    if (!parc || (!(entrees || []).length && !(absents || []).length)) { setR(null); onResult && onResult(null); return; }
    let vivant = true; setR(null); setErr("");
    const t = setTimeout(() => stkCall("import_controle", { parc, entrees: entrees || [], absents: absents || [] }, false, 120e3)
      .then((x) => { if (vivant) { setR(x); onResult && onResult(x); } }).catch((e) => vivant && setErr(stkErrText(e))), 600);
    return () => { vivant = false; clearTimeout(t); };
  }, [cle]);
  const ch = (x) => (typeof x === "string" ? x : x.chassis);
  const det = (x) => (typeof x === "string" ? "" : x.numero ? `déclaration ${x.numero} du ${stkFmt(x.date)} · ${x.regime}` : [x.parc && `par ${x.parc}`, x.par && `par ${x.par}`, x.date && `le ${stkFmt(x.date)}`].filter(Boolean).join(" "));
  const L = (items, titre, tone, ico) => { const n = (items || []).length; return <button type="button" disabled={!n} onClick={() => setListe({ titre, items })} className={`block text-left w-full text-[12.5px] py-0.5 ${n ? "hover:underline" : "opacity-50"} ${tone}`}>{ico} <b>{n}</b> {titre}</button>; };
  if (err) return <StkMsg tone="warn">Contrôle MMTE / GUCE indisponible pour l'instant ({err}). L'import peut être validé normalement.</StkMsg>;
  if (!r) return <div className="text-xs text-slate-500">Contrôle avec l'historique MMTE et GUCE en cours…</div>;
  const E = r.entrees || {}, A = r.absents || {};
  return <div className="rounded-xl border border-[#CBD8E8] bg-[#F7FAFD] p-3 space-y-2" data-testid="import-controle">
    <div className="flex flex-wrap items-center gap-2"><div className="font-bold text-[#0B1F38] flex-1">Ce que disent MMTE et le GUCE</div><StkBadge tone="bg-sky-100 text-sky-800 border-sky-200">Information · ne bloque pas l'import</StkBadge></div>
    <div className="grid md:grid-cols-2 gap-3">
      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
        <div className="text-sm font-bold text-[#0B1F38] mb-1">Entrées du fichier ({(entrees || []).length})</div>
        {L(E.recu_ici, "reçues au parc dans MMTE", "text-emerald-700", "✓")}
        {L(E.recu_ailleurs, "reçues dans un autre parc selon MMTE", "text-amber-800", "!")}
        {L(E.sans_reception, "sans constat de réception MMTE", "text-amber-800", "!")}
        {L(E.non_lu, "pas encore lues (lecture demandée)", "text-slate-500", "·")}
      </div>
      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
        <div className="text-sm font-bold text-[#0B1F38] mb-1">Absents du fichier ({(absents || []).length})</div>
        {L(A.declare, "sortis avec déclaration", "text-[#0C447C]", "✓")}
        {L(A.transfere, "transférés · reçus par un autre parc", "text-emerald-700", "✓")}
        {L(A.enleve, "enlevés du parc, destination inconnue", "text-amber-800", "!")}
        {L(A.aucune, "aucune trace dans MMTE pour l'instant", "text-slate-600", "·")}
        {L(A.non_lu, "pas encore lus (lecture demandée)", "text-slate-500", "·")}
      </div>
    </div>
    <div className="text-[11px] text-slate-500">D'après les fiches déjà lues. Rien n'est modifié : l'import s'enregistre comme d'habitude, et ce constat est noté avec l'import.</div>
    {liste && <StkModal title={`${liste.items.length} ${liste.titre}`} onClose={() => setListe(null)}>
      <div className="text-[11px] text-slate-500 mb-2">Cliquez sur un châssis pour ouvrir sa fiche (nos stocks, MMTE, GUCE).</div>
      <div className="space-y-0.5 text-sm max-h-[60vh] overflow-y-auto">{liste.items.map((x, i) => <div key={i}><button type="button" className="font-plex-mono font-bold text-[#1B4F8C] underline decoration-dotted" onClick={() => C.openVehicle({ chassis: ch(x), horsStock: true })}>{ch(x)}</button> <span className="text-xs text-slate-500">{det(x)}</span></div>)}</div>
    </StkModal>}
  </div>;
}

// ---------- 8 · Alertes ----------
const STK_ALERTES = [
  ["depot", "Passent en dépôt bientôt", (r) => `dans les ${r.p_seuil} jours`, "amber"],
  ["ptu_attente", "En attente de transfert au PTU depuis trop longtemps", (r) => `demande validée depuis ${r.p_ptu} jours ou plus`, "violet"],
  ["reception_attendue", "Réceptions non faites par les parcs", (r) => `enlevé du PTU avec demande de transfert, sans constat de réception après ${r.p_reception || 2} jours`, "amber"],
  ["absents_fichier", "Absents du fichier du parc, présents d'après MMTE", () => "grisés dans les listes ; en rouge à partir de 2 fichiers de suite", "slate"],
  ["sortis_parc", "Sortis d'un parc", (r) => `constat d'enlèvement exploitant ; alerte sans déclaration après ${r.p_transfert} jours`, "rose"],
  ["sans_ptu", "Entrés au parc sans passage par un PTU", () => "relevés aux imports des 4 derniers mois", "sky"],
  ["ecart_dates", "Écart entre la date du parc et la date MMTE", (r) => `${r.p_ecart} jours ou plus`, "slate"],
];
const STK_ALERTES_COLS = {
  depot: [["Parc", "parc"], ["Dépôt le", (x) => stkFmt(x.depot)]],
  ptu_attente: [["PTU", "parc"], ["Demande validée le", (x) => stkFmt(x.demande_at)], ["Depuis (j)", "jours"],
    ["Dernier statut GUCE", (x) => (x.guce ? `${x.guce.statut || ""}${x.guce.relache ? " · relâche " + x.guce.relache : ""}${x.guce.dernier ? " · " + stkFmt(x.guce.dernier.date) + " " + (x.guce.dernier.heure || "") : ""}` : x.guce_at ? "inconnu du GUCE" : "non lu")],
    ["Dernière étape MMTE", (x) => (x.mmte ? `${String(x.mmte.etape || "").toLowerCase()} · ${stkFmt(x.mmte.date)}` : x.mmte_at ? "—" : "non lu")],
    ["Lu le (MMTE / GUCE)", (x) => [x.mmte_at ? stkFmtTs(x.mmte_at) : "—", x.guce_at ? stkFmtTs(x.guce_at) : "—"].join(" / ")]],
  sortis_parc: [["Sorti de", (x) => x.par || x.parc || ""], ["Le", (x) => stkFmt(x.sorti_le)],
    ["Déclaration", (x) => (x.declaration && x.declaration.numero ? `${x.declaration.numero} du ${stkFmt(x.declaration.date)} · ${x.declaration.regime}` : "non disponible dans MMTE")],
    ["Destination au manifeste (info)", (x) => x.destination_manifeste || ""],
    ["Dernier statut GUCE", (x) => (x.guce ? `${x.guce.statut || ""}${x.guce.dernier ? " · " + stkFmt(x.guce.dernier.date) : ""}` : x.guce_at ? "inconnu du GUCE" : "non lu")],
    ["Lu le (MMTE / GUCE)", (x) => [x.mmte_at ? stkFmtTs(x.mmte_at) : "—", x.guce_at ? stkFmtTs(x.guce_at) : "—"].join(" / ")]],
  reception_attendue: [["Parc de destination", (x) => x.destination || ""], ["Enlevé du PTU", (x) => `${stkFmt(x.enleve_le)}${x.heure ? " " + x.heure : ""}${x.ptu ? " · " + x.ptu : ""}`], ["Depuis (j)", "jours"],
    ["Demande", (x) => (x.demande_num ? `${x.demande_num} du ${stkFmt(x.demande_le)}` : "")],
    ["Preuve d'arrivée", (x) => [x.preuve_fichier && `fichier du parc ${x.preuve_fichier}`, x.preuve_registre && `registre MMTE ${x.preuve_registre}`].filter(Boolean).join(" · ") || "—"],
    ["Lu le (MMTE)", (x) => (x.mmte_at ? stkFmtTs(x.mmte_at) : "—")]],
  absents_fichier: [["Parc", "parc"], ["Absent du fichier du", (x) => stkFmt(x.absent_du)], ["Fichiers de suite", (x) => (x.n >= 2 ? `${x.n} · à investiguer` : String(x.n || 1))],
    ["Réception", (x) => (x.reception_attendue_depuis ? `non faite depuis le ${stkFmt(x.reception_attendue_depuis)}` : "faite")],
    ["Dernière étape MMTE", (x) => (x.mmte ? `${String(x.mmte.etape || "").toLowerCase()} · ${stkFmt(x.mmte.date)}` : "—")], ["Lu le (MMTE)", (x) => (x.mmte_at ? stkFmtTs(x.mmte_at) : "—")]],
  sans_ptu: [["Parc", "parc"], ["Import du", (x) => stkFmt(x.import_du)]],
  ecart_dates: [["Parc", "parc"], ["Date du parc", (x) => stkFmt(x.date_parc)], ["Date MMTE", (x) => stkFmt(x.date_mmte)], ["Écart (j)", "ecart"]],
};
function StkAlertes() {
  const C = React.useContext(StkCtx);
  const [r, setR] = useState(null), [err, setErr] = useState(""), [cat, setCat] = useState("depot"), [q, setQ] = useState(""), [busy, setBusy] = useState(false);
  const load = (frais) => { setBusy(true); setErr(""); stkCall("alertes", frais ? { frais: true } : {}, false, 120e3).then((x) => { setR(x); setBusy(false); C.reloadAlertes && C.reloadAlertes(); }).catch((e) => { setErr(stkErrText(e)); setBusy(false); }); };
  useEffect(() => load(false), []);
  const regles = (r && r.regles) || {};
  const [tousSortis, setTousSortis] = useState(false);
  const avecFlag = (k) => k === "sortis_parc" || k === "reception_attendue";
  const base = ((r && r[cat]) || []).filter((x) => !avecFlag(cat) || tousSortis || x.alerte);
  const rows = base.filter((x) => !q || [x.chassis, x.parc, x.par, x.ptu, x.destination].join(" ").toUpperCase().includes(q.toUpperCase()));
  const parParc = useMemo(() => { if (cat !== "reception_attendue") return []; const m = {}; base.forEach((x) => { const k = x.destination || "?"; const o = m[k] || (m[k] = { parc: k, n: 0, max: 0, preuve: 0 }); o.n++; o.max = Math.max(o.max, +x.jours || 0); if (x.preuve_fichier || x.preuve_registre) o.preuve++; }); return Object.values(m).sort((a, b) => b.n - a.n); }, [r, cat, tousSortis]);
  const def = STK_ALERTES.find((a) => a[0] === cat), cols = STK_ALERTES_COLS[cat];
  const val = (x, c) => (typeof c[1] === "function" ? c[1](x) : x[c[1]] == null ? "" : x[c[1]]);
  const exp = () => stkExportXlsx(`Alertes_${cat}`, def[1], [def[2](regles), r && r.calcule_le ? `Calculé le ${stkFmtTs(r.calcule_le)}` : ""], [{ h: "Châssis", k: "chassis", w: 22 }].concat(cols.map((c) => ({ h: c[0], x: (x) => val(x, c), w: 20 }))), rows);
  return <>
    <StkPageHead title="Alertes" sub="Rien n'est modifié : ces listes signalent ce qu'il faut vérifier. Elles se vident d'elles-mêmes quand la situation est réglée." right={<StkBtn small onClick={() => load(true)} disabled={busy}><RefreshCw size={14} /> {busy ? "Calcul…" : "Recalculer"}</StkBtn>} />
    {err && <StkMsg tone="err">{err}</StkMsg>}
    {!r ? <StkLoading /> : <>
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3" data-testid="alertes-tuiles">{STK_ALERTES.map(([k, l, sub, tone]) => { const n = (r[k] || []).filter((x) => !avecFlag(k) || x.alerte).length; return <button key={k} type="button" onClick={() => { setCat(k); setQ(""); }} className={`text-left rounded-2xl border-2 px-4 py-3 bg-white ${cat === k ? "border-[#123A66]" : "border-slate-200"}`}>
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{l}</div>
        <div className={`text-2xl font-extrabold font-plex-mono mt-1 ${n ? (tone === "rose" ? "text-rose-700" : tone === "amber" ? "text-amber-700" : tone === "violet" ? "text-[#3C3489]" : tone === "sky" ? "text-sky-700" : "text-slate-700") : "text-slate-300"}`}>{n >= 3000 ? "3 000+" : n}</div>
        <div className="text-[11px] text-slate-500 mt-0.5">{sub(regles)}</div></button>; })}</div>
      <StkCard className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2"><div className="font-bold text-[#0B1F38] flex-1">{def[1]} <span className="text-sm font-normal text-slate-500">({rows.length})</span></div>
          {cat === "reception_attendue" && <label className="text-xs flex items-center gap-1.5 text-slate-600"><input type="checkbox" checked={tousSortis} onChange={(e) => setTousSortis(e.target.checked)} /> Voir aussi les enlèvements récents ({(r.reception_attendue || []).length})</label>}
          {cat === "sortis_parc" && <label className="text-xs flex items-center gap-1.5 text-slate-600"><input type="checkbox" checked={tousSortis} onChange={(e) => setTousSortis(e.target.checked)} /> Voir aussi les sorties avec déclaration ou récentes ({(r.sortis_parc || []).length})</label>}
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer : châssis, parc…" className={`${stkInput} w-56 !py-1.5`} />
          <StkExportBar disabled={!rows.length} onXlsx={exp} onPdf={() => stkPrintPdf(def[1], [def[2](regles)], [{ h: "Châssis", k: "chassis", w: 22 }].concat(cols.map((c) => ({ h: c[0], x: (x) => val(x, c), w: 20 }))), rows)} /></div>
        {parParc.length > 0 && <div className="rounded-xl border border-slate-200 overflow-x-auto" data-testid="reception-par-parc"><table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50"><th className="px-3 py-1.5">Parc de destination</th><th className="px-3 py-1.5">À réceptionner</th><th className="px-3 py-1.5">Plus ancien</th><th className="px-3 py-1.5">Arrivée prouvée</th><th></th></tr></thead>
          <tbody>{parParc.map((o) => <tr key={o.parc} className="border-t border-slate-100"><td className="px-3 py-1.5 font-semibold">{o.parc}</td><td className="px-3 py-1.5 font-plex-mono">{o.n}</td><td className="px-3 py-1.5">{o.max} j</td><td className="px-3 py-1.5">{o.preuve || "—"}</td>
            <td className="px-3 py-1.5 text-right"><button type="button" className="text-xs font-bold text-[#1B4F8C] underline" onClick={() => setQ(q === o.parc ? "" : o.parc)}>{q === o.parc ? "Tous les parcs" : "Voir la liste"}</button></td></tr>)}</tbody></table></div>}
        {cat === "reception_attendue" && <div className="text-[11px] text-slate-500">« Arrivée prouvée » : le véhicule figure dans le fichier du parc ou dans son registre MMTE, mais le constat de réception n'est pas fait. Filtrez un parc puis exportez la liste pour la lui envoyer.</div>}
        <StkTable rows={rows.slice(0, 1000)} rowKey={(x) => cat + (x.vehicle_id || x.chassis)} onRow={(x) => C.openVehicle(x.vehicle_id ? { id: x.vehicle_id } : { chassis: x.chassis, horsStock: true })} empty="Aucune alerte de ce type." columns={[{ key: "chassis", label: "Châssis", render: (x) => <span className="font-plex-mono font-bold text-[#1B4F8C]">{x.chassis}</span> }].concat(cols.map((c) => ({ key: c[0], label: c[0], render: (x) => val(x, c) })))} />
        {rows.length > 1000 && <div className="text-xs text-slate-500">1 000 premières lignes affichées ; l'export Excel contient toute la liste.</div>}
        <div className="text-[11px] text-slate-500">{r.calcule_le ? `Calculé le ${stkFmtTs(r.calcule_le)} · ` : ""}les seuils se règlent dans Administration › Paramètres › Délais et alertes.</div>
      </StkCard>
    </>}
  </>;
}
// pastille à côté de « Mes suivis »
function StkAlertesChip() {
  const C = React.useContext(StkCtx);
  const [n, setN] = useState(null);
  useEffect(() => { let v = true; stkCall("alertes", { resume: true }, false, 120e3).then((x) => v && setN(["ptu_attente", "reception_attendue", "absents_fichier", "sortis_parc", "sans_ptu"].reduce((a, k) => a + (x[k] || 0), 0) + (x.depot || 0))).catch(() => {}); return () => { v = false; }; }, []);
  return <button onClick={() => C.go("alertes")} data-testid="alertes-chip" className={`inline-flex items-center gap-2 rounded-full border-2 px-3 py-1.5 text-xs font-bold ${n ? "border-rose-300 bg-rose-50 text-rose-800" : "border-slate-200 bg-white text-slate-600"}`}>
    <AlertTriangle size={15} /> Alertes {n > 0 && <span className="font-plex-mono rounded-full bg-rose-600 text-white px-1.5">{n >= 3000 ? "3 000+" : n}</span>}
  </button>;
}

// ---------- 6.52 : dernier état connu, d'après MMTE et le GUCE (source et date de lecture toujours indiquées) ----------
const STK_REGIME = { S: "Sortie en transit", C: "Sortie en consommation", G: "Sortie en consommation (véhicule en dépôt)" };
function stkMmteEvts(mm) {
  if (!mm || mm.etat !== "trouve") return [];
  const out = [];
  (mm.historique || []).filter((h) => h.existe).forEach((h) => (h.details || []).forEach((x0) => String(x0).split(/\s*(?=Ce V[ée]hicule|D[ée]claration )/).forEach((x) => {
    if (/annulation/i.test(x)) return; const p = stkFrParse(x); if (!p) return;
    const par = (x.match(/\spar\s+(.+?)\s*\.?\s*$/) || [])[1] || ""; const dn = (x.match(/D[ée]claration\s+([A-Za-z]+[0-9]+)/) || [])[1] || "";
    out.push({ etape: h.etape, date: p.date, heure: p.heure, par, decl: dn });
  })));
  return out.sort((a, b) => (a.date + a.heure).localeCompare(b.date + b.heure));
}
// parc de destination de la dernière demande de transfert MMTE (« … de RORO TERMINAL vers Parc ZONE FIFA. »)
function stkMmteDest(mm) {
  if (!mm || mm.etat !== "trouve") return "";
  let out = "";
  (mm.historique || []).filter((h) => h.existe && /^DEMANDE/i.test(h.etape || "")).forEach((h) => (h.details || []).forEach((x) => { if (/annul/i.test(x)) return; const m = String(x).match(/demande de transfert.*?\svers\s+(.+?)\s*\.?\s*$/i); if (m) out = m[1]; }));
  return out;
}
function stkEtatConnu({ mmte, guce, mmte_at, guce_at, destination, parcFichier }) {
  const luM = mmte && mmte.etat === "trouve", luG = guce && guce.etat === "trouve";
  const evM = stkMmteEvts(mmte), dM = evM[evM.length - 1] || null;
  const dEv = evM.filter((e) => e.decl).pop() || null;
  const decl = dEv ? { numero: dEv.decl, date: dEv.date, par: dEv.par, regime: STK_REGIME[dEv.decl[0].toUpperCase()] || "régime non reconnu" } : null;
  const u = luG ? stkGuceUnites(guce)[0] : null;
  const hs = u ? (u.historique || []).map((h) => ({ ...h, d: stkFrDmy(h.date) })).filter((h) => h.d).sort((a, b) => (a.d + (a.heure || "")).localeCompare(b.d + (b.heure || ""))) : [];
  const dG = hs[hs.length - 1] || null, L = (u && u.liste) || {};
  const g = u ? { statut: L.Statut || (dG && dG.type), relache: L["Type de relâche"] || "", manifeste: L["ID Voyage"] || "", manut: (u.unite || {}).Manutentionnaire || L.Manutentionnaire || "", date: dG && dG.d, heure: dG && dG.heure, type: dG && dG.type } : null;
  const lu = (t) => (t ? ` lu le ${stkFmtTs(t)}` : "");
  const srcM = `selon MMTE${lu(mmte_at || (mmte && mmte.lu_at))}`, srcG = `selon le GUCE${lu(guce_at || (guce && guce.lu_at))}`;
  let conclusion = "", source = "";
  if (decl) { conclusion = `${decl.regime} · déclaration ${decl.numero} du ${stkFmt(decl.date)}${decl.par ? ` (${decl.par})` : ""}`; source = srcM; }
  else {
    const mDate = dM ? dM.date + (dM.heure || "") : "", gDate = g && g.date ? g.date + (g.heure || "") : "";
    const useG = g && g.date && (!dM || gDate > mDate);
    if (useG) {
      source = srcG; const t = String(g.type || g.statut || ""), qui = g.manut ? ` (${g.manut})` : "";
      conclusion = /Enlev|Sortie/i.test(t) ? `Sorti du port${qui} le ${stkFmt(g.date)}${g.heure ? " à " + g.heure : ""}` : /R[ée]ceptionn|Entr[ée]e/i.test(t) ? `Réceptionné${qui} le ${stkFmt(g.date)}` : /D[ée]charg/i.test(t) ? `Déchargé au port le ${stkFmt(g.date)} : toujours au PTU` : `${t} le ${stkFmt(g.date)}`;
    } else if (dM) {
      source = srcM; const e = String(dM.etape || "").toUpperCase(), par = dM.par ? ` ${dM.par}` : "", le = ` le ${stkFmt(dM.date)}`;
      conclusion = /EXPLOITANT/.test(e) ? `Sorti du parc${par}${le} · déclaration non disponible dans MMTE (consommation / transit inconnu)`
        : /RECEPTION/.test(e) ? `Au parc${par} depuis${le.replace(" le", " le")}` : /MANUTENTIONNAIRE/.test(e) ? `Enlevé du PTU${dM.par ? ` (${dM.par})` : ""}${le}${stkMmteDest(mmte) ? ` · réception par ${stkMmteDest(mmte)} non faite depuis ${Math.max(0, stkDiff(dM.date, stkToday()))} j` : " · sans demande de transfert (enlèvement direct, à vérifier)"}`
        : /DEMANDE/.test(e) ? `Demande de transfert${le} : en attente au PTU` : /QUAI/.test(e) ? `Vu à quai${le}` : /MANIFESTE/.test(e) ? `Manifesté${le}` : /D[EÉ]P[OÔ]T/.test(e) ? `En dépôt depuis${le}` : `${dM.etape}${le}`;
    } else if (!luM && !luG) { conclusion = `Non lu dans MMTE ni dans le GUCE${parcFichier ? ` · d'après le fichier du parc : ${parcFichier}` : ""}`; source = "aucune lecture MMTE / GUCE"; }
    else { conclusion = luM || luG ? "Fiche lue, sans mouvement daté" : ""; source = luM ? srcM : srcG; }
  }
  return { luM, luG, dM, g, decl, destination: destination || "", conclusion, source, srcM, srcG };
}
function StkDernierEtat({ d }) {
  const v = d.vehicle || {}, f = d.fiche || {};
  const st = (d.stays || []).find((s) => !s.exit_date);
  const e = stkEtatConnu({ mmte: f.mmte, guce: f.guce, mmte_at: f.mmte_at, guce_at: f.guce_at, destination: ((v.data || {}).cvq || {}).destination, parcFichier: st ? `au parc ${st.parc} depuis le ${stkFmt(st.entry_date)}${stkMentionsTxt(st) ? " · " + stkMentionsTxt(st) : ""}` : v.hors_stock ? "absent de nos stocks" : "sorti du dernier parc" });
  const box = (t, main, sub) => <div className="rounded-xl border border-slate-200 bg-white px-3 py-2"><div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t}</div><div className="text-sm font-semibold text-[#0B1F38]">{main}</div>{sub && <div className="text-[11.5px] text-slate-500">{sub}</div>}</div>;
  return <div className="rounded-2xl border border-[#CBD8E8] bg-[#F7FAFD] p-3 space-y-2" data-testid="dernier-etat">
    <div className="font-bold text-[#0B1F38]">Dernier état connu</div>
    <div className="grid md:grid-cols-3 gap-2">
      {box("Dernier statut MMTE", e.dM ? String(e.dM.etape).toLowerCase().replace(/^./, (c) => c.toUpperCase()) : e.luM ? "Aucune étape datée" : "Non lu dans MMTE", e.dM ? `${stkFmt(e.dM.date)}${e.dM.heure ? " " + e.dM.heure : ""}${e.dM.par ? " · " + e.dM.par : ""} · ${e.srcM}` : e.luM ? e.srcM : "")}
      {box("Dernier statut GUCE", e.g ? `${e.g.statut || e.g.type}${e.g.relache ? " · relâche " + e.g.relache : ""}` : "Non lu dans le GUCE", e.g ? `${stkFmt(e.g.date)}${e.g.heure ? " " + e.g.heure : ""}${e.g.manut ? " · " + e.g.manut : ""}${e.g.manifeste ? " · manifeste " + e.g.manifeste : ""} · ${e.srcG}` : "")}
      {box("Déclaration", e.decl ? `${e.decl.numero} · ${e.decl.regime}` : e.luM ? "Non disponible dans MMTE" : "Non lu dans MMTE", e.decl ? `du ${stkFmt(e.decl.date)}${e.decl.par ? " · " + e.decl.par : ""}` : e.luM ? "consommation / transit inconnu" : "")}
    </div>
    <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900"><b>Conclusion :</b> {e.conclusion} <span className="text-[11.5px] text-amber-800/80">({e.source})</span></div>
    {st && (st.reception_attendue_depuis || st.absent_fichier_du) && <div className="text-[12.5px] text-slate-700" data-testid="etat-stock"><b>Nos stocks :</b> au parc {st.parc} depuis le {stkFmt(st.entry_date)} · <span className={st.absent_fichier_n >= 2 ? "text-rose-700 font-semibold" : "text-amber-800 font-semibold"}>{stkMentionsTxt(st)}</span></div>}
    {e.destination && <div className="text-[11.5px] text-slate-500">Destination indiquée au manifeste (information seulement) : {e.destination}</div>}
  </div>;
}

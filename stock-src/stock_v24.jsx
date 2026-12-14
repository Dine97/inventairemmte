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
  const det = (x) => (typeof x === "string" ? "" : [x.parc && `par ${x.parc}`, x.par && `par ${x.par}`, x.date && `le ${stkFmt(x.date)}`].filter(Boolean).join(" "));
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
  ["sans_reception", "Enlevés d'un parc sans réception ailleurs", (r) => `constat d'enlèvement depuis ${r.p_transfert} jours ou plus, sans déclaration`, "rose"],
  ["sans_ptu", "Entrés au parc sans passage par un PTU", () => "relevés aux imports des 4 derniers mois", "sky"],
  ["ecart_dates", "Écart entre la date du parc et la date MMTE", (r) => `${r.p_ecart} jours ou plus`, "slate"],
];
const STK_ALERTES_COLS = {
  depot: [["Parc", "parc"], ["Dépôt le", (x) => stkFmt(x.depot)]],
  ptu_attente: [["PTU", "parc"], ["Demande validée le", (x) => stkFmt(x.demande_at)], ["Depuis (j)", "jours"]],
  sans_reception: [["Dernier parc", "parc"], ["Enlevé le", (x) => stkFmt(x.enleve_le)], ["Par", "par"], ["Depuis (j)", "jours"]],
  sans_ptu: [["Parc", "parc"], ["Import du", (x) => stkFmt(x.import_du)]],
  ecart_dates: [["Parc", "parc"], ["Date du parc", (x) => stkFmt(x.date_parc)], ["Date MMTE", (x) => stkFmt(x.date_mmte)], ["Écart (j)", "ecart"]],
};
function StkAlertes() {
  const C = React.useContext(StkCtx);
  const [r, setR] = useState(null), [err, setErr] = useState(""), [cat, setCat] = useState("depot"), [q, setQ] = useState(""), [busy, setBusy] = useState(false);
  const load = (frais) => { setBusy(true); setErr(""); stkCall("alertes", frais ? { frais: true } : {}, false, 120e3).then((x) => { setR(x); setBusy(false); C.reloadAlertes && C.reloadAlertes(); }).catch((e) => { setErr(stkErrText(e)); setBusy(false); }); };
  useEffect(() => load(false), []);
  const regles = (r && r.regles) || {};
  const rows = ((r && r[cat]) || []).filter((x) => !q || [x.chassis, x.parc, x.par].join(" ").toUpperCase().includes(q.toUpperCase()));
  const def = STK_ALERTES.find((a) => a[0] === cat), cols = STK_ALERTES_COLS[cat];
  const val = (x, c) => (typeof c[1] === "function" ? c[1](x) : x[c[1]] == null ? "" : x[c[1]]);
  const exp = () => stkExportXlsx(`Alertes_${cat}`, def[1], [def[2](regles), r && r.calcule_le ? `Calculé le ${stkFmtTs(r.calcule_le)}` : ""], [{ h: "Châssis", k: "chassis", w: 22 }].concat(cols.map((c) => ({ h: c[0], x: (x) => val(x, c), w: 20 }))), rows);
  return <>
    <StkPageHead title="Alertes" sub="Rien n'est modifié : ces listes signalent ce qu'il faut vérifier. Elles se vident d'elles-mêmes quand la situation est réglée." right={<StkBtn small onClick={() => load(true)} disabled={busy}><RefreshCw size={14} /> {busy ? "Calcul…" : "Recalculer"}</StkBtn>} />
    {err && <StkMsg tone="err">{err}</StkMsg>}
    {!r ? <StkLoading /> : <>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3" data-testid="alertes-tuiles">{STK_ALERTES.map(([k, l, sub, tone]) => { const n = (r[k] || []).length; return <button key={k} type="button" onClick={() => { setCat(k); setQ(""); }} className={`text-left rounded-2xl border-2 px-4 py-3 bg-white ${cat === k ? "border-[#123A66]" : "border-slate-200"}`}>
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{l}</div>
        <div className={`text-2xl font-extrabold font-plex-mono mt-1 ${n ? (tone === "rose" ? "text-rose-700" : tone === "amber" ? "text-amber-700" : tone === "violet" ? "text-[#3C3489]" : tone === "sky" ? "text-sky-700" : "text-slate-700") : "text-slate-300"}`}>{n >= 3000 ? "3 000+" : n}</div>
        <div className="text-[11px] text-slate-500 mt-0.5">{sub(regles)}</div></button>; })}</div>
      <StkCard className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2"><div className="font-bold text-[#0B1F38] flex-1">{def[1]} <span className="text-sm font-normal text-slate-500">({rows.length})</span></div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer : châssis, parc…" className={`${stkInput} w-56 !py-1.5`} />
          <StkExportBar disabled={!rows.length} onXlsx={exp} onPdf={() => stkPrintPdf(def[1], [def[2](regles)], [{ h: "Châssis", k: "chassis", w: 22 }].concat(cols.map((c) => ({ h: c[0], x: (x) => val(x, c), w: 20 }))), rows)} /></div>
        <StkTable rows={rows.slice(0, 1000)} rowKey={(x) => cat + x.vehicle_id} onRow={(x) => C.openVehicle({ id: x.vehicle_id })} empty="Aucune alerte de ce type." columns={[{ key: "chassis", label: "Châssis", render: (x) => <span className="font-plex-mono font-bold text-[#1B4F8C]">{x.chassis}</span> }].concat(cols.map((c) => ({ key: c[0], label: c[0], render: (x) => val(x, c) })))} />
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
  useEffect(() => { let v = true; stkCall("alertes", { resume: true }, false, 120e3).then((x) => v && setN(["ptu_attente", "sans_reception", "sans_ptu"].reduce((a, k) => a + (x[k] || 0), 0) + (x.depot || 0))).catch(() => {}); return () => { v = false; }; }, []);
  return <button onClick={() => C.go("alertes")} data-testid="alertes-chip" className={`inline-flex items-center gap-2 rounded-full border-2 px-3 py-1.5 text-xs font-bold ${n ? "border-rose-300 bg-rose-50 text-rose-800" : "border-slate-200 bg-white text-slate-600"}`}>
    <AlertTriangle size={15} /> Alertes {n > 0 && <span className="font-plex-mono rounded-full bg-rose-600 text-white px-1.5">{n >= 3000 ? "3 000+" : n}</span>}
  </button>;
}

// ---------------- Tableau de bord : résumé des parcs et chiffres MMTE (6.27) ----------------
// La grille complète des parcs est dans l'écran « Parcs » ; ici, l'essentiel et les parcs à surveiller.
function StkDashParcsSummary() {
  const DC = React.useContext(StkCtx);
  const { openParc, go } = DC;
  const [regs, setRegs] = useState(null);
  useEffect(() => { stkCall("mmte_registres", {}).then((r) => setRegs(r || [])).catch(() => setRegs([])); }, []);
  const today = stkToday(), lundi = stkMonday(today);
  const rows = DC.dash.filter((d) => d.active !== false && !stkIsPtu(DC, d.parc_id)).map((d) => {
    const late = d.last_import ? stkDiff(d.last_import, today) : null;
    return { ...d, late, etat: late == null || late > 14 ? "rouge" : d.last_import < lundi ? "orange" : "vert" };
  });
  const nb = (e) => rows.filter((r) => r.etat === e).length;
  const stock = rows.reduce((a, r) => a + (+r.presents || 0), 0);
  const linked = (regs || []).filter((r) => r.parc_id && r.totaux && r.totaux.entrees != null);
  const mmte = linked.reduce((a, r) => a + Number(r.totaux.entrees), 0);
  const watch = rows.filter((r) => r.etat !== "vert").sort((a, b) => (a.etat === b.etat ? (+b.presents || 0) - (+a.presents || 0) : a.etat === "rouge" ? -1 : 1)).slice(0, 10);
  const fmt = (n) => Number(n || 0).toLocaleString("fr-FR");
  const tile = (l, v, c, e) => <button type="button" onClick={() => go("parcs")} className="text-left rounded-xl border border-[#E1EAF4] bg-[#FAFCFF] px-3 py-2 hover:border-[#1B4F8C]/40"><div className="text-[11px] font-bold text-slate-500 flex items-center gap-1.5">{e && <i className={`w-2.5 h-2.5 rounded-full ${e}`} />}{l}</div><div className={`font-plex-mono text-xl font-bold ${c || "text-[#0B1F38]"}`}>{v}</div></button>;
  return <StkCard className="p-4 md:p-5 space-y-3" data-testid="dash-parcs">
    <div className="flex flex-wrap items-center gap-2"><div className="font-bold text-[#0B1F38] text-lg flex-1">Parcs</div><StkBtn small onClick={() => go("parcs")} data-testid="dash-parcs-ouvrir">Ouvrir l'écran Parcs (cartes, tableau, carte) ›</StkBtn></div>
    <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
      {tile("Parcs suivis", rows.length)}
      {tile("Semaine reçue", nb("vert"), "text-emerald-700", "bg-emerald-500")}
      {tile("Semaine non reçue", nb("orange"), "text-amber-700", "bg-amber-400")}
      {tile("Aucun import depuis 14 j", nb("rouge"), "text-rose-700", "bg-rose-500")}
      {tile(linked.length ? `Stock selon MMTE (${linked.length} registres)` : "Stock selon MMTE", linked.length ? `${fmt(mmte)}` : "—", "text-[#3C3489]")}
    </div>
    <div className="text-xs text-slate-500">Nos stocks (parcs, hors PTU) : <b className="text-[#0B1F38]">{fmt(stock)}</b> véhicules{linked.length ? <> · registres MMTE reliés : <b className="text-[#3C3489]">{fmt(mmte)}</b></> : null}</div>
    {watch.length > 0 && <div><div className="text-xs font-bold text-slate-500 mb-1.5">À surveiller</div><div className="flex flex-wrap gap-1.5">{watch.map((r) => <button key={r.parc_id} type="button" onClick={() => openParc(r.parc_id)} className={`px-2.5 py-1 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 ${r.etat === "rouge" ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-300 bg-amber-50 text-amber-900"}`}><i className={`w-2 h-2 rounded-full ${r.etat === "rouge" ? "bg-rose-500" : "bg-amber-400"}`} />{r.parc} · {r.late == null ? "aucun import" : r.etat === "rouge" ? `${r.late} j` : "semaine non reçue"}</button>)}</div></div>}
  </StkCard>;
}

function StkMmteKpisCard() {
  const { go } = React.useContext(StkCtx);
  const [d, setD] = useState(null);
  useEffect(() => { stkCall("mmte_kpis", {}).then(setD).catch(() => setD({ kpis: [] })); }, []);
  if (!d) return null;
  const at = d.kpis.length ? d.kpis.reduce((a, k) => (k.at > a ? k.at : a), "") : null;
  return <StkCard className="p-4 md:p-5 space-y-3" data-testid="dash-mmte">
    <div className="flex flex-wrap items-center gap-2"><span className="bg-[#3C3489] text-white rounded px-1.5 text-[11px] font-extrabold">MMTE</span><div className="font-bold text-[#0B1F38] text-lg flex-1">Tableau de bord MMTE</div>
      <span className="text-xs text-slate-500">{at ? `lu le ${new Date(at).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "pas encore lu"}</span></div>
    {d.kpis.length ? <div className="grid grid-cols-2 md:grid-cols-4 gap-2">{d.kpis.map((k) => <div key={k.key} className="rounded-xl bg-[#F3F0FF] px-3 py-2"><div className="text-[11px] font-bold text-[#5B5694]">{k.label}</div><div className="font-plex-mono text-xl font-bold text-[#3C3489]">{Number(k.valeur).toLocaleString("fr-FR")}</div></div>)}</div>
      : <div className="text-sm text-slate-500">Les chiffres du tableau de bord MMTE apparaîtront après la prochaine synchronisation (écran <button className="underline font-bold" onClick={() => go("synchro")}>Synchronisation MMTE / GUCE</button>).</div>}
    <div className="text-xs text-slate-500">{d.manifestes ? <>Manifestes MMTE connus : <b className="text-[#0B1F38]">{Number(d.manifestes).toLocaleString("fr-FR")}</b> (liste relue chaque semaine) · <button className="underline font-bold" onClick={() => go("manifestes")}>Vue par manifeste</button></> : "La liste des manifestes MMTE sera lue à la prochaine synchronisation complète."}</div>
  </StkCard>;
}

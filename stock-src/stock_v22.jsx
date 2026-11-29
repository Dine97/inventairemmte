// ---------------- 6.31 : historique des recherches ----------------
// « Récentes » sous chaque barre de recherche (par utilisateur et par écran, gardées sur le serveur : PC et téléphone),
// épingler / effacer ; journal des recherches pour l'administrateur (12 mois).
const STK_RECH = { cache: new Map(), subs: new Set() };
const stkRechNotify = (ecran) => { STK_RECH.cache.delete(ecran); STK_RECH.subs.forEach((f) => f(ecran)); };
const STK_RECH_ECRANS = { recherche: "Recherche avancée", liste: "Recherche par liste", technique: "Recherche technique", mmte_guce: "Recherche MMTE / GUCE", manifestes: "Vue par manifeste", registre: "Registre MMTE" };
function stkRechLog(ecran, q, extra) {
  const t = String(q || "").trim();
  if (!t) return;
  stkCall("recherche_log", { ecran, q: t.slice(0, 2000), ...(extra || {}) }).then(() => stkRechNotify(ecran)).catch(() => {});
}
function stkRelTime(at) {
  const d = new Date(at), s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  const hm = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (d >= today) return `aujourd'hui ${hm}`;
  if (d >= new Date(today.getTime() - 864e5)) return `hier ${hm}`;
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + (d.getFullYear() !== today.getFullYear() ? "/" + d.getFullYear() : "");
}
// ton de la pastille selon le résumé enregistré
function stkRechTone(r) {
  const s = String(r || "");
  if (/^Présent|trouvé|^\d+ véhicule/i.test(s) && !/0 véhicule|non trouvé/i.test(s)) return "bg-emerald-50 text-emerald-800 border-emerald-200";
  if (/PTU/i.test(s)) return "bg-amber-50 text-amber-800 border-amber-200";
  if (/inconnu|aucun|0 véhicule|non trouvé/i.test(s)) return "bg-rose-50 text-rose-800 border-rose-200";
  return "bg-slate-100 text-slate-600 border-slate-300";
}
function useStkRecentes(ecran, n) {
  const [d, setD] = useState(STK_RECH.cache.get(ecran + ":" + n) || null);
  const load = () => stkCall("recherches_recentes", { ecran, n }).then((x) => { STK_RECH.cache.set(ecran + ":" + n, x); setD(x); }).catch(() => {});
  useEffect(() => {
    load();
    const f = (e) => { if (e === ecran) load(); };
    STK_RECH.subs.add(f); return () => STK_RECH.subs.delete(f);
  }, [ecran, n]);
  return [d, load];
}
// Enveloppe une barre de recherche : la liste s'ouvre quand on clique dans la barre, se ferme dès qu'on tape
function StkRecentes({ ecran, onPick, children, className = "", bouton }) {
  const [open, setOpen] = useState(false);
  const [tout, setTout] = useState(false);
  const [d, load] = useStkRecentes(ecran, tout ? 50 : 10);
  const timer = useRef(null);
  const ep = (d && d.epinglees) || [], re = (d && d.recentes) || [];
  const act = async (fn, prm) => { try { await stkCall(fn, prm); stkRechNotify(ecran); load(); } catch (e) { } };
  const pick = (r) => { setOpen(false); onPick(r); };
  const label = (r) => r.kind === "liste" ? `Liste de ${(r.payload && r.payload.n) || String(r.q).split(/\s+/).filter(Boolean).length} châssis` : r.kind === "filtres" ? (r.payload && r.payload.label) || r.q : r.q;
  const icon = (r) => r.epingle ? <StkIc.Pin size={15} className="text-[#1B4F8C]" /> : r.kind === "liste" ? <ListChecks size={15} className="text-slate-400" /> : r.kind === "filtres" ? <StkIc.Gear size={15} className="text-slate-400" /> : <Clock size={15} className="text-slate-400" />;
  const line = (r) => <div key={r.id} className="group flex items-center gap-2 px-3 py-2 hover:bg-[#F1F5FA] cursor-pointer" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)} data-testid="recente">
    <span className="shrink-0">{icon(r)}</span>
    <span className={`truncate max-w-[45%] text-sm ${r.kind === "texte" ? "font-plex-mono font-semibold text-[#0B1F38]" : "text-[#0B1F38]"}`} title={r.q}>{label(r)}</span>
    {r.resume && <span className={`truncate text-[11px] px-2 py-0.5 rounded-md border ${stkRechTone(r.resume)}`}>{r.resume}</span>}
    <span className="flex-1" />
    <span className="text-[11px] text-slate-400 whitespace-nowrap">{stkRelTime(r.at)}</span>
    <button type="button" title={r.epingle ? "Désépingler" : "Épingler"} className="opacity-60 group-hover:opacity-100 text-slate-400 hover:text-[#1B4F8C] px-1" onClick={(e) => { e.stopPropagation(); act("recherche_epingle", { id: r.id, on: !r.epingle }); }}><StkIc.Pin size={14} /></button>
    <button type="button" title="Effacer de mes récentes" className="opacity-60 group-hover:opacity-100 text-slate-400 hover:text-rose-600 px-1" onClick={(e) => { e.stopPropagation(); act("recherche_effacer", { id: r.id }); }}>✕</button>
  </div>;
  return <div className={`relative ${className}`}
    onFocusCapture={(e) => { if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") { clearTimeout(timer.current); if (!e.target.value) setOpen(true); } }}
    onClickCapture={(e) => { if ((e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") && !e.target.value) setOpen(true); }}
    onBlurCapture={() => { timer.current = setTimeout(() => setOpen(false), 180); }}
    onInputCapture={(e) => { if (e.target.value) setOpen(false); else setOpen(true); }}
    onKeyDownCapture={(e) => { if (e.key === "Escape") setOpen(false); }}>
    {bouton ? <StkBtn small type="button" onClick={() => setOpen(!open)} data-testid="recentes-btn"><Clock size={14} /> Recherches récentes</StkBtn> : children}
    {bouton && open && !ep.length && !re.length && <div className="absolute left-0 top-full mt-1 z-40 bg-white border border-slate-200 rounded-xl shadow-lg px-3 py-2 text-sm text-slate-500 w-[280px]">Aucune recherche récente sur cet écran.</div>}
    {open && (ep.length > 0 || re.length > 0) && <div className={`absolute left-0 ${bouton ? "w-[min(640px,90vw)]" : "right-0"} top-full mt-1 z-40 bg-white border border-slate-200 rounded-xl shadow-lg py-1 max-h-[60vh] overflow-auto`} data-testid="recentes" onMouseDown={(e) => e.preventDefault()}>
      {ep.length > 0 && <><div className="px-3 pt-1 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">Épinglées</div>{ep.map(line)}</>}
      {re.length > 0 && <div className={`flex items-center px-3 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400 ${ep.length ? "border-t border-slate-100 mt-1" : ""}`}><span className="flex-1">Récentes</span>
        <button type="button" className="normal-case tracking-normal font-semibold text-[#1B4F8C] mr-3" onClick={() => setTout(!tout)}>{tout ? "Moins" : "Tout voir"}</button>
        <button type="button" className="normal-case tracking-normal font-semibold text-[#1B4F8C]" onClick={() => { if (window.confirm("Effacer toutes vos recherches récentes de cet écran ? (les épinglées restent)")) act("recherche_effacer", { ecran, tout: true }); }}>Tout effacer</button></div>}
      {re.map(line)}
    </div>}
  </div>;
}

// ---- Journal des recherches (administrateur) ----
function StkAdminRecherches() {
  const [f, setF] = useState({ q: "", user: "", ecran: "", from: stkAddDays(stkToday(), -30), to: stkToday() });
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const load = async () => { setErr(""); try { setRows(await stkCall("recherches_journal", { ...f, limit: 3000 })); } catch (e) { setErr(stkErrText(e)); } };
  useEffect(() => { load(); }, []);
  const cols = [{ h: "Date", x: (r) => stkFmtTs(r.at), w: 18 }, { h: "Agent", k: "user_name", w: 24 }, { h: "Écran", x: (r) => STK_RECH_ECRANS[r.ecran] || r.ecran, w: 20 }, { h: "Recherche", x: (r) => r.kind === "liste" ? `Liste : ${String(r.q).replace(/\s+/g, " ").slice(0, 300)}` : r.q, w: 40 }, { h: "Résultat", k: "resume", w: 30 }];
  const exp = (k) => { const meta = [`Journal des recherches du ${stkFmt(f.from)} au ${stkFmt(f.to)}${f.q ? ` · recherche « ${f.q} »` : ""}${f.user ? ` · agent « ${f.user} »` : ""}`]; if (k === "x") stkExportXlsx(`Journal_recherches_${stkToday()}`, "Journal des recherches", meta, cols, rows || []); else stkPrintPdf("Journal des recherches", meta, cols, rows || [], true); };
  return <StkCard className="p-4 md:p-5 space-y-3" data-testid="admin-recherches">
    <div className="text-sm text-slate-500">Qui a cherché quoi, quand et depuis quel écran. Gardé 12 mois ; ce qu'un agent efface de ses « Récentes » reste ici.</div>
    <form onSubmit={(e) => { e.preventDefault(); load(); }} className="grid grid-cols-2 md:grid-cols-6 gap-2 items-end">
      <StkField label="Châssis ou texte"><input value={f.q} onChange={set("q")} className={stkInput} placeholder="KM8J3CAL0JU747559" /></StkField>
      <StkField label="Agent"><input value={f.user} onChange={set("user")} className={stkInput} /></StkField>
      <StkField label="Écran"><select value={f.ecran} onChange={set("ecran")} className={stkInput}><option value="">Tous</option>{Object.entries(STK_RECH_ECRANS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></StkField>
      <StkField label="Du"><input type="date" value={f.from} onChange={set("from")} className={stkInput} /></StkField>
      <StkField label="Au"><input type="date" value={f.to} onChange={set("to")} className={stkInput} /></StkField>
      <StkBtn type="submit" kind="primary"><Search size={15} /> Afficher</StkBtn>
    </form>
    {err && <StkMsg tone="err">{err}</StkMsg>}
    {!rows ? <StkLoading /> : <>
      <div className="flex items-center gap-2"><div className="font-bold text-[#0B1F38] flex-1">{rows.length.toLocaleString("fr-FR")} recherche(s){rows.length >= 3000 ? " (3 000 dernières — affinez)" : ""}</div><StkExportBar disabled={!rows.length} onXlsx={() => exp("x")} onPdf={() => exp("p")} /></div>
      <StkTable rows={rows} rowKey={(r) => r.id} empty="Aucune recherche sur cette période." columns={[
        { key: "at", label: "Date", render: (r) => <span className="text-xs whitespace-nowrap">{stkFmtTs(r.at)}</span> },
        { key: "user_name", label: "Agent", render: (r) => <b>{r.user_name}</b> },
        { key: "ecran", label: "Écran", render: (r) => STK_RECH_ECRANS[r.ecran] || r.ecran },
        { key: "q", label: "Recherche", render: (r) => r.kind === "liste" ? <span title={r.q}>Liste de {String(r.q).split(/\s+/).filter(Boolean).length} châssis</span> : <span className="font-plex-mono text-xs break-all">{r.q}</span> },
        { key: "resume", label: "Résultat", render: (r) => r.resume ? <span className={`text-[11px] px-2 py-0.5 rounded-md border ${stkRechTone(r.resume)}`}>{r.resume}</span> : "—" },
      ]} />
    </>}
  </StkCard>;
}

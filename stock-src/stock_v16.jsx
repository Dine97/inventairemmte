// ---------------- Écran « Parcs » (6.22) ----------------
// Trois vues (cartes par zone, tableau, carte géographique). Couleur d'un parc : rouge si aucun import depuis
// plus de 14 jours, orange si le fichier de la semaine n'est pas reçu, vert sinon. Rien d'autre ne change la couleur.
// Stock du registre MMTE de chaque parc : lu par l'extension (une fois par jour, ou à la demande), lecture seule.
const STK_ETAT = {
  rouge: { label: "Aucun import depuis 14 j", dot: "bg-rose-500", border: "border-l-rose-500", rank: 0 },
  orange: { label: "Semaine non reçue", dot: "bg-amber-400", border: "border-l-amber-400", rank: 1 },
  vert: { label: "Semaine reçue", dot: "bg-emerald-500", border: "border-l-emerald-500", rank: 2 },
};
const stkRegKey = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toUpperCase()
  .replace(/\b(PARC|PARK|SARL|SA|SAS|ET|FILS|LES|DE|DU|LA|LE)\b/g, " ").replace(/[^A-Z0-9]/g, "");
// Correspondance proposée automatiquement entre un registre MMTE et un de nos parcs (modifiable par l'administrateur)
function stkRegMatch(reg, parcs) {
  const k = stkRegKey(reg.company_name);
  if (!k) return null;
  const exact = parcs.filter((p) => stkRegKey(p.name) === k);
  if (exact.length === 1) return exact[0].id;
  const cont = parcs.filter((p) => { const q = stkRegKey(p.name); return q.length >= 3 && (k.includes(q) || q.includes(k)); });
  if (cont.length === 1) return cont[0].id;
  const near = parcs.filter((p) => stkLev(stkRegKey(p.name), k) <= 2);
  return near.length === 1 ? near[0].id : null;
}
// Lecture des registres et de leurs totaux par l'extension, enregistrée dans la base (partagée par tous)
const STK_REGREAD = { run: false, done: 0, total: 0, msg: "", subs: new Set() };
const stkRegNotify = () => STK_REGREAD.subs.forEach((f) => f());
async function stkRegRead({ parcs, regs, force, onDone }) {
  if (STK_REGREAD.run) return;
  Object.assign(STK_REGREAD, { run: true, done: 0, total: 0, msg: "Lecture de la liste des registres MMTE…", err: "" }); stkRegNotify();
  try {
    let list = regs || [];
    const old = !list.length || list.some((r) => !r.vu_at) || Date.now() - Math.max(...list.map((r) => Date.parse(r.vu_at) || 0)) > 7 * 864e5;
    if (force === "liste" || old) {
      const d = await stkBcrCall("mmte", { fn: "mmteRegistres", args: [] }, 200000);
      if (d.etat !== "ok") throw new Error(d.message || (d.etat === "non_connecte" ? "Vous n'êtes pas connecté à MMTE dans ce navigateur." : "MMTE n'a pas répondu."));
      const byId = {}; list.forEach((r) => (byId[r.company_id] = r));
      const items = d.registres.map((r) => ({ ...r, parc_id: byId[r.company_id] && byId[r.company_id].parc_id ? null : stkRegMatch(r, parcs) }));
      await stkCall("mmte_registres_save", { registres: items });
      list = await stkCall("mmte_registres", {});
    }
    const todo = list.filter((r) => r.parc_id);
    Object.assign(STK_REGREAD, { total: todo.length, msg: "Lecture des stocks dans les registres MMTE…" }); stkRegNotify();
    let buf = [];
    for (const r of todo) {
      const t = await stkBcrCall("mmte", { fn: "mmteRegistreTotaux", args: [r, ["entrees"]] }, 120000).catch((e) => ({ etat: "erreur", message: String(e.message || e) }));
      if (t.etat === "ok") buf.push({ company_id: r.company_id, totaux: t.totaux });
      else if (t.etat === "non_connecte") throw new Error("Vous n'êtes pas connecté à MMTE dans ce navigateur.");
      STK_REGREAD.done++; stkRegNotify();
      if (buf.length >= 5) { await stkCall("mmte_totaux_save", { items: buf }); buf = []; onDone && onDone(false); }
    }
    if (buf.length) await stkCall("mmte_totaux_save", { items: buf });
    STK_REGREAD.msg = "";
  } catch (e) { STK_REGREAD.err = String(e.message || e); }
  STK_REGREAD.run = false; stkRegNotify();
  onDone && onDone(true);
}

function StkParcsScreen() {
  const DC = React.useContext(StkCtx);
  const { openParc, cfg, isAdmin, toast } = DC;
  const XA = stkCfgExtra(DC.settings);
  const today = stkToday(), lundi = stkMonday(today);
  const [view, setView] = useState(() => { try { return localStorage.getItem("stk_parcs_vue") || "cartes"; } catch (e) { return "cartes"; } });
  const setV = (v) => { setView(v); try { localStorage.setItem("stk_parcs_vue", v); } catch (e) {} };
  const [sort, setSort] = useState("surveiller");
  const [zone, setZone] = useState("");
  const [type, setType] = useState("vente_divers");
  const [q, setQ] = useState("");
  const [alerte, setAlerte] = useState("");
  const [regs, setRegs] = useState(null);
  const [showLinks, setShowLinks] = useState(false);
  const [, force] = useState(0);
  const ver = stkBcrVersion();
  useEffect(() => { const h = () => force((x) => x + 1); STK_REGREAD.subs.add(h); window.addEventListener("stk-bcr", h); return () => { STK_REGREAD.subs.delete(h); window.removeEventListener("stk-bcr", h); }; }, []);
  const loadRegs = () => stkCall("mmte_registres", {}).then((r) => { setRegs(r || []); return r || []; }).catch(() => { setRegs([]); return []; });
  const parcsAll = (DC.parcsMeta || []).filter((p) => p.name);
  // lecture automatique une fois par jour quand l'écran est ouvert avec l'extension
  useEffect(() => {
    loadRegs().then((r) => {
      const last = Math.max(0, ...r.map((x) => Date.parse(x.totaux_at) || 0));
      const v = stkBcrVersion();
      if (v && !stkVerLt(v, "1.4.0") && stkCanEdit(DC) && (!r.length || !last || new Date(last).toISOString().slice(0, 10) < today))
        stkRegRead({ parcs: parcsAll, regs: r, onDone: () => loadRegs() });
    });
  }, []);
  const byParc = useMemo(() => {
    const m = {};
    (regs || []).forEach((r) => { if (!r.parc_id) return; const x = m[r.parc_id] || (m[r.parc_id] = { total: 0, n: 0, at: null, noms: [] }); const t = r.totaux && Number(r.totaux.entrees); if (Number.isFinite(t)) { x.total += t; x.n++; } x.noms.push(r.company_name); if (r.totaux_at && (!x.at || r.totaux_at > x.at)) x.at = r.totaux_at; });
    return m;
  }, [regs]);
  const rows = useMemo(() => DC.dash.map((d) => {
    const m = stkMeta(DC, d.parc_id);
    const late = d.last_import ? stkDiff(d.last_import, today) : null;
    const etat = late == null || late > 14 ? "rouge" : d.last_import < lundi ? "orange" : "vert";
    const cau = stkAgrStatus(m.agrement, today, XA.agr);
    const n = +d.presents || 0;
    const mm = byParc[d.parc_id];
    return { ...d, n, meta: m, type: m.type || "parc", zone: m.zone || "", etat, late, recu: d.last_import && d.last_import >= lundi, cau, cauJ: cau.jours, mmte: mm && mm.n ? mm : null, pdep: n ? Math.round((+d.depot / n) * 100) : 0 };
  }).filter((r) => r.active !== false), [DC.dash, DC.parcsMeta, byParc]);
  const typeOk = (r) => type === "tous" || (type === "vente_divers" ? r.type !== "ptu" : r.type === type);
  const base = rows.filter((r) => typeOk(r) && (!zone || (zone === "_" ? !r.zone : r.zone === zone)) && (!q || r.parc.includes(q.trim().toUpperCase())));
  const ALERTES = {
    rouge: { label: "Aucun import depuis 14 j", f: (r) => r.etat === "rouge" },
    orange: { label: "Fichier de la semaine non reçu", f: (r) => r.etat === "orange" },
    caution: { label: `Caution < ${Math.max(XA.agr, 45)} j`, f: (r) => r.cauJ != null && r.cauJ < Math.max(XA.agr, 45) },
  };
  const list0 = alerte ? base.filter(ALERTES[alerte].f) : base;
  const cmp = {
    surveiller: (a, b) => STK_ETAT[a.etat].rank - STK_ETAT[b.etat].rank || b.n - a.n,
    stock: (a, b) => b.n - a.n,
    nom: (a, b) => a.parc.localeCompare(b.parc),
    import: (a, b) => String(a.last_import || "").localeCompare(String(b.last_import || "")),
    ecart: (a, b) => Math.abs(b.mmte ? b.mmte.total - b.n : 0) - Math.abs(a.mmte ? a.mmte.total - a.n : 0),
  };
  const list = [...list0].sort(cmp[sort] || cmp.surveiller);
  const nb = (e) => base.filter((r) => r.etat === e).length;
  const zones = [...new Set([...XA.zones, ...rows.map((r) => r.zone).filter(Boolean)])];
  const lastRead = Math.max(0, ...(regs || []).map((r) => Date.parse(r.totaux_at) || 0));
  const RR = STK_REGREAD;
  const fmt = (n) => Number(n || 0).toLocaleString("fr-FR");
  const exportX = () => stkExportBook(`Parcs_${today}`, [{ name: "Parcs", title: "Parcs — situation au " + stkFmt(today), meta: [`${list.length} parcs`, lastRead ? `Registres MMTE lus le ${new Date(lastRead).toLocaleString("fr-FR")}` : ""], rows: list, columns: [
    { h: "Parc", k: "parc", w: 24 }, { h: "Zone", x: (r) => r.zone || "Sans zone", w: 12 }, { h: "Type", x: (r) => STK_PARC_TYPES[r.type] || r.type, w: 16 }, { h: "État", x: (r) => STK_ETAT[r.etat].label, w: 22 },
    { h: "Stock", x: (r) => r.n, w: 9 }, { h: "Registre MMTE", x: (r) => (r.mmte ? r.mmte.total : ""), w: 12 }, { h: "Écart MMTE − stock", x: (r) => (r.mmte ? r.mmte.total - r.n : ""), w: 12 },
    { h: "En délai", k: "disponibles", w: 9 }, { h: "Bientôt", k: "bientot", w: 9 }, { h: "En dépôt", k: "depot", w: 9 }, { h: "Dernier import", x: (r) => stkFmt(r.last_import), w: 13 }, { h: "Caution (échéance)", x: (r) => stkFmt(r.meta.agrement), w: 14 }] }]);
  const exportP = () => stkPrintPdf("Parcs", [`Situation au ${stkFmt(today)}`], [{ h: "Parc", k: "parc" }, { h: "Zone", x: (r) => r.zone || "—" }, { h: "État", x: (r) => STK_ETAT[r.etat].label }, { h: "Stock", x: (r) => fmt(r.n) }, { h: "Registre MMTE", x: (r) => (r.mmte ? fmt(r.mmte.total) : "—") }, { h: "En dépôt", x: (r) => fmt(r.depot) }, { h: "Dernier import", x: (r) => stkFmt(r.last_import) }, { h: "Caution", x: (r) => stkFmt(r.meta.agrement) }], list, true);
  const seg = (k, l) => <button key={k} type="button" onClick={() => setV(k)} className={`px-3 py-1.5 rounded-lg text-sm font-bold ${view === k ? "bg-[#123A66] text-white" : "text-slate-600"}`} data-testid={`parcs-vue-${k}`}>{l}</button>;
  return <>
    <StkPageHead title="Parcs" sub={`${base.length} parcs · ${fmt(base.reduce((a, r) => a + r.n, 0))} véhicules · situation au ${stkFmt(today)}`} right={<StkExportBar onXlsx={exportX} onPdf={exportP} />} />
    <StkCard className="p-4 md:p-5 space-y-3" data-testid="parcs-screen">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex bg-[#F1F5FA] rounded-xl p-1">{seg("cartes", "Cartes")}{seg("tableau", "Tableau")}{seg("carte", "Carte")}</div>
        <select value={sort} onChange={(e) => setSort(e.target.value)} className={`${stkInput} max-w-[220px]`}><option value="surveiller">Tri : à surveiller d'abord</option><option value="stock">Tri : stock</option><option value="nom">Tri : nom</option><option value="import">Tri : dernier import (ancien d'abord)</option><option value="ecart">Tri : écart avec MMTE</option></select>
        <select value={zone} onChange={(e) => setZone(e.target.value)} className={`${stkInput} max-w-[170px]`}><option value="">Zone : toutes</option>{zones.map((z) => <option key={z} value={z}>{z}</option>)}<option value="_">Sans zone</option></select>
        <select value={type} onChange={(e) => setType(e.target.value)} className={`${stkInput} max-w-[200px]`}><option value="vente_divers">Type : vente et divers</option><option value="parc">Parcs de vente</option><option value="divers">Parcs de divers</option><option value="ptu">PTU</option><option value="tous">Tous</option></select>
        <div className="w-[180px]"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer un parc" className={stkInput} /></div>
        <span className="flex-1" />
        <span className="flex flex-wrap gap-3 text-xs font-bold text-slate-600">{["rouge", "orange", "vert"].map((e) => <span key={e} className="inline-flex items-center gap-1.5"><i className={`w-2.5 h-2.5 rounded-full ${STK_ETAT[e].dot}`} />{STK_ETAT[e].label} · {nb(e)}</span>)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => setAlerte("")} className={`px-3 py-1 rounded-full text-xs font-bold border-2 ${!alerte ? "bg-[#123A66] text-white border-[#123A66]" : "bg-white text-slate-600 border-slate-200"}`}>Tous</button>
        {Object.entries(ALERTES).map(([k, a]) => <button key={k} type="button" onClick={() => setAlerte(alerte === k ? "" : k)} className={`px-3 py-1 rounded-full text-xs font-bold border-2 ${alerte === k ? "bg-[#123A66] text-white border-[#123A66]" : "bg-white text-slate-600 border-slate-200"}`} data-testid={`parcs-chip-${k}`}>{a.label} ({base.filter(a.f).length})</button>)}
        <span className="flex-1" />
        <StkPfRegStatus ver={ver} lastRead={lastRead} canRead={stkCanEdit(DC)} onRead={() => stkRegRead({ parcs: parcsAll, regs: regs || [], force: (regs || []).length ? null : "liste", onDone: () => loadRegs() })} onLinks={isAdmin ? () => setShowLinks(!showLinks) : null} />
      </div>
      {RR.err && <StkMsg tone="warn">Lecture des registres MMTE interrompue : {RR.err}</StkMsg>}
      {showLinks && isAdmin && <StkRegLinks regs={regs || []} parcs={parcsAll} onChange={loadRegs} onRelist={() => stkRegRead({ parcs: parcsAll, regs: regs || [], force: "liste", onDone: () => loadRegs() })} toast={toast} />}
      {view === "cartes" && <StkParcsCards list={list} zones={zones} sort={sort} openParc={openParc} fmt={fmt} />}
      {view === "tableau" && <StkParcsTable list={list} base={base} openParc={openParc} fmt={fmt} lundi={lundi} />}
      {view === "carte" && <StkParcsMap list={list} openParc={openParc} fmt={fmt} />}
    </StkCard>
  </>;
}

function StkPfRegStatus({ ver, lastRead, canRead, onRead, onLinks }) {
  const RR = STK_REGREAD;
  const ok = ver && !stkVerLt(ver, "1.4.0");
  return <span className="inline-flex flex-wrap items-center gap-2 text-xs" data-testid="parcs-mmte">
    <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#F3F0FF] text-[#3C3489] px-2 py-1 font-bold"><span className="bg-[#3C3489] text-white rounded px-1.5 text-[10px]">MMTE</span>
      {RR.run ? `${RR.msg} ${RR.total ? `${RR.done}/${RR.total}` : ""}` : lastRead ? `Registres lus le ${new Date(lastRead).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "Registres pas encore lus"}</span>
    {!RR.run && canRead && (ok ? <button className="underline font-bold text-[#3C3489]" onClick={onRead} data-testid="parcs-mmte-lire">Relire les registres MMTE</button> : <span className="text-slate-500">{ver ? "Extension à mettre à jour (1.4) pour lire les registres" : "Extension nécessaire pour lire les registres"}</span>)}
    {onLinks && <button className="underline font-bold text-slate-500" onClick={onLinks}>Correspondance des registres</button>}
  </span>;
}

function StkParcMmteLine({ r, fmt, onOpen }) {
  if (!r.mmte) return null;
  const e = r.mmte.total - r.n;
  return <div onClick={(ev) => { if (onOpen) { ev.stopPropagation(); onOpen(); } }} className="cursor-pointer hover:ring-2 hover:ring-[#C9C3F0] mt-2 rounded-lg bg-[#F3F0FF] text-[#3C3489] px-2.5 py-1.5 text-[12px] font-semibold flex flex-wrap items-center gap-x-1.5" title={r.mmte.noms.join(" + ")} data-testid="parc-mmte-line">
    <span className="bg-[#3C3489] text-white rounded px-1.5 text-[10px] font-extrabold">MMTE</span>
    Registre : <b>{fmt(r.mmte.total)}</b> en stock <span className="text-[#5B5694]">· nos stocks {fmt(r.n)} · écart {e > 0 ? "+" : ""}{fmt(e)}</span>
    {r.mmte.at && <span className="ml-auto text-[10.5px] text-[#8A86B8]">lu le {new Date(r.mmte.at).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}</span>}
  </div>;
}

function StkParcCard({ r, openParc, fmt }) {
  const pc = (x) => (r.n ? Math.max(0, Math.round((x / r.n) * 100)) : 0);
  return <div role="button" tabIndex={0} onClick={() => openParc(r.parc_id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openParc(r.parc_id); } }} className={`cursor-pointer text-left rounded-xl border-2 border-slate-100 border-l-[6px] ${STK_ETAT[r.etat].border} hover:border-[#1B4F8C]/40 bg-[#FAFCFF] p-4 transition`} data-testid="parc-card">
    <div className="flex items-start gap-2">
      <div className="flex-1 min-w-0"><div className="font-bold text-[#0B1F38] truncate">{r.parc}</div>
        <div className="text-[11px] text-slate-500 mt-0.5">{r.last_import ? `Dernier import : ${stkFmt(r.last_import)}` : "Aucun import"} {r.recu ? <b className="text-emerald-700">· semaine reçue ✓</b> : <b className="text-amber-700">· semaine non reçue</b>}</div></div>
      <div className="font-plex-mono text-2xl font-bold text-[#123A66]">{fmt(r.n)}</div>
    </div>
    {r.n > 0 && <div className="flex h-2 rounded-full overflow-hidden mt-3 bg-slate-100"><div style={{ width: pc(r.disponibles) + "%" }} className="bg-emerald-500" /><div style={{ width: pc(r.bientot) + "%" }} className="bg-amber-400" /><div style={{ width: pc(r.depot) + "%" }} className="bg-rose-500" /></div>}
    <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[11.5px] font-semibold"><span className="text-emerald-700">{fmt(r.disponibles)} en délai</span><span className="text-amber-700">{fmt(r.bientot)} bientôt</span><span className="text-rose-700">{fmt(r.depot)} en dépôt</span></div>
    <div className="flex flex-wrap gap-1.5 mt-2">
      {r.etat === "rouge" && <StkBadge tone="bg-rose-50 text-rose-800 border-rose-200">{r.late == null ? "Aucun import" : `Aucun import depuis ${r.late} j`}</StkBadge>}
      {r.etat === "orange" && <StkBadge tone="bg-amber-50 text-amber-900 border-amber-300">Fichier de la semaine non reçu</StkBadge>}
      {(r.cau.code === "bientot" || r.cau.code === "expire") && <StkBadge tone="bg-[#EAF1FA] text-[#123A66] border-[#C9DBEF]">Caution : {r.cau.text.toLowerCase()}</StkBadge>}
      {r.type === "divers" && <StkDiversBadge />}
      {+r.reception_non_faite > 0 && <StkBadge tone="bg-amber-50 text-amber-900 border-amber-300">dont {fmt(+r.reception_non_faite)} réception(s) non faite(s)</StkBadge>}
      {+r.grises > 0 && <StkBadge tone={+r.grises_2 > 0 ? "bg-rose-50 text-rose-800 border-rose-200" : "bg-slate-100 text-slate-600 border-slate-300"}>dont {fmt(+r.grises)} grisé(s) · absents du fichier</StkBadge>}
    </div>
    <StkParcMmteLine r={r} fmt={fmt} onOpen={() => openParc(r.parc_id, "registre")} />
    <div className="grid grid-cols-3 gap-2 mt-2.5 pt-2 border-t border-dashed border-[#E1EAF4] text-[11px] text-slate-500">
      <div>Caution<b className={`block text-[12px] ${r.cau.code === "bientot" || r.cau.code === "expire" ? "text-amber-700" : "text-[#0B1F38]"}`}>{r.meta.agrement ? stkFmt(r.meta.agrement) : "—"}</b></div>
      <div>Bientôt en dépôt<b className="block text-[12px] text-[#0B1F38]">{fmt(r.bientot)}</b></div>
      <div>Part en dépôt<b className="block text-[12px] text-[#0B1F38]">{r.pdep} %</b></div>
    </div>
  </div>;
}

function StkParcsCards({ list, zones, sort, openParc, fmt }) {
  const groups = {};
  list.forEach((r) => (groups[r.zone || "_"] = groups[r.zone || "_"] || []).push(r));
  const red = (k) => groups[k].filter((r) => r.etat === "rouge").length;
  const keys = Object.keys(groups).sort((a, b) => (a === "_" ? 1 : b === "_" ? -1 : red(b) - red(a) || zones.indexOf(a) - zones.indexOf(b)));
  if (!list.length) return <div className="text-sm text-slate-400 py-6 text-center">Aucun parc.</div>;
  return <div className="space-y-5">{keys.map((k) => {
    const L = groups[k];
    return <div key={k} data-testid="parcs-zone">
      <div className="flex flex-wrap items-baseline gap-x-3 mb-2"><div className="font-extrabold text-[#123A66] uppercase tracking-wider">{k === "_" ? "Sans zone" : k}</div>
        <div className="text-[13px] text-slate-500 font-semibold">{L.length} parc{L.length > 1 ? "s" : ""} · {fmt(L.reduce((a, r) => a + r.n, 0))} véhicules · {fmt(L.reduce((a, r) => a + +r.depot, 0))} en dépôt{red(k) ? <span className="text-rose-700"> · {red(k)} sans import depuis 14 j</span> : ""}</div></div>
      {k === "_" && <div className="text-xs text-slate-500 mb-2">Zone à compléter dans la carte d'identité du parc.</div>}
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">{L.map((r) => <StkParcCard key={r.parc_id} r={r} openParc={openParc} fmt={fmt} />)}</div>
    </div>;
  })}</div>;
}

function StkParcsTable({ list, base, openParc, fmt, lundi }) {
  const cols = [
    { key: "etat", label: "", sort: (r) => STK_ETAT[r.etat].rank, render: (r) => <i className={`inline-block w-3 h-3 rounded-full ${STK_ETAT[r.etat].dot}`} title={STK_ETAT[r.etat].label} /> },
    { key: "parc", label: "Parc", render: (r) => <b className="text-[#0B1F38] whitespace-nowrap">{r.parc}</b> },
    { key: "zone", label: "Zone", render: (r) => r.zone || <span className="text-slate-400">Sans zone</span> },
    { key: "n", label: "Stock", render: (r) => <span className="font-plex-mono font-bold">{fmt(r.n)}</span> },
    { key: "mmte", label: "Registre MMTE", sort: (r) => (r.mmte ? r.mmte.total : -1), render: (r) => (r.mmte ? <span className="font-plex-mono font-bold text-[#3C3489]">{fmt(r.mmte.total)}</span> : <span className="text-slate-400">—</span>) },
    { key: "disponibles", label: "En délai", render: (r) => <span className="font-plex-mono text-emerald-700">{fmt(r.disponibles)}</span> },
    { key: "depot", label: "En dépôt", sort: (r) => +r.depot, render: (r) => <span className="font-plex-mono text-rose-700">{fmt(r.depot)} <span className="text-slate-400">{r.pdep} %</span></span> },
    { key: "recu", label: "Semaine", sort: (r) => (r.recu ? 1 : 0), render: (r) => (r.recu ? <StkBadge tone="bg-emerald-50 text-emerald-800 border-emerald-200">Reçue</StkBadge> : <StkBadge tone="bg-amber-50 text-amber-900 border-amber-300">Non reçue</StkBadge>) },
    { key: "last_import", label: "Dernier import", render: (r) => <span className="whitespace-nowrap">{r.last_import ? stkFmt(r.last_import) : "—"}{r.etat === "rouge" && r.late != null ? <span className="text-rose-700 font-bold"> · {r.late} j</span> : ""}</span> },
    { key: "caution", label: "Caution", sort: (r) => r.meta.agrement || "", render: (r) => <span className={`whitespace-nowrap font-semibold ${r.cau.code === "bientot" || r.cau.code === "expire" ? "text-amber-700" : ""}`}>{r.meta.agrement ? stkFmt(r.meta.agrement) : "—"}</span> },
  ];
  const kpi = (l, v, c) => <div className="rounded-2xl border border-[#E1EAF4] bg-white px-4 py-3"><div className="text-xs font-bold text-slate-500">{l}</div><div className={`font-plex-mono text-2xl font-bold ${c || "text-[#0B1F38]"}`}>{v}</div></div>;
  const withM = base.filter((r) => r.mmte);
  return <div className="space-y-3" data-testid="parcs-table">
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
      {kpi("Parcs", base.length)}{kpi("Semaine reçue", `${base.filter((r) => r.recu).length}/${base.length}`, "text-emerald-700")}{kpi("En dépôt", fmt(base.reduce((a, r) => a + +r.depot, 0)), "text-rose-700")}
      {kpi("Cautions à échéance proche", base.filter((r) => r.cau.code === "bientot" || r.cau.code === "expire").length, "text-amber-700")}{kpi(`Stock selon MMTE (${withM.length} parcs reliés)`, fmt(withM.reduce((a, r) => a + r.mmte.total, 0)), "text-[#3C3489]")}
    </div>
    <StkTable columns={cols} rows={list} rowKey={(r) => r.parc_id} onRow={(r) => openParc(r.parc_id)} empty="Aucun parc." />
  </div>;
}

function StkParcsMap({ list, openParc, fmt }) {
  const box = useRef(null), mapRef = useRef(null), layer = useRef(null);
  const [err, setErr] = useState("");
  const geo = list.filter((r) => r.meta.lat != null && r.meta.lng != null);
  const sans = list.filter((r) => r.meta.lat == null || r.meta.lng == null);
  const color = { rouge: "#E11D48", orange: "#F59E0B", vert: "#10B981" };
  useEffect(() => {
    let dead = false;
    if (!geo.length) return;
    stkLoadLeaflet().then((L) => {
      if (dead || !box.current) return;
      if (!mapRef.current) {
        mapRef.current = L.map(box.current, { zoomControl: true }).setView([6.36, 2.42], 12);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(mapRef.current);
      }
      if (layer.current) layer.current.remove();
      layer.current = L.layerGroup().addTo(mapRef.current);
      const pts = [];
      geo.forEach((r) => {
        const rad = Math.max(8, Math.min(26, 6 + Math.sqrt(r.n) / 2.2));
        const mk = L.circleMarker([+r.meta.lat, +r.meta.lng], { radius: rad, color: "#fff", weight: 2, fillColor: color[r.etat], fillOpacity: 0.9 }).addTo(layer.current);
        const div = document.createElement("div");
        div.innerHTML = `<div style="font-weight:800;font-size:14px">${r.parc}</div><div style="color:#64748B;font-size:12px">${r.zone || "Sans zone"} · ${STK_ETAT[r.etat].label}</div><div style="margin-top:4px;font-size:13px">Stock : <b>${fmt(r.n)}</b>${r.mmte ? ` · <span style="color:#3C3489">registre MMTE : <b>${fmt(r.mmte.total)}</b></span>` : ""}</div><div style="font-size:12px;color:#64748B">Dernier import : ${r.last_import ? stkFmt(r.last_import) : "aucun"}</div><a href="#" style="display:inline-block;margin-top:6px;font-weight:800;color:#1B4F8C">Ouvrir la fiche du parc</a>`;
        div.querySelector("a").addEventListener("click", (e) => { e.preventDefault(); openParc(r.parc_id); });
        mk.bindPopup(div);
        mk.bindTooltip(`${r.parc} · ${fmt(r.n)}`, { direction: "top", offset: [0, -rad] });
        pts.push([+r.meta.lat, +r.meta.lng]);
      });
      if (pts.length) mapRef.current.fitBounds(pts, { padding: [40, 40], maxZoom: 15 });
      setTimeout(() => mapRef.current && mapRef.current.invalidateSize(), 50);
    }).catch((e) => setErr(String(e.message || e)));
    return () => { dead = true; };
  }, [list]);
  useEffect(() => () => { if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; } }, []);
  return <div className="space-y-3" data-testid="parcs-map">
    {err && <StkMsg tone="err">{err}</StkMsg>}
    {geo.length ? <div ref={box} className="h-[560px] rounded-2xl overflow-hidden border border-[#E1EAF4]" /> : <StkMsg tone="info">Aucun parc n'a encore sa position GPS. Elle se fixe une fois, sur place ou sur la carte, depuis la carte d'identité du parc (« Localisation »). Les parcs apparaîtront ici dès qu'ils en auront une.</StkMsg>}
    <div className="flex flex-wrap gap-3 text-xs font-bold text-slate-600">{["rouge", "orange", "vert"].map((e) => <span key={e} className="inline-flex items-center gap-1.5"><i className={`w-2.5 h-2.5 rounded-full ${STK_ETAT[e].dot}`} />{STK_ETAT[e].label}</span>)}<span className="text-slate-400">· taille du repère = stock</span></div>
    {sans.length > 0 && <div><div className="text-xs font-bold text-slate-500 mb-1.5">{sans.length} parc{sans.length > 1 ? "s" : ""} sans position GPS (cliquer pour ouvrir la fiche et la fixer) :</div>
      <div className="flex flex-wrap gap-1.5">{sans.map((r) => <button key={r.parc_id} type="button" onClick={() => openParc(r.parc_id)} className="px-2.5 py-1 rounded-lg border border-[#C9D8EA] bg-white text-xs font-bold text-[#123A66] hover:bg-[#F1F6FC] inline-flex items-center gap-1.5"><i className={`w-2 h-2 rounded-full ${STK_ETAT[r.etat].dot}`} />{r.parc}</button>)}</div></div>}
  </div>;
}

// Correspondance registre MMTE ↔ parc (administrateur)
function StkRegLinks({ regs, parcs, onChange, onRelist, toast }) {
  const [busy, setBusy] = useState("");
  const set = (r, pid) => {
    setBusy(r.company_id);
    const p = parcs.find((x) => x.id === Number(pid));
    stkCall("mmte_registre_link", { company_id: r.company_id, company_name: r.company_name, parc_id: pid || null, parc_name: p && p.name }).then(() => { onChange(); toast && toast("Correspondance enregistrée"); }).catch((e) => alert(stkErrText(e))).finally(() => setBusy(""));
  };
  const sorted = [...regs].sort((a, b) => (a.parc_id ? 1 : 0) - (b.parc_id ? 1 : 0) || a.company_name.localeCompare(b.company_name));
  return <div className="rounded-2xl border border-[#C9C3F0] bg-[#FBFAFF] p-3 space-y-2" data-testid="parcs-links">
    <div className="flex items-center gap-2"><div className="font-bold text-[#3C3489] flex-1">Correspondance des registres MMTE avec nos parcs ({regs.filter((r) => r.parc_id).length}/{regs.length} reliés)</div><button className="text-xs underline font-bold text-[#3C3489]" onClick={onRelist}>Relire la liste des registres</button></div>
    <div className="text-xs text-slate-500">Proposée automatiquement d'après les noms ; un choix fait ici n'est plus jamais modifié automatiquement. « Aucun » pour un registre sans parc chez nous (port, terminal…).</div>
    {!regs.length ? <div className="text-sm text-slate-500">Liste pas encore lue : cliquez sur « Relire les registres MMTE ».</div> :
      <div className="grid md:grid-cols-2 gap-x-6 gap-y-1">{sorted.map((r) => <div key={r.company_id} className="flex items-center gap-2 text-[13px] py-0.5">
        <span className="flex-1 min-w-0 truncate font-semibold text-[#0B1F38]" title={r.company_number}>{r.company_name}{r.totaux && r.totaux.entrees != null ? <span className="text-[#3C3489] font-bold"> · {Number(r.totaux.entrees).toLocaleString("fr-FR")}</span> : ""}</span>
        <select value={r.parc_id || ""} disabled={busy === r.company_id} onChange={(e) => set(r, e.target.value)} className={`${stkInput} !w-[190px] !py-1 text-xs ${r.parc_id ? "" : "!border-amber-300"}`}><option value="">Aucun</option>{parcs.slice().sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        {r.parc_id && !r.lien_auto && <span className="text-[10px] text-slate-400">manuel</span>}
      </div>)}</div>}
  </div>;
}

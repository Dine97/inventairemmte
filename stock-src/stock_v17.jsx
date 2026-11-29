// ---------------- Onglet « Registre MMTE » de la fiche d'un parc (6.23) ----------------
// Lecture seule du registre du parc dans MMTE (par l'extension) : totaux des six onglets, pages de 10 lignes,
// recherche d'un châssis, situation de chaque ligne dans nos stocks, et « Contrôler avec MMTE » sans fichier :
// tout l'onglet Entrées est lu puis passé au contrôle habituel (historique des contrôles). Rien n'est écrit dans MMTE.
const STK_REG_TABS = [
  { key: "entrees", label: "Entrées (en stock)" },
  { key: "attente_entree", label: "En attente d'entrée" },
  { key: "attente_sortie", label: "En attente de sortie" },
  { key: "sorties", label: "Sorties" },
  { key: "transferees", label: "Transférées" },
  { key: "a_regulariser", label: "À régulariser" },
];
const STK_MOIS = { janvier: 1, fevrier: 2, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, août: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12, décembre: 12 };
// « 01 décembre 2025 », « 01/12/2025 » ou « 2025-12-01 » → 2025-12-01
function stkFrDate(s) {
  s = String(s || "").trim().toLowerCase();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\s+([a-zéû]+)\s+(\d{4})/); if (m && STK_MOIS[m[2]]) return `${m[3]}-${String(STK_MOIS[m[2]]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}
// valeur d'une colonne du registre, quel que soit l'intitulé exact
const stkRegCol = (row, re) => { const k = Object.keys(row || {}).find((x) => re.test(x.normalize("NFKD").replace(/[̀-ͯ]/g, "").toUpperCase())); return k ? row[k] : ""; };
const stkRegRow = (r) => ({
  chassis: stkNormChassis(String(stkRegCol(r, /CHASSIS/) || "").replace(/^NON-DEBARQUE-|^NON-DÉBARQUÉ-/i, "")),
  bl: stkRegCol(r, /BL/), besc: stkRegCol(r, /BESC/), statut: stkRegCol(r, /STATUT/), jours: stkRegCol(r, /JOURS/),
  enreg: stkFrDate(stkRegCol(r, /ENREGISTREMENT/)), depot: stkFrDate(stkRegCol(r, /DEPOT/)), sortie: stkFrDate(stkRegCol(r, /SORTIE/)),
});

function StkParcRegistre({ parcId, parcName, ourRows, onShowStock }) {
  const C = React.useContext(StkCtx);
  const { openVehicle, isAdmin, go } = C;
  const ver = stkBcrVersion();
  const extOk = ver && !stkVerLt(ver, "1.4.0");
  const [regs, setRegs] = useState(null);
  const [cur, setCur] = useState(null);
  const [tab, setTab] = useState("entrees");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [pg, setPg] = useState(null); // { total, pages, rows }
  const [look, setLook] = useState({});
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [ctlRun, setCtlRun] = useState(null); // { done, pages }
  const [ctl, setCtl] = useState(null);
  const stop = useRef(false);
  const listRef = useRef(null);
  const [fiche, setFiche] = useState(null);
  const [lastCtl, setLastCtl] = useState(null);
  const loadLast = () => stkCall("mmte_controles", {}).then((l) => setLastCtl((l || []).find((c) => stkNorm(c.parcs || "") === stkNorm(parcName)) || null)).catch(() => {});
  useEffect(() => { loadLast(); }, [parcId]);
  const openCtl = async (id) => { try { setCtl(await stkCall("mmte_controle", { id })); } catch (e) { setErr(stkErrText(e)); } };
  const goTab = (k) => { setTab(k); setPage(1); setTimeout(() => listRef.current && listRef.current.scrollIntoView({ behavior: "smooth", block: "start" }), 60); };
  useEffect(() => { stkCall("mmte_registres", {}).then((r) => { const mine = (r || []).filter((x) => x.parc_id === parcId); setRegs(mine); setCur(mine[0] || null); }).catch((e) => setErr(stkErrText(e))); }, [parcId]);
  const call = (fn, args, t) => stkBcrCall("mmte", { fn, args }, t || 160000).then((d) => {
    if (d && d.etat === "non_connecte") throw new Error("Vous n'êtes pas connecté à MMTE dans ce navigateur : ouvrez MMTE, connectez-vous, puis relancez.");
    if (!d || d.etat !== "ok") throw new Error((d && d.message) || "MMTE n'a pas répondu.");
    return d;
  });
  const lookup = async (rows) => {
    const ch = rows.map((r) => r.chassis).filter((c) => c && !look[c]);
    if (!ch.length) return;
    try { const res = await stkCall("lookup", { chassis: ch }); const m = {}; (res || []).forEach((x) => (m[x.saisi] = x)); setLook((o) => ({ ...o, ...m })); } catch (e) {}
  };
  // 6.30 : copie complète de l'onglet Entrées faite par le poste synchroniseur (lisible sans extension)
  const [copie, setCopie] = useState(null);
  useEffect(() => { setCopie(null); if (cur && isAdmin) stkCall("mmte_registre_copie", { company_id: cur.company_id }).then((d) => setCopie(d && d.rows && d.rows.length ? d : null)).catch(() => {}); }, [cur && cur.company_id]);
  const COPIE_PAGE = 25;
  const loadPage = async (t, p, s) => {
    if (!cur) return;
    if (t === "entrees" && copie) {
      const S = String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const all = S ? copie.rows.filter((r) => r.chassis.includes(S) || String(r.bl || "").toUpperCase().includes(S)) : copie.rows;
      const rows = all.slice((p - 1) * COPIE_PAGE, p * COPIE_PAGE).map((r) => ({ chassis: r.chassis, bl: r.bl || "", enreg: r.enreg, depot: r.depot, jours: r.jours == null ? "" : String(r.jours), besc: r.besc || "", statut: r.statut || "" }));
      setPg({ total: all.length, pages: Math.max(1, Math.ceil(all.length / COPIE_PAGE)), rows, copie: true }); lookup(rows); return;
    }
    if (!extOk) { setPg(null); return; }
    setBusy("page"); setErr("");
    try { const d = await call("mmteRegistrePages", [cur, t, p, p, s || ""], 90000); const rows = d.rows.map(stkRegRow); setPg({ total: d.total, pages: d.pages, rows, raw: d.rows }); lookup(rows); }
    catch (e) { setErr(String(e.message || e)); setPg(null); }
    setBusy("");
  };
  useEffect(() => { if (cur && (extOk || copie)) loadPage(tab, page, search); }, [cur && cur.company_id, tab, page, search, extOk, copie]);
  const relireTotaux = async () => {
    setBusy("totaux"); setErr("");
    try {
      const d = await call("mmteRegistreTotaux", [cur, STK_REG_TABS.map((t) => t.key)], 160000);
      await stkCall("mmte_totaux_save", { items: [{ company_id: cur.company_id, totaux: d.totaux }] });
      const tot = { ...(cur.totaux || {}), ...d.totaux };
      setCur({ ...cur, totaux: tot, totaux_at: new Date().toISOString() });
      setRegs((rs) => rs.map((r) => (r.company_id === cur.company_id ? { ...r, totaux: tot, totaux_at: new Date().toISOString() } : r)));
    } catch (e) { setErr(String(e.message || e)); }
    setBusy("");
  };
  // 6.30 : contrôle à partir de la copie (sans extension, immédiat)
  const controlerCopie = async () => {
    setErr(""); setCtl(null); setCtlRun({ done: 1, pages: 1, n: copie.rows.length, phase: "controle" });
    try {
      const rows = copie.rows.map((r) => ({ chassis: r.chassis, depot: r.depot, entry: null, registred: r.enreg, data: { bl: r.bl || "", besc: r.besc || "", navire: "", manifeste: "", description: "" } }));
      const res = await stkCall("mmte_sync", { rows, parc_names: [parcName], tous: false, source: `Copie du registre MMTE « ${cur.company_name} » du ${new Date(copie.vu_at).toLocaleString("fr-FR")}` });
      setCtl(res); loadLast(); C.reloadDash && C.reloadDash();
    } catch (e) { setErr(stkErrText(e)); }
    setCtlRun(null);
  };
  // Contrôle sans fichier : tout l'onglet Entrées du registre, puis le contrôle habituel
  const controler = async () => {
    stop.current = false; setErr(""); setCtl(null);
    const all = new Map();
    try {
      const first = await call("mmteRegistrePages", [cur, "entrees", 1, 1, ""], 90000);
      first.rows.map(stkRegRow).forEach((r) => r.chassis && all.set(r.chassis, r));
      const pages = first.pages;
      setCtlRun({ done: 1, pages, n: all.size });
      for (let a = 2; a <= pages && !stop.current; a += 15) {
        const b = Math.min(pages, a + 14);
        const d = await call("mmteRegistrePages", [cur, "entrees", a, b, ""], 170000);
        d.rows.map(stkRegRow).forEach((r) => r.chassis && all.set(r.chassis, r));
        setCtlRun({ done: b, pages, n: all.size });
      }
      if (stop.current) { setCtlRun(null); setErr("Contrôle arrêté : rien n'a été enregistré."); return; }
      setCtlRun({ done: pages, pages, n: all.size, phase: "controle" });
      const rows = [...all.values()].map((r) => ({ chassis: r.chassis, depot: r.depot, entry: null, registred: r.enreg, data: { bl: r.bl || "", besc: r.besc || "", navire: "", manifeste: "", description: "" } }));
      const res = await stkCall("mmte_sync", { rows, parc_names: [parcName], tous: false, source: `Registre MMTE « ${cur.company_name} » lu le ${new Date().toLocaleString("fr-FR")}` });
      setCtl(res); loadLast();
      if ((cur.totaux || {}).entrees !== all.size) {
        stkCall("mmte_totaux_save", { items: [{ company_id: cur.company_id, totaux: { entrees: all.size } }] }).catch(() => {});
        setCur({ ...cur, totaux: { ...(cur.totaux || {}), entrees: all.size }, totaux_at: new Date().toISOString() });
      }
      C.reloadDash && C.reloadDash();
    } catch (e) { setErr(String(e.message || e)); }
    setCtlRun(null);
  };
  if (!regs) return <StkCard className="p-5">{err ? <StkMsg tone="err">{err}</StkMsg> : <StkLoading />}</StkCard>;
  if (!regs.length) return <StkCard className="p-5 space-y-2" data-testid="reg-aucun">
    <StkMsg tone="info">Aucun registre MMTE n'est relié à ce parc. {isAdmin ? <>La correspondance se règle dans l'écran <button className="underline font-bold" onClick={() => go("parcs")}>Parcs</button> → « Correspondance des registres ».</> : "Un administrateur peut la régler dans l'écran Parcs."}</StkMsg>
  </StkCard>;
  const T = (cur && cur.totaux) || {};
  const ours = ourRows ? ourRows.length : null;
  const ecart = T.entrees != null && ours != null ? T.entrees - ours : null;
  const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("fr-FR"));
  const situ = (r) => {
    const x = look[r.chassis];
    if (!x) return <span className="text-slate-400 text-xs">…</span>;
    if (!x.trouve) return <StkBadge tone="bg-rose-50 text-rose-800 border-rose-200">Inconnu de nos stocks</StkBadge>;
    if (x.parc && stkNorm(x.parc) === stkNorm(parcName)) return <StkBadge tone="bg-emerald-50 text-emerald-800 border-emerald-200">Présent · {x.parc}</StkBadge>;
    if (x.parc) return <StkBadge tone="bg-amber-50 text-amber-900 border-amber-300">Présent dans un autre parc · {x.parc}</StkBadge>;
    if (x.sortie) return <StkBadge tone="bg-amber-50 text-amber-900 border-amber-300">Sorti selon {x.sortie.parc} ({stkFmt(x.sortie.date)})</StkBadge>;
    return <StkBadge tone="bg-slate-100 text-slate-600 border-slate-300">Connu, sans séjour en cours</StkBadge>;
  };
  const exportPage = () => pg && stkExportBook(`Registre_MMTE_${parcName}_${tab}_p${page}`, [{ name: "Registre", title: `Registre MMTE « ${cur.company_name} » — ${STK_REG_TABS.find((t) => t.key === tab).label}`, meta: [`Page ${page} sur ${pg.pages} · ${pg.total} lignes au total`, `Lu le ${new Date().toLocaleString("fr-FR")}`], rows: pg.rows, columns: [
    { h: "N° BL", k: "bl", w: 14 }, { h: "Châssis", k: "chassis", w: 22 }, { h: "Enregistré le", x: (r) => stkFmt(r.enreg), w: 13 }, { h: "Dépôt le", x: (r) => stkFmt(r.depot), w: 13 }, { h: "Jours restants", k: "jours", w: 10 }, { h: "BESC", k: "besc", w: 14 }, { h: "Statut MMTE", k: "statut", w: 14 },
    { h: "Dans nos stocks", x: (r) => { const x = look[r.chassis]; return !x ? "" : !x.trouve ? "Inconnu" : x.parc ? "Présent · " + x.parc : x.sortie ? "Sorti selon " + x.sortie.parc : "Connu"; }, w: 28 }] }]);
  return <div className="space-y-4" data-testid="reg-mmte">
    <StkCard className="p-4 md:p-5 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[240px]">
          <div className="font-bold text-[#0B1F38] text-lg">Registre MMTE {regs.length > 1 ? <select value={cur.company_id} onChange={(e) => { setCur(regs.find((r) => r.company_id === e.target.value)); setPage(1); setPg(null); }} className={`${stkInput} inline-block w-auto ml-1 !py-1`}>{regs.map((r) => <option key={r.company_id} value={r.company_id}>{r.company_name}</option>)}</select> : <>« {cur.company_name} »</>}</div>
          <div className="text-xs text-slate-500">Lecture seule dans MMTE{cur.totaux_at ? ` · totaux lus le ${new Date(cur.totaux_at).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}{cur.company_number ? ` · agrément ${cur.company_number}` : ""}{copie ? ` · copie complète des entrées (${Number(copie.rows.length).toLocaleString("fr-FR")}) du ${stkSyncWhen(copie.vu_at)}` : ""}</div>
        </div>
        {extOk && <StkBtn small onClick={relireTotaux} disabled={!!busy || !!ctlRun} data-testid="reg-totaux"><RefreshCw size={15} /> {busy === "totaux" ? "Lecture…" : "Relire les totaux"}</StkBtn>}
        {copie && stkCanEdit(C) && <StkBtn small onClick={controlerCopie} disabled={!!busy || !!ctlRun} data-testid="reg-controle-copie"><ShieldCheck size={15} /> Contrôler avec la copie du {stkSyncWhen(copie.vu_at)}</StkBtn>}
        {extOk && stkCanEdit(C) && <StkBtn small kind="primary" onClick={controler} disabled={!!busy || !!ctlRun} data-testid="reg-controle"><ShieldCheck size={15} /> Contrôler avec MMTE</StkBtn>}
      </div>
      {!extOk && <StkMsg tone="warn">{ver ? "Extension à mettre à jour (1.4) pour lire le registre." : "L'extension « Recherche MMTE et GUCE » est nécessaire pour lire le registre : voir l'écran Recherche MMTE / GUCE."} Les totaux déjà lus restent affichés.</StkMsg>}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
        {STK_REG_TABS.map((t) => <button key={t.key} type="button" onClick={() => goTab(t.key)} className={`text-left rounded-xl border-2 px-3 py-2 ${tab === t.key ? "border-[#3C3489] bg-[#F3F0FF]" : "border-[#E1EAF4] bg-[#FAFCFF]"}`} data-testid={`reg-tot-${t.key}`}>
          <div className="text-[11px] font-bold text-slate-500">{t.label}</div><div className="font-plex-mono text-xl font-bold text-[#3C3489]">{fmt(T[t.key])}</div></button>)}
      </div>
      <div className="grid md:grid-cols-3 gap-2">
        <button type="button" onClick={() => goTab("entrees")} className="text-left rounded-xl bg-[#F3F0FF] text-[#3C3489] px-4 py-3 hover:ring-2 hover:ring-[#C9C3F0]" data-testid="reg-stock-mmte"><div className="text-xs font-bold">Stock selon MMTE</div><div className="font-plex-mono text-2xl font-bold">{fmt(T.entrees)}</div><div className="text-[11px] font-semibold">Voir la liste ›</div></button>
        <button type="button" onClick={() => onShowStock && onShowStock()} className="text-left rounded-xl bg-[#EAF1FA] text-[#123A66] px-4 py-3 hover:ring-2 hover:ring-[#C9DBEF]" data-testid="reg-stock-parc"><div className="text-xs font-bold">Stock selon le fichier du parc</div><div className="font-plex-mono text-2xl font-bold">{fmt(ours)}</div><div className={`text-[11px] font-semibold ${ecart ? "text-amber-800" : ""}`}>{ecart == null ? "Voir la liste ›" : `Écart avec MMTE : ${ecart > 0 ? "+" : ""}${fmt(ecart)} · voir la liste ›`}</div></button>
        <button type="button" disabled={!lastCtl} onClick={() => lastCtl && openCtl(lastCtl.id)} className="text-left rounded-xl bg-[#FAFCFF] border border-[#E1EAF4] text-[#0B1F38] px-4 py-3 enabled:hover:ring-2 enabled:hover:ring-[#C9DBEF]" data-testid="reg-dernier"><div className="text-xs font-bold">Dernier contrôle complet</div>
          {lastCtl ? <div className="text-[13px] font-semibold mt-0.5">{stkFmt(String(lastCtl.at).slice(0, 10))} · {fmt(lastCtl.communs)} en commun · {fmt(lastCtl.absents)} au parc absents de MMTE · {fmt(lastCtl.sortis)} sortis selon le parc · {fmt(lastCtl.inconnus)} inconnus <span className="text-[#1B4F8C]">› ouvrir</span></div> : <div className="text-[13px] text-slate-500 mt-0.5">Aucun contrôle pour ce parc : cliquez sur « Contrôler avec MMTE ».</div>}</button>
      </div>
      {ctlRun && <div className="rounded-xl border border-[#C9C3F0] bg-[#FBFAFF] px-4 py-3" data-testid="reg-progress">
        <div className="flex items-center gap-2"><div className="text-sm font-bold text-[#3C3489] flex-1">{ctlRun.phase === "controle" ? `Contrôle de ${fmt(ctlRun.n)} châssis…` : `Lecture du registre dans MMTE : page ${ctlRun.done} sur ${ctlRun.pages} · ${fmt(ctlRun.n)} châssis`}</div>
          {ctlRun.phase !== "controle" && <button className="text-xs underline font-bold text-slate-500" onClick={() => (stop.current = true)}>Arrêter</button>}</div>
        <div className="h-2 mt-2 rounded-full bg-slate-200 overflow-hidden"><div className="h-full rounded-full bg-[#3C3489] transition-all" style={{ width: Math.round((ctlRun.done / Math.max(1, ctlRun.pages)) * 100) + "%" }} /></div>
        <div className="text-xs text-slate-500 mt-1">Environ 2 à 3 secondes par page de 10 lignes ; l'écran reste utilisable. Le contrôle sera enregistré dans l'historique de « Contrôle avec MMTE ».</div>
      </div>}
      {err && <StkMsg tone="warn">{err}</StkMsg>}
    </StkCard>
    {ctl && <StkMmteResult ctl={ctl} />}
    {(extOk || copie) && <StkCard className="p-4 md:p-5 space-y-3">
      <div ref={listRef} className="flex flex-wrap items-center gap-2 scroll-mt-4">
        <div className="font-bold text-[#0B1F38] flex-1">{STK_REG_TABS.find((t) => t.key === tab).label}{pg ? <span className="text-slate-500 font-semibold text-sm"> · {fmt(pg.total)} ligne{pg.total > 1 ? "s" : ""}{search ? ` pour « ${search} »` : ""}{pg.copie ? ` · copie du ${stkSyncWhen(copie && copie.vu_at)}` : ""}</span> : ""}</div>
        <form onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(q.trim().toUpperCase()); if (q.trim()) stkRechLog("registre", q.trim().toUpperCase(), { kind: "texte", resume: cur.company_name }); }} className="flex gap-1.5"><StkRecentes ecran="registre" onPick={(r) => { setQ(r.q); setPage(1); setSearch(r.q); }}><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un châssis dans MMTE" className={`${stkInput} !w-[230px]`} data-testid="reg-q" /></StkRecentes><StkBtn small type="submit"><Search size={15} /></StkBtn>{search && <StkBtn small type="button" onClick={() => { setQ(""); setSearch(""); setPage(1); }}>Effacer</StkBtn>}</form>
        <StkExportBar disabled={!pg || !pg.rows.length} onXlsx={exportPage} onPdf={() => stkPrintPdf(`Registre MMTE — ${cur.company_name}`, [`${STK_REG_TABS.find((t) => t.key === tab).label} · page ${page} sur ${pg.pages}`], [{ h: "N° BL", k: "bl" }, { h: "Châssis", k: "chassis" }, { h: "Enregistré le", x: (r) => stkFmt(r.enreg) }, { h: "Dépôt le", x: (r) => stkFmt(r.depot) }, { h: "Jours", k: "jours" }, { h: "BESC", k: "besc" }, { h: "Statut", k: "statut" }], pg.rows, true)} />
      </div>
      {busy === "page" && !pg ? <StkLoading text="Lecture de la page dans MMTE…" /> : pg && <>
        <div className={busy === "page" ? "opacity-50" : ""}><StkTable rows={pg.rows} rowKey={(r) => r.chassis + r.bl} onRow={(r) => r.chassis && setFiche(r.chassis)} empty="Aucune ligne dans cet onglet." columns={[
          { key: "bl", label: "N° BL" },
          { key: "chassis", label: "Châssis", render: (r) => <b className="font-plex-mono text-[#1B4F8C] underline decoration-dotted">{r.chassis}</b> },
          { key: "enreg", label: "Enregistré le", render: (r) => stkFmt(r.enreg) || "—" },
          { key: "depot", label: "Dépôt le", render: (r) => stkFmt(r.depot) || "—" },
          { key: "jours", label: "Jours restants", render: (r) => <span className="font-plex-mono">{r.jours || "—"}</span> },
          { key: "besc", label: "BESC" },
          { key: "statut", label: "Statut MMTE", render: (r) => r.statut ? <StkBadge tone="bg-[#F3F0FF] text-[#3C3489] border-[#C9C3F0]">{r.statut}</StkBadge> : "—" },
          { key: "nous", label: "Dans nos stocks", sortable: false, render: situ },
        ]} /></div>
        {pg.pages > 1 && <div className="flex items-center justify-center gap-2 text-sm">
          <StkBtn small disabled={page <= 1 || !!busy} onClick={() => setPage(page - 1)}>« Précédent</StkBtn>
          <span className="font-semibold text-slate-600">Page {page} sur {pg.pages}</span>
          <StkBtn small disabled={page >= pg.pages || !!busy} onClick={() => setPage(page + 1)} data-testid="reg-suivant">Suivant »</StkBtn>
        </div>}
      </>}
      <div className="text-xs text-slate-500">Cliquez sur une ligne pour ouvrir la fiche du véhicule (comparaison parc / MMTE, historique MMTE et GUCE). {pg && pg.copie ? "Onglet Entrées affiché depuis la copie faite par le poste synchroniseur (sans extension) ; les autres onglets sont lus dans MMTE à la demande." : "Pages de 10 lignes lues dans MMTE à la demande."}</div>
    </StkCard>}
    {fiche && <StkMmteFicheModal chassis={fiche} parcName={parcName} onClose={() => setFiche(null)} />}
  </div>;
}

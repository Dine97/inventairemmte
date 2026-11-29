// ---------------- Fiche véhicule « parc / MMTE » (6.24) ----------------
// Lecture de la fiche MMTE (et GUCE) d'un châssis par l'extension, comparaison champ par champ avec ce que le parc a déclaré.
// Les informations MMTE sont gardées à côté (data.mmte, avec la date de lecture) ; un champ que le parc n'avait pas donné
// est complété avec la valeur MMTE et marqué « MMTE » (data.mmte_signe). Rien n'est changé dans le stock ni dans MMTE.
const stkMmteGuceNavire = (g) => {
  const u = g && g.etat === "trouve" && (g.unites || [])[0];
  if (!u) return "";
  const all = { ...(u.liste || {}), ...(u.entete || {}), ...(u.unite || {}) };
  const k = Object.keys(all).find((x) => /navire|moyen de transport|vessel|nom du mo/i.test(x));
  return k ? String(all[k] || "").trim() : "";
};
// valeurs MMTE utiles, extraites de la fiche lue par l'extension
function stkMmteVals(m, g) {
  if (!m || m.etat !== "trouve") return null;
  const L = m.liste || {}, I = m.info || {};
  const H = m.historique || [];
  const step = (re) => H.find((h) => re.test(h.etape || ""));
  const rec = step(/RECEPTION/i), recTxt = rec && rec.existe ? (rec.details || []).join(" ") : "";
  const recM = recTxt.match(/le (\d{1,2} [a-zéû]+ \d{4}).*?par (.+)$/i);
  const last = [...H].reverse().find((h) => h.existe);
  const mm = String(I["MODELE/MARQUE"] || "").replace(/\s+(IN TRANSIT|TRANSIT\s+\S+|COTONOU BENIN)\s*$/i, "").trim();
  return {
    manifeste: L["MANIFESTE"] || "", bl: L["N° NUMÉRO BL"] || "", navire: stkMmteGuceNavire(g),
    date_arrivee: stkFrDate(L["DATE D'ENREGISTREMENT"]), depot: stkFrDate(L["DATE DÉPÔT"] || I["DÉPÔT"]),
    vehicule: mm, annee: I["ANNEE"] || "", poids: I["POIDS"] || "", besc: L["BESC"] || I["BESC"] || "", cvq: L["CVQ"] || "",
    reception: recM ? `${recM[2].trim()}, constat du ${stkFmt(stkFrDate(recM[1]))}` : "", reception_parc: recM ? recM[2].trim() : "",
    statut: last ? last.etape : "", guce: g && g.etat === "trouve" ? ((g.unites || [])[0] || {}).liste || {} : null,
  };
}
const stkSame = (a, b) => stkNorm(a || "") === stkNorm(b || "");

function StkMmteCompare({ v, parcName, auto, onSaved }) {
  const C = React.useContext(StkCtx);
  const { cfg } = C;
  const ver = stkBcrVersion();
  const [res, setRes] = useState(null); // { mmte, guce }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(null);
  // 6.30 : à défaut de fiche lue, la copie de la page Châssis de MMTE (manifeste, BL, dates, BESC, CVQ)
  const cpy = v && v.data && v.data.mmte_copie;
  const stored = (v && v.data && v.data.mmte) || (cpy ? { manifeste: cpy.manifeste || "", bl: cpy.bl || "", navire: "", date_arrivee: cpy.enreg || null, depot: cpy.depot || null, vehicule: "", annee: "", poids: "", besc: cpy.besc || "", cvq: cpy.cvq == null ? "" : cpy.cvq ? "Oui" : "Non", reception: "", reception_parc: "", statut: "", guce: null, at: cpy.at, copie: true } : null);
  const read = async () => {
    setBusy(true); setErr("");
    try {
      const d = await stkBcrCall("search", { chassis: v.chassis }, 120000);
      setRes(d); setFicheAt(null);
      if (stkCanEdit(C) && d && d.mmte && ["trouve", "non_trouve"].includes(d.mmte.etat)) stkCall("sync_report", { results: [{ chassis: v.chassis, mmte: d.mmte, guce: d.guce, want_mmte: true, want_guce: true }] }).catch(() => {});
      const m = d && d.mmte;
      if (m && m.etat === "non_connecte") setErr("Vous n'êtes pas connecté à MMTE dans ce navigateur : ouvrez MMTE, connectez-vous, puis relancez.");
      else if (m && m.etat === "non_trouve") setErr("Ce châssis n'existe pas dans MMTE.");
      else if (m && m.etat !== "trouve") setErr(m.message || "MMTE n'a pas répondu.");
      const vals = stkMmteVals(m, d && d.guce);
      if (vals && v.id && stkCanEdit(C)) {
        const r = await stkCall("vehicle_mmte_save", { id: v.id, mmte: { ...vals, guce: undefined, historique: (m && m.historique) || undefined } });
        setSaved(r); onSaved && onSaved();
      }
    } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };
  const [ficheAt, setFicheAt] = useState(null);
  // 6.26 : fiche enregistrée (poste synchroniseur) affichée d'abord ; relue en direct si elle a plus de 12 h (ou demandée au poste synchroniseur)
  useEffect(() => {
    if (!v || !v.chassis) return;
    stkCall("chassis_info", { chassis: v.chassis }).then((info) => {
      const f = info && info.fiche;
      if (f && f.mmte && f.mmte.etat === "trouve") { setRes((r) => r || { mmte: f.mmte, guce: f.guce }); setFicheAt(f.mmte_at); }
      const stale = !f || !f.mmte_at || Date.now() - Date.parse(f.mmte_at) > 12 * 3600e3;
      if (auto || stale) { if (stkBcrVersion()) read(); else stkCall("sync_enqueue", { chassis: [v.chassis], reason: "recherche" }).catch(() => {}); }
    }).catch(() => { if (auto && ver) read(); });
  }, [v && v.chassis]);
  const vals = res ? stkMmteVals(res.mmte, res.guce) : stored;
  const at = res ? ficheAt || new Date().toISOString() : stored && stored.at;
  const signe = new Set(((v && v.data && v.data.mmte_signe) || []).concat((saved && saved.completes) || []));
  const ourDepot = v && v.date_arrivee ? stkAddDays(v.date_arrivee, cfg.duree) : null;
  const rows = !vals ? [] : [
    { l: "Manifeste", k: "manifeste", p: v.manifeste, m: vals.manifeste },
    { l: "N° BL", k: "bl", p: v.bl, m: vals.bl },
    { l: "Navire", k: "navire", p: v.navire, m: vals.navire, src: vals.navire ? "GUCE" : "" },
    { l: "Date d'arrivée / enregistrement", k: "date_arrivee", p: v.date_arrivee, m: vals.date_arrivee, date: true },
    { l: "Date de mise en dépôt", k: "depot", p: ourDepot, m: vals.depot, date: true, calc: true },
    { l: "Marque · modèle · année", k: "vehicule", p: [v.marque, v.modele, v.annee].filter(Boolean).join(" "), m: vals.vehicule, loose: true },
    { l: "Poids", k: "poids", p: "", m: vals.poids ? `${Number(vals.poids).toLocaleString("fr-FR")} kg` : "" },
    { l: "BESC · CVQ", k: "besc", p: "", m: [vals.besc, vals.cvq ? "CVQ " + vals.cvq.toLowerCase() : ""].filter(Boolean).join(" · ") },
    { l: "Parc de réception", k: "reception", p: parcName ? `${parcName}${v.entry_date ? ` (entrée le ${stkFmt(v.entry_date)})` : ""}` : "", m: vals.reception, cmp: () => !vals.reception_parc || !parcName || stkNorm(vals.reception_parc).includes(stkNorm(parcName).slice(0, 5)) || stkNorm(parcName).includes(stkNorm(vals.reception_parc).replace(/^PARC/, "").slice(0, 5)) },
    { l: "Statut MMTE", k: "statut", p: parcName ? "Présent au parc" : "", m: vals.statut, info: true },
  ];
  const accord = (r) => {
    if (!r.m) return { t: "—", c: "text-slate-400" };
    if (!r.p) return v.id ? { t: "complété", c: "text-emerald-700" } : { t: "MMTE seul", c: "text-slate-500" };
    if (r.info) return { t: "", c: "" };
    if (r.date) { const d = stkDiff(r.p, r.m); return d === 0 ? { t: "✔", c: "text-emerald-700" } : { t: `≠ ${Math.abs(d) >= 360 ? Math.round(Math.abs(d) / 365) + " an" + (Math.abs(d) >= 700 ? "s" : "") : Math.abs(d) + " j"}`, c: "text-rose-700", diff: true }; }
    if (r.cmp) return r.cmp() ? { t: "✔", c: "text-emerald-700" } : { t: "≠", c: "text-rose-700", diff: true };
    if (r.loose) { const a = stkNorm(r.p), b = stkNorm(r.m); const ok = (v.annee ? b.includes(stkNorm(v.annee)) : true) && (!v.marque || b.includes(stkNorm(v.marque).slice(0, 4))); return ok || a === b ? { t: "✔", c: "text-emerald-700" } : { t: "≠", c: "text-rose-700", diff: true }; }
    return stkSame(r.p, r.m) ? { t: "✔", c: "text-emerald-700" } : { t: "≠", c: "text-rose-700", diff: true };
  };
  const diffs = rows.filter((r) => accord(r).diff);
  const m = res && res.mmte, g = res && res.guce;
  const hist = (m && m.historique) || (stored && stored.historique) || null;
  return <div className="grid lg:grid-cols-[1fr,360px] gap-3" data-testid="mmte-compare">
    <div className="rounded-2xl border border-[#E1EAF4] bg-white p-3 md:p-4 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="font-bold text-[#0B1F38] flex-1">Informations : parc et MMTE</div>
        {at && <span className="text-[11px] font-bold rounded-lg border border-[#E1EAF4] px-2 py-1 text-slate-600">Lu dans MMTE le {new Date(at).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>}
        {ver ? <StkBtn small onClick={read} disabled={busy} data-testid="mmte-lire"><RefreshCw size={14} /> {busy ? "Lecture dans MMTE…" : vals ? "Relire dans MMTE" : "Lire dans MMTE"}</StkBtn> : <span className="text-xs text-slate-500">Extension « Recherche MMTE et GUCE » nécessaire pour lire MMTE.</span>}
      </div>
      {err && <StkMsg tone="warn">{err}</StkMsg>}
      {!vals ? <div className="text-sm text-slate-500 py-3">{busy ? "Lecture de la fiche MMTE et du GUCE…" : "Pas encore lu dans MMTE."}</div> : <>
        <div className="overflow-x-auto"><table className="w-full text-sm min-w-[560px]">
          <thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b-2 border-slate-200"><th className="py-1.5 px-2">Champ</th><th className="py-1.5 px-2">Déclaré par le parc</th><th className="py-1.5 px-2">MMTE <span className="ml-1 rounded bg-[#3C3489] text-white px-1.5 text-[10px]">SIGNÉ MMTE</span></th><th className="py-1.5 px-2">Accord</th></tr></thead>
          <tbody>{rows.map((r) => { const a = accord(r); return <tr key={r.k} className="border-b border-slate-100">
            <td className="py-1.5 px-2 text-slate-700">{r.l}</td>
            <td className="py-1.5 px-2">{signe.has(r.k) && r.p ? <>{r.date ? stkFmt(r.p) : r.p} <span className="rounded bg-[#3C3489] text-white px-1 text-[10px] font-bold">MMTE</span></> : r.p ? <>{r.date ? stkFmt(r.p) : r.p}{r.calc ? <span className="text-slate-400"> (calculée)</span> : ""}</> : <i className="text-slate-400">non donné</i>}</td>
            <td className="py-1.5 px-2 font-semibold text-[#3C3489]">{r.m ? <>{r.date ? stkFmt(r.m) : r.m}{r.src ? <span className="text-slate-400 font-normal"> ({r.src})</span> : ""}</> : <span className="text-slate-400">—</span>}</td>
            <td className={`py-1.5 px-2 font-bold whitespace-nowrap ${a.c}`}>{a.t}</td></tr>; })}</tbody>
        </table></div>
        {diffs.length > 0 ? <StkMsg tone="err"><b>{diffs.length} différence{diffs.length > 1 ? "s" : ""}</b> entre le fichier du parc et MMTE : {diffs.map((r) => r.l.toLowerCase()).join(", ")}.</StkMsg> : <StkMsg tone="ok">Aucune différence entre le fichier du parc et MMTE sur les champs comparés.</StkMsg>}
        {saved && saved.completes && saved.completes.length > 0 && <div className="text-xs font-semibold text-emerald-700">Complété avec MMTE : {saved.completes.map((k) => (rows.find((r) => r.k === k) || { l: k }).l).join(", ")}.</div>}
        <div className="text-[11.5px] text-slate-500">Les informations MMTE ne remplacent jamais celles du parc : elles sont gardées à côté, avec la date de lecture. « complété » = le parc ne l'avait pas donnée, la valeur MMTE est utilisée et marquée « MMTE ».</div>
      </>}
    </div>
    <div className="rounded-2xl border border-[#E1EAF4] bg-white p-3 md:p-4 space-y-2" data-testid="mmte-hist">
      <div className="font-bold text-[#0B1F38]">Historique MMTE</div>
      {!hist ? <div className="text-sm text-slate-500">{busy ? "Lecture…" : "Lisez la fiche dans MMTE pour voir l'historique."}</div> :
        <ol className="space-y-1.5 border-l-2 border-[#C9C3F0] pl-3">{hist.map((h, i) => <li key={i} className={h.existe ? "" : "opacity-50"}><div className="text-[11px] font-extrabold uppercase text-[#3C3489]">{h.etape}</div>{(h.details || []).map((t, j) => <div key={j} className="text-[12.5px] text-[#0B1F38]">{t}</div>)}</li>)}</ol>}
      {g && g.etat === "trouve" && (g.unites || []).slice(0, 1).map((u, j) => <div key={j} className="pt-2 border-t border-dashed border-[#E1EAF4]">
        <div className="font-bold text-[#0B1F38]">GUCE</div>
        <div className="text-[12.5px]">{Object.entries(u.liste || {}).filter(([k, x]) => x && /Statut|Date|Voyage|Moyen|Manutention/i.test(k)).map(([k, x]) => <div key={k}><span className="text-slate-500">{k} : </span><b>{x}</b></div>)}</div>
        {u.lien && <a className="text-xs underline text-[#1B4F8C] font-bold" href={u.lien} target="_blank" rel="noopener">Ouvrir dans le GUCE</a>}
      </div>)}
      {g && g.etat && g.etat !== "trouve" && <div className="text-xs text-slate-500 pt-2 border-t border-dashed border-[#E1EAF4]">GUCE : {g.etat === "non_trouve" ? "introuvable" : g.etat === "non_connecte" ? "non connecté" : g.message || "indisponible"}</div>}
    </div>
  </div>;
}

// Fiche ouverte depuis le registre MMTE : véhicule de nos stocks ou châssis inconnu chez nous
function StkMmteFicheModal({ chassis, parcName, onClose }) {
  const C = React.useContext(StkCtx);
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const load = () => stkCall("vehicle", { chassis }).then(setD).catch((e) => (String(e.message) === "VEHICULE_INTROUVABLE" ? setD({ vehicle: { chassis, data: {} }, inconnu: true, stays: [] }) : setErr(stkErrText(e))));
  useEffect(() => { load(); }, [chassis]);
  const v = d && d.vehicle;
  const open = d && (d.stays || []).find((s) => !s.exit_date);
  return <StkModal wide title={<span>Fiche · <span className="font-plex-mono">{chassis}</span></span>} onClose={onClose}
    footer={<>{d && !d.inconnu && <StkBtn small onClick={() => { onClose(); C.openVehicle({ id: v.id }); }}>Ouvrir la fiche complète dans nos stocks</StkBtn>}<StkBtn small kind="primary" onClick={onClose}>Fermer</StkBtn></>}>
    {err && <StkMsg tone="err">{err}</StkMsg>}
    {!d && !err && <StkLoading />}
    {d && <div className="space-y-3">
      <div className="text-sm text-slate-600">{d.inconnu ? <StkBadge tone="bg-rose-50 text-rose-800 border-rose-200">Inconnu de nos stocks</StkBadge> : <>{[v.marque, v.modele, v.annee].filter(Boolean).join(" ") || "Véhicule"} · {open ? `${open.parc}, au parc depuis le ${stkFmt(open.entry_date)}` : "sorti de nos stocks"}</>}</div>
      <StkMmteCompare v={{ ...v, entry_date: open && open.entry_date }} parcName={open ? open.parc : d.inconnu ? "" : ""} auto onSaved={load} />
    </div>}
  </StkModal>;
}

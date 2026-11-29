// ---------------- Synchronisation MMTE et GUCE (6.26) ----------------
// Fiches MMTE / GUCE enregistrées par châssis (poste synchroniseur ou lecture en direct), visibles sur tous les appareils.
// Châssis jamais lu ou fiche ancienne : lecture en direct si l'extension est là (et le résultat est enregistré pour tous),
// sinon demande mise en tête de la file d'attente du poste synchroniseur, et l'écran se met à jour tout seul.
const STK_FICHE_FRAICHE = 12 * 3600e3;
const stkSyncCache = new Map(); // chassis → { at, data }
function useChassisFiche(chassis, opt) {
  const C = React.useContext(StkCtx);
  const [st, setSt] = useState({ etat: "chargement" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!chassis || chassis.length < 6) return;
    let dead = false, timer = null, polls = 0, demandeAt = 0;
    const apply = (info) => {
      const f = info && info.fiche, cp = (info && info.copie) || null;
      if (cp) stkSyncCache.set(chassis, { at: Date.now(), copie: cp });
      return f && (f.mmte || f.guce) ? { mmte: f.mmte, guce: f.guce, at: f.mmte_at || f.guce_at, mmte_at: f.mmte_at, guce_at: f.guce_at, copie: cp } : cp ? { copie: cp, at: null } : null;
    };
    const poll = async () => {
      polls++;
      const info = await stkCall("chassis_info", { chassis }).catch(() => null);
      if (dead) return;
      const r = apply(info);
      if (r && Date.parse(r.at) > demandeAt) { setSt({ etat: "fichier", res: r }); return; }
      if (polls < 14) timer = setTimeout(poll, 15000); else setSt((x) => ({ ...x, etat: x.res ? "fichier" : "attente_longue" }));
    };
    (async () => {
      const info = await stkCall("chassis_info", { chassis }).catch(() => null);
      if (dead) return;
      const r = apply(info);
      const fresh = r && r.mmte_at && Date.now() - Date.parse(r.mmte_at) < STK_FICHE_FRAICHE && (!opt || !opt.needGuce || r.guce_at);
      if (r) setSt({ etat: "fichier", res: r });
      if (fresh && !(opt && opt.force)) return;
      const ver = stkBcrVersion();
      if (ver) {
        setSt((x) => ({ ...x, etat: x.res ? "relecture" : "lecture" }));
        try {
          const d = await stkBcrCall("search", { chassis }, 120000);
          if (dead) return;
          const ok = (e) => e === "trouve" || e === "non_trouve";
          if (d && ((d.mmte && ok(d.mmte.etat)) || (d.guce && ok(d.guce.etat)))) {
            const now = new Date().toISOString();
            setSt({ etat: "direct", res: { mmte: d.mmte, guce: d.guce, at: now, mmte_at: now, guce_at: now, copie: r && r.copie } });
            if (stkCanEdit(C)) stkCall("sync_report", { results: [{ chassis, mmte: d.mmte, guce: d.guce, want_mmte: true, want_guce: true }] }).then(() => opt && opt.onSaved && opt.onSaved()).catch(() => {});
            return;
          }
          setSt((x) => ({ ...x, etat: x.res ? "fichier" : "erreur", err: (d && d.mmte && d.mmte.message) || "Lecture impossible depuis ce poste." }));
        } catch (e) { setSt((x) => ({ ...x, etat: x.res ? "fichier" : "erreur", err: String(e.message || e) })); }
        if (r) return;
      }
      // pas d'extension (téléphone…) : la demande part au poste synchroniseur
      await stkCall("sync_enqueue", { chassis: [chassis], reason: "recherche" }).catch(() => {});
      if (dead) return;
      demandeAt = Date.now() - 5000;
      setSt((x) => ({ ...x, etat: x.res ? "fichier_attente" : "attente" }));
      timer = setTimeout(poll, 15000);
    })();
    return () => { dead = true; clearTimeout(timer); };
  }, [chassis, tick]);
  return [st, () => setTick((t) => t + 1)];
}
const stkSyncWhen = (at) => (at ? new Date(at).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
function StkSyncEtat({ st }) {
  const t = { chargement: "Lecture des fiches enregistrées…", lecture: "Lecture dans MMTE et le GUCE…", relecture: "Mise à jour en cours dans MMTE et le GUCE…", attente: "Recherche en cours sur le poste synchroniseur… l'écran se mettra à jour tout seul.", fichier_attente: "Mise à jour demandée au poste synchroniseur…", attente_longue: "Le poste synchroniseur n'a pas encore répondu (éteint ou hors VPN ?). La recherche sera faite dès qu'il sera disponible.", erreur: st.err || "Lecture impossible." }[st.etat];
  return t ? <div className={`text-xs font-semibold ${st.etat === "erreur" || st.etat === "attente_longue" ? "text-amber-800" : "text-[#3C3489]"}`} data-testid="sync-etat">{t}</div> : null;
}

// Panneau « Nos stocks · MMTE · GUCE » sous la recherche (châssis complet tapé ou scanné)
function StkChassisLive({ chassis, row }) {
  const [st] = useChassisFiche(chassis, { needGuce: true });
  const m = st.res && st.res.mmte, g = st.res && st.res.guce;
  const L = (m && m.liste) || {}, I = (m && m.info) || {};
  const H = (m && m.historique) || [];
  const cp = st.res && st.res.copie;
  const last = [...H].reverse().find((h) => h.existe);
  const u = g && g.etat === "trouve" ? (g.unites || [])[0] || {} : null;
  const gl = u ? { ...(u.liste || {}) } : {};
  const kv = (k, v) => v ? <div key={k} className="flex justify-between gap-3 py-1 border-b border-dashed border-slate-100 text-[13px]"><span className="text-slate-500">{k}</span><b className="text-right text-[#0B1F38]">{v}</b></div> : null;
  const box = (title, when, body, tone) => <div className="rounded-2xl border border-[#E1EAF4] bg-white p-3"><div className={`text-[12px] font-extrabold uppercase tracking-wider ${tone || "text-[#3C3489]"}`}>{title}{when ? <span className="ml-1 normal-case tracking-normal font-semibold text-slate-500">· lu le {when}</span> : null}</div>{body}</div>;
  return <StkCard className="p-4 space-y-2" data-testid="chassis-live">
    <div className="flex flex-wrap items-center gap-2"><b className="font-plex-mono text-[#0B1F38]">{chassis}</b><span className="text-xs text-slate-500">MMTE et GUCE cherchés automatiquement</span><span className="flex-1" /><StkSyncEtat st={st} /></div>
    <div className="grid md:grid-cols-3 gap-3">
      {box("Nos stocks", "", row ? <div>{kv("Parc", row.parcName || "Sorti de nos stocks")}{kv("Véhicule", [row.marque, row.modele, row.annee].filter(Boolean).join(" "))}{kv("Navire", row.navire)}{kv("Arrivée", stkFmt(row.date_arrivee))}{kv("Manifeste", row.manifeste)}</div> : <div className="text-sm text-rose-700 font-semibold py-1">Inconnu de nos stocks</div>, "text-[#123A66]")}
      {box("MMTE", m && st.res.mmte_at ? stkSyncWhen(st.res.mmte_at) : cp ? stkSyncWhen(cp.vu_at) : "", !m && cp ? <div data-testid="chassis-copie">{kv("Manifeste", cp.manifeste)}{kv("BL", cp.bl)}{kv("Enregistré / dépôt", [stkFmt(cp.enreg), stkFmt(cp.depot)].filter(Boolean).join(" · "))}{kv("BESC · CVQ", [cp.besc, cp.cvq == null ? "" : "CVQ " + (cp.cvq ? "Oui" : "Non")].filter(Boolean).join(" · "))}<div className="text-[11px] text-slate-500 pt-1">Copie de la page Châssis de MMTE</div></div> : !m ? <div className="text-sm text-slate-500 py-1">{st.etat === "chargement" ? "…" : "Pas encore lu"}</div> : m.etat === "non_trouve" ? <div className="text-sm text-rose-700 font-semibold py-1">Absent de MMTE</div> : m.etat !== "trouve" ? <div className="text-sm text-amber-800 py-1">{m.message || m.etat}</div> :
        <div>{kv("Manifeste", L["MANIFESTE"])}{kv("BL", L["N° NUMÉRO BL"])}{kv("Enregistré / dépôt", [L["DATE D'ENREGISTREMENT"], L["DATE DÉPÔT"]].filter(Boolean).join(" · "))}{kv("Véhicule", I["MODELE/MARQUE"])}{kv("BESC · CVQ", [L["BESC"], L["CVQ"] ? "CVQ " + L["CVQ"] : ""].filter(Boolean).join(" · "))}{kv("Dernière étape", last ? last.etape : "")}</div>)}
      {box("GUCE", g && st.res.guce_at ? stkSyncWhen(st.res.guce_at) : "", !g ? <div className="text-sm text-slate-500 py-1">{st.etat === "chargement" ? "…" : "Pas encore lu"}</div> : g.etat === "non_trouve" ? <div className="text-sm text-rose-700 font-semibold py-1">Absent du GUCE</div> : g.etat !== "trouve" ? <div className="text-sm text-amber-800 py-1">{g.message || g.etat}</div> :
        <div>{Object.entries(gl).filter(([k, v]) => v && !/^(N°|#|Action)/i.test(k)).slice(0, 7).map(([k, v]) => kv(k, v))}{u.lien && <a className="text-xs underline text-[#1B4F8C] font-bold" href={u.lien} target="_blank" rel="noopener">Ouvrir dans le GUCE</a>}</div>)}
    </div>
  </StkCard>;
}

// Écran « Synchronisation MMTE et GUCE »
function StkSyncScreen() {
  const C = React.useContext(StkCtx);
  const { isAdmin, toast } = C;
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [ext, setExt] = useState(null);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState(null);
  const ver = stkBcrVersion();
  const ok16 = ver && !stkVerLt(ver, "1.6.0");
  const load = () => stkCall("sync_status", {}).then(setD).catch((e) => setErr(stkErrText(e)));
  const loadExt = () => ok16 && stkBcrCall("sync_state", {}, 10000).then(setExt).catch(() => setExt(null));
  useEffect(() => { load(); loadExt(); const t = setInterval(() => { load(); loadExt(); }, 20000); return () => clearInterval(t); }, [ok16]);
  const designer = async () => {
    setBusy("designer");
    try { const k = await stkCall("sync_key_create", { poste: `PC de ${C.userName || "l'administrateur"}` }); await stkBcrCall("sync_config", { key: k.key }, 10000); toast && toast("Ce poste est le poste synchroniseur"); await loadExt(); await load(); }
    catch (e) { alert(stkErrText(e)); }
    setBusy("");
  };
  const op = async (o, args) => { setBusy(o); try { const r = await stkBcrCall(o, args || {}, 90000); if (o === "sync_test") alert(`MMTE : ${r.mmte.ok ? "OK" : "échec"} (${r.mmte.msg})\nGUCE : ${r.guce.ok ? "OK" : "échec"} (${r.guce.msg})`); await loadExt(); } catch (e) { alert(stkErrText(e)); } setBusy(""); };
  const fmt = (n) => Number(n || 0).toLocaleString("fr-FR");
  const runs = (d && d.runs) || [];
  const lastFull = runs.find((r) => r.kind !== "continu" && r.ended_at);
  const now = new Date(), hm = now.toTimeString().slice(0, 5);
  const h1 = (ext && ext.h1) || "05:00", h2 = (ext && ext.h2) || "14:00";
  const next = hm < h1 ? h1 : hm < h2 ? h2 : `demain ${h1}`;
  const cov = (d && d.couverture) || {};
  const tone = (s) => (s === "ok" ? "bg-emerald-500" : s === "partielle" || s === "en_cours" ? "bg-amber-400" : "bg-rose-500");
  const kindL = { complete: "Complète", rapide: "Rapide", continu: "File d'attente", manuel: "Manuelle", dimanche: "Contrôles du dimanche" };
  const reasonL = { recherche: "recherches", import: "imports", cvq: "CVQ", rattrapage: "rattrapage", manuel: "manuel" };
  const kpi = (l, v, c, extra) => <div className={`rounded-2xl border bg-white px-4 py-3 ${extra || "border-[#E1EAF4]"}`}><div className="text-xs font-bold text-slate-500">{l}</div><div className={`font-plex-mono text-xl font-bold ${c || "text-[#0B1F38]"}`}>{v}</div></div>;
  return <>
    <StkPageHead title="Synchronisation MMTE et GUCE" sub="Lecture seule dans MMTE et le GUCE · les fiches lues sont enregistrées pour tous les ordinateurs et téléphones" />
    {err && <StkMsg tone="err">{err}</StkMsg>}
    {!d ? <StkLoading /> : <div className="space-y-4" data-testid="sync-screen">
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        {kpi("Dernière synchronisation", lastFull ? `${stkSyncWhen(lastFull.ended_at)} ${lastFull.status === "ok" ? "✔" : "⚠"}` : "jamais", lastFull && lastFull.status === "ok" ? "text-emerald-700" : "text-amber-700")}
        {kpi("Prochaine", next)}
        {kpi("Véhicules avec fiche MMTE", `${fmt(cov.mmte)} / ${fmt(cov.presents)}`, "text-[#3C3489]")}
        {kpi("Avec fiche GUCE", fmt(cov.guce), "text-[#3C3489]")}
        {kpi("Copie de MMTE (châssis)", (() => { const c = d.copie || {}, av = c.avancement || {}; return av.complete_at ? `${fmt(c.chassis)} ✔` : `${fmt(c.chassis)}${av.total ? " / " + fmt(av.total) : ""}`; })(), "text-[#3C3489]")}
        {kpi("File d'attente", fmt(d.file.total), "text-amber-700", d.file.total ? "border-amber-300 border-2" : "")}
      </div>
      <StkCard className="p-4 space-y-2">
        <div className="font-bold text-[#0B1F38]">Poste synchroniseur</div>
        {d.keys.length ? d.keys.map((k) => <div key={k.id} className="text-sm">{k.poste} · désigné par {k.created_by} le {stkFmt(String(k.created_at).slice(0, 10))} · <span className={k.last_seen && Date.now() - Date.parse(k.last_seen) < 15 * 60e3 ? "text-emerald-700 font-bold" : "text-amber-700 font-bold"}>{k.last_seen ? `vu ${stkSyncWhen(k.last_seen)}` : "jamais vu"}</span></div>) : <div className="text-sm text-amber-800">Aucun poste synchroniseur désigné.</div>}
        {!ok16 ? <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3 space-y-2" data-testid="sync-ext-requise">
            <div className="text-sm font-bold text-amber-900">{ver ? `L'extension de ce poste est en version ${ver} : il faut la version ${STK_EXT_LATEST} pour que ce poste devienne le poste synchroniseur.` : "L'extension « Recherche MMTE et GUCE » n'est pas détectée sur ce poste : elle est nécessaire pour qu'il devienne le poste synchroniseur."}</div>
            <ol className="text-sm text-amber-900 list-decimal pl-5 space-y-0.5"><li><a className="underline font-bold" href={STK_EXT_ZIP} download>Télécharger l'extension {STK_EXT_LATEST}</a> et la décompresser (à la place de l'ancien dossier).</li><li>Dans Chrome, ouvrir <b>chrome://extensions</b> et cliquer sur <b>Actualiser</b> (flèche ronde) sous « Bénin Control — Recherche MMTE et GUCE ».</li><li>Revenir ici et actualiser la page : le bouton « Faire de ce poste le poste synchroniseur » apparaît.</li></ol>
          </div> :
          <div className="rounded-xl border border-[#C9C3F0] bg-[#FBFAFF] p-3 space-y-2" data-testid="sync-poste">
            <div className="text-sm">{ext && ext.designated ? <b className="text-emerald-700">Ce poste est le poste synchroniseur.</b> : <b className="text-slate-600">Ce poste n'est pas le poste synchroniseur.</b>}
              {ext && ext.designated && <> · identifiants MMTE {ext.hasMmte ? "✔" : "à renseigner"} · GUCE {ext.hasGuce ? "✔" : "à renseigner"} · automatique {ext.enabled ? `à ${ext.h1} et ${ext.h2}` : "désactivé"}</>}
              {ext && ext.running && <span className="text-[#3C3489] font-semibold"> · en cours : {ext.running.step} ({ext.running.done} fiche(s))</span>}</div>
            <div className="flex flex-wrap gap-2">
              {isAdmin && (!ext || !ext.designated) && <StkBtn small kind="primary" onClick={designer} disabled={!!busy} data-testid="sync-designer">Faire de ce poste le poste synchroniseur</StkBtn>}
              <StkBtn small onClick={() => op("options")}>Réglages : identifiants et horaires</StkBtn>
              {ext && ext.designated && <><StkBtn small onClick={() => op("sync_test")} disabled={!!busy}>{busy === "sync_test" ? "Test…" : "Tester les connexions"}</StkBtn><StkBtn small onClick={() => op("sync_now", { kind: "manuel" })} disabled={!!busy || (ext && ext.running)}>Synchroniser maintenant</StkBtn></>}
            </div>
            <div className="text-xs text-slate-500">Les identifiants se saisissent dans les réglages de l'extension et restent sur ce poste. Pour que la synchronisation se fasse même PC fermé ou VPN coupé : <a className="underline font-bold text-[#1B4F8C]" href="extension/synchro-windows.zip" download>préparation Windows (VPN, réveil, Chrome)</a>.</div>
          </div>}
      </StkCard>
      <div className="grid lg:grid-cols-[1.1fr,1fr] gap-4">
        <StkCard className="p-4">
          <div className="font-bold text-[#0B1F38] mb-2">Programme</div>
          {[[`${h1} · complète`, "CVQ des PTU · totaux et copie complète des registres reliés à un parc · copie de la page Châssis de MMTE (reprise là où elle s'est arrêtée, puis nouveautés) · fiches MMTE et GUCE des nouveaux châssis", "complete"],
            [`${h2} · rapide`, "CVQ · totaux des registres · nouveaux châssis (imports, recherches) · suite de la copie MMTE", "rapide"],
            ["En continu", "Toutes les 5 minutes : châssis recherchés (même depuis un téléphone), châssis des imports et du CVQ, puis quelques pages de la copie MMTE", "continu"],
            [`Dimanche ${h1}`, "Contrôle complet de chaque parc avec la copie de son registre MMTE (historique des contrôles)", "dimanche"]].map(([t, x, k]) => { const r = runs.find((y) => y.kind === k || (k === "dimanche" && y.kind === "complete" && new Date(y.started_at).getDay() === 0)); return <div key={k} className="grid grid-cols-[130px,1fr,130px] gap-2 py-2 border-b border-slate-100 text-sm"><b className="text-[#0B1F38]">{t}</b><div className="text-slate-700">{x}</div><div className="text-xs text-slate-500">{r ? <><i className={`inline-block w-2.5 h-2.5 rounded-full mr-1 ${tone(r.status)}`} />{stkSyncWhen(r.started_at)}</> : "—"}</div></div>; })}
          <div className="text-xs text-slate-500 mt-2">Si le poste était éteint ou hors VPN à l'heure prévue, la synchronisation se fait dès qu'il revient (rattrapage). File d'attente : {Object.entries(d.file.par).map(([k, n]) => `${n} ${reasonL[k] || k}`).join(" · ") || "vide"}.</div>
        </StkCard>
        <StkCard className="p-4">
          <div className="font-bold text-[#0B1F38] mb-2">Journal</div>
          {!runs.length ? <div className="text-sm text-slate-500">Aucune synchronisation pour l'instant.</div> : runs.map((r) => <div key={r.id} className="py-2 border-b border-slate-100 text-sm">
            <button type="button" className="w-full text-left flex items-center gap-2" onClick={() => setOpen(open === r.id ? null : r.id)}><i className={`inline-block w-2.5 h-2.5 rounded-full ${tone(r.status)}`} /><b className="text-[#0B1F38]">{stkSyncWhen(r.started_at)}</b><span>{kindL[r.kind] || r.kind}</span><span className="text-slate-500 truncate flex-1">{r.summary && r.summary.fiches ? `${r.summary.fiches.mmte} MMTE · ${r.summary.fiches.guce} GUCE` : ""}{r.summary && r.summary.cvq ? ` · CVQ ${r.summary.cvq.entrees} entrées` : ""}{r.summary && r.summary.copie ? ` · copie ${fmt(r.summary.copie.lignes)} lignes` : ""}</span><span className="text-xs text-slate-400">{r.status}</span></button>
            {open === r.id && <pre className="mt-1 whitespace-pre-wrap text-[12px] bg-[#F8FAFD] rounded-lg p-2 text-slate-700">{(r.log || []).join("\n") || "—"}</pre>}
          </div>)}
        </StkCard>
      </div>
    </div>}
  </>;
}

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
      // pas d'extension (téléphone…) : demandé, affiché dès que lu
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
  // 6.38 : rien sur la façon dont les fiches sont lues ; seulement ce qui manque
  const t = { chargement: "Chargement…", lecture: "Lecture dans MMTE et le GUCE…", relecture: "", attente: "Pas encore lu : demandé, s'affichera ici dès que lu.", fichier_attente: "", attente_longue: "Pas encore lu : demandé, s'affichera ici dès que lu.", erreur: st.res ? "" : st.err || "Lecture impossible pour l'instant." }[st.etat];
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
  const u = g && g.etat === "trouve" ? stkGuceUnites(g)[0] || {} : null;
  const gl = u ? { ...(u.liste || {}) } : {};
  const kv = (k, v) => v ? <div key={k} className="flex justify-between gap-3 py-1 border-b border-dashed border-slate-100 text-[13px]"><span className="text-slate-500">{k}</span><b className="text-right text-[#0B1F38]">{v}</b></div> : null;
  const box = (title, when, body, tone) => <div className="rounded-2xl border border-[#E1EAF4] bg-white p-3"><div className={`text-[12px] font-extrabold uppercase tracking-wider ${tone || "text-[#3C3489]"}`}>{title}{when ? <span className="ml-1 normal-case tracking-normal font-semibold text-slate-500">· lu le {when}</span> : null}</div>{body}</div>;
  return <StkCard className="p-4 space-y-2" data-testid="chassis-live">
    <div className="flex flex-wrap items-center gap-2"><b className="font-plex-mono text-[#0B1F38]">{chassis}</b><span className="flex-1" /><StkSyncEtat st={st} /></div>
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
  const running = !!(ext && ext.running);
  useEffect(() => { load(); loadExt(); const t = setInterval(() => { if (document.visibilityState !== "visible") return; load(); loadExt(); }, running ? 15000 : 60000); return () => clearInterval(t); }, [ok16, running]);
  const [choix, setChoix] = useState(false);
  // 6.33.1 : message à la fin ou à l'arrêt d'une synchronisation suivie depuis cet écran
  const prevRun = useRef(null);
  useEffect(() => {
    const was = prevRun.current; prevRun.current = ext && ext.running ? ext.running : null;
    if (was && was.kind !== "continu" && ext && !ext.running && ext.last) {
      const l = ext.last, f = (l.summary && l.summary.fiches) || {}, cp = (l.summary && l.summary.copie) || {};
      const etat = l.raison === "arrêtée à votre demande" ? "arrêtée" : l.status === "erreur" ? "interrompue" : "terminée";
      toast && toast(`Synchronisation ${etat} · ${f.mmte || 0} fiche(s) MMTE, ${f.guce || 0} GUCE${cp.lignes ? ` · copie ${cp.lignes} ligne(s)` : ""}${l.raison && etat !== "arrêtée" ? ` · ${l.raison}` : ""}`);
      load();
    }
  }, [ext]);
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
  const kindL = { complete: "Complète", rapide: "Rapide", continu: "File d'attente", manuel: "Manuelle", dimanche: "Contrôles du dimanche", fond: "Lecture de fond" };
  const reasonL = { recherche: "recherches", import: "imports", cvq: "CVQ", mouvement: "mouvements détectés", fiche: "fiches", rattrapage: "relecture de fond (7 j)", manuel: "manuel" };
  const kpi = (l, v, c, extra) => <div className={`rounded-2xl border bg-white px-4 py-3 ${extra || "border-[#E1EAF4]"}`}><div className="text-xs font-bold text-slate-500">{l}</div><div className={`font-plex-mono text-xl font-bold ${c || "text-[#0B1F38]"}`}>{v}</div></div>;
  return <>
    <StkPageHead title="Synchronisation MMTE et GUCE" sub="Lecture seule dans MMTE et le GUCE · les fiches lues sont enregistrées pour tous les ordinateurs et téléphones" />
    {err && <StkMsg tone="err">{err}</StkMsg>}
    {!d ? <StkLoading /> : <div className="space-y-4" data-testid="sync-screen">
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        {running ? kpi("Synchronisation", `en cours depuis ${stkSyncWhen(ext.running.started)}`, "text-emerald-700") : kpi("Dernière synchronisation", lastFull ? `${stkSyncWhen(lastFull.ended_at)} ${lastFull.status === "ok" ? "✔" : "⚠"}` : "jamais", lastFull && lastFull.status === "ok" ? "text-emerald-700" : "text-amber-700")}
        {kpi("Prochaine", next)}
        {kpi("Véhicules avec fiche MMTE", `${fmt(cov.mmte)} / ${fmt(cov.presents)}`, "text-[#3C3489]")}
        {kpi("Avec fiche GUCE", fmt(cov.guce), "text-[#3C3489]")}
        {kpi("Copie de MMTE (châssis)", (() => { const c = d.copie || {}, av = c.avancement || {}; return av.complete_at && av.v === 2 ? `${fmt(c.chassis)} ✔` : `${fmt(c.chassis)}${av.total ? " / " + fmt(av.total) : ""}`; })(), "text-[#3C3489]")}
        {kpi("File d'attente", fmt(d.file.total), "text-amber-700", d.file.total ? "border-amber-300 border-2" : "")}
      </div>
      {!stkPfBrowser().mobile && <StkCard className="p-4 space-y-2">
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
              {ext && ext.designated && <><StkBtn small onClick={() => op("sync_test")} disabled={!!busy}>{busy === "sync_test" ? "Test…" : "Tester les connexions"}</StkBtn><StkBtn small kind="primary" onClick={() => setChoix(true)} disabled={!!busy} data-testid="sync-maintenant">Synchroniser maintenant</StkBtn></>}
            </div>
            {running && <StkSyncEnCours run={ext.running} d={d} onStop={() => op("sync_stop")} busy={busy} />}
            {ext && ext.designated && stkVerLt(ver || "0", "1.9.5") === false && <StkSyncFond ext={ext} onSave={(a) => op("sync_fond", a)} />}
            {ext && ext.designated && stkVerLt(ver || "0", "1.9.5") && <div className="text-xs text-amber-800">Extension {ver} : installez la version {STK_EXT_LATEST} pour choisir la durée, arrêter une synchronisation et régler la lecture de fond.</div>}
            <div className="text-xs text-slate-500">Les identifiants se saisissent dans les réglages de l'extension et restent sur ce poste. Pour que la synchronisation se fasse même PC fermé ou VPN coupé : <a className="underline font-bold text-[#1B4F8C]" href="extension/synchro-windows.zip" download>préparation Windows (VPN, réveil, Chrome)</a>.</div>
          </div>}
      </StkCard>}
      <div className="grid lg:grid-cols-[1.1fr,1fr] gap-4">
        <StkCard className="p-4">
          <div className="font-bold text-[#0B1F38] mb-2">Programme</div>
          {[[`${h1} · complète`, "CVQ des PTU · totaux et copie complète des registres reliés à un parc · copie de la page Châssis de MMTE (reprise là où elle s'est arrêtée, puis nouveautés) · fiches MMTE et GUCE des nouveaux châssis", "complete"],
            [`${h2} · rapide`, "CVQ · totaux des registres · nouveaux châssis (imports, recherches) · suite de la copie MMTE", "rapide"],
            ["En continu", "Toutes les 5 minutes : châssis recherchés (même depuis un téléphone), châssis des imports et du CVQ", "continu"],
            [ext && ext.fond === "off" ? "Lecture de fond · désactivée" : ext && ext.fond === "toujours" ? "Lecture de fond · toujours" : `Lecture de fond · ${(ext && ext.fondDebut) || "19:00"} – ${(ext && ext.fondFin) || "07:00"}`, "Fiches MMTE et GUCE de tous les véhicules jamais lus et copie de la page Châssis, jusqu'à ce que tout soit lu ; les synchronisations de " + h1 + " et " + h2 + " passent en priorité, puis la lecture reprend", "fond"],
            [`Dimanche ${h1}`, "Contrôle complet de chaque parc avec la copie de son registre MMTE (historique des contrôles)", "dimanche"]].map(([t, x, k]) => { const r = runs.find((y) => y.kind === k || (k === "dimanche" && y.kind === "complete" && new Date(y.started_at).getDay() === 0)); return <div key={k} className="grid grid-cols-[130px,1fr,130px] gap-2 py-2 border-b border-slate-100 text-sm"><b className="text-[#0B1F38]">{t}</b><div className="text-slate-700">{x}</div><div className="text-xs text-slate-500">{r ? <><i className={`inline-block w-2.5 h-2.5 rounded-full mr-1 ${tone(r.status)}`} />{stkSyncWhen(r.started_at)}</> : "—"}</div></div>; })}
          {choix && <StkSyncDuree d={d} onClose={() => setChoix(false)} onGo={(duree, parts) => { setChoix(false); op("sync_now", { kind: "manuel", duree, ...(parts ? { parts } : {}) }); }} running={running} />}
          <div className="text-xs text-slate-500 mt-2">Si le poste était éteint ou hors VPN à l'heure prévue, la synchronisation se fait dès qu'il revient (rattrapage). File d'attente : {Object.entries(d.file.par).map(([k, n]) => `${n} ${reasonL[k] || k}`).join(" · ") || "vide"}.</div>
        </StkCard>
        <StkCard className="p-4">
          <div className="font-bold text-[#0B1F38] mb-2">Journal</div>
          {!runs.length ? <div className="text-sm text-slate-500">Aucune synchronisation pour l'instant.</div> : runs.map((r) => <div key={r.id} className="py-2 border-b border-slate-100 text-sm">
            <button type="button" className="w-full text-left flex items-center gap-2" onClick={() => setOpen(open === r.id ? null : r.id)}><i className={`inline-block w-2.5 h-2.5 rounded-full ${tone(r.status)}`} /><b className="text-[#0B1F38]">{stkSyncWhen(r.started_at)}</b><span>{kindL[r.kind] || r.kind}</span><span className="text-slate-500 truncate flex-1">{r.summary && r.summary.fiches ? `${r.summary.fiches.mmte} MMTE · ${r.summary.fiches.guce} GUCE` : ""}{r.summary && r.summary.cvq ? ` · CVQ ${r.summary.cvq.entrees} entrées` : ""}{r.summary && r.summary.copie ? ` · copie ${fmt(r.summary.copie.lignes)} lignes` : ""}</span><span className="text-xs text-slate-400">{r.status === "en_cours" ? "en cours…" : r.status}</span></button>
            {open === r.id && <pre className="mt-1 whitespace-pre-wrap text-[12px] bg-[#F8FAFD] rounded-lg p-2 text-slate-700">{(r.log || []).join("\n") || "—"}</pre>}
          </div>)}
        </StkCard>
      </div>
    </div>}
  </>;
}

// ---- 6.33 : durée de synchronisation, avancement en direct, arrêt, lecture de fond ----
function stkSyncReste(d) {
  const cov = (d && d.couverture) || {}, c = (d && d.copie) || {}, av = c.avancement || {};
  const fiches = Math.max(0, Number(cov.presents || 0) - Number(cov.mmte || 0));
  const pages = av.complete_at && av.v === 2 ? 0 : Math.max(0, Number(av.pages || 9200) - Number(av.next || 1) + 1);
  return { fiches, pages, heures: Math.round((fiches * 7 + pages * 8) / 3600) };
}
// 6.44 : catégories à synchroniser (extension 1.9.8)
const STK_SYNC_CATS = [
  ["cvq", "CVQ des PTU", "manifestes, vus à quai, demandes, enlèvements"],
  ["registres", "Registres des parcs", "totaux et onglet Entrées de chaque parc"],
  ["mmte", "Tableau de bord MMTE", "chiffres clés et liste des manifestes"],
  ["copie", "Page Châssis MMTE (copie)", "dates, CVQ, BESC de tous les châssis"],
  ["fiches", "Fiches véhicules MMTE et GUCE", "recherches, mouvements, attente de transfert, relecture 7 j"],
];
const STK_SYNC_RACC = [["Tout", ["cvq", "registres", "mmte", "copie", "fiches"]], ["PTU seulement", ["cvq"]], ["Parcs seulement", ["registres"]], ["Fiches véhicules seulement", ["fiches"]]];
function StkSyncDuree({ d, onClose, onGo, running }) {
  const [v, setV] = useState("60");
  const [cats, setCats] = useState(["cvq", "registres", "mmte", "copie", "fiches"]);
  const tout = cats.length === STK_SYNC_CATS.length, lecture = cats.includes("fiches") || cats.includes("copie");
  const ver = stkBcrVersion(), vieille = ver && ver.split(".").map(Number).reduce((a, x) => a * 100 + x, 0) < 10908;
  const [hh, setHh] = useState(""), [mn, setMn] = useState(""), [jusqua, setJusqua] = useState("");
  const r = stkSyncReste(d);
  const opts = [["30", "30 min"], ["60", "1 h"], ["120", "2 h"], ["240", "4 h"], ["tout", "Jusqu'à ce que tout soit lu"], ["sansfin", "Sans fin, jusqu'à ce que je l'arrête"]];
  // 6.33 : durée libre (heures et minutes) ou heure de fin
  const dureeLibre = (Number(hh) || 0) * 60 + (Number(mn) || 0);
  const minJusqua = (() => { if (!/^\d{2}:\d{2}$/.test(jusqua)) return 0; const [h, m] = jusqua.split(":").map(Number); const t = new Date(); t.setHours(h, m, 0, 0); if (t <= new Date()) t.setDate(t.getDate() + 1); return Math.round((t - new Date()) / 60000); })();
  const fmtMin = (x) => x >= 60 ? `${Math.floor(x / 60)} h${x % 60 ? " " + String(x % 60).padStart(2, "0") : ""}` : `${x} min`;
  const val = v === "libre" ? (dureeLibre > 0 ? String(Math.min(dureeLibre, 1440)) : "") : v === "jusqua" ? (minJusqua > 0 ? String(minJusqua) : "") : v;
  const label = v === "tout" ? "Lancer jusqu'à ce que tout soit lu" : v === "sansfin" ? "Lancer sans fin" : v === "jusqua" ? (val ? `Lancer jusqu'à ${jusqua} (${fmtMin(+val)})` : "Indiquez l'heure de fin") : v === "libre" ? (val ? `Lancer pour ${fmtMin(+val)}` : "Indiquez la durée") : `Lancer pour ${opts.find((o) => o[0] === v)[1]}`;
  return <StkModal title="Synchroniser maintenant" onClose={onClose} footer={<><StkBtn small onClick={onClose}>Annuler</StkBtn><StkBtn small kind="primary" onClick={() => cats.length && (val || !lecture) && onGo(lecture ? val : null, tout ? null : cats)} disabled={!cats.length || (lecture && !val)} data-testid="sync-go">{!cats.length ? "Choisissez au moins une catégorie" : !lecture ? `Synchroniser ${cats.length} catégorie${cats.length > 1 ? "s" : ""}` : tout ? label : `${label} · ${cats.length} catégorie${cats.length > 1 ? "s" : ""}`}</StkBtn></>}>
    <div className="space-y-3" data-testid="sync-duree">
      <div className="text-sm font-bold text-[#0B1F38]">Que faut-il lire ?</div>
      <div className="flex flex-wrap gap-1.5" data-testid="sync-raccourcis">{STK_SYNC_RACC.map(([l, c]) => { const on = c.length === cats.length && c.every((x) => cats.includes(x)); return <button key={l} type="button" onClick={() => setCats(c)} className={`text-xs px-2.5 py-1 rounded-lg border ${on ? "bg-[#0B1F38] text-white border-[#0B1F38] font-bold" : "border-slate-300 text-slate-600"}`}>{l}</button>; })}</div>
      <div className="grid md:grid-cols-2 gap-2" data-testid="sync-cats">{STK_SYNC_CATS.map(([k, l, sub]) => <label key={k} className={`flex gap-2 items-start rounded-xl border px-3 py-2 cursor-pointer ${cats.includes(k) ? "border-[#1B4F8C] bg-[#EAF1FA]" : "border-slate-200"}`}>
        <input type="checkbox" className="mt-1" checked={cats.includes(k)} onChange={() => setCats((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]))} />
        <span><span className="text-sm font-semibold text-[#0B1F38]">{l}</span><span className="block text-[11.5px] text-slate-500">{sub}</span></span></label>)}</div>
      {vieille && !tout && <StkMsg tone="warn">L'extension de ce poste ({ver}) ne sait pas encore choisir les catégories : elle synchronisera tout. Installez la version 1.9.8, puis actualisez la page (F5).</StkMsg>}
      {lecture ? <div className="text-sm text-slate-600">Lecture des {cats.includes("fiches") && cats.includes("copie") ? "fiches et de la copie" : cats.includes("fiches") ? "fiches MMTE et GUCE" : "pages de la copie"}, pendant :</div> : <div className="text-xs text-slate-500">Sans fiches ni copie, la synchronisation s'arrête dès que les catégories choisies sont lues.</div>}
      {lecture && <>
      <div className="grid grid-cols-3 gap-2">{opts.map(([k, l], i) => <button key={k} type="button" onClick={() => setV(k)} className={`rounded-xl border px-3 py-2 text-sm ${i >= 4 ? "col-span-3 md:col-span-" + (i === 4 ? "2" : "1") : ""} ${v === k ? "border-[#1B4F8C] bg-[#EAF1FA] text-[#0B1F38] font-bold ring-1 ring-[#1B4F8C]" : "border-slate-300 text-slate-600 hover:bg-slate-50"}`} data-testid={`duree-${k}`}>{l}</button>)}</div>
      <div className={`rounded-xl border px-3 py-2 text-sm flex flex-wrap items-center gap-2 ${v === "libre" ? "border-[#1B4F8C] bg-[#EAF1FA] ring-1 ring-[#1B4F8C]" : "border-slate-300"}`} onClick={() => setV("libre")} data-testid="duree-libre">
        <span className="font-semibold text-[#0B1F38]">Autre durée :</span>
        <input type="number" min="0" max="24" value={hh} onChange={(e) => { setHh(e.target.value); setV("libre"); }} className={`${stkInput} !w-[70px]`} placeholder="0" /> h
        <input type="number" min="0" max="59" step="5" value={mn} onChange={(e) => { setMn(e.target.value); setV("libre"); }} className={`${stkInput} !w-[70px]`} placeholder="45" /> min
      </div>
      <div className={`rounded-xl border px-3 py-2 text-sm flex flex-wrap items-center gap-2 ${v === "jusqua" ? "border-[#1B4F8C] bg-[#EAF1FA] ring-1 ring-[#1B4F8C]" : "border-slate-300"}`} onClick={() => setV("jusqua")} data-testid="duree-jusqua">
        <span className="font-semibold text-[#0B1F38]">Jusqu'à :</span>
        <input type="time" value={jusqua} onChange={(e) => { setJusqua(e.target.value); setV("jusqua"); }} className={`${stkInput} !w-[120px]`} />
        {v === "jusqua" && minJusqua > 0 && <span className="text-xs text-slate-500">soit {fmtMin(minJusqua)}{minJusqua > 1440 ? " (24 h au plus)" : ""}</span>}
      </div>
      </>}
      <div className="text-xs text-slate-500">Reste à lire : environ {r.fiches.toLocaleString("fr-FR")} fiches et {r.pages.toLocaleString("fr-FR")} pages de copie, soit environ {r.heures} h de lecture. Vous pouvez arrêter à tout moment ; la lecture suivante reprend là où elle s'est arrêtée.</div>
      {running && <StkMsg tone="info">Une synchronisation est en cours : elle s'arrête à la fin de la fiche en cours, puis celle-ci démarre.</StkMsg>}
    </div>
  </StkModal>;
}
function StkSyncEnCours({ run, d, onStop, busy }) {
  const cov = (d && d.couverture) || {}, c = (d && d.copie) || {}, av = c.avancement || {};
  const m = run.mode || {};
  const pf = cov.presents ? Math.min(100, Math.round((100 * (cov.mmte || 0)) / cov.presents)) : 0;
  const pg = cov.presents ? Math.min(100, Math.round((100 * (cov.guce || 0)) / cov.presents)) : 0;
  const hNow = new Date().getHours(), nuit = hNow >= 22 || hNow < 6;
  const pages = Number(av.pages || 0), pc = pages ? Math.min(100, Math.round((100 * (Number(av.next || 1) - 1)) / pages)) : 0;
  const reste = m.type === "duree" && m.fin ? Math.max(0, Math.round((m.fin - Date.now()) / 60000)) : null;
  const titre = { duree: `reste ${reste != null ? (reste >= 60 ? `${Math.floor(reste / 60)} h ${String(reste % 60).padStart(2, "0")}` : `${reste} min`) : "…"}${m.minutes ? ` sur ${m.minutes >= 60 ? `${Math.floor(m.minutes / 60)} h${m.minutes % 60 ? " " + String(m.minutes % 60).padStart(2, "0") : ""}` : m.minutes + " min"}` : ""}`, tout: "jusqu'à ce que tout soit lu", sansfin: "sans fin, jusqu'à l'arrêt", fenetre: "lecture de fond (plage horaire)" }[m.type] || "";
  const bar = (p, col) => <div className="h-2 rounded bg-slate-100"><div className="h-2 rounded" style={{ width: `${p}%`, background: col }} /></div>;
  return <div className="rounded-xl border border-emerald-200 bg-white p-3 space-y-2" data-testid="sync-encours">
    <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" /><b className="text-[#0B1F38] flex-1">Synchronisation en cours{run.kind === "fond" ? " (lecture de fond)" : ""}</b><span className="text-xs text-slate-500">{titre}</span></div>
    {run.phase && <div className="flex flex-wrap items-center gap-1 text-[11px]" data-testid="sync-phases">{[["connexion", "Connexions"], ["cvq", "CVQ des PTU"], ["registres", "Registres"], ["mmte", "Tableau de bord MMTE"], ["lecture", "Fiches et copie"]].map(([k, l], i, arr) => {
      const cur = arr.findIndex((x) => x[0] === run.phase); let etat = i < cur ? "fait" : i === cur ? "encours" : "attente";
      if (run.ses && !run.ses.mmte && ["cvq", "registres", "mmte"].includes(k) && etat !== "attente") etat = "saute";
      if (run.parts && k !== "connexion" && !(k === "lecture" ? run.parts.includes("fiches") || run.parts.includes("copie") : run.parts.includes(k))) etat = "non";
      return <React.Fragment key={k}>{i > 0 && <span className="text-slate-300">›</span>}<span className={`px-2 py-0.5 rounded-md border ${etat === "fait" ? "bg-emerald-50 text-emerald-800 border-emerald-200" : etat === "non" ? "text-slate-300 border-dashed border-slate-200 line-through" : etat === "saute" ? "bg-rose-50 text-rose-700 border-rose-200 line-through" : etat === "encours" ? "bg-[#EEEDFE] text-[#3C3489] border-[#AFA9EC] font-bold" : "text-slate-400 border-slate-200"}`} title={etat === "saute" ? "Sauté : MMTE n'est pas accessible" : etat === "non" ? "Non demandé" : ""}>{etat === "fait" ? "✓ " : etat === "saute" ? "✗ " : ""}{l}</span></React.Fragment>; })}</div>}
    {run.ses && (!run.ses.mmte || !run.ses.guce) && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800" data-testid="sync-acces">
      {!run.ses.mmte && <div><b>MMTE non lu</b> : {run.ses.mmteMsg || "inaccessible"} — la synchronisation continue avec le GUCE seulement (fiches GUCE). Vérifiez la connexion à MMTE (VPN, identifiant et mot de passe dans « Réglages »), puis relancez.</div>}
      {!run.ses.guce && <div><b>GUCE non lu</b> : {run.ses.guceMsg || "inaccessible"}.</div>}
    </div>}
    <div className="text-xs text-slate-500">Vous pouvez quitter cette page ou fermer l'outil : la synchronisation continue dans l'extension (Chrome doit rester ouvert, le PC allumé). Un message Windows s'affiche à la fin ou à l'arrêt.</div>
    {run.phase && run.phase !== "lecture" && <div className="text-xs text-slate-500">Les fiches commencent après le CVQ, les totaux des registres et le tableau de bord MMTE (environ 15 min le jour ; la copie des registres se fait la nuit). L’étape en cours s’affiche ci-dessus.</div>}
    <div className="grid md:grid-cols-3 gap-3">
      <div><div className="text-xs text-slate-500 mb-1">Notre stock lu dans MMTE · {pf} % ({Number(cov.mmte || 0).toLocaleString("fr-FR")} / {Number(cov.presents || 0).toLocaleString("fr-FR")})</div>{bar(pf, "#534AB7")}<div className="text-[11px] text-slate-400 mt-0.5">{run.done} fiche(s) lue(s) depuis le début</div></div>
      <div><div className="text-xs text-slate-500 mb-1">Notre stock lu dans le GUCE · {pg} % ({Number(cov.guce || 0).toLocaleString("fr-FR")} / {Number(cov.presents || 0).toLocaleString("fr-FR")})</div>{bar(pg, "#1B4F8C")}<div className="text-[11px] text-slate-400 mt-0.5">notre stock présent d'abord, puis le reste</div></div>
      <div><div className="text-xs text-slate-500 mb-1">Copie de la page Châssis{!nuit ? " · la nuit (22 h – 6 h)" : ""} · page {Number(av.next || 1).toLocaleString("fr-FR")}{pages ? ` / ${pages.toLocaleString("fr-FR")}` : ""}</div>{bar(av.complete_at && av.v === 2 ? 100 : pc, "#1D9E75")}<div className="text-[11px] text-slate-400 mt-0.5">{Number(c.chassis || 0).toLocaleString("fr-FR")} châssis copiés</div></div>
    </div>
    <div className="flex items-center gap-2"><span className="text-xs text-slate-600 flex-1 truncate">En ce moment : {run.step}</span>
      {run.interrompre === "stop" ? <span className="text-xs font-bold text-rose-700">Arrêt demandé…</span> : <StkBtn small kind="danger" onClick={onStop} disabled={!!busy} data-testid="sync-stop">■ Arrêter</StkBtn>}</div>
  </div>;
}
function StkSyncFond({ ext, onSave }) {
  const [f, setF] = useState({ fond: ext.fond || "nuit", debut: ext.fondDebut || "19:00", fin: ext.fondFin || "07:00" });
  const dirty = f.fond !== (ext.fond || "nuit") || f.debut !== (ext.fondDebut || "19:00") || f.fin !== (ext.fondFin || "07:00");
  return <div className="flex flex-wrap items-end gap-2 text-sm" data-testid="sync-fond">
    <span className="font-semibold text-[#0B1F38] mr-1 self-center">Lecture de fond :</span>
    <select value={f.fond} onChange={(e) => setF({ ...f, fond: e.target.value })} className={`${stkInput} !w-auto`}><option value="nuit">la nuit (plage horaire)</option><option value="toujours">toujours, jusqu'à ce que tout soit lu</option><option value="off">désactivée</option></select>
    {f.fond === "nuit" && <><span className="self-center text-slate-500">de</span><input type="time" value={f.debut} onChange={(e) => setF({ ...f, debut: e.target.value })} className={`${stkInput} !w-[130px]`} /><span className="self-center text-slate-500">à</span><input type="time" value={f.fin} onChange={(e) => setF({ ...f, fin: e.target.value })} className={`${stkInput} !w-[130px]`} /></>}
    {dirty && <StkBtn small kind="primary" onClick={() => onSave(f)}>Enregistrer</StkBtn>}
    {ext.toutLu && <span className="self-center text-xs text-emerald-700">tout lu le {stkFmt(ext.toutLu)}</span>}
  </div>;
}

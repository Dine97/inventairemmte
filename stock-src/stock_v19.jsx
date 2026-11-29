const STK_PTU_DERNIERS = 10;
// ---------------- PTU alimentés par le CVQ de MMTE (6.25) ----------------
// L'extension (1.5) lit le CVQ (lecture seule) : manifestes de l'agrément du PTU, puis pour chaque manifeste nouveau ou modifié
// la liste des véhicules vus à quai, des demandes soumises et des enlèvements directs. Le serveur (stock_ptu_cvq) fait entrer
// les véhicules vus à quai dans le stock du PTU et sortir ceux qui ont une demande ou un enlèvement direct.
const STK_CVQ = { run: false, msg: "", done: 0, total: 0, err: "", res: null, subs: new Set() };
const stkCvqNotify = () => STK_CVQ.subs.forEach((f) => f());
const stkPtuAg = (name) => (/RORO|RTB/i.test(name) ? "RORO" : /MANUTENTION|SOBEMAP/i.test(name) ? "SOBEMAP" : name);
const stkDmyIso = (s) => { const m = String(s || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
// 6.30.3 : lecture immédiate d'un seul manifeste (listes VAQ, demandes, enlèvements, écart), depuis sa fiche
const stkMm = async (fn, args, t) => {
  const d = await stkBcrCall("mmte", { fn, args }, t || 170000);
  if (d && d.etat === "non_connecte") throw new Error("Vous n'êtes pas connecté à MMTE dans ce navigateur : ouvrez MMTE, connectez-vous, puis relancez.");
  if (!d || d.etat !== "ok") throw new Error((d && d.message) || "MMTE n'a pas répondu.");
  return d;
};
async function stkPtuCvqOne(id, onMsg) {
  if (stkVerLt(stkBcrVersion() || "0", "1.9.2")) throw new Error("L'extension « Recherche MMTE et GUCE » 1.9.2 est nécessaire pour lire ce manifeste dans MMTE.");
  const st = ((await stkCall("ptu_cvq_state", {})) || []).find((x) => x.id === id);
  if (!st || !st.mmte_id) throw new Error("Ce manifeste n'a pas d'identifiant MMTE (CVQ) : relisez le CVQ.");
  const t = st.mmte_totaux || {};
  const say = (x) => onMsg && onMsg(x);
  say(`Lecture des ${t.vq || 0} véhicules vus à quai dans MMTE…`);
  const cvq = t.vq > 0 ? (await stkMm("mmteCvqListe", [st.mmte_id, "cvq"], 900000)).rows.map((r) => ({ chassis: r.CHASSIS, besc: r.BESC || "", description: r.DESCRIPTION || "", poids: r.POIDS || "", date: stkDmyIso(r["Date opération CVQ"]) })) : [];
  say("Lecture des demandes soumises…");
  const dem = t.demandes > 0 ? (await stkMm("mmteCvqListe", [st.mmte_id, "demandes"], 900000)).rows.map((r) => r.CHASSIS) : [];
  const enl = t.enleves > 0 ? (await stkMm("mmteCvqListe", [st.mmte_id, "removed"], 900000)).rows.map((r) => r.CHASSIS) : [];
  let ecarts = t.ecart > 0 ? null : [];
  if (t.ecart > 0) { say(`Recherche des ${t.ecart} véhicules en écart dans la page Châssis de MMTE…`); const e = await stkMm("mmteManifesteChassis", [st.numero], 900000); ecarts = e.rows.filter((r) => r.cvq === "Non").map((r) => ({ chassis: r.chassis, bl: r.bl, besc: r.besc, enreg: r.enreg, depot: r.depot })); }
  const { partiel, ...tot } = t;
  const parts = []; for (let i = 0; i < cvq.length; i += 400) parts.push(cvq.slice(i, i + 400)); if (!parts.length) parts.push([]);
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    say(`Enregistrement (${Math.min((i + 1) * 400, cvq.length)} / ${cvq.length})…`);
    const res = await stkCall("ptu_cvq_save", { items: [{ ptu_id: st.ptu_id, numero: st.numero, navire: st.navire, date: st.date_arrivee, mmte_id: st.mmte_id, initial: !!partiel, totaux: last ? tot : null, cvq: parts[i], demandes: last ? dem : [], enleves: last ? enl : [], ...(last && ecarts ? { ecarts } : {}) }] });
    const r0 = (res || [])[0] || {}; if (r0.erreur) throw new Error(r0.erreur);
  }
}
async function stkPtuCvqSync({ ptus, jours, onStep }) {
  if (STK_CVQ.run) return;
  Object.assign(STK_CVQ, { run: true, msg: "Lecture de l'état des PTU…", done: 0, total: 0, err: "", res: { entrees: 0, demandes: 0, enleves: 0, manifestes: 0 } }); stkCvqNotify();
  const mm = async (fn, args, t) => {
    const d = await stkBcrCall("mmte", { fn, args }, t || 170000);
    if (d && d.etat === "non_connecte") throw new Error("Vous n'êtes pas connecté à MMTE dans ce navigateur : ouvrez MMTE, connectez-vous, puis relancez.");
    if (!d || d.etat !== "ok") throw new Error((d && d.message) || "MMTE n'a pas répondu.");
    return d;
  };
  try {
    if (stkVerLt(stkBcrVersion() || "0", "1.9.2")) throw new Error("Mettez à jour l'extension « Recherche MMTE et GUCE » (1.9.2) : la liste du CVQ de MMTE est lue en entier, ce que les versions précédentes ne permettaient pas.");
    const state = (await stkCall("ptu_cvq_state", {})) || [];
    const todo = [], errs = [];
    // 1) liste complète du CVQ de chaque PTU (pas triée dans MMTE), 10 derniers manifestes, en-têtes enregistrés tout de suite
    for (const p of ptus) {
      STK_CVQ.msg = `Lecture de la liste des manifestes du CVQ (${p.name}) — toute la liste, quelques minutes…`; stkCvqNotify();
      let r;
      try { r = await mm("mmteCvqManifestes", [stkPtuAg(p.name), 400], 1260000); } catch (e) { errs.push(`${p.name} : ${e.message || e}`); continue; }
      const derniers = (r.manifestes || []).filter((m) => m.mmte_id).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.numero).localeCompare(String(a.numero))).slice(0, STK_PTU_DERNIERS);
      for (const m of derniers) {
        let prev = state.find((s) => s.ptu_id === p.id && s.numero === m.numero);
        if (!prev) {
          await stkCall("ptu_cvq_save", { items: [{ ptu_id: p.id, numero: m.numero, navire: m.navire, date: m.date, mmte_id: m.mmte_id, initial: true, totaux: { nb: m.nb, vq: m.vq, ecart: m.ecart, besc: m.besc, demandes: m.demandes, enleves: m.enleves, partiel: true }, cvq: [], demandes: [], enleves: [] }] }).catch(() => {});
          prev = { mmte_totaux: { partiel: true } };
        }
        const t = prev.mmte_totaux || {}, part = !!t.partiel; // « partiel » : en-tête enregistré, listes pas encore lues
        const needTot = part || t.nb !== m.nb || t.vq !== m.vq || t.ecart !== m.ecart;
        const needCvq = m.vq > 0 && (part || t.vq !== m.vq), needDem = m.demandes > 0 && (part || t.demandes !== m.demandes), needEnl = m.enleves > 0 && (part || t.enleves !== m.enleves);
        const needEcart = m.ecart > 0 && (part || !Array.isArray(prev.ecarts) || t.ecart !== m.ecart || t.nb !== m.nb);
        if (needCvq || needTot || needDem || needEnl || needEcart) todo.push({ p, m, initial: part, needCvq, needDem, needEnl, needEcart });
      }
      onStep && onStep();
    }
    todo.sort((a, b) => String(b.m.date).localeCompare(String(a.m.date))); // les plus récents d'abord
    Object.assign(STK_CVQ, { total: todo.length, msg: todo.length ? "" : "Rien de nouveau dans le CVQ." }); stkCvqNotify();
    // 2) listes de chaque manifeste ; une erreur n'arrête pas les autres
    for (const x of todo) {
      const { p, m } = x;
      STK_CVQ.msg = `${p.name} · manifeste ${m.numero} (${m.navire}, ${m.vq} vus à quai)`; stkCvqNotify();
      try {
        const cvq = x.needCvq ? (await mm("mmteCvqListe", [m.mmte_id, "cvq"], 900000)).rows.map((r) => ({ chassis: r.CHASSIS, besc: r.BESC || "", description: r.DESCRIPTION || "", poids: r.POIDS || "", date: stkDmyIso(r["Date opération CVQ"]) })) : [];
        const dem = x.needDem ? (await mm("mmteCvqListe", [m.mmte_id, "demandes"], 900000)).rows.map((r) => r.CHASSIS) : [];
        const enl = x.needEnl ? (await mm("mmteCvqListe", [m.mmte_id, "removed"], 900000)).rows.map((r) => r.CHASSIS) : [];
        let ecarts = m.ecart === 0 ? [] : null;
        if (x.needEcart) { try { const e = await mm("mmteManifesteChassis", [m.numero], 900000); ecarts = e.rows.filter((r) => r.cvq === "Non").map((r) => ({ chassis: r.chassis, bl: r.bl, besc: r.besc, enreg: r.enreg, depot: r.depot })); } catch (e) { ecarts = null; } }
        const parts = []; for (let i = 0; i < cvq.length; i += 400) parts.push(cvq.slice(i, i + 400)); if (!parts.length) parts.push([]);
        for (let i = 0; i < parts.length; i++) {
          const lastPart = i === parts.length - 1;
          const res = await stkCall("ptu_cvq_save", { items: [{ ptu_id: p.id, numero: m.numero, navire: m.navire, date: m.date, mmte_id: m.mmte_id, initial: x.initial,
            totaux: lastPart ? { nb: m.nb, vq: m.vq, ecart: m.ecart, besc: m.besc, demandes: m.demandes, enleves: m.enleves } : null, cvq: parts[i], demandes: lastPart ? dem : [], enleves: lastPart ? enl : [], ...(lastPart && ecarts ? { ecarts } : {}) }] });
          const r0 = (res || [])[0] || {};
          if (r0.erreur) throw new Error(r0.erreur);
          STK_CVQ.res.entrees += r0.entrees || 0; STK_CVQ.res.demandes += r0.demandes || 0; STK_CVQ.res.enleves += r0.enleves || 0;
        }
        STK_CVQ.res.manifestes++;
      } catch (e) { errs.push(`${m.numero} : ${e.message || e}`); }
      STK_CVQ.done++; stkCvqNotify();
      onStep && onStep();
    }
    if (errs.length) STK_CVQ.err = errs.slice(0, 4).join(" · ");
    STK_CVQ.msg = "";
  } catch (e) { STK_CVQ.err = String(e.message || e); }
  STK_CVQ.run = false; STK_CVQ.at = new Date().toISOString(); stkCvqNotify();
  onStep && onStep(true);
}

function StkPtuCvq({ ptus, onDone }) {
  const C = React.useContext(StkCtx);
  const [, force] = useState(0);
  const [state, setState] = useState(null);
  const ver = stkBcrVersion();
  const ok = ver && !stkVerLt(ver, "1.9.2");
  const loadState = () => stkCall("ptu_cvq_state", {}).then((r) => { setState(r || []); return r || []; }).catch(() => { setState([]); return []; });
  useEffect(() => { const h = () => force((x) => x + 1); STK_CVQ.subs.add(h); window.addEventListener("stk-bcr", h); return () => { STK_CVQ.subs.delete(h); window.removeEventListener("stk-bcr", h); }; }, []);
  const go = () => ptus.length && stkPtuCvqSync({ ptus, jours: 90, onStep: (end) => { loadState(); onDone && onDone(end); } });
  useEffect(() => {
    loadState().then((st) => {
      const last = Math.max(0, ...st.map((s) => Date.parse(s.cvq_at) || 0));
      const v = stkBcrVersion();
      if (v && !stkVerLt(v, "1.5.0") && stkCan(C, "manifestes") && ptus.length && (!last || new Date(last + 3600e3).toISOString().slice(0, 10) < stkToday())) go();
    });
  }, [ptus.map((p) => p.id).join()]);
  const S = STK_CVQ;
  const last = state && state.length ? Math.max(...state.map((s) => Date.parse(s.cvq_at) || 0)) : 0;
  const pct = S.total ? Math.round((S.done / S.total) * 100) : 0;
  return <div className="rounded-2xl border border-[#C9C3F0] bg-[#FBFAFF] px-4 py-3 space-y-2" data-testid="ptu-cvq">
    <div className="flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#3C3489]"><span className="bg-[#3C3489] text-white rounded px-1.5 text-[10px]">MMTE</span>
        {S.run ? "Lecture du CVQ en cours" : last ? `CVQ lu le ${new Date(last).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })} · ${STK_PTU_DERNIERS} derniers manifestes par PTU` : "Le CVQ n'a pas encore été lu"}</span>
      <span className="flex-1" />
      {!S.run && stkCan(C, "manifestes") && (ok ? <StkBtn small kind={last ? undefined : "primary"} onClick={go} data-testid="ptu-cvq-lire"><RefreshCw size={14} /> {last ? "Relire le CVQ" : "Charger le CVQ (10 derniers manifestes par PTU)"}</StkBtn>
        : <span className="text-xs text-slate-600">{ver ? `Extension ${ver} : mettez-la à jour (1.9.2) pour lire les 10 derniers manifestes de chaque PTU.` : "L'extension « Recherche MMTE et GUCE » (1.9.2) est nécessaire pour lire le CVQ."}</span>)}
    </div>
    {S.run && <div data-testid="ptu-cvq-progress">
      <div className="text-xs font-semibold text-[#3C3489]">{S.msg}{S.total ? ` — manifeste ${Math.min(S.done + 1, S.total)} sur ${S.total}` : ""}</div>
      <div className="h-2 mt-1 rounded-full bg-slate-200 overflow-hidden"><div className="h-full rounded-full bg-[#3C3489] transition-all" style={{ width: (S.total ? pct : 8) + "%" }} /></div>
      <div className="text-[11px] text-slate-500 mt-1">Lecture seule dans MMTE, une page à la fois. La liste du CVQ de MMTE n'étant pas triée par date, elle est lue en entier (quelques minutes par PTU) ; l'écran reste utilisable.</div>
    </div>}
    {!S.run && S.res && S.at && <div className="text-xs text-slate-700" data-testid="ptu-cvq-res">Dernière lecture : {S.res.manifestes} manifeste(s) traité(s) · <b>{S.res.entrees}</b> véhicule(s) entré(s) au PTU · <b>{S.res.demandes}</b> parti(s) avec une demande · <b>{S.res.enleves}</b> enlèvement(s) direct(s).</div>}
    {S.err && <StkMsg tone="warn">Lecture du CVQ interrompue : {S.err}</StkMsg>}
    <div className="text-[11px] text-slate-500">Les véhicules vus à quai entrent dans le stock du PTU ; ils en sortent dès qu'une demande est soumise dans MMTE, qu'un enlèvement direct est enregistré, ou qu'un parc les déclare en entrée. Les véhicules sans demande restent au PTU, avec l'alerte au-delà du délai.</div>
  </div>;
}

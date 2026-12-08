// ---------------- 6.32 : fiche véhicule en frise chronologique ----------------
// Une seule ligne du temps : manifeste, CVQ, demandes et constats (MMTE), mouvements GUCE, entrées / sorties / transferts
// déclarés par les parcs (avec contrôle « confirmée MMTE » d'après la copie des registres), puis la situation du jour.
const STK_FR_SRC = {
  mmte: { label: "MMTE", dot: "#534AB7", bg: "#EEEDFE", fg: "#3C3489" },
  guce: { label: "GUCE", dot: "#1D9E75", bg: "#E1F5EE", fg: "#085041" },
  // 6.34 : tout ce qui vient des parcs (fichiers, PTU) en orange ambre, caché par défaut
  parc: { label: "Fichier du parc", dot: "#EF9F27", bg: "#FAEEDA", fg: "#633806", parc: true },
  ptu: { label: "PTU", dot: "#EF9F27", bg: "#FAEEDA", fg: "#633806", parc: true },
  sortie: { label: "Fichier du parc", dot: "#EF9F27", bg: "#FAEEDA", fg: "#633806", parc: true },
  // 6.35 : situation (séjours au parc, dépôt, sortie), toujours affichée
  sejour: { label: "", dot: "#0B1F38", situation: true },
  depot: { label: "", dot: "#E24B4A", situation: true },
  fin: { label: "", dot: "#0B1F38", situation: true },
};
const STK_FR_MOIS = { janvier: 1, février: 2, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, août: 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, décembre: 12, decembre: 12 };
// « le 12 novembre 2026 01h09:00 » → { date: "2026-11-12", heure: "01:09" }
function stkFrParse(t) {
  const m = String(t || "").toLowerCase().match(/(\d{1,2})\s+([a-zéû]+)\s+(\d{4})(?:\s+(\d{1,2})h(\d{2}))?/);
  if (!m || !STK_FR_MOIS[m[2]]) return null;
  return { date: `${m[3]}-${String(STK_FR_MOIS[m[2]]).padStart(2, "0")}-${m[1].padStart(2, "0")}`, heure: m[4] ? `${m[4].padStart(2, "0")}:${m[5]}` : "" };
}
const stkFrDmy = (t) => { const m = String(t || "").match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const STK_FR_ETAPE = { "MANIFESTE": "Arrivée au port · manifeste", "VU A QUAI": "Vu à quai (CVQ)", "DEMANDE": "Demande", "CONSTAT D' ENLEVEMENT MANUTENTIONNAIRE": "Constat d'enlèvement (manutentionnaire)", "CONSTAT DE RECEPTION": "Constat de réception", "CONSTAT D' ENLEVEMENT EXPLOITANT": "Constat d'enlèvement (exploitant)", "DECLARATION": "Déclaration" };

function stkFriseEvents(d, C) {
  const v = d.vehicle, ev = [];
  const add = (e) => { if (e.date) ev.push(e); };
  const mm = d.fiche && d.fiche.mmte, gu = d.fiche && d.fiche.guce;
  // MMTE : historique de la fiche lue
  const H = (mm && mm.historique) || [];
  H.filter((h) => h.existe).forEach((h) => (h.details || []).forEach((t) => {
    const p = stkFrParse(t); if (!p) return;
    let titre = STK_FR_ETAPE[String(h.etape || "").trim()] || stkTitle(String(h.etape || "").toLowerCase());
    if (/^DEMANDE/.test(h.etape)) titre = /validée/i.test(t) ? "Demande validée" : `Demande soumise${(t.match(/demande de ([^(]+)\(/i) || [])[1] ? " · " + t.match(/demande de ([^(]+)\(/i)[1].trim().toLowerCase() : ""}`;
    let det = t.replace(/\s+le \d{1,2} [a-zéû]+ \d{4}( \d{1,2}h\d{2}:\d{2})?/i, "").replace(/\.$/, "").trim();
    const par = (det.match(/\bpar (.+)$/) || [])[1];
    if (/^MANIFESTE/.test(h.etape)) det = [(det.match(/manifeste (\S+)/i) || [])[1] && `Manifeste ${det.match(/manifeste (\S+)/i)[1]}`, v.navire].filter(Boolean).join(" · ");
    else if (/^(VU A QUAI|CONSTAT)/.test(h.etape) && par) det = `Par ${par}`;
    add({ ...p, titre, src: "mmte", details: det, etape: String(h.etape || "").trim(), par: par || "" });
  }));
  // à défaut de fiche : copie de la page Châssis et CVQ des PTU
  if (!H.length) {
    const cp = d.copie, cvq = (v.data && v.data.cvq) || null;
    const man = (cp && cp.manifeste) || v.manifeste;
    if (cp && cp.enreg) add({ date: cp.enreg, titre: "Arrivée au port · manifeste", src: "mmte", details: [man, v.navire, cp.depot ? `dépôt légal le ${stkFmt(cp.depot)}` : ""].filter(Boolean).join(" · ") });
    else if (v.date_arrivee) add({ date: v.date_arrivee, titre: v.date_arrivee_src === "mmte" ? "Arrivée au port · manifeste" : "Arrivée au port", src: v.date_arrivee_src === "mmte" ? "mmte" : "parc", details: [man, v.navire, v.date_arrivee_src === "mmte" ? "date d'enregistrement du manifeste" : ""].filter(Boolean).join(" · ") });
    if (cvq && cvq.date) add({ date: cvq.date, titre: "Vu à quai (CVQ)", src: "mmte", details: [cvq.besc && `BESC ${cvq.besc}`, cvq.poids && `${cvq.poids} kg`].filter(Boolean).join(" · ") });
  }
  // GUCE : mouvements de l'unité de manutention
  stkGuceUnites(gu).forEach((u, iu) => {
    const seen = new Set();
    (u.historique || []).forEach((h) => {
      const date = stkFrDmy(h.date); const k = `${date}|${String(h.type || "").slice(0, 6)}`;
      if (!date || seen.has(k)) return; seen.add(k);
      add({ date, heure: h.heure || "", titre: h.type || h.operation, src: "guce", ancienGuce: iu > 0, details: [h.operation, u.liste && u.liste.Manutentionnaire, iu > 0 && ["enregistrement GUCE antérieur", stkGuceRes(u)].filter(Boolean).join(" · ")].filter(Boolean).join(" · ") });
    });
  });
  // Parcs : entrées, sorties, transferts — contrôlés avec la copie des registres MMTE
  const regs = d.registres || [], copies = new Set(d.parcs_copies || []);
  (d.stays || []).forEach((s) => {
    const ptu = stkIsPtu(C, s.parc_id);
    const reg = regs.find((r) => r.parc_id === s.parc_id);
    let ctl = null;
    if (!ptu && reg) ctl = { ok: true, label: "confirmée MMTE", note: `registre MMTE : enregistré le ${stkFmt(reg.enreg)}` };
    else if (!ptu && copies.has(s.parc_id) && !s.exit_date) ctl = { ok: false, label: "non vu dans MMTE", note: "absent de l'onglet Entrées du registre MMTE" };
    add({ date: s.entry_date, titre: ptu ? `Entrée au PTU ${s.parc}` : `Entrée au ${s.parc}`, src: ptu ? "ptu" : "parc", ctl,
      details: [stkEntryLabel(s), s.from_parc && `depuis ${s.from_parc}`, ctl && ctl.note].filter(Boolean).join(" · ") });
    if (s.exit_date) {
      let c2 = null;
      if (!ptu && reg && copies.has(s.parc_id)) c2 = { ok: false, label: "encore en entrée dans MMTE", note: "toujours dans l'onglet Entrées du registre MMTE" };
      else if (!ptu && copies.has(s.parc_id)) c2 = { ok: true, label: "cohérente avec MMTE", note: "plus dans l'onglet Entrées du registre MMTE" };
      const J = STK_JUSTIF[s.justif_status];
      add({ date: s.exit_date, titre: s.to_parc ? `Transfert ${s.parc} → ${s.to_parc}` : ptu ? `Sortie du PTU ${s.parc}` : `Sortie du ${s.parc}`, src: ptu ? "ptu" : "sortie", ctl: c2,
        details: [stkExitLabel(s), s.justif_numero && `déclaration ${s.justif_numero}`, !ptu && J && J.label, c2 && c2.note].filter(Boolean).join(" · ") });
    }
  });
  // ---- situation : séjours au parc (constats de réception / d'enlèvement MMTE), dépôt, sortie ----
  const today = stkToday(), sit = stkSit(v, today, C.cfg);
  const key = (e) => e.date + " " + (e.heure || "99:99");
  const mmEv = ev.filter((e) => e.src === "mmte").sort((a, b) => key(a).localeCompare(key(b)));
  const recs = mmEv.filter((e) => /^CONSTAT DE RECEPTION/.test(e.etape || ""));
  const enls = mmEv.filter((e) => /^CONSTAT D' ?ENLEVEMENT EXPLOITANT/.test(e.etape || ""));
  const nomParc = (par) => { // « BALLA et Fils SEKANDJI » → notre « BALLA SEKANDJI » si les mots correspondent
    const w = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((t) => t.length > 2 && !["ET", "FILS", "PARC", "SARL", "STE"].includes(t));
    const W = w(par); if (!W.length) return par;
    const cand = [...new Set((d.stays || []).map((x) => x.parc))].map((n) => ({ n, sc: w(n).filter((t) => W.includes(t)).length })).sort((a, b) => b.sc - a.sc)[0];
    return cand && cand.sc >= Math.min(2, w(cand.n).length) ? cand.n : par;
  };
  const dh = (e) => `${stkFmt(e.date)}${e.heure ? " à " + e.heure : ""}`;
  let sortie = null;
  recs.forEach((r, i) => {
    const suiv = recs[i + 1];
    const fin = enls.find((x) => key(x) > key(r) && (!suiv || key(x) <= key(suiv))) || suiv || null;
    const nom = nomParc(r.par);
    if (fin) add({ date: r.date, heure: r.heure, src: "sejour", passe: true, titre: `Au ${nom} pendant ${stkDiff(r.date, fin.date)} jours`, details: `Du ${dh(r)} au ${dh(fin)}` });
    else add({ date: r.date, heure: r.heure, src: "sejour", titre: `Au ${nom} depuis ${stkDiff(r.date, today)} jours`, details: `Depuis le constat de réception du ${dh(r)}` });
    if (fin && !suiv && fin !== suiv) sortie = { date: fin.date, heure: fin.heure, source: "MMTE" };
  });
  // 6.43 : au PTU avec demande validée → en attente de transfert (formalités faites, toujours au PTU)
  (d.stays || []).filter((x) => !x.exit_date && stkIsPtu(C, x.parc_id)).forEach((x) => {
    const e = (d.ptu_etats || []).find((y) => y.ptu_id === x.parc_id);
    if (e && e.demande_at) add({ date: e.demande_at, src: "sejour", titre: `En attente de transfert depuis ${stkDiff(e.demande_at, today)} jours`, details: `Demande validée le ${stkFmt(e.demande_at)} : formalités faites, véhicule toujours au PTU ${x.parc} (en attente du constat d'enlèvement)` });
  });
  if (!recs.length) { // pas de constat de réception dans MMTE : d'après le fichier du parc
    const cur = (d.stays || []).find((x) => !x.exit_date && !stkIsPtu(C, x.parc_id));
    if (cur && cur.entry_date) add({ date: cur.entry_date, src: "sejour", titre: `Au ${cur.parc} depuis ${stkDiff(cur.entry_date, today)} jours`, details: `D'après le fichier du parc (entrée du ${stkFmt(cur.entry_date)}) · pas de constat de réception dans MMTE` });
  }
  if (!sortie && !v.current_parc_id) { const last = (d.stays || []).filter((x) => x.exit_date).sort((a, b) => String(b.exit_date).localeCompare(String(a.exit_date)))[0]; if (last && !recs.length) sortie = { date: last.exit_date, source: "fichier du parc", stay: last }; }
  const dep = v.mmte_depot_date || sit.depot, depSrc = v.mmte_depot_date ? "date MMTE" : "date calculée";
  if (dep) {
    if (sortie) { if (dep <= sortie.date) add({ date: dep, src: "depot", passe: true, titre: `En dépôt pendant ${stkDiff(dep, sortie.date)} jours`, details: `Du ${stkFmt(dep)} au ${stkFmt(sortie.date)}` }); }
    else if (dep <= today) add({ date: dep, src: "depot", titre: `En dépôt depuis ${stkDiff(dep, today)} jours`, details: `Entrée en dépôt le ${stkFmt(dep)} (${depSrc})` });
    else add({ date: dep, src: "depot", avenir: true, titre: `Passe en dépôt dans ${stkDiff(today, dep)} jours`, details: `Le ${stkFmt(dep)} (${depSrc})` });
  }
  if (sortie) {
    const decl = mmEv.filter((e) => /^DECLARATION/.test(e.etape || "")).map((e) => (e.details.match(/\b\d{4}[-\s]?[A-Z]?[-\s]?\d{3,}\b/) || [])[0]).filter(Boolean).pop() || (sortie.stay && sortie.stay.justif_numero) || "";
    add({ date: sortie.date, heure: sortie.heure, src: "fin", titre: `Sorti le ${stkFmt(sortie.date)}`, details: [decl && `Déclaration ${decl}`, dep ? (dep <= sortie.date ? `après ${stkDiff(dep, sortie.date)} jours en dépôt` : "avant le dépôt") : "", sortie.source !== "MMTE" ? `d'après le ${sortie.source}` : ""].filter(Boolean).join(" · ") });
  }
  // même date et même heure : le GUCE avant MMTE (MMTE reprend ses informations du GUCE), puis le parc, puis la situation
  const rang = { guce: 0, mmte: 1, ptu: 2, parc: 2, sortie: 2, sejour: 3, depot: 4, fin: 5 };
  ev.sort((a, b) => a.date.localeCompare(b.date) || (a.heure || "99:99").localeCompare(b.heure || "99:99") || rang[a.src] - rang[b.src]);
  return ev;
}

function StkFrise({ d, onPdf }) {
  const C = React.useContext(StkCtx);
  const [parcOn, setParcOn] = useState(false);
  const [guceOn, setGuceOn] = useState(false);
  const v = d.vehicle, today = stkToday();
  const sit = stkSit(v, today, C.cfg);
  const all = useMemo(() => stkFriseEvents(d, C), [d]);
  const nParc = all.filter((e) => STK_FR_SRC[e.src].parc).length;
  const nGuce = all.filter((e) => e.ancienGuce).length;
  const ev = all.filter((e) => (parcOn || !STK_FR_SRC[e.src].parc) && (guceOn || !e.ancienGuce));
  const present = !!v.current_parc_id;
  const cur = (d.stays || []).find((s) => !s.exit_date);
  const lastOut = !present ? (d.stays || []).filter((s) => s.exit_date).sort((a, b) => String(b.exit_date).localeCompare(String(a.exit_date)))[0] : null;

  const pill = (bg, fg, l) => <span className="text-[11px] px-2 py-0.5 rounded-md ml-1.5 whitespace-nowrap" style={{ background: bg, color: fg }}>{l}</span>;
  const pdf = () => {
    const cols = [{ h: "Date", x: (e) => stkFmt(e.date) + (e.heure ? " " + e.heure : ""), w: 16 }, { h: "Étape", k: "titre", w: 34 }, { h: "Source", x: (e) => STK_FR_SRC[e.src].label || "Situation", w: 14 }, { h: "Détails", k: "details", w: 60 }, { h: "Contrôle MMTE", x: (e) => (e.ctl ? e.ctl.label : ""), w: 20 }];
    const fin = v.hors_stock ? "hors de nos stocks" : present ? `Au ${d.parc ? d.parc.name : ""} depuis ${sit.sejour != null ? sit.sejour : "?"} jours · dépôt ${stkFmt(sit.depot) || "—"}` : `Sorti${lastOut ? " le " + stkFmt(lastOut.exit_date) : ""}`;
    stkPrintPdf(`Parcours du véhicule ${v.chassis}`, [`${stkVeh(v) || ""} · Manifeste ${v.manifeste || "—"} · BL ${v.bl || "—"} · ${v.navire || ""}`, `Situation au ${stkFmt(today)} : ${fin}`], cols, ev);
  };
  return <div className="rounded-2xl border border-slate-200 bg-white p-4" data-testid="frise">
    <div className="flex flex-wrap items-center gap-1.5 mb-4 text-xs">
      <span className="text-[11px] px-2.5 py-0.5 rounded-full border border-[#B4B2A9] bg-[#F1EFE8] text-[#444441]">MMTE et GUCE</span>
      {nParc > 0 && <button type="button" onClick={() => setParcOn(!parcOn)} data-testid="frise-parc" className={`text-[11px] px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 ${parcOn ? "bg-[#FAEEDA] text-[#633806] border border-[#EF9F27] font-bold" : "border border-dashed border-[#EF9F27] text-[#854F0B] hover:bg-[#FFF8EE]"}`}>{parcOn ? "✓" : "+"} historique du parc ({nParc})</button>}
      {nGuce > 0 && <button type="button" onClick={() => setGuceOn(!guceOn)} data-testid="frise-guce-autres" className={`text-[11px] px-2.5 py-0.5 rounded-full ${guceOn ? "bg-[#E1F5EE] text-[#085041] border border-[#1D9E75] font-bold" : "border border-dashed border-[#1D9E75] text-[#0F6E56]"}`}>{guceOn ? "− " : "+ "}enregistrement GUCE antérieur : {stkGuceUnites(d.fiche && d.fiche.guce).slice(1).map(stkGuceRes).filter(Boolean).join(" ; ") || nGuce + " mouvement(s)"}</button>}
      <span className="flex-1" />
      <button type="button" className="text-xs font-bold text-[#1B4F8C] inline-flex items-center gap-1" onClick={pdf}><Printer size={13} /> PDF</button>
    </div>
    {!ev.length && <div className="text-sm text-slate-400 mb-3">{!d.fiche || (!(d.fiche.mmte && (d.fiche.mmte.historique || []).length) && !(d.fiche.guce && (d.fiche.guce.unites || []).length)) ? "La fiche MMTE / GUCE de ce véhicule n'est pas encore lue : elle s'affichera ici dès qu'elle le sera." : "Aucune étape datée."}{!parcOn && nParc ? " L'historique déclaré par le parc est disponible avec le bouton orange." : ""}</div>}
    {ev.map((e, i) => { const S = STK_FR_SRC[e.src];
      // style : sources (MMTE, GUCE), parc (orange), situation (séjour, dépôt, sortie)
      let dot = <div className="w-3.5 h-3.5 rounded-full mt-1 border-2 border-white shrink-0" style={{ background: S.dot }} />, box = "border border-slate-200", tc = "text-[#0B1F38]", dc = "text-slate-500";
      if (S.parc) { dot = <div className="w-3.5 h-3.5 rounded-full mt-1 bg-white shrink-0" style={{ border: `2px solid ${S.dot}` }} />; box = "border border-dashed border-[#EF9F27] bg-[#FFF8EE]"; }
      if (S.situation) {
        if (e.passe) { dot = <div className="w-3.5 h-3.5 rounded-full mt-1 border-2 border-white shrink-0" style={{ background: e.src === "depot" ? "#F09595" : "#B4B2A9" }} />; box = "border border-slate-200 bg-slate-50"; }
        else if (e.avenir) { dot = <div className="w-3.5 h-3.5 rounded-full mt-1 bg-white shrink-0 border-2 border-dashed border-[#BA7517]" />; box = "border border-dashed border-[#EF9F27]"; }
        else if (e.src === "depot") { box = "border border-[#F09595] bg-[#FCEBEB]"; tc = "text-[#791F1F]"; dc = "text-[#A32D2D]"; }
        else if (e.src === "fin") box = "border border-[#0B1F38]";
        else box = "border border-[#B4B2A9]";
      }
      return <div key={i} className="grid grid-cols-[84px_24px_minmax(0,1fr)] gap-x-2.5">
        <div className="text-[11.5px] text-slate-500 text-right pt-0.5 leading-tight">{stkFmt(e.date)}{e.heure ? <><br />{e.heure}</> : null}</div>
        <div className="flex flex-col items-center">{dot}{i < ev.length - 1 && <div className="w-0.5 flex-1 bg-slate-200" />}</div>
        <div className={`rounded-lg px-3 py-2 mb-3 ${box}`} data-src={e.src}>
          <span className={`font-semibold text-[13.5px] ${tc}`}>{e.titre}</span>{S.label && pill(S.bg, S.fg, S.label)}
          {e.ctl && pill(e.ctl.ok ? "#EAF3DE" : "#FAEEDA", e.ctl.ok ? "#27500A" : "#633806", e.ctl.label)}
          {e.details && <div className={`text-xs mt-0.5 break-words ${dc}`}>{e.details}</div>}
        </div>
      </div>; })}
  </div>;
}

// 6.41 : historique GUCE complet, comme dans le GUCE (sous la frise)
function StkGuceHist({ d }) {
  const gu = d.fiche && d.fiche.guce, ch = d.vehicle && d.vehicle.chassis;
  const [autres, setAutres] = useState(false);
  const us = stkGuceUnites(gu);
  const rows = (autres ? us : us.slice(0, 1)).flatMap((u, iu) => (u.historique || []).map((h) => ({ ...h, ligne: iu === 0 ? "enregistrement le plus récent" : "enregistrement antérieur", manifeste: (u.liste || {})["ID Voyage"] || "", statut: (u.liste || {}).Statut || "",
    reference: h.reference || (u.unite || {})["Référence Marchandise"] || (u.liste || {})["Référence unité de manutention"] || ch,
    type_um: h.type_um || (u.unite || {})["Type Unité de Manutention"] || (u.liste || {})["Type Unité de Manutention"] || "" })));
  if (!rows.length) return null;
  const cols = [{ h: "Référence Marchandise", k: "reference", w: 22 }, { h: "Type Unité de Manutention", k: "type_um", w: 14 }, { h: "Opération", k: "operation", w: 26 }, { h: "Type", k: "type", w: 22 }, { h: "Date", k: "date", w: 12 }, { h: "Heure", k: "heure", w: 8 }].concat(us.length > 1 ? [{ h: "Enregistrement", k: "ligne", w: 24 }, { h: "Manifeste", k: "manifeste", w: 14 }, { h: "Statut", k: "statut", w: 14 }] : []);
  const exp = (k) => { const n = `Historique_GUCE_${ch}`, meta = [`Édité le ${stkFmt(stkToday())}${gu.lu_at || d.fiche.guce_at ? " · lu dans le GUCE le " + stkFmtTs(d.fiche.guce_at || gu.lu_at) : ""}`]; if (k === "x") stkExportXlsx(n, n.replace(/_/g, " "), meta, cols, rows); else stkPrintPdf(n.replace(/_/g, " "), meta, cols, rows); };
  return <div className="rounded-2xl border border-slate-200 bg-white p-4" data-testid="guce-hist">
    <div className="flex flex-wrap items-center gap-2 mb-2"><div className="font-bold text-[#0B1F38] flex-1">Historique GUCE <span className="text-xs font-normal text-slate-500">({rows.length} opération{rows.length > 1 ? "s" : ""})</span></div>{us.length > 1 && <button type="button" className="text-xs font-bold text-[#1B4F8C] underline" onClick={() => setAutres(!autres)} data-testid="guce-hist-autres">{autres ? "Masquer l'enregistrement antérieur" : `+ enregistrement GUCE antérieur : ${us.slice(1).map(stkGuceRes).filter(Boolean).join(" ; ")}`}</button>}<StkExportBar onXlsx={() => exp("x")} onPdf={() => exp("p")} /></div>
    <div className="overflow-x-auto"><table className="w-full text-[12.5px]">
      <thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200">{cols.slice(0, 6).map((c) => <th key={c.h} className="py-1.5 pr-3 whitespace-nowrap">{c.h}</th>)}</tr></thead>
      <tbody>{rows.map((h, i) => <React.Fragment key={i}>{us.length > 1 && (i === 0 || rows[i - 1].ligne !== h.ligne) && <tr className="bg-[#E1F5EE]/60"><td colSpan={6} className="py-1 px-2 text-[11.5px] font-bold text-[#085041]">{h.ligne.charAt(0).toUpperCase() + h.ligne.slice(1)}{h.manifeste ? ` · Manifeste ${h.manifeste}` : ""}{h.statut ? ` · statut ${h.statut}` : ""}</td></tr>}<tr className="border-t border-slate-100">
        <td className="py-1.5 pr-3 font-plex-mono break-all">{h.reference}</td><td className="pr-3">{h.type_um || "—"}</td><td className="pr-3">{h.operation}</td><td className="pr-3 font-semibold">{h.type}</td><td className="pr-3 whitespace-nowrap">{h.date}</td><td className="whitespace-nowrap">{h.heure}</td>
      </tr></React.Fragment>)}</tbody>
    </table></div>
  </div>;
}
